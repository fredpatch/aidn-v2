/** ANO-03 - the dossier progression strip stays usable with long French
 *  labels: one horizontal line from md inside a bounded scroll container,
 *  no truncation, same navigation, and the current step is brought into view
 *  by scrolling the strip only. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, fireEvent, screen, within } from '@testing-library/react';
import type { DossierState } from '../../../lib/api/phases.types';
import { api } from '../../../lib/axios';
import { queryKeys } from '../../../lib/react-query/queryKeys';
import { renderWithProviders } from '../../../test/render';
import WorkflowCockpit, { revealCurrentStep } from './WorkflowCockpit';
import { PHASE_ROADMAP } from '../preliminary/constants';

const navigate = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useNavigate: () => navigate,
}));
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { roles: ['dn_agent'] } }) }));

const open: DossierState = { status: 'in_progress', closed: false, closedAt: null, rejectionReason: null };
const noop = () => undefined;

function cockpit(currentCode: string, requestId: string | null = '9') {
  return (
    <WorkflowCockpit
      requestId={requestId ?? undefined}
      currentCode={currentCode}
      title="Phase"
      phaseStatus="open"
      onBack={noop}
      checklistTitle="Checklist"
      checklist={[]}
      action={{ title: 'Action', description: 'Description', state: 'information', owner: { kind: 'external', label: '-' } }}
      keyInfo={[]}
    >
      <div />
    </WorkflowCockpit>
  );
}
const seed = [
  [queryKeys.phases.dossierState('9'), open],
  [queryKeys.phases.summary('9'), [{ phaseCode: 'M3', status: 'closed' }, { phaseCode: 'M4', status: 'open' }]],
] as Array<[readonly unknown[], unknown]>;
const strip = () => screen.getByRole('list', { name: 'Progression du dossier' });
const step = (label: string) => within(strip()).getByText(label).closest('button') as HTMLButtonElement;

beforeEach(() => {
  navigate.mockReset();
  vi.spyOn(api, 'get').mockResolvedValue({ data: [] });
});
afterEach(() => vi.restoreAllMocks());

describe('<WorkflowCockpit> progression strip (ANO-03)', () => {
  it('shows every full French label without truncation; steps keep their label width', () => {
    renderWithProviders(cockpit('M4'), { seed });
    for (const phase of PHASE_ROADMAP) {
      const label = within(strip()).getByText(phase.label);
      expect(label).toHaveClass('md:whitespace-nowrap');
      expect(label.className).not.toMatch(/truncate|text-ellipsis|line-clamp|overflow-hidden/);
      const item = label.closest('li') as HTMLLIElement;
      expect(item).toHaveClass('md:min-w-max', 'md:shrink-0');
      expect(item.className).not.toMatch(/truncate|overflow-hidden/);
    }
  });

  it('is a bounded horizontal scroll container from md, stacked below md, not a fixed grid', () => {
    renderWithProviders(cockpit('M4'), { seed });
    expect(strip()).toHaveClass('flex', 'flex-col', 'md:flex-row', 'md:overflow-x-auto');
    expect(strip().className).not.toMatch(/grid-cols|overflow-hidden/);
  });

  it('marks the current step as current and keeps it disabled', () => {
    renderWithProviders(cockpit('M4'), { seed });
    const current = step('Demande Formelle');
    expect(current).toHaveAttribute('aria-current', 'step');
    expect(current).toBeDisabled();
    expect(current).toHaveClass('bg-anac-blue/5');
    expect(within(strip()).getAllByRole('button').filter((button) => button.getAttribute('aria-current'))).toHaveLength(1);
  });

  it('clicking a step at the far end navigates exactly as before', () => {
    renderWithProviders(cockpit('M3'), { seed });
    fireEvent.click(step('Délivrance'));
    expect(navigate).toHaveBeenCalledWith('/demandes/9/delivrance');
    fireEvent.click(step('Démonstration / Inspection'));
    expect(navigate).toHaveBeenLastCalledWith('/demandes/9/demonstration-inspection');
  });

  it('availability is unchanged: only the current step is disabled; without a dossier every step is', () => {
    const { unmount } = renderWithProviders(cockpit('M5'), { seed });
    for (const phase of PHASE_ROADMAP) {
      if (phase.code === 'M5') expect(step(phase.label)).toBeDisabled();
      else expect(step(phase.label)).toBeEnabled();
    }
    unmount();
    renderWithProviders(cockpit('M5', null));
    for (const phase of PHASE_ROADMAP) expect(step(phase.label)).toBeDisabled();
  });
});

describe('revealCurrentStep (ANO-03)', () => {
  const box = (left: number, width: number) => ({ left, width, right: left + width, top: 0, bottom: 10, height: 10, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;
  function fixture(scrollWidth: number, clientWidth: number, stepLeft: number) {
    const stripEl = document.createElement('ol');
    const stepEl = document.createElement('li');
    let scrollLeft = 0;
    Object.defineProperties(stripEl, {
      scrollWidth: { value: scrollWidth },
      clientWidth: { value: clientWidth },
      scrollLeft: { get: () => scrollLeft, set: (value: number) => { scrollLeft = value; } },
    });
    stripEl.getBoundingClientRect = () => box(0, clientWidth);
    stepEl.getBoundingClientRect = () => box(stepLeft, 160);
    return { stripEl, stepEl, scrollLeft: () => scrollLeft };
  }

  it('is null-safe and does nothing when the strip does not overflow or the step is visible', () => {
    expect(() => revealCurrentStep(null, null)).not.toThrow();
    const fits = fixture(500, 500, 900);
    revealCurrentStep(fits.stripEl, fits.stepEl);
    expect(fits.scrollLeft()).toBe(0);
    const visible = fixture(1000, 500, 100);
    revealCurrentStep(visible.stripEl, visible.stepEl);
    expect(visible.scrollLeft()).toBe(0);
  });

  it('centres an off-screen step by scrolling the strip horizontally only', () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const hidden = fixture(1000, 500, 700);
    revealCurrentStep(hidden.stripEl, hidden.stepEl);
    expect(hidden.scrollLeft()).toBe(700 + 80 - 250);
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('is applied on load and again when the current phase changes', () => {
    const widths = { scrollWidth: 1000, clientWidth: 400 };
    const scrollLeft = new WeakMap<Element, number>();
    const scrollWidth = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollWidth');
    const clientWidth = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth');
    const scrollLeftDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollLeft');
    Object.defineProperty(Element.prototype, 'scrollWidth', { configurable: true, get() { return this.tagName === 'OL' ? widths.scrollWidth : 0; } });
    Object.defineProperty(Element.prototype, 'clientWidth', { configurable: true, get() { return this.tagName === 'OL' ? widths.clientWidth : 0; } });
    Object.defineProperty(Element.prototype, 'scrollLeft', { configurable: true, get() { return scrollLeft.get(this) ?? 0; }, set(value: number) { scrollLeft.set(this, value); } });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.tagName === 'OL') return box(0, 400);
      if (this.tagName === 'LI' && this.parentElement) return box([...this.parentElement.children].indexOf(this) * 200 - (scrollLeft.get(this.parentElement) ?? 0), 180);
      return box(0, 0);
    });
    try {
      let setCode: (code: string) => void = () => undefined;
      const Harness = () => {
        const [code, set] = useState('M7');
        setCode = set;
        return cockpit(code);
      };
      renderWithProviders(<Harness />, { seed });
      // M7 is the 5th step: left 800, centre 890, strip centre 200.
      expect(strip().scrollLeft).toBe(690);
      act(() => setCode('M3'));
      // M3 at left 0 - 690 is off-screen to the left: brought back.
      expect(strip().scrollLeft).toBeLessThan(690);
    } finally {
      for (const [name, descriptor] of [['scrollWidth', scrollWidth], ['clientWidth', clientWidth], ['scrollLeft', scrollLeftDescriptor]] as const) {
        if (descriptor) Object.defineProperty(Element.prototype, name, descriptor);
        else delete (Element.prototype as unknown as Record<string, unknown>)[name];
      }
    }
  });
});
