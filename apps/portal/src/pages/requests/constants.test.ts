import { describe, expect, it } from 'vitest';
import { MEETING_STATUS_LABELS, PAYMENT_STATUS_LABELS, REQUEST_TYPE_LABELS, labelOf } from './constants';

describe('WORKSHOP-R1B - dossier type labels', () => {
  it('the four types read by their canonical label, never « Délivrance »', () => {
    expect({ ...REQUEST_TYPE_LABELS }).toEqual({
      issuance: 'Certification d’un OMA',
      recognition: 'Reconnaissance d’agrément',
      modification: 'Modification d’un agrément d’OMA',
      renewal: 'Renouvellement d’un agrément d’OMA',
    });
    expect(Object.values(REQUEST_TYPE_LABELS).join(' ')).not.toMatch(/Délivrance/i);
  });
  it('a historical unknown type -> fallback, not the raw value', () =>
    expect(labelOf(REQUEST_TYPE_LABELS, 'legacy_type')).toBe('Non renseigné'));
});

describe('labelOf - a backend code never reaches the screen', () => {
  it('translates a known code', () => expect(labelOf(PAYMENT_STATUS_LABELS, 'validated')).toBe('Paiement validé'));
  it('unknown code -> fallback, not the raw value', () => expect(labelOf(MEETING_STATUS_LABELS, 'brand_new_status')).toBe('Non renseigné'));
  it('empty value -> custom fallback', () => expect(labelOf(PAYMENT_STATUS_LABELS, null, 'En attente')).toBe('En attente'));
});
