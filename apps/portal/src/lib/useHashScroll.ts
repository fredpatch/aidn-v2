import { useContext, useEffect } from 'react';
import { UNSAFE_LocationContext } from 'react-router-dom';

/** Shared cards also render standalone, without a router. */
export function useCurrentHash(): string {
  const routing = useContext(UNSAFE_LocationContext);
  return routing?.location.hash || window.location.hash;
}

/** Reached from an action link (#anchor): the target may mount after the navigation, so it scrolls itself into view.
 *  An empty anchor (an element without one) does nothing. */
export function useHashScroll(anchor: string): void {
  const targetHash = useCurrentHash();
  useEffect(() => {
    if (!anchor || targetHash !== `#${anchor}`) return;
    const target = document.getElementById(anchor);
    for (let parent = target?.parentElement; parent; parent = parent.parentElement) {
      if (parent instanceof HTMLDetailsElement) parent.open = true;
    }
    target?.scrollIntoView?.({ block: 'start' });
  }, [anchor, targetHash]);
}
