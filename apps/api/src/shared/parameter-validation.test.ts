import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeParameterValue, usableInspectionUrl, validateParameterValue } from '@aidn/shared';

describe('validateParameterValue', () => {
  it('accepts whole numbers from 1 to 3650', () => {
    for (const valid of ['1', '5', ' 12 ', '007', '3650']) {
      assert.equal(validateParameterValue('integer', valid), null, valid);
    }
    for (const invalid of ['', ' ', '0', '-2', '1.5', 'abc', '1e2', '3651']) {
      assert.notEqual(validateParameterValue('integer', invalid), null, invalid);
    }
  });

  it('accepts only true or false for booleans', () => {
    assert.equal(validateParameterValue('boolean', 'true'), null);
    assert.equal(validateParameterValue('boolean', 'false'), null);
    assert.notEqual(validateParameterValue('boolean', 'yes'), null);
  });

  it('requires non-blank text of at most 500 characters', () => {
    assert.equal(validateParameterValue('text', 'Nom Prénom'), null);
    assert.notEqual(validateParameterValue('text', '   '), null);
    assert.equal(validateParameterValue('text', 'x'.repeat(500)), null);
    assert.notEqual(validateParameterValue('text', 'x'.repeat(501)), null);
  });

  it('lets public_holidays be empty but rejects invalid dates, naming them', () => {
    assert.equal(validateParameterValue('text', '', 'public_holidays'), null);
    assert.equal(validateParameterValue('text', '2026-04-06, 08-17', 'public_holidays'), null);
    const message = validateParameterValue('text', '2026-04-06, 2026-02-30', 'public_holidays');
    assert.ok(message?.includes('2026-02-30'), message ?? 'expected an error');
  });
});

describe('M6-EXT-07A inspection application addresses', () => {
  const KEYS = ['inspection_admin_url', 'inspection_portal_url'];

  it('accepts the empty value, the expected state until the addresses are known', () => {
    for (const key of KEYS) {
      assert.equal(validateParameterValue('text', '', key), null);
      assert.equal(validateParameterValue('text', '   ', key), null);
      assert.equal(usableInspectionUrl(''), null);
      assert.equal(usableInspectionUrl(null), null);
      assert.equal(usableInspectionUrl(undefined), null);
    }
  });

  it('accepts an absolute https address only (reserved test domain)', () => {
    for (const key of KEYS) assert.equal(validateParameterValue('text', 'https://inspection.example.test/espace?x=1', key), null);
    assert.equal(usableInspectionUrl(' https://inspection.example.test/espace '), 'https://inspection.example.test/espace');
    assert.equal(normalizeParameterValue('text', ' https://inspection.example.test/espace ', 'inspection_admin_url'), 'https://inspection.example.test/espace');
  });

  it('rejects unsafe protocols, plain http, relative or credentialed addresses and whitespace', () => {
    const invalid = [
      'javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,<script>x</script>', 'file:///etc/passwd', 'ftp://inspection.example.test',
      'http://inspection.example.test', 'http://localhost:3000', '//inspection.example.test', '/redirect?to=https://x.test', 'inspection.example.test',
      'https://user:secret@inspection.example.test', 'https://inspection.example.test/a b', 'https://inspection.example.test/\nx', `https://${'a'.repeat(500)}.test`,
    ];
    for (const key of KEYS) {
      for (const value of invalid) {
        assert.notEqual(validateParameterValue('text', value, key), null, value);
        assert.equal(usableInspectionUrl(value), null, value);
      }
    }
  });

  it('never makes the reserved .invalid placeholder a usable link', () => {
    for (const value of ['https://inspection-url-not-configured.invalid', 'https://x.INVALID/', 'https://invalid']) {
      assert.notEqual(validateParameterValue('text', value, 'inspection_portal_url'), null, value);
      assert.equal(usableInspectionUrl(value), null, value);
    }
  });

  it('leaves the rules of unrelated parameters unchanged', () => {
    assert.notEqual(validateParameterValue('text', '', 'certificate_dg_full_name'), null);
    assert.equal(validateParameterValue('text', 'javascript:x', 'certificate_dg_full_name'), null);
    assert.equal(validateParameterValue('text', '', 'public_holidays'), null);
  });
});

describe('normalizeParameterValue', () => {
  it('stores integers without spaces or leading zeros', () => {
    assert.equal(normalizeParameterValue('integer', ' 007 '), '7');
  });

  it('stores text trimmed', () => {
    assert.equal(normalizeParameterValue('text', '  Nom  '), 'Nom');
  });

  it('stores public holidays deduplicated, in entry order, comma-separated', () => {
    assert.equal(
      normalizeParameterValue('text', ' 2026-04-06\n08-17; 2026-04-06 ', 'public_holidays'),
      '2026-04-06, 08-17'
    );
    assert.equal(normalizeParameterValue('text', '  ', 'public_holidays'), '');
  });
});
