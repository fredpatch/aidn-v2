/** Diagnostic only: no command, repair, audit write or application DB singleton. */
import fs from 'node:fs';
import path from 'node:path';
import { formalDocumentSlotEnum } from '../../shared/db/schema.js';
import { UPLOADS_ROOT } from '../../shared/uploads-root.js';
import { resolveFormalMeetingAuthority, type FormalMeetingAuthorityDecision } from './formal-meeting-authority.js';

type Phase = { id: number; request_id: number; status: string; closure_document_url: string | null };
type Slot = { id: number; phase_id: number; slot: string; status: string };
type Meeting = { id: number; phase_id: number; status: string; confirmation_status: string; cr_document_url: string | null; signed_cr_document_url: string | null };
type Circuit = { id: number; request_id: number; status: string; signature_sent_at: Date | null; signed_at: Date | null };
type Closure = { id: number; phase_id: number; request_id: number; status: string; draft_document_url: string; signed_document_url: string | null; signed_at: Date | null };
type Version = { id: number; owner_type: string; owner_id: number; file_url: string; is_current: boolean; trashed_at: Date | null; uploaded_at: Date };
type Asset = { id: number; file_url: string; storage_key: string; linked_owner_type: string | null; linked_owner_id: number | null; orphaned_at: Date | null; physically_present: boolean };

export interface FormalInventorySnapshot {
  phases: Phase[]; slots: Slot[]; meetings: Meeting[]; circuits: Circuit[];
  closures: Closure[]; versions: Version[]; assets: Asset[];
  returns: { entity_id: number; request_id: number; version_id: number; same_transaction: boolean; details: Record<string, unknown> | null }[];
  /** Optional for older/offline snapshots; omission fails closed for ambiguity. */
  authorities?: { id: number; entity_id: number; request_id: number; details: FormalMeetingAuthorityDecision | null }[];
}

export interface FormalAnomaly {
  requestId: number; phaseId: number; issueCode: string; severity: 'P1' | 'P2';
  artifactIds: { slots?: number[]; meetings?: number[]; circuits?: number[]; closures?: number[]; versions?: number[] };
  description: string; recoverableAutomatically: false;
}

/** Conservative evidence classification. A status/date alone never proves a return.
 * Missing audit/history is reported for human review, never reconstructed. */
