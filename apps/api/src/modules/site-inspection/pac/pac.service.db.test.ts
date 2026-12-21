import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { createInspectionFnc, recordApplicantClosureMeetingSignedReturn, recordClosureMeetingPreparedCr, recordSupervisionReport } from '../result-evidence/result-evidence.service.js';
import { submitInspectionFncPac } from './pac.service.js';
import { reviewPacSubmission } from './pac.review.service.js';
import { authorizeFile, authorizeProtectedEvidenceGrant } from '../../files/files.service.js';
import { loadPacViewsByFnc } from './pac.facts.js';
import { getBundleForRequest } from '../site-inspection.service.js';

describe('applicant PAC submission transaction', { skip: !process.env.DATABASE_URL }, () => {
  let pool: pg.Pool;
  let uploadsRoot: string;
  let dbModule: typeof import('../../../shared/db/index.js');
  const tag = `E1PAC${process.pid}`;
  const files: string[] = [];
  let sequence = 0;
  const one = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows[0];

  before(async () => {
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    dbModule = await import('../../../shared/db/index.js');
    uploadsRoot = (await import('../../../shared/uploads-root.js')).UPLOADS_ROOT;
  });
  after(async () => {
    const rows = pool ? (await pool.query('SELECT storage_key FROM upload_assets WHERE original_name LIKE $1', [`${tag}-%`])).rows : [];
    for (const row of rows) await fs.unlink(path.join(uploadsRoot, row.storage_key)).catch(() => undefined);
    for (const file of files) await fs.unlink(file).catch(() => undefined);
    await fs.rm(path.join(uploadsRoot, 'tests', tag), { recursive: true, force: true });
    await pool?.end();
    await dbModule?.db.$client.end();
  });

  async function upload(actor: { user?: number; applicant?: number }, label: string) {
    const bytes = `%PDF-1.4\n${label}\n%%EOF`;
    const storageKey = `tests/${tag}/${++sequence}-${label}.pdf`;
    const full = path.join(uploadsRoot, storageKey);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, bytes); files.push(full);
    const row = await one("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_by_applicant_id,uploaded_from_app) VALUES($1,$2,$3,'application/pdf',$4,$5,$6,$7) RETURNING id", [`pending-${tag}-${sequence}`, storageKey, `${tag}-${label}.pdf`, Buffer.byteLength(bytes), actor.user ?? null, actor.applicant ?? null, actor.applicant ? 'portal' : 'admin']);
    await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [`/api/files/${row.id}`, row.id]);
    return row.id as number;
  }

  async function fixture(fncCount = 1) {
    const key = `${tag}${++sequence}`;
    const user = (await one("INSERT INTO users(employee_code,full_name,email) VALUES($1,'PAC member',$2) RETURNING id", [key, `${key}@staff.test`])).id;
    const org = (await one("INSERT INTO organisations(name,normalized_name,legal_address) VALUES($1,$1,'TEST') RETURNING id", [key])).id;
    const applicant = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'PAC owner',$2,'x') RETURNING id", [org, `${key}@app.test`])).id;
    const foreign = (await one("INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES($1,'PAC foreign',$2,'x') RETURNING id", [org, `foreign-${key}@app.test`])).id;
    const request = (await one("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES($1,$2,$3,'issuance','in_progress') RETURNING id", [key, applicant, org])).id;
    const phase = (await one("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M6','open') RETURNING id", [request])).id;
    const team = (await one("INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES($1,'PAC',$2,now()) RETURNING id", [request, user])).id;
    await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)', [team, user]);
    const visit = (await one("INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,location,status,confirmation_status) VALUES($1,'site_visit',$2,now(),'TEST','held','not_required') RETURNING id", [phase, user])).id;
    const planDocument = (await one("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by,is_current) VALUES('inspection_audit_plan',0,$1,'application/pdf',$2,true) RETURNING id", [`plan-${key}`, user])).id;
    const plan = (await one("INSERT INTO inspection_audit_plans(phase_id,version_number,document_version_id,planned_start_at,location,scope,assigned_inspector_id,uploaded_by,applicant_status,responded_by_applicant_id,responded_at,site_visit_id) VALUES($1,1,$2,now(),'TEST','PAC',$3,$3,'confirmed',$4,now(),$5) RETURNING id", [phase, planDocument, user, applicant, visit])).id;
    await pool.query('UPDATE document_versions SET owner_id=$1 WHERE id=$2', [plan, planDocument]);
    await one('INSERT INTO inspection_result_packages(phase_id,audit_plan_id,site_visit_id,performed_at,created_by_user_id) VALUES($1,$2,$3,now(),$4) RETURNING id', [phase, plan, visit, user]);
    let revision = 0;
    const supervision = await upload({ user }, 'supervision');
    revision = (await recordSupervisionReport(phase, { userId: user }, { uploadAssetId: supervision, expectedRevision: revision, expectedDocumentVersionId: null })).resultEvidence.revision;
    const fncs: number[] = [];
    for (let index = 0; index < fncCount; index++) {
      const pdf = await upload({ user }, `fnc-${index}`);
      const created = await createInspectionFnc(phase, { userId: user }, { clientCreationId: crypto.randomUUID(), businessReference: `FNC-${index + 1}`, description: `Écart ${index + 1}`, uploadAssetId: pdf, expectedRevision: revision });
      revision = created.resultEvidence.revision;
      fncs.push(created.resultEvidence.fncs.at(-1)!.id);
    }
    const prepared = await upload({ user }, 'prepared');
    const preparedResult = await recordClosureMeetingPreparedCr(phase, { userId: user }, { uploadAssetId: prepared, expectedRevision: revision, expectedDocumentVersionId: null });
    const signed = await upload({ applicant }, 'signed');
    const complete = await recordApplicantClosureMeetingSignedReturn(phase, applicant, { uploadAssetId: signed, expectedPreparedDocumentVersionId: preparedResult.resultEvidence.closureMeetingReport.prepared.documentVersionId });
    assert.ok(complete.resultCompleted);
    const pkg = await one('SELECT id, revision, completed_at FROM inspection_result_packages WHERE phase_id=$1', [phase]);
    return { user, applicant, foreign, request, phase, fncs, packageId: pkg.id as number, packageRevision: pkg.revision as number, completedAt: pkg.completed_at as Date };
  }

  async function raceBehindPhaseLock<T>(phaseId: number, actions: Array<() => Promise<T>>) {
    const blocker = await pool.connect();
    await blocker.query('BEGIN');
    await blocker.query('SELECT id FROM phases WHERE id=$1 FOR UPDATE', [phaseId]);
    const pending = actions.map(action => action());
    let barrierError: Error | null = null;
    try {
      for (let attempt = 0; attempt < 500; attempt++) {
        const waiting = await one("SELECT count(*)::int count FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock' AND query ILIKE '%from \"phases\"%' AND query ILIKE '%for update%'");
        if (waiting.count >= actions.length) break;
        if (attempt === 499) barrierError = new Error(`only ${waiting.count}/${actions.length} PAC transactions reached the phase lock barrier`);
        await new Promise<void>(resolve => setImmediate(resolve));
      }
    } finally {
      await blocker.query('COMMIT');
      blocker.release();
    }
    const settled = await Promise.allSettled(pending);
    if (barrierError) throw barrierError;
    return settled;
  }

  it('rejects a revision-requested review row without its mandatory reason', async () => {
    const data = await fixture();
    const submissionId = (await one("SELECT nextval(pg_get_serial_sequence('inspection_fnc_pac_submissions','id'))::int id")).id;
    const document = await one("INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by,is_current) VALUES('inspection_fnc_pac',$1,$2,'application/pdf',$3,true) RETURNING id", [submissionId, `constraint-${tag}-${submissionId}`, data.user]);
    await assert.rejects(pool.query("INSERT INTO inspection_fnc_pac_submissions(id,fnc_id,revision_number,client_submission_id,document_version_id,submitted_by_applicant_id,review_decision,review_reason,reviewed_by_user_id,reviewed_at) VALUES($1,$2,1,$3,$4,$5,'revision_requested',NULL,$6,now())", [submissionId, data.fncs[0], crypto.randomUUID(), document.id, data.applicant, data.user]), /inspection_fnc_pac_submissions_review_shape_chk/);
  });

  it('creates one immutable revision, replays exactly, and leaves D3/M6/M7 untouched', async () => {
    const data = await fixture(2);
    const frozen = await one('SELECT revision,completed_at FROM inspection_result_packages WHERE id=$1', [data.packageId]);
    const asset = await upload({ applicant: data.applicant }, 'pac-a-v1');
    const key = crypto.randomUUID();
    const first = await submitInspectionFncPac(data.fncs[0], data.applicant, { uploadAssetId: asset, clientSubmissionId: key, expectedCurrentSubmissionId: null });
    const replay = await submitInspectionFncPac(data.fncs[0], data.applicant, { uploadAssetId: asset, clientSubmissionId: key, expectedCurrentSubmissionId: null });
    assert.equal(first.pac.currentSubmission?.revisionNumber, 1);
    assert.equal(replay.pac.currentSubmission?.id, first.pac.currentSubmission?.id);
    assert.equal((await one('SELECT count(*) FROM inspection_fnc_pac_submissions WHERE fnc_id=$1', [data.fncs[0]])).count, '1');
    assert.equal((await one("SELECT count(*) FROM audit_logs WHERE action='INSPECTION_FNC_PAC_SUBMITTED' AND entity_id=$1", [first.pac.currentSubmission!.id])).count, '1');
    assert.equal((await one('SELECT count(*) FROM inspection_fnc_pac_submissions WHERE fnc_id=$1', [data.fncs[1]])).count, '0');
    const pkg = await one('SELECT revision,completed_at FROM inspection_result_packages WHERE id=$1', [data.packageId]);
    assert.equal(pkg.revision, data.packageRevision); assert.deepEqual(pkg.completed_at, frozen.completed_at);
    const m6 = await one('SELECT status,closed_at FROM phases WHERE id=$1', [data.phase]);
    assert.equal(m6.status, 'open'); assert.equal(m6.closed_at, null);
    assert.equal((await one("SELECT count(*) FROM phases WHERE request_id=$1 AND phase_code='M7'", [data.request])).count, '0');
    const other = await upload({ applicant: data.applicant }, 'same-key-other-file');
    await assert.rejects(submitInspectionFncPac(data.fncs[0], data.applicant, { uploadAssetId: other, clientSubmissionId: key, expectedCurrentSubmissionId: null }), /PAC_SUBMISSION_REPLAY_CONFLICT/);
    await assert.rejects(submitInspectionFncPac(data.fncs[0], data.applicant, { uploadAssetId: asset, clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: first.pac.currentSubmission!.id }), /PAC_AWAITING_REVIEW/);
  });

  it('supports seeded revision_requested resubmission while preserving v1 and rejecting stale/current states', async () => {
    const data = await fixture();
    const v1Asset = await upload({ applicant: data.applicant }, 'pac-v1');
    const v1 = await submitInspectionFncPac(data.fncs[0], data.applicant, { uploadAssetId: v1Asset, clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null });
    await pool.query("UPDATE inspection_fnc_pac_submissions SET review_decision='revision_requested',review_reason='Corriger le délai',reviewed_by_user_id=$1,reviewed_at=now() WHERE id=$2", [data.user, v1.pac.currentSubmission!.id]);
    const v2Asset = await upload({ applicant: data.applicant }, 'pac-v2');
    const v2 = await submitInspectionFncPac(data.fncs[0], data.applicant, { uploadAssetId: v2Asset, clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: v1.pac.currentSubmission!.id });
    assert.equal(v2.pac.currentSubmission?.revisionNumber, 2); assert.equal(v2.pac.submissionHistory.length, 2);
    assert.equal((await authorizeFile({ kind: 'applicant', applicantId: data.applicant }, v1Asset))?.id, v1Asset);
    assert.equal((await authorizeFile({ kind: 'applicant', applicantId: data.applicant }, v2Asset))?.id, v2Asset);
    assert.equal((await authorizeFile({ kind: 'staff', userId: data.user, roles: [] }, v1Asset))?.id, v1Asset);
    assert.equal(await authorizeFile({ kind: 'applicant', applicantId: data.foreign }, v1Asset), null);
    assert.equal(await authorizeFile({ kind: 'staff', userId: 999999, roles: ['s5_agent'] }, v1Asset), null);
    assert.equal(await authorizeFile({ kind: 'staff', userId: 999999, roles: ['r3_agent'] }, v1Asset), null);
    assert.equal((await authorizeProtectedEvidenceGrant({ kind: 'applicant', applicantId: data.applicant }, v1Asset))?.id, v1Asset);
    const v3 = await upload({ applicant: data.applicant }, 'pac-v3');
    await assert.rejects(submitInspectionFncPac(data.fncs[0], data.applicant, { uploadAssetId: v3, clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: v1.pac.currentSubmission!.id }), /PAC_SUBMISSION_STALE/);
    const v2row = await one('SELECT storage_key FROM upload_assets WHERE id=$1', [v2Asset]);
    await fs.unlink(path.join(uploadsRoot, v2row.storage_key));
    const broken = (await loadPacViewsByFnc(dbModule.db, [data.fncs[0]], true)).get(data.fncs[0])!;
    assert.equal(broken.currentSubmission?.id, v2.pac.currentSubmission?.id);
    assert.equal(broken.currentSubmission?.file, null);
    assert.equal(broken.integrityBlocker, 'PAC_LATEST_EVIDENCE_INVALID');
    assert.equal(broken.submissionHistory[0].file?.assetId, v1Asset, 'never falls back, but keeps authorized history');
  });

  it('serializes initial and revision-requested races behind a deterministic phase-lock barrier', async () => {
    const data = await fixture(3);
    const asset = await upload({ applicant: data.applicant }, 'same-key');
    const key = crypto.randomUUID();
    const same = await raceBehindPhaseLock(data.phase, [1, 2].map(() => () => submitInspectionFncPac(data.fncs[0], data.applicant, { uploadAssetId: asset, clientSubmissionId: key, expectedCurrentSubmissionId: null })));
    assert.equal(same.filter(row => row.status === 'fulfilled').length, 2);
    assert.equal(same[0].status === 'fulfilled' ? same[0].value.pac.currentSubmission?.id : null, same[1].status === 'fulfilled' ? same[1].value.pac.currentSubmission?.id : null);
    const assets = await Promise.all([upload({ applicant: data.applicant }, 'race-a'), upload({ applicant: data.applicant }, 'race-b')]);
    const race = await raceBehindPhaseLock(data.phase, assets.map(uploadAssetId => () => submitInspectionFncPac(data.fncs[1], data.applicant, { uploadAssetId, clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null })));
    assert.equal(race.filter(row => row.status === 'fulfilled').length, 1);
    assert.equal(race.filter(row => row.status === 'rejected' && /PAC_SUBMISSION_STALE/.test(String(row.reason))).length, 1);
    const initial = await submitInspectionFncPac(data.fncs[2], data.applicant, { uploadAssetId: await upload({ applicant: data.applicant }, 'revision-v1'), clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null });
    await pool.query("UPDATE inspection_fnc_pac_submissions SET review_decision='revision_requested',review_reason='Corriger',reviewed_by_user_id=$1,reviewed_at=now() WHERE id=$2", [data.user, initial.pac.currentSubmission!.id]);
    const revisionAssets = await Promise.all([upload({ applicant: data.applicant }, 'revision-race-a'), upload({ applicant: data.applicant }, 'revision-race-b')]);
    const revisionRace = await raceBehindPhaseLock(data.phase, revisionAssets.map(uploadAssetId => () => submitInspectionFncPac(data.fncs[2], data.applicant, { uploadAssetId, clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: initial.pac.currentSubmission!.id })));
    assert.equal(revisionRace.filter(row => row.status === 'fulfilled').length, 1);
    assert.equal(revisionRace.filter(row => row.status === 'rejected' && /PAC_SUBMISSION_STALE/.test(String(row.reason))).length, 1);
    assert.equal((await one('SELECT count(*) FROM inspection_fnc_pac_submissions WHERE fnc_id=$1', [data.fncs[2]])).count, '2');
  });

  it('denies foreign and inactive applicants before creating evidence', async () => {
    const data = await fixture();
    const foreignAsset = await upload({ applicant: data.foreign }, 'foreign');
    await assert.rejects(submitInspectionFncPac(data.fncs[0], data.foreign, { uploadAssetId: foreignAsset, clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null }), /INSPECTION_FNC_NOT_FOUND/);
    await pool.query('UPDATE applicants SET active=false WHERE id=$1', [data.applicant]);
    const ownerAsset = await upload({ applicant: data.applicant }, 'inactive');
    await assert.rejects(submitInspectionFncPac(data.fncs[0], data.applicant, { uploadAssetId: ownerAsset, clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null }), /PAC_APPLICANT_INACTIVE/);
  });

  it('blocks closed M6, existing M7, incomplete and accepted chains', async () => {
    const closed = await fixture();
    await pool.query("UPDATE phases SET status='closed',closed_at=now() WHERE id=$1", [closed.phase]);
    await assert.rejects(submitInspectionFncPac(closed.fncs[0], closed.applicant, { uploadAssetId: await upload({ applicant: closed.applicant }, 'closed'), clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null }), /PAC_PHASE_NOT_OPEN/);
    const m7 = await fixture();
    await pool.query("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M7','open')", [m7.request]);
    const m7Bundle = await getBundleForRequest(m7.request, 'applicant', [], m7.applicant);
    assert.equal(m7Bundle.resultEvidence?.fncs[0].pac?.canApplicantSubmitPac, false);
    await assert.rejects(submitInspectionFncPac(m7.fncs[0], m7.applicant, { uploadAssetId: await upload({ applicant: m7.applicant }, 'm7'), clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null }), /PAC_M7_EXISTS/);
    const incomplete = await fixture();
    await pool.query('UPDATE inspection_result_packages SET completed_at=null WHERE id=$1', [incomplete.packageId]);
    await assert.rejects(submitInspectionFncPac(incomplete.fncs[0], incomplete.applicant, { uploadAssetId: await upload({ applicant: incomplete.applicant }, 'incomplete'), clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null }), /PAC_RESULT_NOT_COMPLETED/);
    const accepted = await fixture();
    const acceptedAsset = await upload({ applicant: accepted.applicant }, 'accepted-v1');
    const submission = await submitInspectionFncPac(accepted.fncs[0], accepted.applicant, { uploadAssetId: acceptedAsset, clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null });
    await pool.query("UPDATE inspection_fnc_pac_submissions SET review_decision='accepted',reviewed_by_user_id=$1,reviewed_at=now() WHERE id=$2", [accepted.user, submission.pac.currentSubmission!.id]);
    await assert.rejects(submitInspectionFncPac(accepted.fncs[0], accepted.applicant, { uploadAssetId: await upload({ applicant: accepted.applicant }, 'accepted-v2'), clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: submission.pac.currentSubmission!.id }), /PAC_ALREADY_ACCEPTED/);
    const terminal = await fixture();
    await pool.query("UPDATE requests SET status='completed' WHERE id=$1", [terminal.request]);
    const terminalBundle = await getBundleForRequest(terminal.request, 'applicant', [], terminal.applicant);
    assert.equal(terminalBundle.resultEvidence?.fncs[0].pac?.canApplicantSubmitPac, false);
  });

  it('reviews the current PAC immutably, replays exactly, and returns the full authoritative projection', async () => {
    const data = await fixture(2);
    const frozenPackage = await one('SELECT revision,completed_at,closure_prepared_document_version_id,closure_signed_document_version_id FROM inspection_result_packages WHERE id=$1', [data.packageId]);
    const submitted = await submitInspectionFncPac(data.fncs[0], data.applicant, {
      uploadAssetId: await upload({ applicant: data.applicant }, 'review-accepted'), clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null,
    });
    const submissionId = submitted.pac.currentSubmission!.id;
    const first = await reviewPacSubmission(submissionId, { userId: data.user }, { decision: 'accepted' });
    const replay = await reviewPacSubmission(submissionId, { userId: data.user }, { decision: 'accepted' });
    assert.equal(first.resultEvidence.packageId, data.packageId);
    assert.equal(first.resultEvidence.fncs.length, 2);
    assert.equal(first.resultEvidence.fncs.find(row => row.id === data.fncs[0])?.pac?.pacState, 'accepted');
    assert.equal(replay.resultEvidence.fncs.find(row => row.id === data.fncs[0])?.pac?.currentSubmission?.id, submissionId);
    assert.equal((await one("SELECT count(*) FROM audit_logs WHERE action='INSPECTION_FNC_PAC_REVIEWED' AND entity_id=$1", [submissionId])).count, '1');
    const frozenAfter = await one('SELECT revision,completed_at,closure_prepared_document_version_id,closure_signed_document_version_id FROM inspection_result_packages WHERE id=$1', [data.packageId]);
    assert.deepEqual(frozenAfter, frozenPackage);
    assert.deepEqual(await one('SELECT status,closed_at FROM phases WHERE id=$1', [data.phase]), { status: 'open', closed_at: null });
    assert.equal((await one("SELECT count(*) FROM phases WHERE request_id=$1 AND phase_code='M7'", [data.request])).count, '0');

    const other = (await one("INSERT INTO users(employee_code,full_name,email) VALUES($1,'Other reviewer',$2) RETURNING id", [`${tag}${++sequence}`, `other-review-${sequence}@staff.test`])).id;
    const teamId = (await one('SELECT id FROM dossier_teams WHERE request_id=$1', [data.request])).id;
    await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)', [teamId, other]);
    await assert.rejects(reviewPacSubmission(submissionId, { userId: other }, { decision: 'accepted' }), /PAC_REVIEW_ALREADY_REVIEWED/);
    const nonmember = (await one("INSERT INTO users(employee_code,full_name,email) VALUES($1,'Nonmember reviewer',$2) RETURNING id", [`${tag}${++sequence}`, `nonmember-review-${sequence}@staff.test`])).id;
    await assert.rejects(reviewPacSubmission(submissionId, { userId: nonmember }, { decision: 'accepted' }), /PAC_REVIEW_TEAM_MEMBERSHIP_REQUIRED/);
    await pool.query('UPDATE users SET active=false WHERE id=$1', [other]);
    await assert.rejects(reviewPacSubmission(submissionId, { userId: other }, { decision: 'accepted' }), /PAC_REVIEW_TEAM_MEMBERSHIP_REQUIRED/);
  });

  it('blocks review when M6/result/PAC context is no longer eligible', async () => {
    for (const state of ['m7', 'phase', 'result', 'document'] as const) {
      const data = await fixture();
      const submitted = await submitInspectionFncPac(data.fncs[0], data.applicant, {
        uploadAssetId: await upload({ applicant: data.applicant }, `review-block-${state}`), clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null,
      });
      const submissionId = submitted.pac.currentSubmission!.id;
      if (state === 'm7') await pool.query("INSERT INTO phases(request_id,phase_code,status) VALUES($1,'M7','open')", [data.request]);
      if (state === 'phase') await pool.query("UPDATE phases SET status='closed',closed_at=now() WHERE id=$1", [data.phase]);
      if (state === 'result') await pool.query('UPDATE inspection_result_packages SET completed_at=null WHERE id=$1', [data.packageId]);
      if (state === 'document') {
        const row = await one('SELECT storage_key FROM upload_assets WHERE linked_owner_type=$1 AND linked_owner_id=$2', ['inspection_fnc_pac', submissionId]);
        await fs.unlink(path.join(uploadsRoot, row.storage_key));
      }
      const expected = state === 'm7' ? /PAC_REVIEW_M7_EXISTS/ : state === 'phase' ? /PAC_REVIEW_PHASE_NOT_OPEN/
        : state === 'result' ? /PAC_REVIEW_RESULT_NOT_COMPLETED/ : /PAC_REVIEW_DOCUMENT_INVALID/;
      await assert.rejects(reviewPacSubmission(submissionId, { userId: data.user }, { decision: 'accepted' }), expected);
      assert.equal((await one('SELECT review_decision FROM inspection_fnc_pac_submissions WHERE id=$1', [submissionId])).review_decision, null);
    }
  });

  it('normalizes a mandatory revision reason and exposes the existing applicant resubmission path', async () => {
    const data = await fixture();
    const submitted = await submitInspectionFncPac(data.fncs[0], data.applicant, {
      uploadAssetId: await upload({ applicant: data.applicant }, 'review-revision-v1'), clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null,
    });
    const submissionId = submitted.pac.currentSubmission!.id;
    const reviewed = await reviewPacSubmission(submissionId, { userId: data.user }, { decision: 'revision_requested', reason: '  Corriger   la date  ' });
    const current = reviewed.resultEvidence.fncs[0].pac!;
    assert.equal(current.currentSubmission?.reviewReason, 'Corriger la date');
    assert.equal(current.canTeamReviewPac, false);
    const bundle = await getBundleForRequest(data.request, 'applicant', [], data.applicant);
    assert.equal(bundle.resultEvidence?.fncs[0].pac?.canApplicantSubmitPac, true);
    const v2 = await submitInspectionFncPac(data.fncs[0], data.applicant, {
      uploadAssetId: await upload({ applicant: data.applicant }, 'review-revision-v2'), clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: submissionId,
    });
    assert.equal(v2.pac.submissionHistory.length, 2);
    await assert.rejects(reviewPacSubmission(submissionId, { userId: data.user }, { decision: 'revision_requested', reason: 'Corriger la date' }), /PAC_REVIEW_SUBMISSION_STALE/);
  });

  it('serializes duplicate and competing reviewers at the phase barrier', async () => {
    const data = await fixture(3);
    const teamId = (await one('SELECT id FROM dossier_teams WHERE request_id=$1', [data.request])).id;
    const other = (await one("INSERT INTO users(employee_code,full_name,email) VALUES($1,'Concurrent reviewer',$2) RETURNING id", [`${tag}${++sequence}`, `race-review-${sequence}@staff.test`])).id;
    await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES($1,$2)', [teamId, other]);

    const duplicate = await submitInspectionFncPac(data.fncs[0], data.applicant, {
      uploadAssetId: await upload({ applicant: data.applicant }, 'duplicate-review'), clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null,
    });
    const duplicateRace = await raceBehindPhaseLock(data.phase, [1, 2].map(() => () => reviewPacSubmission(duplicate.pac.currentSubmission!.id, { userId: data.user }, { decision: 'accepted' })));
    assert.equal(duplicateRace.filter(row => row.status === 'fulfilled').length, 2);
    assert.equal((await one("SELECT count(*) FROM audit_logs WHERE action='INSPECTION_FNC_PAC_REVIEWED' AND entity_id=$1", [duplicate.pac.currentSubmission!.id])).count, '1');

    const competing = await submitInspectionFncPac(data.fncs[1], data.applicant, {
      uploadAssetId: await upload({ applicant: data.applicant }, 'competing-review'), clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null,
    });
    const competingRace = await raceBehindPhaseLock(data.phase, [data.user, other].map(userId => () => reviewPacSubmission(competing.pac.currentSubmission!.id, { userId }, { decision: 'revision_requested', reason: 'Corriger' })));
    assert.equal(competingRace.filter(row => row.status === 'fulfilled').length, 1);
    assert.equal(competingRace.filter(row => row.status === 'rejected' && /PAC_REVIEW_ALREADY_REVIEWED/.test(String(row.reason))).length, 1);
    assert.equal((await one("SELECT count(*) FROM audit_logs WHERE action='INSPECTION_FNC_PAC_REVIEWED' AND entity_id=$1", [competing.pac.currentSubmission!.id])).count, '1');

    const reviewVsResubmit = await submitInspectionFncPac(data.fncs[2], data.applicant, {
      uploadAssetId: await upload({ applicant: data.applicant }, 'review-vs-resubmit-v1'), clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: null,
    });
    const resubmitAsset = await upload({ applicant: data.applicant }, 'review-vs-resubmit-v2');
    const interleaving = await raceBehindPhaseLock<unknown>(data.phase, [
      () => reviewPacSubmission(reviewVsResubmit.pac.currentSubmission!.id, { userId: data.user }, { decision: 'revision_requested', reason: 'Corriger' }),
      () => submitInspectionFncPac(data.fncs[2], data.applicant, { uploadAssetId: resubmitAsset, clientSubmissionId: crypto.randomUUID(), expectedCurrentSubmissionId: reviewVsResubmit.pac.currentSubmission!.id }),
    ]);
    assert.equal(interleaving[0].status, 'fulfilled', 'the review always commits exactly once');
    const history = (await loadPacViewsByFnc(dbModule.db, [data.fncs[2]], false)).get(data.fncs[2])!;
    const resubmission = interleaving[1];
    if (resubmission.status === 'fulfilled') {
      assert.equal(history.submissionCount, 2);
      assert.equal(history.currentSubmission?.revisionNumber, 2);
      assert.equal(history.currentSubmission?.reviewDecision, null);
      assert.equal(history.submissionHistory[0].reviewDecision, 'revision_requested');
    } else {
      assert.match(String(resubmission.reason), /PAC_AWAITING_REVIEW/);
      assert.equal(history.submissionCount, 1);
      assert.equal(history.currentSubmission?.id, reviewVsResubmit.pac.currentSubmission!.id);
      assert.equal(history.currentSubmission?.reviewDecision, 'revision_requested');
    }
  });
});
