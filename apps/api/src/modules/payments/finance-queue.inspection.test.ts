import { it } from 'node:test';
import assert from 'node:assert/strict';
import { buildFinanceItem, type FinanceRow } from './finance-queue.js';
const opened = new Date('2026-01-01T00:00:00Z');
const row = { phaseId: 1, phaseCode: 'M6', phaseOpenedAt: opened, requestId: 1, requestReference: 'R', requestType: 'issuance', requestStatus: 'in_progress', organisationName: 'Org', payment: { id: 1, phaseId: 1, status: 'awaiting_invoice', invoiceFileUrl: null, invoiceUploadedAt: null, proofFileUrl: null, proofUploadedAt: null, validatedAt: null, validatedBy: null, rejectionReason: null, rejectionAction: null } } satisfies FinanceRow;
const thresholds = { invoiceUploadDays: 2, paymentValidationDays: 1 };
it('M6 without authoritative current confirmation has no invoice task', () => {
  assert.equal(buildFinanceItem(row, thresholds, opened).bucket, 'inactive');
});
it('M5 and M7 still age from opening', () => {
  for (const phaseCode of ['M5', 'M7']) assert.equal(buildFinanceItem({ ...row, phaseCode }, thresholds, opened).stepSince, opened.toISOString());
});
it('confirmed M6 uses current confirmation time for invoice urgency', () => {
  const respondedAt = new Date('2026-02-01T00:00:00Z');
  const item = buildFinanceItem(row, thresholds, respondedAt, { allowed: true, blockerCode: null, planId: 2, versionNumber: 2, documentVersionId: 3, respondedAt });
  assert.equal(item.bucket, 'invoice_to_send');
  assert.equal(item.stepSince, respondedAt.toISOString());
  assert.equal(item.urgency, 'normal');
});
