/** ANO-01 - shared layout of the phase pages (presentation only).
 *
 *  Content width inside the shell is the viewport minus the 226px sidebar and
 *  the cockpit padding: ~750px at 1024, ~1006px at 1280, ~1092px at 1366,
 *  capped at 1480px. The cockpit used to switch to three columns
 *  (260 | content | 300) at 1280px, leaving the content ~400px wide, and to
 *  stack both rails full width below it. Now:
 *  - below md: one column, unchanged (mobile);
 *  - md to xl: one column; each rail lays its cards side by side;
 *  - xl (1280): content + one 300px rail holding both rails' cards;
 *  - 2xl (1536): the original three columns, rails sticky.
 *  DOM order (rail, content, rail) never changes, so reading and tab order
 *  are those of every breakpoint before. */
export const COCKPIT_MAIN = 'mx-auto max-w-[1480px] space-y-5 px-6 py-5';

export const COCKPIT_GRID =
  'grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_300px] xl:grid-rows-[auto_1fr] 2xl:grid-cols-[240px_minmax(0,1fr)_300px] 2xl:grid-rows-none';

const RAIL =
  'space-y-4 md:grid md:grid-cols-[repeat(auto-fit,minmax(16rem,1fr))] md:items-start md:gap-4 md:space-y-0 xl:block xl:space-y-4 2xl:sticky 2xl:top-4';

/** Phases du dossier + checklist: under the right rail at xl, left at 2xl. */
export const COCKPIT_LEFT_RAIL = `${RAIL} xl:col-start-2 xl:row-start-2 2xl:col-start-1 2xl:row-start-1`;

/** Main content: spans both rail rows at xl, middle column at 2xl. */
export const COCKPIT_CONTENT =
  'min-w-0 space-y-4 xl:col-start-1 xl:row-start-1 xl:row-span-2 2xl:col-start-2 2xl:row-span-1';

/** Prochaine action, informations clés, accès rapide. */
export const COCKPIT_RIGHT_RAIL = `${RAIL} xl:col-start-2 xl:row-start-1 2xl:col-start-3`;

/** Single-column role views (Finance, Cellule Inspection, read-only):
 *  wider than the former 768px so they no longer float in a blank page,
 *  still bounded for readable forms. */
export const PHASE_FOCUSED_VIEW = 'mx-auto w-full max-w-5xl space-y-5';
