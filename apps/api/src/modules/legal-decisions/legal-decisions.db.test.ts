import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import type { PreparedAttachment } from '../uploads/upload-attachment.js';

describe(
  'LEGAL-DECISION-1 PostgreSQL',
  { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' },
  () => {
    let pool: pg.Pool;
    let legal: typeof import('./legal-decisions.service.js');
    let teams: typeof import('../dossier-teams/dossier-teams.service.js');
    let files: typeof import('../files/files.service.js');
    let closePool: () => Promise<void>;
    let uploadsRoot: string;
    const tag = `LD${Date.now()}`;
    let seq = 0;
    let supervisor: number, agent: number, dj: number, su: number, inactive: number;
    let org: number, applicant: number;
    const assets: number[] = [];
    const one = async (sql: string, values: unknown[] = []) =>
      (await pool.query(sql, values)).rows[0];
    async function user(roles: string[], active = true) {
      const code = `${tag}${++seq}`;
      const row = await one(
        'INSERT INTO users(employee_code,full_name,email,active) VALUES ($1,$1,$2,$3) RETURNING id',
        [code, `${code}@t.local`, active]
      );
      for (const role of roles)
        await pool.query('INSERT INTO user_roles(user_id,role) VALUES ($1,$2)', [row.id, role]);
      return row.id as number;
    }
    async function dossier(status = 'in_progress', phase: string | null = 'open', proposal = true) {
      const key = `${tag}${++seq}`;
      const organisation = await one(
        "INSERT INTO organisations(name,normalized_name,legal_address) VALUES ($1,$1,'L') RETURNING id",
        [key]
      );
      const request = await one(
        "INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES ($1,$2,$3,'issuance',$4) RETURNING id",
        [key, applicant, organisation.id, status]
      );
      if (phase)
        await pool.query("INSERT INTO phases(request_id,phase_code,status) VALUES ($1,'M3',$2)", [
          request.id,
          phase,
        ]);
      // Seed a proposal directly to exercise opening guards on closed/missing M3.
      const p = proposal
        ? await one(
            "INSERT INTO dossier_team_proposals(request_id,proposed_approval_number,proposed_by) VALUES ($1,'PROPOSED-1',$2) RETURNING id",
            [request.id, supervisor]
          )
        : null;
      if (p)
        await pool.query(
          'INSERT INTO dossier_team_proposal_members(proposal_id,user_id) VALUES ($1,$2)',
          [p.id, agent]
        );
      return { requestId: request.id as number, proposalId: p?.id as number };
    }
    const open = (d: { requestId: number; proposalId: number }, actorUserId = supervisor) =>
      legal.openLegalDecisionTask({ ...d, actorUserId });
    async function attachment(actor = dj): Promise<PreparedAttachment> {
      const key = `legal-test/${tag}-${++seq}.pdf`;
      const row = await one(
        "INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_from_app) VALUES ('pending',$1,'Decision.pdf','application/pdf',9,$2,'admin') RETURNING id",
        [key, actor]
      );
      const fileUrl = `/api/files/${row.id}`;
      await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [fileUrl, row.id]);
      await mkdir(path.dirname(path.join(uploadsRoot, key)), { recursive: true });
      await writeFile(path.join(uploadsRoot, key), '%PDF-1.4\n');
      assets.push(row.id);
      return {
        assetId: row.id,
        fileUrl,
        mimeType: 'application/pdf',
        originalName: 'Decision.pdf',
        sizeBytes: 9,
        uploadedByUserId: actor,
        actor: { kind: 'staff', userId: actor },
      };
    }
    async function ready() {
      const d = await dossier();
      const task = await open(d);
      const file = await attachment();
      await legal.uploadLegalDecision(task.id, dj, file);
      return { ...d, task, file };
    }
    const finalize = (
      requestId: number,
      actor = supervisor,
      memberIds = [supervisor],
      approvalNumber = ' VALIDATED-2 '
    ) => legal.finalizeDossierTeam(requestId, actor, { memberIds, approvalNumber });
    before(async () => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
      [legal, teams, files] = await Promise.all([
        import('./legal-decisions.service.js'),
        import('../dossier-teams/dossier-teams.service.js'),
        import('../files/files.service.js'),
      ]);
      const { db } = await import('../../shared/db/index.js');
      closePool = () => db.$client.end();
      uploadsRoot = (await import('../../shared/uploads-root.js')).UPLOADS_ROOT;
      supervisor = await user(['dn_supervisor']);
      agent = await user(['dn_agent']);
      dj = await user(['assistant_dj']);
      su = await user(['SU']);
      inactive = await user(['dn_agent'], false);
      org = (
        await one(
          "INSERT INTO organisations(name,normalized_name,legal_address) VALUES ($1,$1,'L') RETURNING id",
          [tag]
        )
      ).id;
      applicant = (
        await one(
          "INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES ($1,'P',$2,'x') RETURNING id",
          [org, `${tag}@t.local`]
        )
      ).id;
    });
    after(async () => {
      if (pool && assets.length)
        for (const id of assets) {
          const row = await one('SELECT storage_key FROM upload_assets WHERE id=$1', [id]);
          if (row) await unlink(path.join(uploadsRoot, row.storage_key)).catch(() => undefined);
        }
      await pool?.end();
      await closePool?.();
    });
    it('opens only internally for a matching proposal, with request/actor audit and no fabricated source', async () => {
      const d = await dossier();
      const task = await open(d);
      assert.equal(task.status, 'awaiting_decision');
      assert.equal(task.proposalId, d.proposalId);
      assert.equal(task.requestId, d.requestId);
      assert.equal(task.decisionDocumentUrl, null);
      const log = await one(
        "SELECT * FROM audit_logs WHERE request_id=$1 AND action='LEGAL_DECISION_TASK_OPENED'",
        [d.requestId]
      );
      assert.equal(log.user_id, supervisor);
      assert.equal(log.details.proposalId, d.proposalId);
      await assert.rejects(open(d), /LEGAL_TASK_ALREADY_EXISTS/);
      assert.equal(
        (await legal.listLegalDecisionTasks()).find((t) => t.id === task.id)
          ?.proposedApprovalNumber,
        'PROPOSED-1'
      );
      await assert.rejects(
        teams.saveTeamProposal(d.requestId, supervisor, {
          memberIds: [agent],
          proposedApprovalNumber: 'EDIT',
        }),
        /TEAM_PROPOSAL_FROZEN/
      );
    });
    it('refuses absent/wrong proposals, missing requests/M3, closed M3/dossiers and existing final teams', async () => {
      const d = await dossier();
      const other = await dossier();
      await assert.rejects(
        open({ requestId: 2147483647, proposalId: d.proposalId }),
        /REQUEST_NOT_FOUND/
      );
      await assert.rejects(open({ ...d, proposalId: 2147483647 }), /TEAM_PROPOSAL_NOT_FOUND/);
      await assert.rejects(open({ ...d, proposalId: other.proposalId }), /TEAM_PROPOSAL_NOT_FOUND/);
      const noProposal = await dossier('in_progress', 'open', false);
      await assert.rejects(
        open({ ...noProposal, proposalId: 2147483647 }),
        /TEAM_PROPOSAL_NOT_FOUND/
      );
      for (const status of ['cancelled', 'rejected', 'completed'])
        await assert.rejects(open(await dossier(status)), /DOSSIER_CLOSED/);
      await assert.rejects(open(await dossier('in_progress', null)), /PRELIMINARY_NOT_OPEN/);
      await assert.rejects(open(await dossier('in_progress', 'closed')), /PRELIMINARY_NOT_OPEN/);
      await pool.query(
        "INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES ($1,'N',$2,now())",
        [d.requestId, supervisor]
      );
      await assert.rejects(open(d), /DOSSIER_TEAM_ALREADY_FINALIZED/);
    });
    it('refuses cross-dossier proposal references at DB level and cascades legal task deletion', async () => {
      const d = await dossier();
      const other = await dossier();
      await assert.rejects(
        pool.query(
          'INSERT INTO legal_decision_tasks(request_id,proposal_id,opened_by) VALUES ($1,$2,$3)',
          [d.requestId, other.proposalId, dj]
        )
      );
      const task = await open(d);
      await pool.query('DELETE FROM audit_logs WHERE request_id=$1', [d.requestId]);
      await pool.query('DELETE FROM phases WHERE request_id=$1', [d.requestId]);
      await pool.query('DELETE FROM requests WHERE id=$1', [d.requestId]);
      assert.equal(await legal.getLegalDecisionTask(d.requestId), null);
      assert.equal(
        (await one('SELECT count(*)::int AS n FROM legal_decision_tasks WHERE id=$1', [task.id])).n,
        0
      );
    });
    it('uploads once, versions/links evidence, audits, and never creates a team automatically', async () => {
      const d = await dossier();
      const task = await open(d);
      const file = await attachment();
      const uploaded = await legal.uploadLegalDecision(task.id, dj, file);
      assert.equal(uploaded.status, 'decision_uploaded');
      assert.equal(uploaded.decisionUploadedBy, dj);
      assert.equal(uploaded.decisionDocumentUrl, file.fileUrl);
      assert.equal(
        (
          await one(
            "SELECT count(*)::int AS n FROM document_versions WHERE owner_type='legal_decision' AND owner_id=$1 AND is_current",
            [task.id]
          )
        ).n,
        1
      );
      assert.equal(
        (await one('SELECT linked_owner_type FROM upload_assets WHERE id=$1', [file.assetId]))
          .linked_owner_type,
        'legal_decision'
      );
      assert.equal((await teams.getDossierTeam(d.requestId)).team, null);
      await assert.rejects(
        legal.uploadLegalDecision(task.id, dj, await attachment()),
        /LEGAL_DECISION_ALREADY_UPLOADED/
      );
      const log = await one(
        "SELECT * FROM audit_logs WHERE request_id=$1 AND action='LEGAL_DECISION_UPLOADED'",
        [d.requestId]
      );
      assert.equal(log.user_id, dj);
      assert.equal(log.details.legalDecisionTaskId, task.id);
    });
    it('upload requires task, open M3/dossier, no final team, and valid owned unlinked evidence', async () => {
      const d = await dossier();
      const task = await open(d);
      const file = await attachment();
      await assert.rejects(legal.uploadLegalDecision(2147483647, dj, file), /LEGAL_TASK_NOT_FOUND/);
      await pool.query("UPDATE phases SET status='closed' WHERE request_id=$1", [d.requestId]);
      await assert.rejects(legal.uploadLegalDecision(task.id, dj, file), /PRELIMINARY_NOT_OPEN/);
      await pool.query("UPDATE phases SET status='open' WHERE request_id=$1", [d.requestId]);
      await pool.query("UPDATE requests SET status='cancelled' WHERE id=$1", [d.requestId]);
      await assert.rejects(legal.uploadLegalDecision(task.id, dj, file), /DOSSIER_CLOSED/);
      await pool.query("UPDATE requests SET status='in_progress' WHERE id=$1", [d.requestId]);
      await assert.rejects(
        legal.uploadLegalDecision(task.id, dj, { ...file, actor: { kind: 'staff', userId: su } }),
        /UPLOAD_ASSET_NOT_OWNED/
      );
      await pool.query(
        "INSERT INTO dossier_teams(request_id,approval_number,finalized_by,finalized_at) VALUES ($1,'N',$2,now())",
        [d.requestId, supervisor]
      );
      await assert.rejects(
        legal.uploadLegalDecision(task.id, dj, file),
        /DOSSIER_TEAM_ALREADY_FINALIZED/
      );
    });
    it('gates finalization on a current linked Decision file, including missing physical evidence', async () => {
      const d = await dossier();
      await assert.rejects(finalize(d.requestId), /LEGAL_DECISION_REQUIRED/);
      const task = await open(d);
      await assert.rejects(finalize(d.requestId), /LEGAL_DECISION_REQUIRED/);
      const file = await attachment();
      await legal.uploadLegalDecision(task.id, dj, file);
      await pool.query(
        "UPDATE document_versions SET is_current=false WHERE owner_type='legal_decision' AND owner_id=$1",
        [task.id]
      );
      await assert.rejects(finalize(d.requestId), /LEGAL_DECISION_REQUIRED/);
      await pool.query(
        "UPDATE document_versions SET is_current=true WHERE owner_type='legal_decision' AND owner_id=$1",
        [task.id]
      );
      const asset = await one('SELECT storage_key FROM upload_assets WHERE id=$1', [file.assetId]);
      await unlink(path.join(uploadsRoot, asset.storage_key));
      await assert.rejects(finalize(d.requestId), /LEGAL_DECISION_REQUIRED/);
      assert.equal((await teams.getDossierTeam(d.requestId)).team, null);
    });
    it('finalizes explicitly with different members/number, preserving proposal and recording both audits', async () => {
      const d = await ready();
      const original = (await teams.getDossierTeam(d.requestId)).proposal;
      const result = await finalize(d.requestId);
      assert.equal(result.team!.approvalNumber, 'VALIDATED-2');
      assert.equal(result.team!.finalizedBy, supervisor);
      assert.deepEqual(
        result.team!.members.map((m) => m.id),
        [supervisor]
      );
      assert.deepEqual(result.proposal, original);
      const logs = (
        await pool.query(
          "SELECT * FROM audit_logs WHERE request_id=$1 AND action IN ('DOSSIER_TEAM_FINALIZED','APPROVAL_NUMBER_VALIDATED') ORDER BY id",
          [d.requestId]
        )
      ).rows;
      assert.deepEqual(
        logs.map((l) => l.action),
        ['DOSSIER_TEAM_FINALIZED', 'APPROVAL_NUMBER_VALIDATED']
      );
      for (const log of logs) {
        assert.equal(log.user_id, supervisor);
        assert.equal(log.details.legalDecisionTaskId, d.task.id);
        assert.equal(log.details.approvalNumber, 'VALIDATED-2');
      }
      await assert.rejects(finalize(d.requestId), /DOSSIER_TEAM_ALREADY_FINALIZED/);
    });
    it('reuses final member validation and refuses invalid numbers without partial team writes', async () => {
      const d = await ready();
      for (const [members, number, error] of [
        [[], 'N', 'INVALID_TEAM_PROPOSAL'],
        [[agent, agent], 'N', 'INVALID_TEAM_PROPOSAL'],
        [[2147483647], 'N', 'TEAM_MEMBER_INELIGIBLE'],
        [[inactive], 'N', 'TEAM_MEMBER_INELIGIBLE'],
        [[su], 'N', 'TEAM_MEMBER_INELIGIBLE'],
        [[agent], ' ', 'INVALID_TEAM_PROPOSAL'],
        [[agent], 'X'.repeat(101), 'INVALID_TEAM_PROPOSAL'],
      ] as Array<[number[], string, string]>) {
        await assert.rejects(finalize(d.requestId, supervisor, members, number), new RegExp(error));
        assert.equal((await teams.getDossierTeam(d.requestId)).team, null);
      }
    });
    it('finalization and upload roll back their domain/member/version/asset writes if audit fails', async () => {
      const d = await ready();
      await assert.rejects(finalize(d.requestId, 2147483647));
      assert.equal((await teams.getDossierTeam(d.requestId)).team, null);
      const pending = await dossier();
      const task = await open(pending);
      const file = await attachment();
      await assert.rejects(legal.uploadLegalDecision(task.id, 2147483647, file));
      assert.equal(
        (await legal.getLegalDecisionTask(pending.requestId))!.status,
        'awaiting_decision'
      );
      assert.equal(
        (await one('SELECT linked_owner_type FROM upload_assets WHERE id=$1', [file.assetId]))
          .linked_owner_type,
        null
      );
      assert.equal(
        (
          await one(
            "SELECT count(*)::int AS n FROM document_versions WHERE owner_type='legal_decision' AND owner_id=$1",
            [task.id]
          )
        ).n,
        0
      );
    });
    it('serializes task opening and finalization so concurrent commands create exactly one object', async () => {
      const d = await dossier();
      const opened = await Promise.allSettled([open(d), open(d)]);
      assert.equal(opened.filter((r) => r.status === 'fulfilled').length, 1);
      const task = await legal.getLegalDecisionTask(d.requestId);
      await legal.uploadLegalDecision(task!.id, dj, await attachment());
      const results = await Promise.allSettled([finalize(d.requestId), finalize(d.requestId, su)]);
      assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
      assert.equal(
        (
          await one('SELECT count(*)::int AS n FROM dossier_teams WHERE request_id=$1', [
            d.requestId,
          ])
        ).n,
        1
      );
    });
    it('rolls final team, members and first audit back when the final audit fails', async () => {
      const d = await ready();
      await pool.query(
        `CREATE FUNCTION legal_test_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action = 'APPROVAL_NUMBER_VALIDATED' AND NEW.request_id = ${d.requestId} THEN RAISE EXCEPTION 'legal test audit failure'; END IF; RETURN NEW; END $$`
      );
      await pool.query(
        'CREATE TRIGGER legal_test_fail_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION legal_test_fail_audit()'
      );
      try {
        await assert.rejects(finalize(d.requestId));
        assert.equal((await teams.getDossierTeam(d.requestId)).team, null);
        assert.equal(
          (
            await one(
              "SELECT count(*)::int AS n FROM audit_logs WHERE request_id=$1 AND action IN ('DOSSIER_TEAM_FINALIZED','APPROVAL_NUMBER_VALIDATED')",
              [d.requestId]
            )
          ).n,
          0
        );
        assert.equal((await legal.getLegalDecisionTask(d.requestId))!.status, 'decision_uploaded');
      } finally {
        await pool.query('DROP TRIGGER legal_test_fail_audit ON audit_logs');
        await pool.query('DROP FUNCTION legal_test_fail_audit()');
      }
    });
    it('HTTP DJ/SU upload and supervisor/SU finalization pass through real attachment preparation', async () => {
      process.env.JWT_SECRET ??= 'legal-db-test';
      process.env.JWT_REFRESH_SECRET ??= 'legal-db-refresh';
      const [
        { default: express },
        { default: cookies },
        { default: route },
        { default: teamRoute },
        jwt,
      ] = await Promise.all([
        import('express'),
        import('cookie-parser'),
        import('./legal-decisions.route.js'),
        import('../dossier-teams/dossier-teams.route.js'),
        import('../../shared/utils/jwt.js'),
      ]);
      const app = express();
      app.use(express.json(), cookies());
      app.use('/api/legal-decisions', route);
      app.use('/api', teamRoute);
      const server = app.listen(0);
      await new Promise<void>((resolve) => server.on('listening', resolve));
      const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
      const cookie = (userId: number, role: string) =>
        `aidn_access=${jwt.signAccessToken({ kind: 'staff', userId, employeeCode: 'T', roles: [role] })}`;
      try {
        for (const [uploader, uploadRole, finalizer, finalRole] of [
          [dj, 'assistant_dj', supervisor, 'dn_supervisor'],
          [su, 'SU', su, 'SU'],
        ] as const) {
          const d = await dossier();
          const task = await open(d);
          const file = await attachment(uploader);
          const uploaded = await fetch(`${base}/legal-decisions/${task.id}/decision`, {
            method: 'POST',
            headers: { Cookie: cookie(uploader, uploadRole), 'Content-Type': 'application/json' },
            body: JSON.stringify({ uploadAssetId: file.assetId }),
          });
          assert.equal(uploaded.status, 200);
          assert.equal(((await uploaded.json()) as { status: string }).status, 'decision_uploaded');
          const finalized = await fetch(`${base}/requests/${d.requestId}/team/finalize`, {
            method: 'POST',
            headers: { Cookie: cookie(finalizer, finalRole), 'Content-Type': 'application/json' },
            body: JSON.stringify({ memberIds: [agent, supervisor], approvalNumber: 'HTTP-FINAL' }),
          });
          assert.equal(finalized.status, 201);
          assert.equal(
            ((await finalized.json()) as { team: { approvalNumber: string } }).team.approvalNumber,
            'HTTP-FINAL'
          );
        }
        const queue = await fetch(`${base}/legal-decisions`, {
          headers: { Cookie: cookie(dj, 'assistant_dj') },
        });
        assert.equal(queue.status, 200);
        assert.ok(((await queue.json()) as { items: unknown[] }).items.length);
        const applicantToken = jwt.signApplicantAccessToken({
          kind: 'applicant',
          applicantId: applicant,
          organisationId: org,
          email: `${tag}@t.local`,
        });
        assert.equal(
          (
            await fetch(`${base}/legal-decisions`, {
              headers: { Cookie: `aidn_applicant_access=${applicantToken}` },
            })
          ).status,
          401
        );
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
    it('refuses finalization on closed dossier/M3, while preserving authorized reads', async () => {
      const d = await ready();
      await pool.query("UPDATE phases SET status='closed' WHERE request_id=$1", [d.requestId]);
      await assert.rejects(finalize(d.requestId), /PRELIMINARY_NOT_OPEN/);
      await pool.query("UPDATE phases SET status='open' WHERE request_id=$1", [d.requestId]);
      for (const status of ['rejected', 'cancelled', 'completed']) {
        await pool.query('UPDATE requests SET status=$1 WHERE id=$2', [status, d.requestId]);
        await assert.rejects(finalize(d.requestId), /DOSSIER_CLOSED/);
        assert.equal((await legal.getLegalDecisionTask(d.requestId))!.status, 'decision_uploaded');
      }
    });
    it('authorizes Decision files only for DJ/DN/assistant DN/SU, never applicant or unrelated roles', async () => {
      const d = await ready();
      for (const role of ['assistant_dj', 'assistant_dn', 'dn_agent', 'dn_supervisor', 'SU']) {
        assert.ok(
          await files.authorizeFile({ kind: 'staff', userId: dj, roles: [role] }, d.file.assetId),
          role
        );
      }
      for (const role of ['reception', 'assistant_dg', 's5_agent', 'r3_agent']) {
        assert.equal(
          await files.authorizeFile({ kind: 'staff', userId: dj, roles: [role] }, d.file.assetId),
          null,
          role
        );
      }
      assert.equal(
        await files.authorizeFile({ kind: 'applicant', applicantId: applicant }, d.file.assetId),
        null
      );
    });
  }
);
