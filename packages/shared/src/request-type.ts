/** WORKSHOP-R1B - the one business name of each OMA dossier (request) type.
 *  Portal, Admin, API projections (cockpit, analytics, meeting invitations)
 *  and Finance all read it here, so a dossier type never reads two ways.
 *
 *  This names the dossier TYPE only. « Délivrance » stays the name of the M7
 *  phase (« Phase de délivrance », « Frais de délivrance »): `issuance` is
 *  never displayed as « Délivrance ». Pure, no I/O. */

/** Mirrors the request_type DB enum (unchanged, all four types active). */
export const OMA_REQUEST_TYPES = ['recognition', 'issuance', 'modification', 'renewal'] as const;
export type OmaRequestType = (typeof OMA_REQUEST_TYPES)[number];

/** Canonical French labels (workshop 24/10/2026). */
export const OMA_REQUEST_TYPE_LABELS: Readonly<Record<OmaRequestType, string>> = Object.freeze({
  issuance: 'Certification d’un OMA',
  recognition: 'Reconnaissance d’agrément',
  modification: 'Modification d’un agrément d’OMA',
  renewal: 'Renouvellement d’un agrément d’OMA',
});

/** The order the applicant is offered the types in (new-request form). */
export const OMA_REQUEST_TYPE_CHOICES: readonly OmaRequestType[] = ['issuance', 'recognition', 'modification', 'renewal'];

export function isOmaRequestType(value: unknown): value is OmaRequestType {
  return typeof value === 'string' && (OMA_REQUEST_TYPES as readonly string[]).includes(value);
}

/** The business label, or null for an unknown / empty value (never the raw code). */
export function omaRequestTypeLabel(value: string | null | undefined): string | null {
  return isOmaRequestType(value) ? OMA_REQUEST_TYPE_LABELS[value] : null;
}
