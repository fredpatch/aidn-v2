import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { mkdir, writeFile, unlink, rename } from 'node:fs/promises';
import path from 'node:path';
import type { PreparedAttachment } from '../uploads/upload-attachment.js';
import type { ApplicantBundleMeeting } from '../meetings/bundle-meeting.js';
import type { PreliminaryPhaseBundle } from '../preliminary-evaluation/preliminary-evaluation.service.js';

describe(
  'PRELIM-V2A complete backend sequence',
  { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' },
  () => {
    let pool: pg.Pool;
    let workflow: typeof import('./preliminary-workflow.service.js');
    let view: typeof import('./preliminary-workflow.view.js');
    let phaseSvc: typeof import('../phases/phases.service.js');
    let meetingSvc: typeof import('../meetings/meetings.service.js');
    let negotiation: typeof import('../meetings/meeting-negotiation.service.js');
    let reports: typeof import('../meetings/meeting-signed-report.service.js');
    let evaluation: typeof import('../preliminary-evaluation/preliminary-evaluation.service.js');
    let courrier: typeof import('../courrier-tasks/courrier-tasks.service.js');
    let dn: typeof import('../dn-annotation/dn-annotation.service.js');
    let teams: typeof import('../dossier-teams/dossier-teams.service.js');
    let legal: typeof import('../legal-decisions/legal-decisions.service.js');
    let closure: typeof import('../phase-closure/phase-closure.service.js');
    let closePool: () => Promise<void>, root: string;
    let supervisor: number,
      agent: number,
      assistant: number,
      dj: number,
      reception: number,
      applicant: number,
      requestId: number;
    const tag = `V2${Date.now()}`;
    let n = 0;
    const assetIds: number[] = [];
    const one = async (sql: string, values: unknown[] = []) =>
      (await pool.query(sql, values)).rows[0];
    async function assertEvidenceAvailability(
      ownerType: string,
      ownerId: number,
      fileUrl: string,
      capability: 'validateCi' | 'sendProposalToDg' | 'finalizeTeam' | 'finalizePreliminaryReport',
      command: () => Promise<unknown>,
      error: RegExp
    ) {
      const available = async () =>
        (await view.getPreliminaryWorkflow(requestId)).capabilities[capability];
      assert.equal(await available(), true);
      const asset = await one('SELECT id,storage_key FROM upload_assets WHERE file_url=$1', [
        fileUrl,
      ]);
      await pool.query('UPDATE upload_assets SET orphaned_at=now() WHERE id=$1', [asset.id]);
      try {
        assert.equal(await available(), false, `${capability}: orphaned asset`);
        await assert.rejects(command, error);
      } finally {
        await pool.query('UPDATE upload_assets SET orphaned_at=null WHERE id=$1', [asset.id]);
      }
      await pool.query(
        'UPDATE document_versions SET is_current=false WHERE owner_type=$1 AND owner_id=$2 AND file_url=$3',
        [ownerType, ownerId, fileUrl]
      );
      try {
        assert.equal(await available(), false, `${capability}: no current version`);
        await assert.rejects(command, error);
      } finally {
        await pool.query(
          'UPDATE document_versions SET is_current=true WHERE owner_type=$1 AND owner_id=$2 AND file_url=$3',
          [ownerType, ownerId, fileUrl]
        );
      }
      const filePath = path.join(root, asset.storage_key);
      await rename(filePath, `${filePath}.evidence-test`);
      try {
        assert.equal(await available(), false, `${capability}: missing physical file`);
        await assert.rejects(command, error);
      } finally {
        await rename(`${filePath}.evidence-test`, filePath);
      }
      assert.equal(await available(), true);
    }
    async function attachment(userId: number | null = supervisor): Promise<PreparedAttachment> {
      const key = `prelim-v2-test/${tag}-${++n}.pdf`;
      await mkdir(path.dirname(path.join(root, key)), { recursive: true });
      await writeFile(path.join(root, key), '%PDF-1.4\n');
      const row = await one(
        "INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_user_id,uploaded_by_applicant_id,uploaded_from_app) VALUES ('pending',$1,'v2.pdf','application/pdf',9,$2,$3,$4) RETURNING id",
        [key, userId, userId ? null : applicant, userId ? 'admin' : 'portal']
      );
      const fileUrl = `/api/files/${row.id}`;
      await pool.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [fileUrl, row.id]);
      assetIds.push(row.id);
      return {
        assetId: row.id,
        fileUrl,
        mimeType: 'application/pdf',
        originalName: 'v2.pdf',
        sizeBytes: 9,
        uploadedByUserId: userId,
        actor: userId ? { kind: 'staff', userId } : { kind: 'applicant', applicantId: applicant },
      };
    }
    async function checkFinalReportHttp(meetingId: number, closed = false) {
      const [{ default: express }, { default: cookieParser }, jwt, guards] = await Promise.all([
        import('express'),
        import('cookie-parser'),
        import('../../shared/utils/jwt.js'),
        import('../../shared/guards/auth.middleware.js'),
      ]);
      const app = express();
      app.use(express.json());
      app.use(cookieParser());
      app.use('/api/meetings', (await import('../meetings/meetings.route.js')).default);
      app.use(
        '/api/preliminary-workflow',
        (await import('./preliminary-workflow.route.js')).default
      );
      app.use('/api/files', (await import('../files/files.route.js')).default);
      const server = app.listen(0);
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;
      const staff = (userId: number, role: string) =>
        `${guards.ACCESS_TOKEN_COOKIE}=${jwt.signAccessToken({ kind: 'staff', userId, employeeCode: 'V2', roles: [role] })}`;
      const applicantCookie = (applicantId: number) =>
        `${guards.APPLICANT_ACCESS_TOKEN_COOKIE}=${jwt.signApplicantAccessToken({ kind: 'applicant', applicantId, organisationId: 1, email: 'v2@t.local' })}`;
      const other = await one(
        "INSERT INTO applicants(organisation_id,full_name,email,password_hash) SELECT organisation_id,'Other',$1,'x' FROM applicants WHERE id=$2 RETURNING id",
        [`${tag}-cr-${closed}@t.local`, applicant]
      );
      const post = (url: string, cookie: string, body: unknown) =>
        fetch(`${base}${url}`, {
          method: 'POST',
          headers: { Cookie: cookie, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      try {
        const supervisorCookie = staff(supervisor, 'dn_supervisor');
        const ownCookie = applicantCookie(applicant);
        const upload = await attachment();
        const response = await post(`/api/meetings/${meetingId}/report`, supervisorCookie, {
          uploadAssetId: upload.assetId,
        });
        assert.equal(response.status, closed ? 409 : 200);
        if (!closed) {
          const replacement = await attachment(agent);
          assert.equal(
            (
              await post(`/api/meetings/${meetingId}/report`, staff(agent, 'dn_agent'), {
                uploadAssetId: replacement.assetId,
              })
            ).status,
            200
          );
          const versions = (
            await pool.query(
              "SELECT file_url,is_current FROM document_versions WHERE owner_type='meeting_report' AND owner_id=$1 ORDER BY id",
              [meetingId]
            )
          ).rows;
          assert.deepEqual(
            versions.map((v) => [v.file_url, v.is_current]),
            [
              [upload.fileUrl, false],
              [replacement.fileUrl, true],
            ]
          );
          assert.equal(
            (
              await post(`/api/meetings/${meetingId}/report`, staff(assistant, 'assistant_dn'), {
                uploadAssetId: upload.assetId,
              })
            ).status,
            403
          );
        }
        const detail = await fetch(`${base}/api/meetings/${meetingId}`, {
          headers: { Cookie: ownCookie },
        });
        assert.equal(detail.status, 200);
        const report = (await detail.json()) as ApplicantBundleMeeting;
        assert.ok(report.crDocumentUrl);
        assert.equal(report.canSubmitSignedReport, !closed);
        const signed = await attachment(null);
        assert.equal(
          (
            await post(`/api/meetings/${meetingId}/signed-report`, applicantCookie(other.id), {
              uploadAssetId: signed.assetId,
            })
          ).status,
          404
        );
        assert.equal(
          (
            await post(`/api/meetings/${meetingId}/signed-report`, ownCookie, {
              uploadAssetId: signed.assetId,
            })
          ).status,
          closed ? 409 : 200
        );
        if (!closed) {
          assert.equal(
            (
              await post(`/api/meetings/${meetingId}/report`, supervisorCookie, {
                uploadAssetId: (await attachment()).assetId,
              })
            ).status,
            409
          );
          await assertEvidenceAvailability(
            'meeting_report',
            meetingId,
            report.crDocumentUrl!,
            'finalizePreliminaryReport',
            () => workflow.finalizePreliminaryReport(meetingId, supervisor, upload),
            /MEETING_REPORT_MISSING/
          );
          await assertEvidenceAvailability(
            'meeting_report_signed',
            meetingId,
            signed.fileUrl,
            'finalizePreliminaryReport',
            () => workflow.finalizePreliminaryReport(meetingId, supervisor, upload),
            /MEETING_SIGNED_REPORT_REQUIRED/
          );
          const final = await attachment();
          assert.equal(
            (
              await post(
                `/api/preliminary-workflow/meetings/${meetingId}/final-report`,
                staff(agent, 'dn_agent'),
                { uploadAssetId: final.assetId }
              )
            ).status,
            403
          );
          const finals = await Promise.all([
            post(`/api/preliminary-workflow/meetings/${meetingId}/final-report`, supervisorCookie, {
              uploadAssetId: final.assetId,
            }),
            post(`/api/preliminary-workflow/meetings/${meetingId}/final-report`, supervisorCookie, {
              uploadAssetId: final.assetId,
            }),
          ]);
          assert.deepEqual(finals.map((r) => r.status).sort(), [200, 409]);
          assert.equal(
            (
              await post(
                `/api/preliminary-workflow/meetings/${meetingId}/final-report`,
                supervisorCookie,
                { uploadAssetId: (await attachment()).assetId }
              )
            ).status,
            409
          );
          const completed = (await (
            await fetch(`${base}/api/meetings/${meetingId}`, { headers: { Cookie: ownCookie } })
          ).json()) as ApplicantBundleMeeting;
          assert.equal(completed.finalCrDocumentUrl, final.fileUrl);
          assert.equal(completed.canSubmitSignedReport, false);
          assert.ok(completed.crDocumentUrl);
          assert.equal(completed.signedCrDocumentUrl, signed.fileUrl);
          const evidence = (
            await pool.query(
              "SELECT owner_type,file_url FROM document_versions WHERE owner_id=$1 AND is_current=true AND owner_type IN ('meeting_report','meeting_report_signed','orientation_report_final')",
              [meetingId]
            )
          ).rows;
          assert.equal(evidence.length, 3);
          assert.equal(new Set(evidence.map((v) => v.file_url)).size, 3);
        }
        for (const cookie of [
          supervisorCookie,
          staff(agent, 'dn_agent'),
          staff(supervisor, 'SU'),
          ownCookie,
        ]) {
          const file = await fetch(`${base}${report.crDocumentUrl}`, {
            headers: { Cookie: cookie },
          });
          assert.equal(file.status, 200);
          assert.match(await file.text(), /^%PDF/);
          const access = await post(`${report.crDocumentUrl}/access`, cookie, {
            disposition: 'attachment',
          });
          assert.equal(access.status, 200);
          const grant = (await access.json()) as { url: string };
          const download = await fetch(`${base}${grant.url}`);
          assert.equal(download.status, 200);
          assert.match(download.headers.get('content-disposition')!, /^attachment/);
          await download.arrayBuffer();
        }
        assert.equal(
          (
            await fetch(`${base}${report.crDocumentUrl}`, {
              headers: { Cookie: applicantCookie(other.id) },
            })
          ).status,
          404
        );
        assert.equal(
          (
            await post(`${report.crDocumentUrl}/access`, applicantCookie(other.id), {
              disposition: 'attachment',
            })
          ).status,
          404
        );
        assert.equal(
          (await view.getPreliminaryWorkflow(requestId)).preliminaryMeeting!.canUploadReport,
          false
        );
        if (closed) {
          assert.equal(
            (
              await post(
                `/api/preliminary-workflow/meetings/${meetingId}/final-report`,
                supervisorCookie,
                { uploadAssetId: (await attachment()).assetId }
              )
            ).status,
            409
          );
          const evidence = (await view.getPreliminaryWorkflow(requestId)).closure!;
          assert.equal(evidence.status, 'signed_returned');
          assert.ok(evidence.draftDocumentUrl);
          assert.ok(evidence.signedDocumentUrl);
          for (const address of [evidence.draftDocumentUrl, evidence.signedDocumentUrl]) {
            for (const cookie of [
              supervisorCookie,
              staff(supervisor, 'SU'),
              staff(reception, 'reception'),
              staff(reception, 'assistant_dg'),
            ]) {
              const response = await fetch(`${base}${address}`, { headers: { Cookie: cookie } });
              assert.equal(
                response.status,
                200,
                'closed M3 closure evidence remains readable by existing staff policy'
              );
              assert.match(await response.text(), /^%PDF/);
            }
            for (const cookie of [ownCookie, applicantCookie(other.id)]) {
              const expected: number =
                cookie === ownCookie && address === evidence.signedDocumentUrl ? 200 : 404;
              assert.equal(
                (await fetch(`${base}${address}`, { headers: { Cookie: cookie } })).status,
                expected
              );
              assert.equal(
                (await post(`${address}/access`, cookie, { disposition: 'attachment' })).status,
                expected
              );
            }
          }
        }
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve()))
        );
      }
    }
    before(async () => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
      [
        workflow,
        view,
        phaseSvc,
        meetingSvc,
        negotiation,
        reports,
        evaluation,
        courrier,
        dn,
        teams,
        legal,
        closure,
      ] = await Promise.all([
        import('./preliminary-workflow.service.js'),
        import('./preliminary-workflow.view.js'),
        import('../phases/phases.service.js'),
        import('../meetings/meetings.service.js'),
        import('../meetings/meeting-negotiation.service.js'),
        import('../meetings/meeting-signed-report.service.js'),
        import('../preliminary-evaluation/preliminary-evaluation.service.js'),
        import('../courrier-tasks/courrier-tasks.service.js'),
        import('../dn-annotation/dn-annotation.service.js'),
        import('../dossier-teams/dossier-teams.service.js'),
        import('../legal-decisions/legal-decisions.service.js'),
        import('../phase-closure/phase-closure.service.js'),
      ]);
      const { db } = await import('../../shared/db/index.js');
      closePool = () => db.$client.end();
      root = (await import('../../shared/uploads-root.js')).UPLOADS_ROOT;
      const user = async (role: string) => {
        const code = `${tag}${++n}`;
        const r = await one(
          'INSERT INTO users(employee_code,full_name,email) VALUES ($1,$1,$2) RETURNING id',
          [code, `${code}@t.local`]
        );
        await pool.query('INSERT INTO user_roles(user_id,role) VALUES ($1,$2)', [r.id, role]);
        return r.id as number;
      };
      supervisor = await user('dn_supervisor');
      agent = await user('dn_agent');
      assistant = await user('assistant_dn');
      dj = await user('assistant_dj');
      reception = await user('reception');
      const org = await one(
        "INSERT INTO organisations(name,normalized_name,legal_address) VALUES ($1,$1,'L') RETURNING id",
        [tag]
      );
      applicant = (
        await one(
          "INSERT INTO applicants(organisation_id,full_name,email,password_hash) VALUES ($1,'P',$2,'x') RETURNING id",
          [org.id, `${tag}@t.local`]
        )
      ).id;
      requestId = (
        await one(
          "INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES ($1,$2,$3,'issuance','pending_review') RETURNING id",
          [tag, applicant, org.id]
        )
      ).id;
      await pool.query(
        "INSERT INTO dg_circuit_documents(request_id,entity_type,status) VALUES ($1,'intake_request','pending_review'),($1,'dn_director_annotation','pending_review')",
        [requestId]
      );
      const template = await attachment();
      await pool.query(
        "INSERT INTO document_templates(key,label,file_url,mime_type,active) VALUES ('preliminary_evaluation_declaration','V2 form',$1,'application/pdf',true) ON CONFLICT(key) DO UPDATE SET file_url=excluded.file_url,active=true",
        [template.fileUrl]
      );
    });
    after(async () => {
      if (pool) {
        const ids = (
          await pool.query(
            "SELECT id,storage_key FROM upload_assets WHERE id=ANY($1::int[]) OR (module_hint IN ('dn-annotation','preliminary-eval') AND original_name='v2.pdf')",
            [assetIds]
          )
        ).rows;
        for (const a of ids) await unlink(path.join(root, a.storage_key)).catch(() => undefined);
      }
      await pool?.end();
      await closePool?.();
    });
    it('enforces every artifact gate, then closes only on the signed closure courrier', async () => {
      const phase = await phaseSvc.openPreliminaryPhase(requestId, supervisor);
      const phaseId = phase.id;
      const proposal = { memberIds: [agent], proposedApprovalNumber: 'PROPOSED-V2' };
      await assert.rejects(
        teams.saveTeamProposal(requestId, supervisor, proposal),
        /PRE_EVALUATION_DN_RETURN_REQUIRED/
      );
      await assert.rejects(evaluation.makeAvailable(phaseId, supervisor), /ORIENTATION/);
      await assert.rejects(
        meetingSvc.scheduleMeeting({
          phaseId,
          meetingType: 'preliminary',
          dnAgentId: agent,
          actorUserId: supervisor,
          scheduledAt: '2035-01-02T10:00:00Z',
        }),
        /FINAL_TEAM_REQUIRED/
      );
      const orientation = (
        await meetingSvc.scheduleMeeting({
          phaseId,
          meetingType: 'orientation',
          dnAgentId: agent,
          actorUserId: supervisor,
          scheduledAt: '2035-01-01T10:00:00Z',
        })
      ).meeting;
      await negotiation.confirmMeeting(orientation.id, applicant);
      await meetingSvc.markMeetingStatus(orientation.id, supervisor, 'held');
      await meetingSvc.attachMeetingReport(orientation.id, supervisor, await attachment());
      await assert.rejects(evaluation.makeAvailable(phaseId, supervisor), /ORIENTATION/);
      await reports.submitSignedMeetingReport(orientation.id, applicant, await attachment(null));
      await workflow.finalizeOrientationReport(orientation.id, supervisor, await attachment());
      await assert.rejects(
        workflow.finalizeOrientationReport(orientation.id, supervisor, await attachment()),
        /ORIENTATION_REPORT_ALREADY_FINALIZED/
      );
      await evaluation.makeAvailable(phaseId, supervisor);
      await evaluation.submit(phaseId, await attachment(null));
      const first = `pre_evaluation:${requestId}`;
      await courrier.confirmPrintedForSignature(first, reception);
      await courrier.returnSigned(first, await attachment(reception), reception);
      const dnTask = `pre_evaluation_dn_annotation:${requestId}`;
      assert.ok((await dn.listDnAnnotationTasks({})).items.some((t) => t.id === dnTask));
      await assert.rejects(
        teams.saveTeamProposal(requestId, supervisor, proposal),
        /PRE_EVALUATION_DN_RETURN_REQUIRED/
      );
      await dn.sendToDirector(dnTask, assistant);
      await dn.returnAnnotated(dnTask, await attachment(assistant), assistant);
      await teams.saveTeamProposal(requestId, supervisor, proposal);
      assert.equal(
        (await view.getPreliminaryWorkflow(requestId)).teamProposal!.proposalDocumentInvalidated,
        false
      );
      await assert.rejects(
        workflow.recordProposalCiValidation(requestId, supervisor),
        /PROPOSAL_DOCUMENT_REQUIRED/
      );
      await assert.rejects(
        workflow.sendValidatedProposalToDg(requestId, assistant),
        /CI_VALIDATION_REQUIRED/
      );
      await workflow.uploadProposalDocument(requestId, supervisor, await attachment());
      await teams.saveTeamProposal(requestId, supervisor, {
        ...proposal,
        proposedApprovalNumber: 'UPDATED-V2',
      });
      assert.equal(
        (await view.getPreliminaryWorkflow(requestId)).teamProposal!.proposalDocumentUrl,
        null
      );
      assert.equal(
        (await view.getPreliminaryWorkflow(requestId)).teamProposal!.proposalDocumentInvalidated,
        true
      );
      await assert.rejects(
        workflow.recordProposalCiValidation(requestId, supervisor),
        /PROPOSAL_DOCUMENT_REQUIRED/
      );
      await workflow.uploadProposalDocument(requestId, supervisor, await attachment());
      assert.equal(
        (await view.getPreliminaryWorkflow(requestId)).teamProposal!.proposalDocumentInvalidated,
        false
      );
      const proposalForCi = (await view.getPreliminaryWorkflow(requestId)).teamProposal!;
      await assertEvidenceAvailability(
        'dossier_team_proposal',
        proposalForCi.id,
        proposalForCi.proposalDocumentUrl!,
        'validateCi',
        () => workflow.recordProposalCiValidation(requestId, supervisor),
        /PROPOSAL_DOCUMENT_REQUIRED/
      );
      await pool.query('UPDATE users SET active=false WHERE id=$1', [agent]);
      try {
        assert.equal((await view.getPreliminaryWorkflow(requestId)).capabilities.validateCi, false);
        await assert.rejects(
          workflow.recordProposalCiValidation(requestId, supervisor),
          /TEAM_MEMBER_INELIGIBLE/
        );
      } finally {
        await pool.query('UPDATE users SET active=true WHERE id=$1', [agent]);
      }
      await pool.query("DELETE FROM user_roles WHERE user_id=$1 AND role='dn_agent'", [agent]);
      try {
        assert.equal((await view.getPreliminaryWorkflow(requestId)).capabilities.validateCi, false);
        await assert.rejects(
          workflow.recordProposalCiValidation(requestId, supervisor),
          /TEAM_MEMBER_INELIGIBLE/
        );
      } finally {
        await pool.query("INSERT INTO user_roles(user_id,role) VALUES ($1,'dn_agent')", [agent]);
      }
      const validations = await Promise.allSettled([
        workflow.recordProposalCiValidation(requestId, supervisor),
        workflow.recordProposalCiValidation(requestId, supervisor),
      ]);
      assert.equal(validations.filter((r) => r.status === 'fulfilled').length, 1);
      await assert.rejects(
        teams.saveTeamProposal(requestId, supervisor, proposal),
        /TEAM_PROPOSAL_FROZEN/
      );
      await assert.rejects(
        workflow.uploadProposalDocument(requestId, supervisor, await attachment()),
        /TEAM_PROPOSAL_FROZEN/
      );
      await assert.rejects(
        workflow.recordProposalCiValidation(requestId, supervisor),
        /CI_ALREADY_VALIDATED/
      );
      assert.equal(await legal.getLegalDecisionTask(requestId), null);
      await assertEvidenceAvailability(
        'dossier_team_proposal',
        proposalForCi.id,
        proposalForCi.proposalDocumentUrl!,
        'sendProposalToDg',
        () => workflow.sendValidatedProposalToDg(requestId, assistant),
        /PROPOSAL_DOCUMENT_REQUIRED/
      );
      await workflow.sendValidatedProposalToDg(requestId, assistant);
      const second = `pre_evaluation_proposal:${requestId}`;
      const printed = await Promise.allSettled([
        courrier.confirmPrintedForSignature(second, reception),
        courrier.confirmPrintedForSignature(second, reception),
      ]);
      assert.equal(printed.filter((r) => r.status === 'fulfilled').length, 1);
      const secondReturn = await attachment(reception);
      const trigger = `prelim_fail_${Date.now()}`;
      await pool.query(
        `CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='LEGAL_DECISION_TASK_OPENED' AND NEW.request_id=${requestId} THEN RAISE EXCEPTION 'V2 audit failure'; END IF; RETURN NEW; END $$`
      );
      await pool.query(
        `CREATE TRIGGER ${trigger} BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION ${trigger}()`
      );
      try {
        await assert.rejects(courrier.returnSigned(second, secondReturn, reception));
      } finally {
        await pool.query(`DROP TRIGGER ${trigger} ON audit_logs`);
        await pool.query(`DROP FUNCTION ${trigger}()`);
      }
      assert.equal(await legal.getLegalDecisionTask(requestId), null);
      assert.equal(
        (
          await one(
            "SELECT status FROM dg_circuit_documents WHERE request_id=$1 AND entity_type='pre_evaluation_proposal'",
            [requestId]
          )
        ).status,
        'in_signature_circuit'
      );
      assert.equal(
        (
          await one('SELECT linked_owner_type FROM upload_assets WHERE id=$1', [
            secondReturn.assetId,
          ])
        ).linked_owner_type,
        null
      );
      await courrier.returnSigned(second, secondReturn, reception);
      await assert.rejects(
        courrier.confirmPrintedForSignature(second, reception),
        /INVALID_CIRCUIT_TRANSITION/
      );
      const task = await legal.getLegalDecisionTask(requestId);
      assert.ok(task);
      assert.equal(task.sourceDocumentUrl, secondReturn.fileUrl);
      assert.equal(
        (
          await one('SELECT count(*)::int AS n FROM legal_decision_tasks WHERE request_id=$1', [
            requestId,
          ])
        ).n,
        1
      );
      await assert.rejects(
        legal.finalizeDossierTeam(requestId, supervisor, {
          memberIds: [agent],
          approvalNumber: 'FINAL-V2',
        }),
        /LEGAL_DECISION_REQUIRED/
      );
      await legal.uploadLegalDecision(task.id, dj, await attachment(dj));
      const legalForTeam = (await view.getPreliminaryWorkflow(requestId)).legalDecision!;
      await assertEvidenceAvailability(
        'legal_decision',
        legalForTeam.id,
        legalForTeam.decisionDocumentUrl!,
        'finalizeTeam',
        () =>
          legal.finalizeDossierTeam(requestId, supervisor, {
            memberIds: [agent],
            approvalNumber: 'FINAL-V2',
          }),
        /LEGAL_DECISION_REQUIRED/
      );
      await legal.finalizeDossierTeam(requestId, supervisor, {
        memberIds: [agent],
        approvalNumber: 'FINAL-V2',
      });
      assert.equal((await closure.getPhaseClosureState(phaseId)).readiness!.ready, false);
      const preliminary = (
        await meetingSvc.scheduleMeeting({
          phaseId,
          meetingType: 'preliminary',
          dnAgentId: agent,
          actorUserId: supervisor,
          scheduledAt: '2035-01-02T10:00:00Z',
        })
      ).meeting;
      await negotiation.confirmMeeting(preliminary.id, applicant);
      await meetingSvc.markMeetingStatus(preliminary.id, supervisor, 'held');
      const ready = await closure.getPhaseClosureState(phaseId);
      assert.equal(ready.readiness!.ready, false);
      assert.equal(ready.readiness!.blockerCode, 'PRELIMINARY_FINAL_REPORT_REQUIRED');
      await assert.rejects(
        workflow.finalizePreliminaryReport(preliminary.id, supervisor, await attachment()),
        /MEETING_REPORT_MISSING/
      );
      await checkFinalReportHttp(preliminary.id);
      const model = await view.getPreliminaryWorkflow(requestId);
      assert.equal(model.workflowStage, 'closure');
      assert.equal(model.request.reference, tag);
      assert.equal(model.request.organisationName, tag);
      assert.equal(model.request.applicantName, 'P');
      assert.equal(model.readiness.ready, true);
      assert.equal(model.capabilities.depositClosure, true);
      assert.equal(model.firstDgCircuit!.currentDocumentAvailable, true);
      for (const circuit of [
        model.firstDgCircuit,
        model.directorDnCircuit,
        model.secondDgCircuit,
      ]) {
        assert.match(circuit!.fileUrl!, /^\/api\/files\/\d+$/);
      }
      assert.equal(model.teamProposal!.members![0].id, agent);
      assert.ok(model.teamProposal!.members![0].fullName);
      assert.ok(model.teamProposal!.members![0].employeeCode);
      assert.equal(model.finalTeam!.members![0].id, agent);
      assert.ok(model.ciValidation!.validatedByName);
      assert.ok(model.preEvaluation!.templateFileUrl);
      const closedLegacy = view.derivePreliminaryWorkflow({
        ...model,
        phase: { ...model.phase!, status: 'closed' },
        orientation: { ...model.orientation!, finalCrDocumentUrl: null },
      });
      assert.equal(closedLegacy.nextAction, null);
      assert.equal(closedLegacy.orientationReport!.onSiteFinalizationAllowed, false);
      const { preliminaryReadinessBlocker } = await import('./preliminary-workflow.facts.js');
      for (const status of ['no_show', 'file_cancelled'] as const) {
        assert.equal(
          preliminaryReadinessBlocker({ ...model, orientation: { ...model.orientation!, status } }),
          'ORIENTATION_NOT_HELD'
        );
        assert.equal(
          preliminaryReadinessBlocker({
            ...model,
            preliminaryMeeting: { ...model.preliminaryMeeting!, status },
          }),
          'PRELIMINARY_MEETING_NOT_HELD'
        );
      }
      assert.equal(
        preliminaryReadinessBlocker({
          ...model,
          finalTeam: { ...model.finalTeam!, memberIds: [] },
        }),
        'FINAL_TEAM_REQUIRED'
      );
      const portal = await evaluation.getBundleForRequest(requestId, 'applicant');
      assert.equal(portal.orientation!.id, orientation.id);
      assert.equal(portal.preliminaryMeeting!.id, preliminary.id);
      assert.equal('workflow' in portal, false);
      assert.equal('negotiation' in portal.orientation!, false);
      const c = await closure.startPhaseClosure(phaseId, supervisor, await attachment());
      assert.equal((await one('SELECT status FROM phases WHERE id=$1', [phaseId])).status, 'open');
      await closure.markPhaseClosureInCircuit(c.id, reception);
      await closure.recordPhaseClosureReturn(c.id, reception, await attachment(reception));
      assert.equal(
        (await one('SELECT status FROM phases WHERE id=$1', [phaseId])).status,
        'closed'
      );
      await checkFinalReportHttp(preliminary.id, true);
      const audits = (
        await pool.query('SELECT action,request_id FROM audit_logs WHERE request_id=$1', [
          requestId,
        ])
      ).rows;
      for (const action of [
        'ORIENTATION_REPORT_FINALIZED',
        'PRE_EVALUATION_DN_CIRCUIT_CREATED',
        'PRE_EVALUATION_DN_RETURNED',
        'DOSSIER_TEAM_PROPOSAL_CI_VALIDATED',
        'PRE_EVALUATION_PROPOSAL_DG_CIRCUIT_CREATED',
      ])
        assert.ok(
          audits.some((a) => a.action === action && a.request_id === requestId),
          action
        );
    });
    it('serializes only applicant evidence over authenticated HTTP despite populated internal M3 artifacts', async () => {
      const [{ default: express }, { default: cookieParser }, jwt, guards] = await Promise.all([
        import('express'),
        import('cookie-parser'),
        import('../../shared/utils/jwt.js'),
        import('../../shared/guards/auth.middleware.js'),
      ]);
      const internal = await view.getPreliminaryWorkflow(requestId);
      const otherApplicant = await one(
        "INSERT INTO applicants(organisation_id,full_name,email,password_hash) SELECT organisation_id,'Other',$1,'x' FROM applicants WHERE id=$2 RETURNING id",
        [`${tag}-other@t.local`, applicant]
      );
      assert.ok(internal.teamProposal?.memberIds.length);
      assert.ok(internal.ciValidation?.validatedAt);
      assert.ok(internal.directorDnCircuit?.fileUrl);
      assert.ok(internal.secondDgCircuit?.fileUrl);
      assert.ok(internal.legalDecision?.id);
      assert.ok(internal.finalTeam?.memberIds.length);
      const app = express();
      app.use(cookieParser());
      app.use(
        '/api/preliminary-evaluation',
        (await import('../preliminary-evaluation/preliminary-evaluation.route.js')).default
      );
      const server = app.listen(0);
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;
      const read = (applicantId = applicant, suffix = `by-request/${requestId}`) =>
        fetch(`${base}/api/preliminary-evaluation/${suffix}`, {
          headers: {
            Cookie: `${guards.APPLICANT_ACCESS_TOKEN_COOKIE}=${jwt.signApplicantAccessToken({ kind: 'applicant', applicantId, organisationId: 1, email: 'v2@t.local' })}`,
          },
        });
      try {
        const response = await read();
        assert.equal(response.status, 200);
        const payload = (await response.json()) as PreliminaryPhaseBundle & {
          orientation: ApplicantBundleMeeting;
          preliminaryMeeting: ApplicantBundleMeeting;
        };
        assert.deepEqual(
          Object.keys(payload).sort(),
          [
            'phase',
            'meeting',
            'orientation',
            'preliminaryMeeting',
            'evaluation',
            'canSubmitDeclaration',
            'meetingHistory',
            'signedClosureDocument',
          ].sort()
        );
        assert.equal(payload.orientation.id, payload.meeting!.id);
        assert.equal(
          payload.orientation.finalCrDocumentUrl,
          internal.orientation!.finalCrDocumentUrl
        );
        assert.equal(payload.preliminaryMeeting.id, internal.preliminaryMeeting!.id);
        assert.equal(payload.canSubmitDeclaration, false);
        assert.equal(payload.orientation.canSubmitSignedReport, false);
        assert.equal(payload.preliminaryMeeting.canSubmitSignedReport, false);
        assert.deepEqual(payload.orientation.actions, []);
        assert.deepEqual(payload.preliminaryMeeting.actions, []);
        const serialized = JSON.stringify(payload);
        for (const field of [
          'circuit',
          'workflow',
          'memberIds',
          'proposedApprovalNumber',
          'proposalDocumentUrl',
          'ciValidation',
          'ciValidatedAt',
          'ciValidatedBy',
          'legalDecision',
          'legalTaskId',
          'finalTeam',
          'nextAction',
          'readiness',
          'blockerCode',
          'negotiation',
        ]) {
          assert.equal(Object.hasOwn(payload, field), false, field);
          assert.equal(serialized.includes(`"${field}"`), false, field);
        }
        for (const sensitive of [
          internal.teamProposal!.proposedApprovalNumber,
          internal.teamProposal!.proposalDocumentUrl,
          internal.directorDnCircuit!.fileUrl,
          internal.secondDgCircuit!.fileUrl,
          internal.legalDecision!.decisionDocumentUrl,
        ]) {
          if (sensitive)
            assert.equal(serialized.includes(JSON.stringify(sensitive)), false, sensitive);
        }
        assert.equal((await read(otherApplicant.id)).status, 404);
        const phaseId = internal.phase!.id.toString();
        assert.equal((await read(applicant, phaseId)).status, 200);
        assert.equal((await read(otherApplicant.id, phaseId)).status, 404);
        assert.equal((await read(applicant, '2000000000')).status, 404);
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve()))
        );
      }
    });
    it('returns a French business conflict for applicant and staff meeting commands on closed M3', async () => {
      const [{ default: express }, { default: cookieParser }, jwt, guards] = await Promise.all([
        import('express'),
        import('cookie-parser'),
        import('../../shared/utils/jwt.js'),
        import('../../shared/guards/auth.middleware.js'),
      ]);
      const model = await view.getPreliminaryWorkflow(requestId);
      assert.equal(model.phase!.status, 'closed');
      assert.equal(model.request.status, 'in_progress');
      const meetingId = model.orientation!.id;
      const before = await one('SELECT * FROM meetings WHERE id=$1', [meetingId]);
      const app = express();
      app.use(express.json());
      app.use(cookieParser());
      app.use('/api/meetings', (await import('../meetings/meetings.route.js')).default);
      const server = app.listen(0);
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;
      const applicantCookie = `${guards.APPLICANT_ACCESS_TOKEN_COOKIE}=${jwt.signApplicantAccessToken({ kind: 'applicant', applicantId: applicant, organisationId: 1, email: 'v2@t.local' })}`;
      const staffCookie = `${guards.ACCESS_TOKEN_COOKIE}=${jwt.signAccessToken({ kind: 'staff', userId: supervisor, employeeCode: 'V2', roles: ['dn_supervisor'] })}`;
      const commands = [
        { method: 'POST', path: 'confirm', cookie: applicantCookie, body: {} },
        {
          method: 'POST',
          path: 'propose-alternate',
          cookie: applicantCookie,
          body: { scheduledAt: '2037-01-01T10:00:00Z', remark: 'Autre disponibilité' },
        },
        { method: 'PATCH', path: 'status', cookie: staffCookie, body: { status: 'no_show' } },
        {
          method: 'POST',
          path: 'reschedule',
          cookie: staffCookie,
          body: { newScheduledAt: '2037-01-02T10:00:00Z' },
        },
      ];
      try {
        for (const command of commands) {
          const response = await fetch(`${base}/api/meetings/${meetingId}/${command.path}`, {
            method: command.method,
            headers: { Cookie: command.cookie, 'Content-Type': 'application/json' },
            body: JSON.stringify(command.body),
          });
          assert.equal(response.status, 409, command.path);
          assert.deepEqual(
            await response.json(),
            {
              code: 'PRELIMINARY_NOT_OPEN',
              message: 'La phase préliminaire doit être ouverte.',
            },
            command.path
          );
        }
        assert.deepEqual(await one('SELECT * FROM meetings WHERE id=$1', [meetingId]), before);
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve()))
        );
      }
    });
    it('supports on-site signatures, rescheduling failures, and evidence-based legacy recovery', async () => {
      const key = `${tag}-onsite`;
      const org = await one(
        "INSERT INTO organisations(name,normalized_name,legal_address) VALUES ($1,$1,'L') RETURNING id",
        [key]
      );
      const req = await one(
        "INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status) VALUES ($1,$2,$3,'issuance','in_progress') RETURNING id",
        [key, applicant, org.id]
      );
      const phase = await one(
        "INSERT INTO phases(request_id,phase_code) VALUES ($1,'M3') RETURNING id",
        [req.id]
      );
      const schedule = (date: string) =>
        meetingSvc.scheduleMeeting({
          phaseId: phase.id,
          meetingType: 'orientation',
          dnAgentId: agent,
          actorUserId: supervisor,
          scheduledAt: date,
        });
      const first = (await schedule('2036-01-01T10:00:00Z')).meeting;
      await negotiation.confirmMeeting(first.id, applicant);
      await meetingSvc.markMeetingStatus(first.id, supervisor, 'no_show');
      assert.equal((await closure.getPhaseClosureState(phase.id)).readiness!.ready, false);
      const replacement = (
        await meetingSvc.rescheduleMeeting(first.id, supervisor, '2036-01-02T10:00:00Z')
      ).meeting;
      await negotiation.confirmMeeting(replacement.id, applicant);
      await meetingSvc.markMeetingStatus(replacement.id, supervisor, 'file_cancelled');
      assert.equal(
        (await one('SELECT status FROM requests WHERE id=$1', [req.id])).status,
        'in_progress'
      );
      const last = (await schedule('2036-01-03T10:00:00Z')).meeting;
      const applicantHistory = await evaluation.getBundleForRequest(req.id, 'applicant');
      assert.equal(applicantHistory.orientation!.id, last.id);
      assert.equal(applicantHistory.meeting!.id, last.id);
      assert.deepEqual(
        applicantHistory.meetingHistory!.orientation.map((m) => [m.id, m.status]),
        [
          [replacement.id, 'file_cancelled'],
          [first.id, 'rescheduled'],
        ]
      );
      assert.deepEqual(applicantHistory.meetingHistory!.preliminary, []);
      for (const historical of applicantHistory.meetingHistory!.orientation) {
        assert.deepEqual(
          Object.keys(historical).sort(),
          ['id', 'meetingType', 'scheduledAt', 'location', 'status', 'confirmationStatus'].sort()
        );
      }
      assert.equal(applicantHistory.canSubmitDeclaration, false);
      const historyModel = await view.getPreliminaryWorkflow(req.id);
      assert.equal(historyModel.orientation!.id, last.id);
      assert.deepEqual(
        historyModel.meetingHistory!.orientation.map((m) => [m.id, m.status]),
        [
          [replacement.id, 'file_cancelled'],
          [first.id, 'rescheduled'],
        ]
      );
      assert.deepEqual(historyModel.meetingHistory!.preliminary, []);
      await assert.rejects(
        meetingSvc.rescheduleMeeting(replacement.id, supervisor, '2036-01-04T10:00:00Z'),
        /M3_MEETING_ALREADY_EXISTS/
      );
      await negotiation.confirmMeeting(last.id, applicant);
      await meetingSvc.markMeetingStatus(last.id, supervisor, 'held');
      const source = await one(
        "INSERT INTO dg_circuit_documents(request_id,entity_type,status) VALUES ($1,'pre_evaluation','in_signature_circuit') RETURNING id",
        [req.id]
      );
      await assert.rejects(
        courrier.returnSigned(`pre_evaluation:${req.id}`, await attachment(reception), reception),
        /ORIENTATION_FINAL_REPORT_REQUIRED/
      );
      assert.equal(
        (
          await one(
            "SELECT count(*)::int n FROM dg_circuit_documents WHERE request_id=$1 AND entity_type='pre_evaluation_dn_annotation'",
            [req.id]
          )
        ).n,
        0
      );
      const final = await attachment();
      await workflow.finalizeOrientationReport(last.id, supervisor, final);
      assert.equal(
        (
          await one('SELECT cr_document_url,signed_cr_document_url FROM meetings WHERE id=$1', [
            last.id,
          ])
        ).cr_document_url,
        null
      );
      await assert.rejects(
        reports.submitSignedMeetingReport(last.id, applicant, await attachment(null)),
        /ORIENTATION_REPORT_ALREADY_FINALIZED/
      );
      await assert.rejects(
        meetingSvc.attachMeetingReport(last.id, supervisor, await attachment()),
        /MEETING_REPORT_FROZEN_SIGNED/
      );
      await evaluation.makeAvailable(phase.id, supervisor);
      assert.equal(
        (await evaluation.getBundleForRequest(req.id, 'applicant')).canSubmitDeclaration,
        true
      );
      await pool.query("UPDATE requests SET status='cancelled' WHERE id=$1", [req.id]);
      const cancelled = await evaluation.getBundleForRequest(req.id, 'applicant');
      assert.equal(cancelled.canSubmitDeclaration, false);
      assert.deepEqual((cancelled.orientation as ApplicantBundleMeeting).actions, []);
      await pool.query("UPDATE requests SET status='in_progress' WHERE id=$1", [req.id]);
      await pool.query(
        "UPDATE meetings SET status='no_show',final_cr_document_url=null,final_cr_uploaded_at=null,final_cr_uploaded_by=null WHERE id=$1",
        [last.id]
      );
      assert.equal(
        (await evaluation.getBundleForRequest(req.id, 'applicant')).canSubmitDeclaration,
        false
      );
      await pool.query("UPDATE meetings SET status='held' WHERE id=$1", [last.id]);
      assert.equal(
        (await evaluation.getBundleForRequest(req.id, 'applicant')).canSubmitDeclaration,
        false
      );
      await pool.query(
        'UPDATE meetings SET final_cr_document_url=$2,final_cr_uploaded_at=now(),final_cr_uploaded_by=$3 WHERE id=$1',
        [last.id, final.fileUrl, supervisor]
      );
      // Reproduce a genuine returned DG file predating the new DN circuit.
      await pool.query("UPDATE dg_circuit_documents SET status='pending_review' WHERE id=$1", [
        source.id,
      ]);
      const evidence = await attachment(reception);
      await pool.query(
        "UPDATE upload_assets SET linked_owner_type='dg_circuit_document',linked_owner_id=$1,linked_at=now() WHERE id=$2",
        [source.id, evidence.assetId]
      );
      await pool.query(
        "INSERT INTO document_versions(owner_type,owner_id,file_url,mime_type,uploaded_by,is_current) VALUES ('dg_circuit_document',$1,$2,'application/pdf',$3,true)",
        [source.id, evidence.fileUrl, reception]
      );
      const { ensurePreEvaluationDnCircuit } = await import('./preliminary-circuits.js');
      const recovered = await Promise.all([
        ensurePreEvaluationDnCircuit(req.id, assistant),
        ensurePreEvaluationDnCircuit(req.id, assistant),
      ]);
      assert.equal(recovered[0].id, recovered[1].id);
      assert.equal(recovered[0].status, 'submitted');
      assert.equal(await legal.getLegalDecisionTask(req.id), null);
      await pool.query("UPDATE phases SET status='closed',closed_at=now() WHERE id=$1", [phase.id]);
      await assert.rejects(ensurePreEvaluationDnCircuit(req.id, assistant), /PRELIMINARY_NOT_OPEN/);
      const portal = await evaluation.getBundleForRequest(req.id, 'applicant');
      assert.equal(portal.canSubmitDeclaration, false);
      assert.equal(portal.orientation!.finalCrDocumentUrl, final.fileUrl);
      assert.equal(
        (portal.orientation as { canSubmitSignedReport: boolean }).canSubmitSignedReport,
        false
      );
      assert.equal((await view.getPreliminaryWorkflow(req.id)).nextAction, null);
    });
    it('enforces supervisor authority through real HTTP guards and restricts internal reads', async () => {
      const [{ default: express }, { default: cookieParser }, jwt, guards] = await Promise.all([
        import('express'),
        import('cookie-parser'),
        import('../../shared/utils/jwt.js'),
        import('../../shared/guards/auth.middleware.js'),
      ]);
      const app = express();
      app.use(express.json());
      app.use(cookieParser());
      app.use(
        '/api/preliminary-workflow',
        (await import('./preliminary-workflow.route.js')).default
      );
      app.use('/api/phases', (await import('../phases/phases.route.js')).default);
      app.use(
        '/api/preliminary-evaluation',
        (await import('../preliminary-evaluation/preliminary-evaluation.route.js')).default
      );
      app.use('/api/meetings', (await import('../meetings/meetings.route.js')).default);
      app.use('/api', (await import('../dossier-teams/dossier-teams.route.js')).default);
      const server = app.listen(0);
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;
      const cookie = (id: number, role: string) =>
        `${guards.ACCESS_TOKEN_COOKIE}=${jwt.signAccessToken({ kind: 'staff', userId: id, employeeCode: 'V2', roles: [role] })}`;
      const m = await one(
        "SELECT id,phase_id FROM meetings WHERE phase_id IN (SELECT id FROM phases WHERE request_id=$1) AND meeting_type='orientation'",
        [requestId]
      );
      const paths = [
        `/api/phases/requests/${requestId}/start-preliminary-phase`,
        `/api/preliminary-evaluation/${m.phase_id}/make-available`,
        `/api/preliminary-workflow/meetings/${m.id}/final-report`,
        `/api/preliminary-workflow/requests/${requestId}/proposal-document`,
        `/api/preliminary-workflow/requests/${requestId}/ci-validation`,
        `/api/meetings/${m.id}/reschedule`,
        `/api/meetings/${m.id}/alternate/accept`,
      ];
      try {
        for (const url of paths) {
          const response = await fetch(base + url, {
            method: 'POST',
            headers: { Cookie: cookie(agent, 'dn_agent'), 'Content-Type': 'application/json' },
            body: '{}',
          });
          assert.equal(response.status, 403, url);
        }
        const schedule = await fetch(base + '/api/meetings', {
          method: 'POST',
          headers: { Cookie: cookie(agent, 'dn_agent'), 'Content-Type': 'application/json' },
          body: JSON.stringify({ meetingType: 'orientation' }),
        });
        assert.equal(schedule.status, 403);
        const proposal = await fetch(base + `/api/requests/${requestId}/team-proposal`, {
          method: 'PUT',
          headers: { Cookie: cookie(agent, 'dn_agent'), 'Content-Type': 'application/json' },
          body: '{}',
        });
        assert.equal(proposal.status, 403);
        for (const [actor, role] of [
          [supervisor, 'dn_supervisor'],
          [1, 'SU'],
        ] as const) {
          const response = await fetch(base + paths[2], {
            method: 'POST',
            headers: { Cookie: cookie(actor, role), 'Content-Type': 'application/json' },
            body: '{}',
          });
          assert.notEqual(response.status, 403);
          assert.notEqual(response.status, 401);
        }
        const send = await fetch(
          base + `/api/preliminary-workflow/requests/${requestId}/send-proposal-to-dg`,
          { method: 'POST', headers: { Cookie: cookie(supervisor, 'dn_supervisor') } }
        );
        assert.equal(send.status, 403);
        const internal = await fetch(base + `/api/preliminary-workflow/requests/${requestId}`, {
          headers: { Cookie: cookie(dj, 'assistant_dj') },
        });
        assert.equal(internal.status, 403);
        const applicantCookie = `${guards.APPLICANT_ACCESS_TOKEN_COOKIE}=${jwt.signApplicantAccessToken({ kind: 'applicant', applicantId: applicant, organisationId: 1, email: 'v2@t.local' })}`;
        const applicantRead = await fetch(
          base + `/api/preliminary-workflow/requests/${requestId}`,
          { headers: { Cookie: applicantCookie } }
        );
        assert.equal(applicantRead.status, 401);
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((e) => (e ? reject(e) : resolve()))
        );
      }
    });
  }
);
