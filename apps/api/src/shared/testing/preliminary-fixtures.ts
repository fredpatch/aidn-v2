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
