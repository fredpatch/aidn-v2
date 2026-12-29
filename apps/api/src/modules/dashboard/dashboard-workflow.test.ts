import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildWorkflowPhaseStats, type DashboardPhaseRow } from './dashboard.service.js';

/** M6-EXT-07A - administrative certification monitoring per phase. */
const TARGETS = { M3: 10, M4: 15, M5: 30, M6: 30, M7: 10 };
const NOW = new Date('2026-12-29T12:00:00Z');
const row = (phaseCode: DashboardPhaseRow['phaseCode'], openedAt: string, closedAt: string | null = null, external?: boolean): DashboardPhaseRow => ({
  phaseCode,
  status: closedAt ? 'closed' : 'open',
  openedAt: new Date(openedAt),
  closedAt: closedAt ? new Date(closedAt) : null,
  ...(external === undefined ? {} : { external }),
});
const stat = (rows: DashboardPhaseRow[], code: string) => buildWorkflowPhaseStats(rows, TARGETS, NOW).find((s) => s.phaseCode === code)!;

describe('M6-EXT-07A workflow phase monitoring', () => {
  it('counts an open external M6 in the M6 duration monitoring, from opened_at to now', () => {
    const m6 = stat([row('M6', '2026-12-19T12:00:00Z', null, true)], 'M6');
    assert.equal(m6.count, 1);
    assert.equal(m6.activeAverageAgeDays, 10);
    assert.equal(m6.slaStatus, 'on_track');
    assert.equal(m6.externalOpenCount, 1);
    assert.equal(m6.managementModeLabel, 'dont 1 en traitement externe');
  });

  it('uses closed_at for a closed external M6, never another date', () => {
    // Only the official dates exist on the row: a declared completion or
    // confirmation date has no way in.
    const m6 = stat([row('M6', '2026-12-01T00:00:00Z', '2026-12-05T12:00:00Z', true)], 'M6');
    assert.equal(m6.averageDurationDays, 4.5);
    assert.equal(m6.count, 0);
    assert.equal(m6.externalOpenCount, undefined);
  });

  it('flags an external M6 beyond the M6 target exactly like an internal one', () => {
    const late = (external: boolean) => stat([row('M6', '2026-11-01T12:00:00Z', null, external)], 'M6');
    assert.equal(late(true).slaBreachCount, 1);
    assert.equal(late(true).slaStatus, 'overdue');
    assert.equal(late(false).slaBreachCount, 1);
    assert.equal(late(true).activeAverageAgeDays, late(false).activeAverageAgeDays);
  });

  it('shows the external share as a breakdown of the open count, with no extra counter', () => {
    const rows = [
      row('M6', '2026-12-20T12:00:00Z', null, true),
      row('M6', '2026-12-21T12:00:00Z', null, true),
      row('M6', '2026-12-22T12:00:00Z', null, false),
      row('M5', '2026-12-22T12:00:00Z'),
    ];
    const stats = buildWorkflowPhaseStats(rows, TARGETS, NOW);
    const m6 = stats.find((s) => s.phaseCode === 'M6')!;
    assert.equal(m6.count, 3);
    assert.equal(m6.externalOpenCount, 2);
    assert.equal(m6.managementModeLabel, 'dont 2 en traitement externe');
    assert.equal(m6.percentage, 75);
    assert.equal(stats.reduce((sum, s) => sum + s.count, 0), rows.length);
    assert.deepEqual(stats.map((s) => s.phaseCode), ['M3', 'M4', 'M5', 'M6', 'M7']);
  });

  it('keeps internal M6, M5 and M7 statistics unchanged and without a mode label', () => {
    const rows = [
      row('M5', '2026-12-19T12:00:00Z'),
      row('M5', '2026-11-01T00:00:00Z', '2026-11-11T00:00:00Z'),
      row('M6', '2026-12-24T12:00:00Z', null, false),
      row('M6', '2026-12-24T12:00:00Z'),
      row('M7', '2026-12-28T12:00:00Z'),
    ];
    const stats = buildWorkflowPhaseStats(rows, TARGETS, NOW);
    for (const s of stats) {
      assert.equal(s.externalOpenCount, undefined);
      assert.equal(s.managementModeLabel, undefined);
    }
    const m5 = stats.find((s) => s.phaseCode === 'M5')!;
    assert.equal(m5.count, 1);
    assert.equal(m5.activeAverageAgeDays, 10);
    assert.equal(m5.averageDurationDays, 10);
    assert.equal(stats.find((s) => s.phaseCode === 'M6')!.activeAverageAgeDays, 5);
    assert.equal(stats.find((s) => s.phaseCode === 'M7')!.activeAverageAgeDays, 1);
  });

  it('derives no operational inspection figure from an external M6', () => {
    const m6 = stat([row('M6', '2026-12-19T12:00:00Z', null, true)], 'M6');
    assert.deepEqual(Object.keys(m6).sort(), [
      'activeAverageAgeDays', 'averageDurationDays', 'count', 'durationLabel', 'emptyLabel', 'externalOpenCount', 'label',
      'managementModeLabel', 'percentage', 'phaseCode', 'slaBreachCount', 'slaLabel', 'slaStatus', 'slaTargetDays', 'slaTargetLabel',
    ]);
    assert.doesNotMatch(JSON.stringify(m6), /visite|inspecteur|FNC|PAC|audit|paiement/i);
  });
});
