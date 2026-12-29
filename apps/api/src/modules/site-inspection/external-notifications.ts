import { and, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../shared/db/index.js';
import { notifications, requests, userRoles, users } from '../../shared/db/schema.js';

/** M6-EXT-07A - lifecycle notifications of an externalized M6, written to the
 *  existing `notifications` table (no delivery channel is wired yet, same as
 *  CERTIFICATE_READY and DG_CIRCUIT_STUCK).
 *
 *  Always called inside the command transaction, after its state transition
 *  and audit, and never on an exact replay (the commands return earlier): one
 *  business event writes its rows once, and a rollback removes them.
 *
 *  The courrier deposit, DG transmission and signed return are generic closure
 *  steps: no phase notifies them today, and their actors already work from
 *  the Courriers inbox, so nothing is added for them here. */
export type ExternalM6NotificationEvent = 'opened' | 'confirmed' | 'revoked' | 'closed';

const EVENT_TYPES: Record<ExternalM6NotificationEvent, string> = {
  opened: 'M6_EXTERNAL_OPENED',
  confirmed: 'M6_EXTERNAL_COMPLETION_CONFIRMED',
  revoked: 'M6_EXTERNAL_COMPLETION_REVOKED',
  closed: 'M6_EXTERNAL_CLOSED',
};

/** Internal recipients: the role that acts next (the closure courrier deposit
 *  belongs to dn_supervisor), as role-wide in-app rows like DG_CIRCUIT_STUCK. */
const INTERNAL_RECIPIENT_ROLE = 'dn_supervisor';

/** Applicant wording carries the dossier reference only: no observation,
 *  actor, identifier or reason. */
function applicantMessage(event: 'opened' | 'closed', reference: string): string {
  return event === 'opened'
    ? `La phase Démonstration / Inspection de votre demande ${reference} est ouverte. Les activités d’inspection sont réalisées sur une application dédiée ; le suivi administratif reste disponible dans votre espace.`
    : `La phase Démonstration / Inspection de votre demande ${reference} est officiellement clôturée. Le courrier de clôture signé est disponible dans votre espace.`;
}

function internalMessage(event: 'confirmed' | 'revoked', reference: string): string {
  return event === 'confirmed'
    ? `Demande ${reference} : la fin du traitement externe de la phase Démonstration / Inspection est confirmée. Le courrier de clôture peut être déposé.`
    : `Demande ${reference} : la confirmation de fin du traitement externe de la phase Démonstration / Inspection a été révoquée.`;
}

export async function notifyExternalM6(tx: DbExecutor, event: ExternalM6NotificationEvent, requestId: number): Promise<void> {
  const [request] = await tx.select({ id: requests.id, reference: requests.reference, applicantId: requests.applicantId })
    .from(requests).where(eq(requests.id, requestId));
  if (!request) throw new Error('REQUEST_NOT_FOUND');
  const eventType = EVENT_TYPES[event];

  if (event === 'opened' || event === 'closed') {
    await tx.insert(notifications).values({
      recipientType: 'applicant',
      applicantId: request.applicantId,
      channel: 'email',
      eventType,
      message: applicantMessage(event, request.reference),
      requestId: request.id,
    });
    return;
  }

  const recipients = await tx.selectDistinct({ id: users.id }).from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .where(and(eq(userRoles.role, INTERNAL_RECIPIENT_ROLE), eq(users.active, true)))
    .orderBy(users.id);
  if (!recipients.length) return;
  await tx.insert(notifications).values(recipients.map(({ id }) => ({
    recipientType: 'internal' as const,
    userId: id,
    channel: 'in_app' as const,
    eventType,
    message: internalMessage(event, request.reference),
    requestId: request.id,
  })));
}
