/** ANO-01 - the shared phase layout uses the available width: no 3-column
 *  squeeze at 1280-1535px, no full-width rail cards below 1280px, no fixed
 *  track that could push the page sideways, mobile and the ANO-03 strip
 *  unchanged. jsdom has no layout engine: these tests pin the classes; the
 *  widths were measured in Chrome (see the ANO-01 report). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import type { DossierState } from '../../../lib/api/phases.types';
import { api } from '../../../lib/axios';
import { queryKeys } from '../../../lib/react-query/queryKeys';
import { renderWithProviders } from '../../../test/render';
import WorkflowCockpit from './WorkflowCockpit';
import { COCKPIT_GRID, PHASE_FOCUSED_VIEW } from './phaseLayout';

vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { roles: ['dn_agent'] } }) }));

const open: DossierState = { status: 'in_progress', closed: false, closedAt: null, rejectionReason: null };
const seed = [
  [queryKeys.phases.dossierState('9'), open],
  [queryKeys.phases.summary('9'), [{ phaseCode: 'M3', status: 'closed' }, { phaseCode: 'M4', status: 'open' }]],
] as Array<[readonly unknown[], unknown]>;

function renderCockpit() {
  return renderWithProviders(
    <WorkflowCockpit
      requestId="9"
      currentCode="M4"
      title="Phase"
      phaseStatus="open"
      onBack={() => undefined}
      checklistTitle="Checklist"
      checklist={[{ label: 'Plan déposé', done: false }]}
      action={{ title: 'Action', description: 'Description', state: 'information', owner: { kind: 'external', label: '-' } }}
      keyInfo={[{ label: 'Référence', value: 'DEM-1' }]}
    >
      <p>Contenu de la phase</p>
    </WorkflowCockpit>,
    { seed }
  );
}
const grid = () => document.querySelector('[data-layout="phase-cockpit"]') as HTMLElement;
const parts = () => [...grid().children] as HTMLElement[];
const classes = (element: Element) => element.className.split(/\s+/);

beforeEach(() => {
  vi.spyOn(api, 'get').mockResolvedValue({ data: [] });
});
afterEach(() => vi.restoreAllMocks());

describe('<WorkflowCockpit> layout (ANO-01)', () => {
  it('no longer forces three columns from 1280px: content + one rail at xl, three columns only at 2xl', () => {
    renderCockpit();
    expect(grid().className).not.toContain('xl:grid-cols-[260px_minmax(0,1fr)_300px]');
    expect(classes(grid())).toEqual(expect.arrayContaining(['xl:grid-cols-[minmax(0,1fr)_300px]', '2xl:grid-cols-[240px_minmax(0,1fr)_300px]']));
    const [left, content, right] = parts();
    expect(classes(content)).toEqual(expect.arrayContaining(['xl:col-start-1', 'xl:row-span-2', '2xl:col-start-2']));
    expect(classes(left)).toEqual(expect.arrayContaining(['xl:col-start-2', 'xl:row-start-2', '2xl:col-start-1']));
    expect(classes(right)).toEqual(expect.arrayContaining(['xl:col-start-2', 'xl:row-start-1', '2xl:col-start-3']));
    // Sticky rails only when each has its own column.
    for (const rail of [left, right]) {
      expect(classes(rail)).toContain('2xl:sticky');
      expect(classes(rail)).not.toContain('xl:sticky');
    }
  });

  it('below xl the rail cards sit side by side instead of stretching across the page', () => {
    renderCockpit();
    const [left, , right] = parts();
    for (const rail of [left, right]) expect(classes(rail)).toEqual(expect.arrayContaining(['md:grid', 'md:grid-cols-[repeat(auto-fit,minmax(16rem,1fr))]', 'xl:block']));
  });

  it('introduces no horizontal overflow: shrinkable content track, no fixed page width', () => {
    renderCockpit();
    const [, content] = parts();
    expect(classes(content)).toContain('min-w-0');
    for (const track of COCKPIT_GRID.match(/grid-cols-\[[^\]]+\]/g) ?? []) expect(track).toContain('minmax(0,1fr)');
    const main = grid().closest('main') as HTMLElement;
    expect(classes(main)).toEqual(expect.arrayContaining(['mx-auto', 'max-w-[1480px]', 'px-6']));
    expect(main.className).not.toMatch(/(^|\s)w-\[|min-w-\[/);
  });

  it('keeps the mobile behaviour: one column, DOM order rail / content / rail, callout in the content below xl', () => {
    renderCockpit();
    expect(grid().className).not.toMatch(/(^|\s)(sm:|md:|lg:)?grid-cols-/);
    const [left, content, right] = parts();
    expect(left.tagName).toBe('ASIDE');
    expect(within(content).getByText('Contenu de la phase')).toBeInTheDocument();
    expect(right.tagName).toBe('ASIDE');
    expect(content.firstElementChild).toHaveClass('xl:hidden');
    expect(screen.getByRole('region', { name: 'Prochaine action' })).toHaveClass('hidden', 'xl:block');
  });

  it('leaves the ANO-03 progression strip classes unchanged', () => {
    renderCockpit();
    const strip = screen.getByRole('list', { name: 'Progression du dossier' });
    expect(strip.className).toBe('flex flex-col gap-2 md:flex-row md:gap-0 md:overflow-x-auto md:p-1 md:pb-2 md:[scrollbar-width:thin]');
  });

  it('single-column role views are wider but still bounded for forms', () => {
    expect(PHASE_FOCUSED_VIEW).toBe('mx-auto w-full max-w-5xl space-y-5');
  });
});
