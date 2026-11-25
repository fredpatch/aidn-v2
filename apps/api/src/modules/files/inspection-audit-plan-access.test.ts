import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { canAccessFile, type FileContext } from './file-access.policy.js';

describe('inspection audit plan file audience', () => {
  const current = { kind: 'dossier', ownerType: 'inspection_audit_plan', requestId: 1, applicantId: 7, stage: 'M6', currentAuditPlan: true } as FileContext;
  const history = { ...current, currentAuditPlan: false } as FileContext;
  it('limits applicants to the verified current plan, even with a known history asset ID', () => {
    assert.equal(canAccessFile({ kind: 'applicant', applicantId: 7 }, current), true);
    assert.equal(canAccessFile({ kind: 'applicant', applicantId: 7 }, history), false);
    assert.equal(canAccessFile({ kind: 'applicant', applicantId: 8 }, current), false);
  });
  it('allows DN and SU history while granting no Finance or R3 rights', () => {
    for (const context of [current, history]) {
      for (const role of ['dn_agent', 'dn_supervisor', 'SU', 's5_agent', 'r3_agent', 'assistant_dn']) {
        assert.equal(canAccessFile({ kind: 'staff', userId: 1, roles: [role] }, context), ['dn_agent', 'dn_supervisor', 'SU'].includes(role), role);
      }
    }
  });
});
