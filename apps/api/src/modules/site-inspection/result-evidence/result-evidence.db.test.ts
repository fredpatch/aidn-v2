import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import {
  createInspectionFnc,
  recordClosureMeetingPreparedCr,
  recordClosureMeetingSignedReturn,
  recordInspectionFncDocument,
  recordSupervisionReport,
  updateInspectionFnc,
} from './result-evidence.service.js';
import * as siteInspectionService from '../site-inspection.service.js';
import { toApplicantSiteInspectionBundle } from '../applicant-view.js';

describe('D2 atomic result-evidence commands', { skip: !process.env.DATABASE_URL }, () => {
  let pool: pg.Pool;
  let dbModule: typeof import('../../../shared/db/index.js');
  let uploadsRoot: string;
  const tag = `D2C${process.pid}`;
  const physicalFiles: string[] = [];
  let sequence = 0;
  const one = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows[0];

  before(async () => {
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    dbModule = await import('../../../shared/db/index.js');
    uploadsRoot = (await import('../../../shared/uploads-root.js')).UPLOADS_ROOT;
  });

  after(async () => {
    const relocated = pool ? await pool.query('SELECT storage_key FROM upload_assets WHERE original_name LIKE $1', [`${tag}-%`]) : { rows: [] };
    for (const row of relocated.rows) await fs.unlink(path.join(uploadsRoot, row.storage_key)).catch(() => undefined);
    for (const file of physicalFiles) await fs.unlink(file).catch(() => undefined);
    await fs.rm(path.join(uploadsRoot, 'tests', tag), { recursive: true, force: true });
    await pool?.end();
    await dbModule?.db.$client.end();
  });

  async function user(active = true) {
    const key = `${tag}${++sequence}`;
    return (await one("INSERT INTO users(employee_code,full_name,email,active) VALUES($1,'D2 command',$2,$3) RETURNING id", [key, `${key}@test.local`, active])).id as number;
  }

  async function fixture(options: { held?: boolean; package?: boolean } = {}) {
    const actor = await user();
    const secondMember = await user();
    const primary = await user();
    const foreign = await user();
    const key = `${tag}R${++sequence}`;
    const organisation = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'TEST') RETURNING id", [key])).id;
    const applicant = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'Owner',$2,'x') RETURNING id", [organisation, `${key}@test.local`])).id;
    const request = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [key, applicant, organisation])).id;
    const phase = (await one("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M6','open') RETURNING id", [request])).id;
    const team = (await one("INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES($1,'D2',$2,now()) RETURNING id", [request, actor])).id;
    await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2),($1,$3)', [team, actor, secondMember]);
    const held = options.held ?? true;
    const visit = (await one("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,location,status,confirmation_status) VALUES($1,'site_visit',$2,'2026-11-25T08:00:00','Hangar',$3,'not_required') RETURNING id", [phase, primary, held ? 'held' : 'scheduled'])).id;
    const planDocument = (await one("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by,is_current) VALUES('inspection_audit_plan',0,$1,'application/pdf',$2,true) RETURNING id", [`plan-${key}`, actor])).id;
    const plan = (await one("INSERT INTO inspection_audit_plans(phase_id,version_number,document_version_id,planned_start_at,location,scope,assigned_inspector_id,uploaded_by,applicant_status,responded_by_applicant_id,responded_at,site_visit_id) VALUES($1,1,$2,'2026-11-25T08:00:00','Hangar','D2',$3,$4,'confirmed',$5,now(),$6) RETURNING id", [phase, planDocument, primary, actor, applicant, visit])).id;
    await pool.query('UPDATE document_versions SET owner_id=$1 WHERE id=$2', [plan, planDocument]);
    const resultPackage = options.package === false ? null : (await one('INSERT INTO inspection_result_packages(phase_id,audit_plan_id,site_visit_id,performed_at,created_by_user_id) VALUES($1,$2,$3,now(),$4) RETURNING id', [phase, plan, visit, actor])).id;
    return { actor, secondMember, primary, foreign, request, phase, team, visit, plan, resultPackage };
  }

  async function upload(actor: number, label: string) {
    const bytes = `%PDF-1.4\n${label}\n%%EOF`;
    const storageKey = `tests/${tag}/${++sequence}-${label}.pdf`;
    const fullPath = path.join(uploadsRoot, storageKey);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, bytes);
    physicalFiles.push(fullPath);
    const asset = (await one("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_from_app) VALUES($1,$2,$3,'application/pdf',$4,$5,'admin') RETURNING id", [`pending-${tag}-${sequence}`, storageKey, `${tag}-${label}.pdf`, Buffer.byteLength(bytes), actor])).id;
    await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [`/api/files/${asset}`, asset]);
    return asset as number;
  }

  it('records supervision and independent FNC evidence with exactly one revision per mutation', async () => {
    const data = await fixture();
    const supervisionA = await upload(data.actor, 'supervision-a');
    const supervisionB = await upload(data.actor, 'supervision-b');
    const pdfA = await upload(data.actor, 'fnc-a');
    const pdfB = await upload(data.secondMember, 'fnc-b');
    const pdfOpen = await upload(data.actor, 'fnc-open');
    const pdfA2 = await upload(data.actor, 'fnc-a-v2');

    const supervision = await recordSupervisionReport(data.phase, { userId: data.actor }, {
      uploadAssetId: supervisionA, expectedRevision: 0, expectedDocumentVersionId: null,
    });
    assert.equal(supervision.resultEvidence.revision, 1);
    assert.equal(supervision.resultEvidence.evidenceStage, 'result_evidence_ready_for_closure_cr');
    const supervisionRetry = await recordSupervisionReport(data.phase, { userId: data.actor }, {
      uploadAssetId: supervisionA, expectedRevision: 0, expectedDocumentVersionId: null,
    });
    assert.equal(supervisionRetry.resultEvidence.revision, 1);

    const keyA = crypto.randomUUID();
    const createdA = await createInspectionFnc(data.phase, { userId: data.actor }, {
      clientCreationId: keyA, businessReference: ' A-01 ', description: ' Écart A ', uploadAssetId: pdfA, expectedRevision: 1,
    });
    assert.equal(createdA.resultEvidence.revision, 2);
    const fncA = createdA.resultEvidence.fncs[0];
    assert.equal(fncA.businessReference, 'A-01');
    assert.equal(fncA.hasDocument, true);

    const keyB = crypto.randomUUID();
    const createdB = await createInspectionFnc(data.phase, { userId: data.secondMember }, {
      clientCreationId: keyB, description: 'Écart B', uploadAssetId: pdfB, expectedRevision: 2,
    });
    assert.equal(createdB.resultEvidence.revision, 3);
    const fncB = createdB.resultEvidence.fncs.find(fnc => fnc.clientCreationId === keyB)!;

    const keyOpen = crypto.randomUUID();
    const incomplete = await createInspectionFnc(data.phase, { userId: data.actor }, {
      clientCreationId: keyOpen, description: 'Écart incomplet', expectedRevision: 3,
    });
    assert.equal(incomplete.resultEvidence.revision, 4);
    const openFnc = incomplete.resultEvidence.fncs.find(fnc => fnc.clientCreationId === keyOpen)!;
    assert.deepEqual(incomplete.resultEvidence.incompleteFncIds, [openFnc.id]);
    assert.equal(incomplete.resultEvidence.evidenceStage, 'result_evidence_in_progress');

    const edited = await updateInspectionFnc(openFnc.id, { userId: data.actor }, {
      businessReference: 'OPEN-1', description: 'Écart incomplet corrigé', expectedRevision: 4,
    });
    assert.equal(edited.resultEvidence.revision, 5);
    assert.equal(edited.resultEvidence.fncs.find(fnc => fnc.id === openFnc.id)?.description, 'Écart incomplet corrigé');

    const documented = await recordInspectionFncDocument(openFnc.id, { userId: data.actor }, {
      uploadAssetId: pdfOpen, expectedRevision: 5, expectedDocumentVersionId: null,
    });
    assert.equal(documented.resultEvidence.revision, 6);
    assert.deepEqual(documented.resultEvidence.incompleteFncIds, []);
    assert.equal(documented.resultEvidence.evidenceStage, 'result_evidence_ready_for_closure_cr');

    const replacedA = await recordInspectionFncDocument(fncA.id, { userId: data.actor }, {
      uploadAssetId: pdfA2, expectedRevision: 6, expectedDocumentVersionId: fncA.document!.documentVersionId,
    });
    assert.equal(replacedA.resultEvidence.revision, 7);
    assert.equal(replacedA.resultEvidence.fncs.find(fnc => fnc.id === fncA.id)?.id, fncA.id);
    assert.notEqual(replacedA.resultEvidence.fncs.find(fnc => fnc.id === fncA.id)?.document?.documentVersionId, fncA.document?.documentVersionId);

    const replacement = await recordSupervisionReport(data.phase, { userId: data.actor }, {
      uploadAssetId: supervisionB,
      expectedRevision: 7,
      expectedDocumentVersionId: replacedA.resultEvidence.supervisionReport.documentVersionId,
    });
    assert.equal(replacement.resultEvidence.revision, 8);

    const staffBundle = await siteInspectionService.getBundleForRequest(data.request, 'dn', ['dn_agent'], data.actor);
    assert.equal(staffBundle.resultEvidence?.revision, 8);
    assert.equal(staffBundle.resultEvidence?.fncCount, 3);
    assert.equal(staffBundle.resultEvidence?.evidenceStage, 'result_evidence_ready_for_closure_cr');
    const financeBundle = await siteInspectionService.getBundleForRequest(data.request, 'finance', ['s5_agent'], data.foreign);
    assert.equal(financeBundle.resultEvidence, undefined);
    const memberQueue = await siteInspectionService.getMyQueue({ userId: data.actor, roles: ['dn_agent'] });
    assert.equal(memberQueue.items.find(item => item.phaseId === data.phase)?.resultEvidence?.revision, 8);
    const ciQueue = await siteInspectionService.getMyQueue({ userId: data.primary, roles: ['r3_agent'] });
    assert.equal(ciQueue.items.some(item => item.phaseId === data.phase), false);

    const rows = await pool.query("SELECT f.id,f.document_version_id,v.owner_id,a.id asset_id,a.linked_owner_id FROM inspection_fncs f JOIN document_versions v ON v.id=f.document_version_id JOIN upload_assets a ON a.file_url=v.file_url WHERE f.id=ANY($1::int[]) ORDER BY f.id", [[fncA.id, fncB.id]]);
    assert.equal(rows.rows.length, 2);
    assert.notEqual(rows.rows[0].id, rows.rows[1].id);
    assert.notEqual(rows.rows[0].document_version_id, rows.rows[1].document_version_id);
    assert.notEqual(rows.rows[0].asset_id, rows.rows[1].asset_id);
    for (const row of rows.rows) {
      assert.equal(row.owner_id, row.id);
      assert.equal(row.linked_owner_id, row.id);
    }

    const packageRow = await one('SELECT revision,completed_at FROM inspection_result_packages WHERE id=$1', [data.resultPackage]);
    assert.deepEqual(packageRow, { revision: 8, completed_at: null });
    assert.deepEqual(await one('SELECT status,closed_at FROM phases WHERE id=$1', [data.phase]), { status: 'open', closed_at: null });
    assert.equal(Number((await one("SELECT count(*) FROM phases WHERE request_id=$1 AND phase_code='M7'", [data.request])).count), 0);
    await assert.rejects(
      siteInspectionService.submitInspectionVerdict(data.phase, data.primary, 'compliant', 'Legacy must remain forbidden'),
      /INSPECTION_LEGACY_VERDICT_NOT_ALLOWED/
    );
    const audits = await pool.query("SELECT details::text AS details FROM audit_logs WHERE request_id=$1 AND action IN ('INSPECTION_FNC_CREATED','INSPECTION_FNC_UPDATED')", [data.request]);
    assert.doesNotMatch(audits.rows.map(row => row.details).join('\n'), /Écart A|Écart B|incomplet corrigé/);
  });

  it('resolves exact FNC creation replay before advanced revision and rejects divergent key reuse', async () => {
    const data = await fixture();
    const pdf = await upload(data.actor, 'replay');
    const otherPdf = await upload(data.actor, 'replay-other');
    const key = crypto.randomUUID();
    const command = { clientCreationId: key, businessReference: 'R-1', description: 'Replay exact', uploadAssetId: pdf, expectedRevision: 0 };
    const first = await createInspectionFnc(data.phase, { userId: data.actor }, command);
    const other = await createInspectionFnc(data.phase, { userId: data.actor }, { clientCreationId: crypto.randomUUID(), description: 'Other', expectedRevision: 1 });
    assert.equal(other.resultEvidence.revision, 2);
    const replay = await createInspectionFnc(data.phase, { userId: data.actor }, command);
    assert.equal(replay.resultEvidence.revision, 2);
    assert.equal(replay.resultEvidence.fncs.find(fnc => fnc.clientCreationId === key)?.id, first.resultEvidence.fncs[0].id);
    await assert.rejects(createInspectionFnc(data.phase, { userId: data.actor }, { ...command, description: 'Different' }), /RESULT_EVIDENCE_CREATION_REPLAY_CONFLICT/);
    await assert.rejects(createInspectionFnc(data.phase, { userId: data.actor }, { ...command, uploadAssetId: otherPdf }), /RESULT_EVIDENCE_CREATION_REPLAY_CONFLICT/);
    assert.equal((await one('SELECT revision FROM inspection_result_packages WHERE id=$1', [data.resultPackage])).revision, 2);
    assert.equal(Number((await one('SELECT count(*) FROM inspection_fncs WHERE result_package_id=$1', [data.resultPackage])).count), 2);
  });

  it('serializes concurrent creation-key and asset races without duplicate identity or revision', async () => {
    const data = await fixture();
    const sharedPdf = await upload(data.actor, 'concurrent-shared');
    const key = crypto.randomUUID();
    const exact = { clientCreationId: key, description: 'Concurrent exact replay', uploadAssetId: sharedPdf, expectedRevision: 0 };
    const exactResults = await Promise.all([
      createInspectionFnc(data.phase, { userId: data.actor }, exact),
      createInspectionFnc(data.phase, { userId: data.actor }, exact),
    ]);
    assert.equal(exactResults[0].resultEvidence.revision, 1);
    assert.equal(exactResults[1].resultEvidence.revision, 1);
    assert.equal(Number((await one('SELECT count(*) FROM inspection_fncs WHERE result_package_id=$1 AND client_creation_id=$2', [data.resultPackage, key])).count), 1);

    const racedAsset = await upload(data.actor, 'concurrent-asset');
    const race = await Promise.allSettled([
      createInspectionFnc(data.phase, { userId: data.actor }, { clientCreationId: crypto.randomUUID(), description: 'Asset winner', uploadAssetId: racedAsset, expectedRevision: 1 }),
      createInspectionFnc(data.phase, { userId: data.actor }, { clientCreationId: crypto.randomUUID(), description: 'Asset loser', uploadAssetId: racedAsset, expectedRevision: 1 }),
    ]);
    assert.equal(race.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(race.filter(result => result.status === 'rejected').length, 1);
    assert.equal((await one('SELECT revision FROM inspection_result_packages WHERE id=$1', [data.resultPackage])).revision, 2);
    assert.equal(Number((await one("SELECT count(*) FROM inspection_fncs f JOIN document_versions v ON v.id=f.document_version_id JOIN upload_assets a ON a.file_url=v.file_url WHERE f.result_package_id=$1 AND a.id=$2", [data.resultPackage, racedAsset])).count), 1);
  });

  it('rejects stale, unauthorized, incomplete-context and consumed-asset commands without revision changes', async () => {
    const data = await fixture();
    const asset = await upload(data.actor, 'guard');
    const first = await recordSupervisionReport(data.phase, { userId: data.actor }, { uploadAssetId: asset, expectedRevision: 0, expectedDocumentVersionId: null });
    const other = await upload(data.actor, 'stale');
    await assert.rejects(recordSupervisionReport(data.phase, { userId: data.actor }, { uploadAssetId: other, expectedRevision: 0, expectedDocumentVersionId: first.resultEvidence.supervisionReport.documentVersionId }), /RESULT_EVIDENCE_STALE/);
    await assert.rejects(createInspectionFnc(data.phase, { userId: data.actor }, { clientCreationId: crypto.randomUUID(), description: 'Consumed', uploadAssetId: asset, expectedRevision: 1 }), /UPLOAD_ASSET_ALREADY_LINKED/);
    const foreignAsset = await upload(data.foreign, 'foreign');
    await assert.rejects(createInspectionFnc(data.phase, { userId: data.foreign }, { clientCreationId: crypto.randomUUID(), description: 'Foreign', uploadAssetId: foreignAsset, expectedRevision: 1 }), /INSPECTION_TEAM_MEMBERSHIP_REQUIRED/);
    await pool.query('UPDATE users SET active=false WHERE id=$1', [data.actor]);
    await assert.rejects(createInspectionFnc(data.phase, { userId: data.actor }, { clientCreationId: crypto.randomUUID(), description: 'Inactive', expectedRevision: 1 }), /INSPECTION_TEAM_MEMBERSHIP_REQUIRED/);
    assert.equal((await one('SELECT revision FROM inspection_result_packages WHERE id=$1', [data.resultPackage])).revision, 1);

    const notHeld = await fixture({ held: false });
    const notHeldAsset = await upload(notHeld.actor, 'not-held');
    await assert.rejects(recordSupervisionReport(notHeld.phase, { userId: notHeld.actor }, { uploadAssetId: notHeldAsset, expectedRevision: 0, expectedDocumentVersionId: null }), /RESULT_EVIDENCE_VISIT_NOT_HELD/);
    const noPackage = await fixture({ package: false });
    const noPackageAsset = await upload(noPackage.actor, 'no-package');
    await assert.rejects(recordSupervisionReport(noPackage.phase, { userId: noPackage.actor }, { uploadAssetId: noPackageAsset, expectedRevision: 0, expectedDocumentVersionId: null }), /RESULT_EVIDENCE_PACKAGE_REQUIRED/);
  });

  it('repairs invalid current supervision and FNC evidence using its pinned hidden version', async () => {
    const data = await fixture();
    const firstAsset = await upload(data.actor, 'repair-missing');
    let result = await recordSupervisionReport(data.phase, { userId: data.actor }, { uploadAssetId: firstAsset, expectedRevision: 0, expectedDocumentVersionId: null });
    const firstVersion = result.resultEvidence.supervisionReport.documentVersionId!;
    const firstStorage = (await one('SELECT storage_key FROM upload_assets WHERE id=$1', [firstAsset])).storage_key;
    await fs.unlink(path.join(uploadsRoot, firstStorage));
    let bundle = await siteInspectionService.getBundleForRequest(data.request, 'dn', ['dn_agent'], data.actor);
    assert.equal(bundle.resultEvidence?.supervisionReport.present, false);
    assert.equal(bundle.resultEvidence?.supervisionReport.documentVersionId, firstVersion);

    for (const invalidity of ['orphaned', 'non-pdf', 'owner-mismatch'] as const) {
      const replacementAsset = await upload(data.actor, `repair-${invalidity}`);
      result = await recordSupervisionReport(data.phase, { userId: data.actor }, {
        uploadAssetId: replacementAsset,
        expectedRevision: result.resultEvidence.revision,
        expectedDocumentVersionId: result.resultEvidence.supervisionReport.documentVersionId,
      });
      const currentVersion = result.resultEvidence.supervisionReport.documentVersionId!;
      const currentAsset = result.resultEvidence.supervisionReport.document!.assetId;
      if (invalidity === 'orphaned') await pool.query('UPDATE upload_assets SET orphaned_at=now() WHERE id=$1', [currentAsset]);
      if (invalidity === 'non-pdf') await pool.query("UPDATE document_versions SET mime_type='text/plain' WHERE id=$1", [currentVersion]);
      if (invalidity === 'owner-mismatch') await pool.query('UPDATE upload_assets SET linked_owner_id=$1 WHERE id=$2', [data.resultPackage + 9999, currentAsset]);
      bundle = await siteInspectionService.getBundleForRequest(data.request, 'dn', ['dn_agent'], data.actor);
      assert.equal(bundle.resultEvidence?.supervisionReport.present, false, invalidity);
      assert.equal(bundle.resultEvidence?.supervisionReport.documentVersionId, currentVersion, invalidity);
    }
    const finalSupervision = await upload(data.actor, 'repair-final');
    result = await recordSupervisionReport(data.phase, { userId: data.actor }, {
      uploadAssetId: finalSupervision,
      expectedRevision: result.resultEvidence.revision,
      expectedDocumentVersionId: result.resultEvidence.supervisionReport.documentVersionId,
    });
    assert.equal(result.resultEvidence.supervisionReport.present, true);

    const fncAsset = await upload(data.actor, 'repair-fnc-orphan');
    result = await createInspectionFnc(data.phase, { userId: data.actor }, { clientCreationId: crypto.randomUUID(), description: 'FNC repair', uploadAssetId: fncAsset, expectedRevision: result.resultEvidence.revision });
    const fnc = result.resultEvidence.fncs[0];
    await pool.query('UPDATE upload_assets SET orphaned_at=now() WHERE id=$1', [fnc.document!.assetId]);
    bundle = await siteInspectionService.getBundleForRequest(data.request, 'dn', ['dn_agent'], data.actor);
    const hidden = bundle.resultEvidence!.fncs.find(row => row.id === fnc.id)!;
    assert.equal(hidden.hasDocument, false);
    assert.equal(hidden.document, null);
    assert.equal(hidden.documentVersionId, fnc.documentVersionId);
    const repairedFncAsset = await upload(data.actor, 'repair-fnc-final');
    result = await recordInspectionFncDocument(fnc.id, { userId: data.actor }, { uploadAssetId: repairedFncAsset, expectedRevision: bundle.resultEvidence!.revision, expectedDocumentVersionId: hidden.documentVersionId });
    assert.equal(result.resultEvidence.fncs.find(row => row.id === fnc.id)?.hasDocument, true);
    assert.equal((await one('SELECT completed_at FROM inspection_result_packages WHERE id=$1', [data.resultPackage])).completed_at, null);
  });

  it('never mutates a package carrying a future completion receipt', async () => {
    const data = await fixture();
    await pool.query('UPDATE inspection_result_packages SET completed_at=now() WHERE id=$1', [data.resultPackage]);
    const asset = await upload(data.actor, 'completed');
    await assert.rejects(recordSupervisionReport(data.phase, { userId: data.actor }, { uploadAssetId: asset, expectedRevision: 0, expectedDocumentVersionId: null }), /RESULT_EVIDENCE_PACKAGE_COMPLETED/);
    assert.equal((await one('SELECT revision FROM inspection_result_packages WHERE id=$1', [data.resultPackage])).revision, 0);
  });

  it('completes and freezes a zero-FNC package when the signed closure CR is the last evidence', async () => {
    const data = await fixture();
    const supervisionAsset = await upload(data.actor, 'd3-zero-supervision');
    const preparedAsset = await upload(data.secondMember, 'd3-zero-prepared');
    const signedAsset = await upload(data.secondMember, 'd3-zero-signed');

    const supervision = await recordSupervisionReport(data.phase, { userId: data.actor }, {
      uploadAssetId: supervisionAsset, expectedRevision: 0, expectedDocumentVersionId: null,
    });
    const prepared = await recordClosureMeetingPreparedCr(data.phase, { userId: data.secondMember }, {
      uploadAssetId: preparedAsset, expectedRevision: 1, expectedDocumentVersionId: null,
    });
    assert.equal(prepared.resultEvidence.revision, 2);
    assert.equal(prepared.resultEvidence.completedAt, null);
    assert.equal(prepared.resultEvidence.closureMeetingReport.prepared.present, true);

    const signed = await recordClosureMeetingSignedReturn(data.phase, { userId: data.secondMember }, {
      uploadAssetId: signedAsset,
      expectedRevision: 2,
      expectedPreparedDocumentVersionId: prepared.resultEvidence.closureMeetingReport.prepared.documentVersionId,
    });
    assert.equal(signed.resultEvidence.revision, 3);
    assert.ok(signed.resultEvidence.completedAt);
    assert.equal(signed.resultEvidence.completeness.complete, true);
    assert.equal(signed.resultEvidence.fncCount, 0);
    assert.equal(signed.resultEvidence.closureMeetingReport.final?.assetId, signedAsset);

    const retry = await recordClosureMeetingSignedReturn(data.phase, { userId: data.secondMember }, {
      uploadAssetId: signedAsset,
      expectedRevision: 2,
      expectedPreparedDocumentVersionId: prepared.resultEvidence.closureMeetingReport.prepared.documentVersionId,
    });
    assert.equal(retry.resultEvidence.revision, 3);
    assert.equal(retry.resultEvidence.completedAt?.getTime(), signed.resultEvidence.completedAt?.getTime());
    assert.equal(Number((await one("SELECT count(*) FROM audit_logs WHERE request_id=$1 AND action='INSPECTION_RESULT_PACKAGE_COMPLETED'", [data.request])).count), 1);
    assert.deepEqual(await one('SELECT status,closed_at FROM phases WHERE id=$1', [data.phase]), { status: 'open', closed_at: null });
    assert.equal(Number((await one("SELECT count(*) FROM phases WHERE request_id=$1 AND phase_code='M7'", [data.request])).count), 0);

    const applicantBundle = toApplicantSiteInspectionBundle(
      await siteInspectionService.getBundleForRequest(data.request, 'applicant')
    );
    assert.equal(applicantBundle.closureMeetingCrToSign, null);
    assert.ok(applicantBundle.resultDossier);
    assert.equal(applicantBundle.resultDossier?.fncs.length, 0);
    assert.equal(applicantBundle.resultDossier?.closureMeetingReport.fileUrl, signed.resultEvidence.closureMeetingReport.final?.fileUrl);

    await assert.rejects(createInspectionFnc(data.phase, { userId: data.actor }, {
      clientCreationId: crypto.randomUUID(), description: 'Frozen', expectedRevision: 3,
    }), /RESULT_EVIDENCE_PACKAGE_COMPLETED/);
    assert.equal((await one('SELECT revision FROM inspection_result_packages WHERE id=$1', [data.resultPackage])).revision, 3);
    assert.equal(supervision.resultEvidence.completedAt, null);

    const signedStorage = (await one('SELECT storage_key FROM upload_assets WHERE id=$1', [signedAsset])).storage_key;
    await fs.unlink(path.join(uploadsRoot, signedStorage));
    const broken = await siteInspectionService.getBundleForRequest(data.request, 'dn', ['dn_agent'], data.actor);
    assert.ok(broken.resultEvidence?.completedAt);
    assert.equal(broken.resultEvidence?.completeness.complete, false);
    assert.ok(broken.resultEvidence?.completeness.blockers.includes('closure_signed_cr_missing'));
    assert.ok(Object.values(broken.resultEvidence!.capabilities).every(value => value === false));
    assert.equal((await one('SELECT revision FROM inspection_result_packages WHERE id=$1', [data.resultPackage])).revision, 3);
  });

  it('keeps an exact FNC blocker until its own PDF atomically triggers completion', async () => {
    const data = await fixture();
    const supervisionAsset = await upload(data.actor, 'd3-block-supervision');
    const preparedAsset = await upload(data.actor, 'd3-block-prepared');
    const signedAsset = await upload(data.actor, 'd3-block-signed');
    const fncPdf = await upload(data.secondMember, 'd3-block-fnc');

    let result = await recordSupervisionReport(data.phase, { userId: data.actor }, {
      uploadAssetId: supervisionAsset, expectedRevision: 0, expectedDocumentVersionId: null,
    });
    result = await createInspectionFnc(data.phase, { userId: data.actor }, {
      clientCreationId: crypto.randomUUID(), description: 'FNC B sans PDF', expectedRevision: 1,
    });
    const fnc = result.resultEvidence.fncs[0];
    result = await recordClosureMeetingPreparedCr(data.phase, { userId: data.actor }, {
      uploadAssetId: preparedAsset, expectedRevision: 2, expectedDocumentVersionId: null,
    });
    result = await recordClosureMeetingSignedReturn(data.phase, { userId: data.actor }, {
      uploadAssetId: signedAsset, expectedRevision: 3,
      expectedPreparedDocumentVersionId: result.resultEvidence.closureMeetingReport.prepared.documentVersionId,
    });
    assert.equal(result.resultEvidence.completedAt, null);
    assert.deepEqual(result.resultEvidence.completeness.incompleteFncIds, [fnc.id]);
    assert.ok(result.resultEvidence.completeness.blockers.includes(`fnc_document_missing:${fnc.id}`));

    result = await recordInspectionFncDocument(fnc.id, { userId: data.secondMember }, {
      uploadAssetId: fncPdf, expectedRevision: 4, expectedDocumentVersionId: null,
    });
    assert.ok(result.resultEvidence.completedAt);
    assert.equal(result.resultEvidence.revision, 5);
    assert.deepEqual(result.resultEvidence.completeness.blockers, []);
    assert.equal(Number((await one("SELECT count(*) FROM audit_logs WHERE request_id=$1 AND action='INSPECTION_RESULT_PACKAGE_COMPLETED'", [data.request])).count), 1);
  });

  it('pins prepared replacement and signed return, supports exact replay, and rejects stale or unauthorized mutations', async () => {
    const data = await fixture();
    const preparedA = await upload(data.actor, 'd3-prepared-a');
    const preparedB = await upload(data.secondMember, 'd3-prepared-b');
    const staleSigned = await upload(data.actor, 'd3-signed-stale');
    const signed = await upload(data.secondMember, 'd3-signed');
    const differentSigned = await upload(data.actor, 'd3-signed-different');

    const first = await recordClosureMeetingPreparedCr(data.phase, { userId: data.actor }, {
      uploadAssetId: preparedA, expectedRevision: 0, expectedDocumentVersionId: null,
    });
    const firstVersion = first.resultEvidence.closureMeetingReport.prepared.documentVersionId;
    const signatureView = toApplicantSiteInspectionBundle(
      await siteInspectionService.getBundleForRequest(data.request, 'applicant')
    );
    assert.equal(signatureView.closureMeetingCrToSign?.fileUrl, first.resultEvidence.closureMeetingReport.prepared.document?.fileUrl);
    assert.equal(signatureView.resultDossier, null);
    const firstReplay = await recordClosureMeetingPreparedCr(data.phase, { userId: data.actor }, {
      uploadAssetId: preparedA, expectedRevision: 0, expectedDocumentVersionId: null,
    });
    assert.equal(firstReplay.resultEvidence.revision, 1);

    await assert.rejects(recordClosureMeetingPreparedCr(data.phase, { userId: data.secondMember }, {
      uploadAssetId: preparedB, expectedRevision: 0, expectedDocumentVersionId: firstVersion,
    }), /RESULT_EVIDENCE_STALE/);
    const replacement = await recordClosureMeetingPreparedCr(data.phase, { userId: data.secondMember }, {
      uploadAssetId: preparedB, expectedRevision: 1, expectedDocumentVersionId: firstVersion,
    });
    const replacementVersion = replacement.resultEvidence.closureMeetingReport.prepared.documentVersionId;
    assert.equal(replacement.resultEvidence.revision, 2);
    assert.notEqual(replacementVersion, firstVersion);

    await assert.rejects(recordClosureMeetingSignedReturn(data.phase, { userId: data.actor }, {
      uploadAssetId: staleSigned, expectedRevision: 2, expectedPreparedDocumentVersionId: firstVersion!,
    }), /RESULT_EVIDENCE_DOCUMENT_STALE/);
    await assert.rejects(recordClosureMeetingSignedReturn(data.phase, { userId: data.secondMember }, {
      uploadAssetId: preparedB, expectedRevision: 2, expectedPreparedDocumentVersionId: replacementVersion!,
    }), /RESULT_EVIDENCE_CLOSURE_CR_DISTINCT_REQUIRED|UPLOAD_ASSET_ALREADY_LINKED/);
    const finalized = await recordClosureMeetingSignedReturn(data.phase, { userId: data.secondMember }, {
      uploadAssetId: signed, expectedRevision: 2, expectedPreparedDocumentVersionId: replacementVersion!,
    });
    assert.equal(finalized.resultEvidence.revision, 3);
    assert.equal(finalized.resultEvidence.completedAt, null);
    const signedReplay = await recordClosureMeetingSignedReturn(data.phase, { userId: data.secondMember }, {
      uploadAssetId: signed, expectedRevision: 2, expectedPreparedDocumentVersionId: replacementVersion!,
    });
    assert.equal(signedReplay.resultEvidence.revision, 3);
    await assert.rejects(recordClosureMeetingSignedReturn(data.phase, { userId: data.actor }, {
      uploadAssetId: differentSigned, expectedRevision: 3, expectedPreparedDocumentVersionId: replacementVersion!,
    }), /RESULT_EVIDENCE_CLOSURE_CR_FINAL/);
    await assert.rejects(recordClosureMeetingPreparedCr(data.phase, { userId: data.actor }, {
      uploadAssetId: differentSigned, expectedRevision: 3, expectedDocumentVersionId: replacementVersion,
    }), /RESULT_EVIDENCE_CLOSURE_CR_FROZEN/);

    for (const label of ['dn-nonmember', 'ci-nonmember', 'su-nonmember']) {
      const nonmember = await user();
      const asset = await upload(nonmember, label);
      await assert.rejects(recordClosureMeetingPreparedCr(data.phase, { userId: nonmember }, {
        uploadAssetId: asset, expectedRevision: 3, expectedDocumentVersionId: replacementVersion,
      }), /INSPECTION_TEAM_MEMBERSHIP_REQUIRED/);
    }
    assert.equal((await one('SELECT revision FROM inspection_result_packages WHERE id=$1', [data.resultPackage])).revision, 3);
    assert.equal(Number((await one("SELECT count(*) FROM audit_logs WHERE request_id=$1 AND action='INSPECTION_CLOSURE_CR_TRANSMITTED'", [data.request])).count), 2);
    assert.equal(Number((await one("SELECT count(*) FROM audit_logs WHERE request_id=$1 AND action='INSPECTION_CLOSURE_CR_SIGNED_RETURN_RECORDED'", [data.request])).count), 1);
    assert.equal(Number((await one("SELECT count(*) FROM audit_logs WHERE request_id=$1 AND action='INSPECTION_CLOSURE_CR_FINALIZED'", [data.request])).count), 1);
  });

  it('completes a two-FNC package when supervision is last and freezes every business mutation', async () => {
    const data = await fixture();
    const fncAAsset = await upload(data.actor, 'd3-multi-fnc-a');
    const fncBAsset = await upload(data.secondMember, 'd3-multi-fnc-b');
    const preparedAsset = await upload(data.actor, 'd3-multi-prepared');
    const signedAsset = await upload(data.actor, 'd3-multi-signed');
    const supervisionAsset = await upload(data.secondMember, 'd3-multi-supervision-last');

    let result = await createInspectionFnc(data.phase, { userId: data.actor }, {
      clientCreationId: crypto.randomUUID(), businessReference: 'FNC-A', description: 'Écart A', uploadAssetId: fncAAsset, expectedRevision: 0,
    });
    result = await createInspectionFnc(data.phase, { userId: data.secondMember }, {
      clientCreationId: crypto.randomUUID(), businessReference: 'FNC-B', description: 'Écart B', uploadAssetId: fncBAsset, expectedRevision: 1,
    });
    const fncs = result.resultEvidence.fncs;
    assert.equal(fncs.length, 2);
    assert.notEqual(fncs[0].documentVersionId, fncs[1].documentVersionId);
    assert.notEqual(fncs[0].document?.assetId, fncs[1].document?.assetId);
    result = await recordClosureMeetingPreparedCr(data.phase, { userId: data.actor }, {
      uploadAssetId: preparedAsset, expectedRevision: 2, expectedDocumentVersionId: null,
    });
    result = await recordClosureMeetingSignedReturn(data.phase, { userId: data.actor }, {
      uploadAssetId: signedAsset, expectedRevision: 3,
      expectedPreparedDocumentVersionId: result.resultEvidence.closureMeetingReport.prepared.documentVersionId!,
    });
    assert.equal(result.resultEvidence.completedAt, null);
    assert.ok(result.resultEvidence.completeness.blockers.includes('supervision_report_missing'));

    result = await recordSupervisionReport(data.phase, { userId: data.secondMember }, {
      uploadAssetId: supervisionAsset, expectedRevision: 4, expectedDocumentVersionId: null,
    });
    assert.equal(result.resultEvidence.revision, 5);
    assert.ok(result.resultEvidence.completedAt);
    assert.equal(result.resultEvidence.completeness.complete, true);
    const receipt = (await one('SELECT completed_at FROM inspection_result_packages WHERE id=$1', [data.resultPackage])).completed_at;
    const frozenRevision = result.resultEvidence.revision;
    const frozenFncDocument = await upload(data.actor, 'd3-frozen-fnc-document');
    const frozenPrepared = await upload(data.actor, 'd3-frozen-prepared');

    const attempts = [
      () => createInspectionFnc(data.phase, { userId: data.actor }, { clientCreationId: crypto.randomUUID(), description: 'Frozen', expectedRevision: frozenRevision }),
      () => updateInspectionFnc(fncs[0].id, { userId: data.actor }, { description: 'Frozen edit', expectedRevision: frozenRevision }),
      () => recordInspectionFncDocument(fncs[0].id, { userId: data.actor }, { uploadAssetId: frozenFncDocument, expectedRevision: frozenRevision, expectedDocumentVersionId: fncs[0].documentVersionId }),
      () => recordClosureMeetingPreparedCr(data.phase, { userId: data.actor }, { uploadAssetId: frozenPrepared, expectedRevision: frozenRevision, expectedDocumentVersionId: result.resultEvidence.closureMeetingReport.prepared.documentVersionId }),
    ];
    for (const attempt of attempts) await assert.rejects(attempt(), /RESULT_EVIDENCE_PACKAGE_COMPLETED/);
    const row = await one('SELECT revision,completed_at FROM inspection_result_packages WHERE id=$1', [data.resultPackage]);
    assert.equal(row.revision, frozenRevision);
    assert.equal(new Date(row.completed_at).getTime(), new Date(receipt).getTime());
    assert.equal(Number((await one("SELECT count(*) FROM audit_logs WHERE request_id=$1 AND action='INSPECTION_RESULT_PACKAGE_COMPLETED'", [data.request])).count), 1);
  });

  it('serializes prepared replacement against signed return without retargeting either command', async () => {
    const data = await fixture();
    const preparedA = await upload(data.actor, 'd3-race-prepared-a');
    const preparedB = await upload(data.secondMember, 'd3-race-prepared-b');
    const signed = await upload(data.actor, 'd3-race-signed');
    const first = await recordClosureMeetingPreparedCr(data.phase, { userId: data.actor }, {
      uploadAssetId: preparedA, expectedRevision: 0, expectedDocumentVersionId: null,
    });
    const versionA = first.resultEvidence.closureMeetingReport.prepared.documentVersionId!;
    const race = await Promise.allSettled([
      recordClosureMeetingPreparedCr(data.phase, { userId: data.secondMember }, {
        uploadAssetId: preparedB, expectedRevision: 1, expectedDocumentVersionId: versionA,
      }),
      recordClosureMeetingSignedReturn(data.phase, { userId: data.actor }, {
        uploadAssetId: signed, expectedRevision: 1, expectedPreparedDocumentVersionId: versionA,
      }),
    ]);
    assert.equal(race.filter(item => item.status === 'fulfilled').length, 1);
    assert.equal(race.filter(item => item.status === 'rejected').length, 1);
    assert.equal((await one('SELECT revision FROM inspection_result_packages WHERE id=$1', [data.resultPackage])).revision, 2);
  });

  it('serializes FNC documentation against signed return and writes one completion receipt', async () => {
    const data = await fixture();
    const supervision = await upload(data.actor, 'd3-last-race-supervision');
    const prepared = await upload(data.actor, 'd3-last-race-prepared');
    const signed = await upload(data.actor, 'd3-last-race-signed');
    const fncPdf = await upload(data.secondMember, 'd3-last-race-fnc');
    let result = await recordSupervisionReport(data.phase, { userId: data.actor }, {
      uploadAssetId: supervision, expectedRevision: 0, expectedDocumentVersionId: null,
    });
    result = await createInspectionFnc(data.phase, { userId: data.actor }, {
      clientCreationId: crypto.randomUUID(), description: 'Last race', expectedRevision: 1,
    });
    const fnc = result.resultEvidence.fncs[0];
    result = await recordClosureMeetingPreparedCr(data.phase, { userId: data.actor }, {
      uploadAssetId: prepared, expectedRevision: 2, expectedDocumentVersionId: null,
    });
    const preparedVersion = result.resultEvidence.closureMeetingReport.prepared.documentVersionId!;

    const race = await Promise.allSettled([
      recordInspectionFncDocument(fnc.id, { userId: data.secondMember }, {
        uploadAssetId: fncPdf, expectedRevision: 3, expectedDocumentVersionId: null,
      }),
      recordClosureMeetingSignedReturn(data.phase, { userId: data.actor }, {
        uploadAssetId: signed, expectedRevision: 3, expectedPreparedDocumentVersionId: preparedVersion,
      }),
    ]);
    assert.equal(race.filter(item => item.status === 'fulfilled').length, 1);
    assert.equal(race.filter(item => item.status === 'rejected').length, 1);
    const winner = race.find(item => item.status === 'fulfilled')!;
    const revision4 = winner.status === 'fulfilled' ? winner.value.resultEvidence : null;
    assert.equal(revision4?.revision, 4);

    if (revision4?.fncs[0].hasDocument) {
      result = await recordClosureMeetingSignedReturn(data.phase, { userId: data.actor }, {
        uploadAssetId: signed, expectedRevision: 4, expectedPreparedDocumentVersionId: preparedVersion,
      });
    } else {
      result = await recordInspectionFncDocument(fnc.id, { userId: data.secondMember }, {
        uploadAssetId: fncPdf, expectedRevision: 4, expectedDocumentVersionId: null,
      });
    }
    assert.equal(result.resultEvidence.revision, 5);
    assert.ok(result.resultEvidence.completedAt);
    assert.equal(result.resultEvidence.completeness.complete, true);
    assert.equal(Number((await one("SELECT count(*) FROM audit_logs WHERE request_id=$1 AND action='INSPECTION_RESULT_PACKAGE_COMPLETED'", [data.request])).count), 1);
  });
});
