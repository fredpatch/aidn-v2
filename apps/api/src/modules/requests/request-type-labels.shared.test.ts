/** WORKSHOP-R1B - one canonical name per OMA dossier type, shared by the API
 *  projections (cockpit, analytics, invitations), Admin, Portal and Finance.
 *  « Délivrance » names the M7 phase only, never a dossier type. Pure. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  FINANCE_REQUEST_TYPE_LABELS,
  OMA_REQUEST_TYPES,
  OMA_REQUEST_TYPE_CHOICES,
  OMA_REQUEST_TYPE_LABELS,
  omaRequestTypeLabel,
} from '@aidn/shared';
import { PHASE_LABELS, REQUEST_TYPE_LABELS } from './request-labels.js';

const CANONICAL = {
  issuance: 'Certification d’un OMA',
  recognition: 'Reconnaissance d’agrément',
  modification: 'Modification d’un agrément d’OMA',
  renewal: 'Renouvellement d’un agrément d’OMA',
};

describe('OMA dossier type labels (WORKSHOP-R1B)', () => {
  it('canonical mapping for the four active types', () => {
    assert.deepEqual({ ...OMA_REQUEST_TYPE_LABELS }, CANONICAL);
    for (const [type, label] of Object.entries(CANONICAL)) assert.equal(omaRequestTypeLabel(type), label);
  });

  it('staff projections (cockpit requestTypeLabel) and Finance read the same mapping', () => {
    assert.equal(REQUEST_TYPE_LABELS, OMA_REQUEST_TYPE_LABELS);
    assert.equal(FINANCE_REQUEST_TYPE_LABELS, OMA_REQUEST_TYPE_LABELS);
  });

  it('no dossier type reads « Délivrance »; the M7 phase still does', () => {
    for (const label of Object.values(OMA_REQUEST_TYPE_LABELS)) assert.doesNotMatch(label, /d[ée]livrance/i);
    assert.equal(PHASE_LABELS.M7, 'Délivrance');
  });

  it('historical / unknown values: null, never the raw code', () => {
    for (const value of ['legacy_type', '', null, undefined, 'constructor', 'toString']) {
      assert.equal(omaRequestTypeLabel(value), null, String(value));
    }
  });

  it('all four types stay offered, Certification first; the catalog covers the DB enum exactly', async () => {
    assert.deepEqual([...OMA_REQUEST_TYPE_CHOICES], ['issuance', 'recognition', 'modification', 'renewal']);
    assert.deepEqual([...OMA_REQUEST_TYPE_CHOICES].sort(), [...OMA_REQUEST_TYPES].sort());
    const { requestTypeEnum } = await import('../../shared/db/schema.js');
    assert.deepEqual([...requestTypeEnum.enumValues], [...OMA_REQUEST_TYPES]);
  });
});