export function classifyFormalAnomalies(snapshot: FormalInventorySnapshot): FormalAnomaly[] {
  const issues: FormalAnomaly[] = [];
  const current = (type: string, id: number) => snapshot.versions.filter((v) => v.owner_type === type && v.owner_id === id && v.is_current && !v.trashed_at);
  const linked = (v: Version) => snapshot.assets.some((a) =>
    (a.file_url === v.file_url || v.file_url === `/api/files/${a.id}`) && a.linked_owner_type === v.owner_type && a.linked_owner_id === v.owner_id && !a.orphaned_at && a.physically_present);
  for (const phase of snapshot.phases) {
    const add = (issueCode: string, severity: FormalAnomaly['severity'], artifactIds: FormalAnomaly['artifactIds'], description: string) => issues.push({ requestId: phase.request_id, phaseId: phase.id, issueCode, severity, artifactIds, description, recoverableAutomatically: false });
    const slots = snapshot.slots.filter((s) => s.phase_id === phase.id);
    const missing = formalDocumentSlotEnum.enumValues.filter((expected) => !slots.some((s) => s.slot === expected));
    if (missing.length) add('MISSING_FIXED_SLOT_ROWS', 'P2', { slots: slots.map((s) => s.id) }, `Missing fixed slots: ${missing.join(', ')}.`);
    const meetingHistory = snapshot.meetings.filter((m) => m.phase_id === phase.id);
    const meetings = meetingHistory.filter((m) => m.status !== 'rescheduled');
    const decision = snapshot.authorities?.filter((a) => a.entity_id === phase.id && a.request_id === phase.request_id).sort((a, b) => b.id - a.id)[0]?.details;
    const authority = resolveFormalMeetingAuthority(meetingHistory.map((m) => ({ ...m, phaseId: m.phase_id, meetingType: 'formal' })), decision);
    if (authority.blockerCode) add('MULTIPLE_NON_RESCHEDULED_FORMAL_MEETINGS', 'P1', { meetings: meetings.map((m) => m.id) }, 'Formal meeting history lacks an exact authoritative decision or retains competing active attempts; reconcile explicitly before progression.');
    const circuits = snapshot.circuits.filter((c) => c.request_id === phase.request_id);
    for (const circuit of circuits) {
      const versions = current('dg_circuit_document', circuit.id);
      const hasOwnedHistory = snapshot.versions.some((v) => v.owner_type === 'dg_circuit_document' && v.owner_id === circuit.id);
      const legacy = hasOwnedHistory ? [] : current('formal_request_document', circuit.id);
      // Numeric legacy-owner coincidence is explicitly not documentary provenance.
      // A slot belonging to this phase still does not establish that its
      // documentary purpose was the letter. Report unproven compatibility.
      const mismatched = legacy;
      const wrongAssets = versions.filter((v) => snapshot.assets.some((a) => (a.file_url === v.file_url || v.file_url === `/api/files/${a.id}`) && (a.linked_owner_type !== v.owner_type || a.linked_owner_id !== v.owner_id)));
      if (mismatched.length || wrongAssets.length) add('LETTER_CURRENT_VERSION_OWNER_MISMATCH', 'P1', { circuits: [circuit.id], versions: [...mismatched, ...wrongAssets].map((v) => v.id) }, 'Letter evidence resolves to an unproven legacy owner or a differently linked asset. Numeric owner IDs do not prove provenance.');
      if (['signed', 'pending_review'].includes(circuit.status)) {
        // Keep the documentary proof aligned with hasVerifiedFormalReturn.
        // Audit/version timestamp equality is computed in SQL to retain precision.
        const version = versions.length === 1 ? versions[0] : undefined;
        const original = version ? snapshot.versions.find((v) => v.owner_type === 'dg_circuit_document' && v.owner_id === circuit.id && v.id < version.id && !v.is_current && v.trashed_at && v.file_url !== version.file_url && v.uploaded_at <= version.uploaded_at) : undefined;
        const assets = version ? snapshot.assets.filter((a) => a.file_url === version.file_url && a.linked_owner_type === 'dg_circuit_document' && a.linked_owner_id === circuit.id && !a.orphaned_at) : [];
        const asset = assets.length === 1 ? assets[0] : undefined;
        const distinctStorage = original && asset && !snapshot.assets.some((a) => a.file_url === original.file_url && a.storage_key === asset.storage_key);
        const audit = version && asset && snapshot.returns.some((a) => {
          if (a.entity_id !== circuit.id || a.request_id !== phase.request_id || a.version_id !== version.id || a.details?.requestId !== phase.request_id || a.details.entityType !== 'formal_request_letter') return false;
          if ('returnedVersionId' in a.details || 'returnedAssetId' in a.details) return a.details.returnedVersionId === version.id && a.details.returnedAssetId === asset.id;
          return a.same_transaction;
        });
        const verified = circuit.status === 'pending_review' && circuit.signature_sent_at && version && original && asset?.physically_present && distinctStorage && audit;
        if (!verified) add('LETTER_RETURN_EVIDENCE_UNPROVEN', 'P1', { circuits: [circuit.id], versions: versions.map((v) => v.id) }, 'Signed/review status lacks provable returned evidence (owned current version, linked physical asset, replaced original, circuit dates and return audit).');
      }
    }
    const closures = snapshot.closures.filter((c) => c.phase_id === phase.id);
    const activeClosures = closures.filter((c) => c.status !== 'cancelled');
    let closureInvalid = activeClosures.length > 1 || (phase.status === 'closed' && activeClosures.length !== 1);
    for (const closure of closures.filter((c) => c.status === 'cancelled')) {
      // A cancelled draft can remain current until replacement deposit. Once
      // replaced it is retained history, not the replacement's current evidence.
      const retained = snapshot.versions.filter((v) => v.owner_type === 'phase_closure_document' && v.owner_id === phase.id && v.file_url === closure.draft_document_url);
      if (closure.request_id !== phase.request_id || closure.signed_at || closure.signed_document_url || !retained.length || !retained.some(linked)) closureInvalid = true;
    }
    for (const closure of activeClosures) {
      const versions = current('phase_closure_document', phase.id);
      const returned = closure.status === 'signed_returned';
      const expected = returned ? closure.signed_document_url : closure.draft_document_url;
      if (closure.request_id !== phase.request_id || returned !== (phase.status === 'closed') || returned !== Boolean(closure.signed_at && closure.signed_document_url) || versions.length !== 1 || versions[0]?.file_url !== expected || !versions.every(linked) || (returned && phase.closure_document_url !== expected) || (returned && closure.draft_document_url === expected)) closureInvalid = true;
    }
    if (closureInvalid) add('CLOSURE_EVIDENCE_INCONSISTENT', 'P1', { closures: closures.map((c) => c.id), versions: current('phase_closure_document', phase.id).map((v) => v.id) }, 'Closure state, request ownership, phase closure and current linked physical evidence are inconsistent or unproven.');
    if (phase.status === 'closed') {
      const writableMeetings = meetings.filter((m) => m.status === 'scheduled' || (m.status === 'held' && (!m.cr_document_url || !m.signed_cr_document_url)));
      const writableSlots = slots.filter((s) => s.status === 'missing');
      const writableCircuits = circuits.filter((c) => c.status !== 'pending_review');
      const writableClosures = activeClosures.filter((c) => c.status !== 'signed_returned');
      if (writableMeetings.length || writableSlots.length || writableCircuits.length || writableClosures.length) add('CLOSED_M4_WRITABLE_LOOKING_ARTIFACTS', 'P2', { slots: writableSlots.map((s) => s.id), meetings: writableMeetings.map((m) => m.id), circuits: writableCircuits.map((c) => c.id), closures: writableClosures.map((c) => c.id) }, 'Closed M4 retains unfinished or attachable-looking artifacts. This is a review signal, not permission to mutate; optional reports and later M5 corrections may be legitimate.');
    }
  }
  return issues;
}

