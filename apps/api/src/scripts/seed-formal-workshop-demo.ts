/** One local browser-test dossier. Reruns preserve progress; no reset/deletion. */
import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import pg from 'pg';
import { db } from '../shared/db/index.js';
import { UPLOADS_ROOT } from '../shared/uploads-root.js';
import { escapeHtml, renderHtmlToPdf } from '../shared/pdf/html-pdf.js';
import { openFormalPhase, getBundleForRequest, submitFormalLetter } from '../modules/formal-request/formal-request.service.js';
import { prepareUploadAttachment } from '../modules/uploads/upload-attachment.js';
import { phaseClosureReadiness } from '../modules/phase-closure/phase-closure.policy.js';

const REFERENCE = 'DEMO-FORMAL-RECON3-001';
const ORGANISATION = 'demo-formal-recon3-browser';
const PASSWORD = 'DemoFormal2026!';
const EMAIL = 'postulant.formal-recon3@example.test';
const DN = 'DEMO-FORMAL-DN';
const DG = 'DEMO-FORMAL-DG';
const output = path.resolve(process.cwd(), '../../artifacts/formal-recon3-browser');
const documents = [
  ['00-lettre-facultative.pdf', 'Lettre de demande officielle - facultative', 'Déposée initialement. Elle ne suffit pas à débloquer la réunion formelle.'],
  ['01-formulaire-010.pdf', 'DN-AIR-R2-3-F-E-010 - Demande d’agrément OMA', 'Formulaire obligatoire. Organisme fictif : Atelier OMA Démonstration. Responsable : Postulant Démonstration. Activité : entretien aéronautique pour essai logiciel.'],
  ['02-formulaire-010-retour-DG.pdf', 'Formulaire 010 - retour signé DG', 'Copie de démonstration du retour annoté et signé DG. À déposer après la mise en circuit du formulaire 010.'],
  ['03-CR-formel-prepare.pdf', 'Compte rendu de la réunion formelle - préparé DN', 'Réunion tenue. Examen de la demande et présentation de l’organisme. Version à transmettre au postulant pour signature.'],
  ['04-CR-formel-signe-postulant.pdf', 'Compte rendu formel - signé par le postulant', 'Le représentant fictif confirme avoir pris connaissance du compte rendu. Signature simulée : Postulant Démonstration.'],
  ['05-CR-formel-final.pdf', 'Compte rendu formel - version finale DN', 'Version finale de démonstration après réception du CR signé du postulant. Approbation simulée : Chef de service DN.'],
  ['06-cloture-M4-non-signee.pdf', 'Courrier de clôture Phase II - non signé', 'PROJET NON SIGNÉ. Le dépôt et la mise en circuit de ce document doivent laisser M4 ouvert.'],
  ['07-cloture-M4-retour-signe.pdf', 'Courrier de clôture Phase II - retour signé', 'Retour signé de démonstration. Sa réception officielle doit clôturer M4 et rendre l’ouverture de M5 possible.'],
] as const;

