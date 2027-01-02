/**
 * Chronicle Sync - the one screen's line icons (pure)
 *
 * The few controls the screen wears in every size, drawn as strokes so they
 * take the look's own colour. Panels use Foundry's Font Awesome icons.
 */

const PATHS = {
  bar: '<rect x="3" y="4" width="18" height="5" rx="1.5"/>',
  side: '<rect x="3" y="4" width="18" height="16" rx="2" opacity=".35"/><rect x="14" y="4" width="7" height="16" rx="2"/>',
  full: '<rect x="3" y="4" width="18" height="16" rx="2"/>',
  pencil: '<path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8 18.9 4 20zM14.5 6l3 3"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  left: '<path d="m15 6-6 6 6 6"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  palette: '<circle cx="13.5" cy="6.5" r=".6"/><circle cx="17.5" cy="10.5" r=".6"/><circle cx="8.5" cy="7.5" r=".6"/><circle cx="6.5" cy="12.5" r=".6"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.9 0 1.6-.7 1.6-1.7 0-.4-.2-.8-.4-1.1-.3-.3-.5-.7-.5-1.1a1.6 1.6 0 0 1 1.7-1.7h2c3 0 5.5-2.5 5.5-5.5C22 6 17.5 2 12 2z"/>',
  hand: '<path d="M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  dock: '<path d="M4 12h11M11 8l4 4-4 4M20 4v16"/>',
  dots: '<path d="M9 5v.01M9 12v.01M9 19v.01M15 5v.01M15 12v.01M15 19v.01"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  fold: '<path d="M6 12h12"/>',
};

/** One icon as an inline picture; an unknown name draws nothing. */
export function icon(name) {
  const p = PATHS[name];
  return p ? `<svg class="scr-i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>` : '';
}

/** The raised hand's strokes, for the badge drawn on the map. */
export const HAND_STROKES = [...PATHS.hand.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
