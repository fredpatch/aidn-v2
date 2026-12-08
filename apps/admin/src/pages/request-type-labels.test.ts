/** WORKSHOP-R1B - every Admin surface names an OMA dossier type with the one
 *  canonical label (@aidn/shared): Courriers, Circuit Directeur DN, CI
 *  oversight, inspection missions and the analytics filter. « Délivrance »
 *  remains the M7 phase name only. */
import { describe, expect, it } from 'vitest';
import { OMA_REQUEST_TYPE_LABELS } from '@aidn/shared';
import { REQUEST_TYPE_LABELS as COURRIER_LABELS } from './courrier-tasks/courrierCopy';
import { REQUEST_TYPE_LABELS as OVERSIGHT_LABELS } from './inspections/oversight/oversightCopy';
import { PHASE_OPTIONS, REQUEST_TYPE_OPTIONS } from './analytics/analytics.helpers';

const CANONICAL = {
  issuance: 'Certification d’un OMA',
  recognition: 'Reconnaissance d’agrément',
  modification: 'Modification d’un agrément d’OMA',
  renewal: 'Renouvellement d’un agrément d’OMA',
};

describe('WORKSHOP-R1B - Admin dossier type labels', () => {
  it('the shared mapping is the canonical one', () => {
    expect({ ...OMA_REQUEST_TYPE_LABELS }).toEqual(CANONICAL);
  });

  it('Courriers / Circuit DN and CI oversight reuse it (no local copy)', () => {
    expect(COURRIER_LABELS).toBe(OMA_REQUEST_TYPE_LABELS);
    expect(OVERSIGHT_LABELS).toBe(OMA_REQUEST_TYPE_LABELS);
  });

  it('analytics filter: the four types, canonical labels, technical values unchanged', () => {
    expect(REQUEST_TYPE_OPTIONS.map(({ value, label }) => [value, label])).toEqual([
      ['', 'Tous les types'],
      ['issuance', 'Certification d’un OMA'],
      ['recognition', 'Reconnaissance d’agrément'],
      ['modification', 'Modification d’un agrément d’OMA'],
      ['renewal', 'Renouvellement d’un agrément d’OMA'],
    ]);
  });

  it('« Délivrance » names the M7 phase, never a dossier type', () => {
    expect(REQUEST_TYPE_OPTIONS.map((option) => option.label).join(' ')).not.toMatch(/Délivrance/i);
    expect(PHASE_OPTIONS.find((option) => option.value === 'M7')?.label).toMatch(/Délivrance/);
  });
});
