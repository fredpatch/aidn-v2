import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decideApprovalReferenceWrite, resolveApprovalNumber } from './certificate-approval-number.js';

describe('ANO-05 certificate approval number rules', () => {
  it('a finalized dossier number is authoritative and effective', () => {
    assert.deepEqual(resolveApprovalNumber('GA.5.3-01-2026', null), {
      authoritativeApprovalNumber: 'GA.5.3-01-2026', effectiveApprovalNumber: 'GA.5.3-01-2026', approvalNumberMismatch: null,
    });
  });

  it('a matching stored value (trim-insensitive) is not a mismatch', () => {
    assert.equal(resolveApprovalNumber('GA-1', 'GA-1').approvalNumberMismatch, null);
    assert.equal(resolveApprovalNumber('GA-1', '  GA-1 ').approvalNumberMismatch, null);
    assert.equal(resolveApprovalNumber('GA-1', '   ').approvalNumberMismatch, null);
  });

  it('a differing stored value is reported with both values, the authoritative one stays effective', () => {
    assert.deepEqual(resolveApprovalNumber('GA-1', 'GA-9'), {
      authoritativeApprovalNumber: 'GA-1', effectiveApprovalNumber: 'GA-1',
      approvalNumberMismatch: { storedApprovalReferenceNumber: 'GA-9', authoritativeApprovalNumber: 'GA-1' },
    });
  });

  it('a legacy dossier keeps its manual value', () => {
    assert.deepEqual(resolveApprovalNumber(null, 'MANUEL-7'), { authoritativeApprovalNumber: null, effectiveApprovalNumber: 'MANUEL-7', approvalNumberMismatch: null });
    assert.equal(resolveApprovalNumber(null, '').effectiveApprovalNumber, null);
  });

  it('write: absent field is left untouched', () => {
    assert.equal(decideApprovalReferenceWrite(undefined, null), undefined);
    assert.equal(decideApprovalReferenceWrite(undefined, 'GA-1'), undefined);
  });

  it('write: legacy manual value is trimmed and bounded', () => {
    assert.equal(decideApprovalReferenceWrite('  MANUEL-7 ', null), 'MANUEL-7');
    assert.equal(decideApprovalReferenceWrite('x'.repeat(100), null), 'x'.repeat(100));
    for (const bad of ['', '   ', 'x'.repeat(101), 42, null, ['GA'], { v: 'GA' }]) {
      assert.throws(() => decideApprovalReferenceWrite(bad, null), { message: 'APPROVAL_REFERENCE_NUMBER_INVALID' }, JSON.stringify(bad));
    }
  });

  it('write: only the authoritative value is accepted when one exists', () => {
    assert.equal(decideApprovalReferenceWrite(' GA-1 ', 'GA-1'), 'GA-1');
    assert.throws(() => decideApprovalReferenceWrite('GA-2', 'GA-1'), { message: 'APPROVAL_NUMBER_AUTHORITATIVE' });
    assert.throws(() => decideApprovalReferenceWrite('', 'GA-1'), { message: 'APPROVAL_REFERENCE_NUMBER_INVALID' });
  });
});
