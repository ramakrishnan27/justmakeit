import { createContext } from 'react';

/** How many of the colours used lately are offered again. */
export const MAX_RECENT_COLOURS = 6;

/**
 * The colours picked in this visit to the studio, newest first. Held in the page only: nothing is stored, so they are gone when the
 * editor is left.
 */
export const RecentColoursContext = createContext<{ recent: readonly string[]; remember: (color: string) => void }>({
  recent: [],
  remember: () => undefined,
});

/** The list with `color` at its front, once, and no longer than the limit. Anything that is not a six-digit colour is left out. */
export function withRecentColour(recent: readonly string[], color: string): readonly string[] {
  const next = color.toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(next)) {
    return recent;
  }
  return [next, ...recent.filter((item) => item !== next)].slice(0, MAX_RECENT_COLOURS);
}
