/** Artifact fixtures for tests of downstream behavior. The complete production
 * transition sequence is exercised separately by preliminary-workflow.db.test. */
import type pg from 'pg';

export async function seedOrientationFinal(pool: pg.Pool, phaseId: number, actor: number) {
  await pool.query(
    `INSERT INTO meetings(phase_id,meeting_type,dn_agent_id,scheduled_at,status,confirmation_status,confirmed_at,
    final_cr_document_url,final_cr_uploaded_at,final_cr_uploaded_by)
    VALUES ($1,'orientation',$2,now() - make_interval(secs => $1::int),'held','confirmed',now(),'/api/files/999999',now(),$2)`,
    [phaseId, actor]
  );
}

export async function seedPreliminaryPostDgArtifacts(
  pool: pg.Pool,
  requestId: number,
  actor: number
) {
  const {
    rows: [proposal],
  } = await pool.query(
    `INSERT INTO dossier_team_proposals(request_id,proposed_approval_number,proposed_by,
    proposal_document_url,ci_validated_at,ci_validated_by) VALUES ($1,'TEST-PROPOSAL',$2,'/api/files/999999',now(),$2) RETURNING id`,
    [requestId, actor]
  );
  await pool.query(
    'INSERT INTO dossier_team_proposal_members(proposal_id,user_id) VALUES ($1,$2)',
    [proposal.id, actor]
  );
  const {
    rows: [source],
  } = await pool.query(
    `INSERT INTO dg_circuit_documents(request_id,entity_type,status)
    VALUES ($1,'pre_evaluation_proposal','pending_review') RETURNING id`,
    [requestId]
  );
  await pool.query(
    `INSERT INTO dg_circuit_documents(request_id,entity_type,status) VALUES ($1,'pre_evaluation_dn_annotation','pending_review')`,
    [requestId]
  );
  await pool.query(
    `INSERT INTO legal_decision_tasks(request_id,proposal_id,opened_by,source_dg_circuit_id,status,decision_document_url,
    decision_uploaded_at,decision_uploaded_by) VALUES ($1,$2,$3,$4,'decision_uploaded','/api/files/999999',now(),$3)`,
    [requestId, proposal.id, actor, source.id]
  );
  const {
    rows: [team],
  } = await pool.query(
    `INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES ($1,'TEST-FINAL',$2,now()) RETURNING id`,
    [requestId, actor]
  );
  await pool.query('INSERT INTO dossier_team_members(team_id,user_id) VALUES ($1,$2)', [
    team.id,
    actor,
  ]);
}

/** Real evidence for downstream closure tests: three separate files and owner
 * chains, all tied to the actual held meeting. */
export async function seedMeetingFinalReport(pool: pg.Pool, meetingId: number, actor: number) {
  const { mkdir, writeFile } = await import('node:fs/promises');
  const path = await import('node:path');
  const { randomUUID } = await import('node:crypto');
  const { UPLOADS_ROOT } = await import('../uploads-root.js');
  const {
    rows: [context],
  } = await pool.query(
    'SELECT r.reference, p.phase_code FROM meetings m JOIN phases p ON p.id=m.phase_id JOIN requests r ON r.id=p.request_id WHERE m.id=$1',
    [meetingId]
  );
  const urls: string[] = [];
  const assetIds: number[] = [];
  for (const ownerType of ['meeting_report', 'meeting_report_signed', 'orientation_report_final']) {
    const storageKey =
      'dossiers/' +
      context.reference +
      (context.phase_code === 'M4' ? '/M4-demande-formelle/test-evidence/' : '/M3-phase-preliminaire/test-evidence/') +
      randomUUID() +
      '.pdf';
    await mkdir(path.dirname(path.join(UPLOADS_ROOT, storageKey)), { recursive: true });
    await writeFile(path.join(UPLOADS_ROOT, storageKey), '%PDF-1.4\n');
    const {
      rows: [asset],
    } = await pool.query(
      `INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_from_app,linked_owner_type,linked_owner_id,linked_at) VALUES ('pending',$1,'closure-test.pdf','application/pdf',9,$2,'admin',$3,$4,now()) RETURNING id`,
      [storageKey, actor, ownerType, meetingId]
    );
    const url = '/api/files/' + asset.id;
    await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [url, asset.id]);
    await pool.query(
      "INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by,is_current) VALUES ($1,$2,$3,'application/pdf',$4,true)",
      [ownerType, meetingId, url, actor]
    );
    urls.push(url);
    assetIds.push(asset.id);
  }
  await pool.query(
    'UPDATE meetings SET cr_document_url=$2,cr_uploaded_at=now(),signed_cr_document_url=$3,signed_cr_uploaded_at=now(),final_cr_document_url=$4,final_cr_uploaded_at=now(),final_cr_uploaded_by=$5 WHERE id=$1',
    [meetingId, ...urls, actor]
  );
  return assetIds;
}

export const seedPreliminaryFinalReport = seedMeetingFinalReport;
