import { describe, expect, it } from 'vitest';
import type { ApplicantAction } from '@aidn/shared';
import { actionCopy } from './copy';
import { actionHref } from './selectors';

const pac = (count: number): ApplicantAction => ({
  id: 'inspection_pac_submission:42:6', key: 'inspection_pac_submission', requestId: 42, requestReference: 'DEM-42',
  phaseCode: 'M6', priority: 70, urgent: false, anchor: 'pac', dueAt: null, count,
});

describe('ANO-14 PAC action copy', () => {
  it('plural: count-aware French wording', () => {
    expect(actionCopy(pac(2))).toEqual({
      title: 'PAC à soumettre',
      description: '2 non-conformités nécessitent un plan d’actions correctives.',
      cta: 'Soumettre les PAC',
      phaseTitle: 'Action requise - PAC à soumettre',
      phaseDescription: '2 non-conformités nécessitent un plan d’actions correctives.',
      phaseCta: 'Soumettre les PAC',
    });
  });
  it('singular', () => {
    const copy = actionCopy(pac(1));
    expect(copy.description).toBe('Une non-conformité nécessite un plan d’actions correctives.');
    expect(copy.cta).toBe('Soumettre le PAC');
    expect(copy.phaseCta).toBe('Soumettre le PAC');
  });
  it('deep-links to the dossier PAC section', () => {
    expect(actionHref(pac(1))).toEqual({ pathname: '/dossiers/42', hash: '#pac' });
  });
});