async function main() {
  const target = new URL(process.env.DATABASE_URL ?? '');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)
    || decodeURIComponent(target.pathname.slice(1)) !== 'aidn-v2'
    || process.env.NODE_ENV === 'production') throw new Error('This fixture requires the inspected local aidn-v2 database.');
  const client = new pg.Client({ connectionString: target.toString() });
  await client.connect();
  try {
    const check = await client.query<{ definition: string }>("SELECT pg_get_constraintdef(oid) definition FROM pg_constraint WHERE conname='meetings_final_cr_coherent'");
    if (!check.rows[0]?.definition.includes("'formal'")) throw new Error('Migration0020 must be applied before creating this scenario.');
    await fs.mkdir(output, { recursive: true });
    for (const [name, title, text] of documents) {
      const html = `<html lang="fr"><meta charset="utf-8"><style>body{font:16px Arial;padding:48px;color:#18374b}h1{font-size:24px}aside{padding:16px;border:2px solid #b45309;color:#92400e}p{line-height:1.7}</style><body><aside>DONNÉES FICTIVES - DÉMONSTRATION UNIQUEMENT - SANS VALEUR OFFICIELLE</aside><h1>${escapeHtml(title)}</h1><p>Dossier : ${REFERENCE}</p><p>${escapeHtml(text)}</p><p>Organisme : DEMO - Atelier OMA Formal RECON-3<br>Postulant : ${EMAIL}</p><hr><small>Pièce d’essai pour le parcours navigateur FORMAL-RECON-3.</small></body></html>`;
      await fs.writeFile(path.join(output, name), await renderHtmlToPdf(html));
    }
    const hash = await bcrypt.hash(PASSWORD, 12);
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('demo:formal-recon3-browser'))");
    // Local resets can retain audit/version history while restarting sequences.
    // Reserve fresh identities beyond that history, without rewriting any record.
    const history = await client.query<{ floor: string }>("SELECT GREATEST(COALESCE((SELECT max(entity_id) FROM audit_logs),0),COALESCE((SELECT max(request_id) FROM audit_logs),0),COALESCE((SELECT max(owner_id) FROM document_versions),0))::text AS floor");
    for (const table of ['requests', 'phases', 'dg_circuit_documents', 'meetings', 'formal_request_documents']) {
      const sequence = (await client.query<{ name: string }>('SELECT pg_get_serial_sequence($1,\'id\') name', [table])).rows[0].name;
      await client.query('SELECT setval($1::regclass,GREATEST(nextval($1::regclass),$2::bigint),true)', [sequence, history.rows[0].floor]);
    }
    const staff = async (code: string, email: string, name: string, roles: string[]) => {
      const existing = await client.query<{ id: number; email: string }>('SELECT id,email FROM users WHERE employee_code=$1', [code]);
      if (existing.rows[0] && existing.rows[0].email !== email) throw new Error('Demo employee code is already used by another account.');
      const user = existing.rows[0] ?? (await client.query<{ id: number; email: string }>(
        'INSERT INTO users(employee_code,full_name,email,password_hash,first_login) VALUES($1,$2,$3,$4,false) RETURNING id,email', [code, name, email, hash])).rows[0];
      for (const role of roles) await client.query('INSERT INTO user_roles(user_id,role) VALUES($1,$2) ON CONFLICT(user_id,role) DO NOTHING', [user.id, role]);
      return user.id;
    };
    const dn = await staff(DN, 'dn.formal-recon3@example.test', 'DEMO - Chef de service DN', ['dn_supervisor']);
    const dg = await staff(DG, 'dg.formal-recon3@example.test', 'DEMO - Réception / Assistance DG', ['reception', 'assistant_dg']);
    let org = (await client.query<{ id: number }>('SELECT id FROM organisations WHERE normalized_name=$1', [ORGANISATION])).rows[0];
    if (!org) org = (await client.query<{ id: number }>("INSERT INTO organisations(name,normalized_name,legal_address,email) VALUES('DEMO - Atelier OMA Formal RECON-3',$1,'Adresse fictive - Libreville',$2) RETURNING id", [ORGANISATION, EMAIL])).rows[0];
    let applicant = (await client.query<{ id: number; organisation_id: number }>('SELECT id,organisation_id FROM applicants WHERE email=$1', [EMAIL])).rows[0];
    if (applicant && applicant.organisation_id !== org.id) throw new Error('Demo email belongs to another organisation.');
    if (!applicant) applicant = (await client.query<{ id: number; organisation_id: number }>("INSERT INTO applicants(organisation_id,full_name,email,password_hash,must_change_password) VALUES($1,'DEMO - Postulant Formal',$2,$3,false) RETURNING id,organisation_id", [org.id, EMAIL, hash])).rows[0];
    let request = (await client.query<{ id: number; organisation_id: number }>('SELECT id,organisation_id FROM requests WHERE reference=$1', [REFERENCE])).rows[0];
    if (request && request.organisation_id !== org.id) throw new Error('Demo reference belongs to another organisation.');
    if (!request) {
      request = (await client.query<{ id: number; organisation_id: number }>("INSERT INTO requests(reference,applicant_id,organisation_id,request_type,status,message) VALUES($1,$2,$3,'issuance','in_progress','Dossier fictif FORMAL-RECON-3 : lettre seule, Form010 manquant. Historique M3 simulé pour démarrer le test en Phase II.') RETURNING id,organisation_id", [REFERENCE, applicant.id, org.id])).rows[0];
      await client.query("INSERT INTO phases(request_id,phase_code,status,opened_at,closed_at,closure_note) VALUES($1,'M3','closed',now()-interval '7 days',now()-interval '1 day','Historique fictif de démonstration : commencer les essais en M4.')", [request.id]);
      await client.query("INSERT INTO audit_logs(user_id,request_id,entity_id,module,action,details) VALUES($1,$2,$2,'M4','DEMO_BROWSER_DATA_CREATED',$3)", [dn, request.id, { reference: REFERENCE, mock: true, initialState: 'letter-only', simulatedM3History: true }]);
    }
    await client.query('COMMIT');
    let phase = (await client.query<{ id: number }>("SELECT id FROM phases WHERE request_id=$1 AND phase_code='M4'", [request.id])).rows[0];
    if (!phase) phase = await openFormalPhase(request.id, dn);
    const existing = await client.query("SELECT id FROM dg_circuit_documents WHERE request_id=$1 AND entity_type='formal_request_letter'", [request.id]);
    if (!existing.rows[0]) {
      const bytes = await fs.readFile(path.join(output, documents[0][0]));
      const key = `staging/demo-formal-${randomUUID()}.pdf`;
      await fs.mkdir(path.dirname(path.join(UPLOADS_ROOT, key)), { recursive: true });
      await fs.writeFile(path.join(UPLOADS_ROOT, key), bytes);
      const asset = (await client.query<{ id: number }>("INSERT INTO upload_assets(file_url,storage_key,original_name,mime_type,size_bytes,uploaded_by_applicant_id,uploaded_from_app,module_hint) VALUES('pending',$1,$2,'application/pdf',$3,$4,'portal','M4') RETURNING id", [key, documents[0][0], bytes.length, applicant.id])).rows[0];
      await client.query('UPDATE upload_assets SET file_url=$1 WHERE id=$2', [`/api/files/${asset.id}`, asset.id]);
      await submitFormalLetter(request.id, await prepareUploadAttachment(asset.id, { kind: 'applicant', applicantId: applicant.id }));
    }
    const bundle = await getBundleForRequest(request.id, 'staff');
    const readiness = await phaseClosureReadiness(db, { id: phase.id, requestId: request.id, phaseCode: 'M4' });
    const manifest = { reference: REFERENCE, requestId: request.id, phaseId: phase.id, applicantId: applicant.id, dnId: dn, dgId: dg,
      accounts: { password: PASSWORD, applicant: EMAIL, dn: DN, dg: DG },
      urls: { admin: `http://localhost:5173/demandes/${request.id}/phase-formelle`, portal: `http://localhost:5174/dossiers/${request.id}` },
      state: { phase: bundle.phase?.status, letter: !!bundle.letterCircuit, gateSatisfied: bundle.gateSatisfied, verifiedGateReturn: bundle.verifiedGateReturn, meeting: bundle.meeting?.id ?? null, closureReady: readiness.ready, blocker: readiness.blockerCode },
      documents: documents.map(([name]) => name), rerunPolicy: 'Preserve this dossier and browser progress; never reset or delete.' };
    await fs.writeFile(path.join(output, 'scenario.json'), JSON.stringify(manifest, null, 2));
    console.log(JSON.stringify(manifest, null, 2));
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
    await db.$client.end();
  }
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Unable to create browser demo.'); process.exitCode = 1; });