export interface InventoryClient { query(sql: string): Promise<{ rows: unknown[] }> }

/** Owns the transaction; caller must supply an idle dedicated client. Always
 * rolls back, even on success. Filesystem existence is sampled during the DB
 * snapshot; external file operations cannot participate in PostgreSQL isolation. */
export async function inspectFormalAnomalies(client: InventoryClient, fileExists: (key: string) => boolean = physicalFileExists): Promise<FormalAnomaly[]> {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const read = async <T>(sql: string) => (await client.query(sql)).rows as T[];
    const phases = await read<Phase>(`SELECT id, request_id, status, closure_document_url FROM phases WHERE phase_code = 'M4' ORDER BY id`);
    const slots = await read<Slot>(`SELECT d.id, d.phase_id, d.slot, d.status FROM formal_request_documents d JOIN phases p ON p.id = d.phase_id WHERE p.phase_code = 'M4'`);
    const meetings = await read<Meeting>(`SELECT m.id, m.phase_id, m.status, m.confirmation_status, m.cr_document_url, m.signed_cr_document_url FROM meetings m JOIN phases p ON p.id = m.phase_id WHERE p.phase_code = 'M4' AND m.meeting_type = 'formal'`);
    const circuits = await read<Circuit>(`SELECT id, request_id, status, signature_sent_at, signed_at FROM dg_circuit_documents WHERE entity_type = 'formal_request_letter'`);
    const closures = await read<Closure>(`SELECT c.* FROM phase_closure_circuits c JOIN phases p ON p.id = c.phase_id WHERE p.phase_code = 'M4'`);
    const versions = await read<Version>(`SELECT id, owner_type, owner_id, file_url, is_current, trashed_at, uploaded_at FROM document_versions WHERE owner_type IN ('dg_circuit_document', 'formal_request_document', 'phase_closure_document')`);
    const assets = await read<Asset>(`SELECT id, file_url, storage_key, linked_owner_type, linked_owner_id, orphaned_at FROM upload_assets WHERE linked_owner_type IN ('dg_circuit_document', 'formal_request_document', 'phase_closure_document') OR file_url IN (SELECT file_url FROM document_versions WHERE owner_type IN ('dg_circuit_document', 'formal_request_document', 'phase_closure_document')) OR id IN (SELECT substring(file_url from '^/api/files/([0-9]+)$')::integer FROM document_versions WHERE owner_type IN ('dg_circuit_document', 'formal_request_document', 'phase_closure_document'))`);
    const returns = await read<FormalInventorySnapshot['returns'][number]>(`SELECT a.entity_id, a.request_id, v.id AS version_id, a.created_at = v.uploaded_at AS same_transaction, a.details FROM audit_logs a JOIN document_versions v ON v.owner_type = 'dg_circuit_document' AND v.owner_id = a.entity_id AND v.is_current AND v.trashed_at IS NULL WHERE a.action = 'COURRIER_SIGNED_RETURNED' AND a.module = 'M4' AND a.details->>'entityType' = 'formal_request_letter'`);
    const authorities = await read<NonNullable<FormalInventorySnapshot['authorities']>[number]>(`SELECT DISTINCT ON (a.entity_id) a.id, a.entity_id, a.request_id, a.details FROM audit_logs a JOIN phases p ON p.id = a.entity_id WHERE a.action = 'FORMAL_MEETING_AUTHORITY_SELECTED' AND a.module = 'M4' AND p.phase_code = 'M4' ORDER BY a.entity_id, a.id DESC`);
    return classifyFormalAnomalies({ phases, slots, meetings, circuits, closures, versions, assets: assets.map((a) => ({ ...a, physically_present: fileExists(a.storage_key) })), returns, authorities });
  } finally {
    await client.query('ROLLBACK');
  }
}

function physicalFileExists(storageKey: string): boolean {
  const target = path.resolve(UPLOADS_ROOT, storageKey);
  const relative = path.relative(UPLOADS_ROOT, target);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return false;
  try { return fs.statSync(target).isFile(); } catch { return false; }
}
