import assert from 'node:assert/strict';
import { it } from 'node:test';
import { parseConfirmation, parseRevocation, assertCompletionDate } from './external-completion.policy.js';

it('normalizes optional metadata and rejects server-owned fields', () => {
  assert.deepEqual(parseConfirmation({ externalReference: '  INS-42 ', confirmationNote: ' ' }), { externalReference: 'INS-42', externalCompletedOn: null, confirmationNote: null });
  assert.throws(() => parseConfirmation({ confirmedAt: '2026-01-01' }), /EXTERNAL_COMPLETION_INPUT_INVALID/);
  assert.throws(() => parseConfirmation({ confirmationNote: 'a'.repeat(4001) }), /EXTERNAL_COMPLETION_INPUT_INVALID/);
});

it('uses Libreville calendar days and rejects impossible or out-of-range dates', () => {
  const opened = new Date('2024-02-28T23:30:00Z');
  const confirmed = new Date('2024-02-29T23:30:00Z');
  for (const day of ['2024-02-29', '2024-03-01']) assert.doesNotThrow(() => assertCompletionDate(day, opened, confirmed));
  for (const day of ['2024-02-28', '2024-03-02', '2024-02-30', '2023-02-29', '2024-2-29']) assert.throws(() => assertCompletionDate(day, opened, confirmed), /EXTERNAL_COMPLETION_DATE_INVALID/);
});

it('requires a pinned confirmation and a non-blank revocation reason', () => {
  assert.deepEqual(parseRevocation({ reason: ' Correction ', expectedConfirmationId: 12 }), { reason: 'Correction', expectedConfirmationId: 12 });
  assert.throws(() => parseRevocation({ reason: 'Correction' }), /EXTERNAL_COMPLETION_INPUT_INVALID/);
  assert.throws(() => parseRevocation({ reason: ' ', expectedConfirmationId: 12 }), /EXTERNAL_COMPLETION_INPUT_INVALID/);
});
