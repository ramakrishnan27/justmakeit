// Small hooks for pieces of interface that more than one feature has: a value that waits for typing to pause, and a menu or picker that
// closes on Escape or on a press outside. They hold no feature's data, so they live here and not in a feature's folder.

import { useCallback, useEffect, useState, type RefObject } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

/** A value that follows `value` after it has stopped changing for `delay` milliseconds. */
export function useDebounced<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/**
 * Closes something that opened on a click (a menu, a picker) when Escape is pressed, or when a press lands outside `ref`. Escape
 * gives focus back to `returnFocus`, which is the control that opened it.
 */
export function useDismiss(open: boolean, close: () => void, ref: RefObject<HTMLElement | null>, returnFocus?: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) {
      return;
    }
    function onKeydown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        close();
        returnFocus?.current?.focus();
      }
    }
    function onPress(event: MouseEvent) {
      if (ref.current && event.target instanceof Node && !ref.current.contains(event.target)) {
        close();
      }
    }
    document.addEventListener('keydown', onKeydown);
    document.addEventListener('mousedown', onPress);
    return () => {
      document.removeEventListener('keydown', onKeydown);
      document.removeEventListener('mousedown', onPress);
    };
  }, [open, close, ref, returnFocus]);
}

/**
 * What a page was handed in the router state on arrival (a record just saved or copied, a message to show), taken out of the history
 * entry at once: a browser reload keeps an entry's state, and the page must then read what is saved now, not what was handed over
 * before later saves. A page that is handed something again without being made afresh (a post copied from its own editor) gets the
 * new one. `forget` drops it, for when the page reads its record again.
 */
export function useHandOver<T>(): readonly [T | null, () => void] {
  const location = useLocation();
  const navigate = useNavigate();
  const arriving = location.state as T | null;
  const [held, setHeld] = useState<{ seen: T | null; value: T | null }>(() => ({ seen: arriving, value: arriving }));
  if (arriving !== null && arriving !== held.seen) {
    setHeld({ seen: arriving, value: arriving });
  }

  useEffect(() => {
    if (location.state !== null) {
      navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
    }
  }, [location, navigate]);

  const forget = useCallback(() => setHeld((current) => ({ ...current, value: null })), []);
  return [held.value, forget];
}
