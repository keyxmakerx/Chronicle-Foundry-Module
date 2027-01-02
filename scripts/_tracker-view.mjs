/**
 * Chronicle's page trackers as the Trackers tabs of Table tools and the
 * Satchel draw them, as pure view models.
 *
 * `GET /trackers/board` answers `{data: [{page: {id, name}, trackers: [...]}]}`.
 * Every field is read defensively and the model keeps only what is drawn: no
 * log lines, no change rights, and, for a player, nothing that is the
 * Director's alone. tools/test-tracker-view.mjs pins it.
 */

import { escapeHtml } from './_escape-html.mjs';

/** The most segments a ring or bar is cut into; longer spans draw one fill. */
export const SEGMENT_CAP = 24;

const SHAPES = ['count', 'steps', 'clock'];
const VISIBILITY = ['directors', 'everyone', 'players'];
const STEP_CAP = 40;
const NAME_MAX = 200;
const TEXT_MAX = 600;

const str = (v, max = TEXT_MAX) => (typeof v === 'string' ? v.slice(0, max) : '');
const int = (v) => (Number.isFinite(v) ? Math.trunc(v) : null);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

/**
 * The groups of a board answer (bare array or `{data: […]}`).
 * @param {any} body
 * @returns {object[]}
 */
export function unwrapBoard(body) {
  if (Array.isArray(body)) return body;
  return Array.isArray(body?.data) ? body.data : [];
}

/**
 * One tracker, checked and trimmed to what is drawn, or null when it has no
 * name. An unknown shape reads as a count; an unknown visibility reads as
 * the Director's, the narrowest.
 * @param {any} raw
 * @returns {object|null}
 */
export function cleanTracker(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = str(raw.name, NAME_MAX).trim();
  if (!name) return null;
  const players = Array.isArray(raw.players) ? raw.players.length : null;
  return {
    id: str(raw.id, 80),
    kindId: str(raw.kindId, 80),
    name,
    shape: SHAPES.includes(raw.shape) ? raw.shape : 'count',
    visibility: VISIBILITY.includes(raw.visibility) ? raw.visibility : 'directors',
    value: int(raw.value) ?? 0,
    min: int(raw.min),
    max: int(raw.max),
    steps: (Array.isArray(raw.steps) ? raw.steps : []).slice(0, STEP_CAP)
      .map((s) => ({ name: str(s?.name, NAME_MAX), text: str(s?.text) }))
      .filter((s) => s.name),
    now: str(raw.now).trim(),
    players,
    // Chronicle says this to a Director only: the page's layout keeps the
    // block, so players don't see the tracker whatever its own setting is.
    layoutKeeps: raw.layoutKeeps === true,
  };
}

/** Lit segments out of `total`. */
function lit(on, total) {
  return Array.from({ length: total }, (_, i) => i < on);
}

/**
 * The words for who sees a tracker, as a language key under
 * CHRONICLE.Trackers.Who and its data.
 * @param {{visibility: string, players: number|null}} t
 * @returns {{key: string, data?: {n: number}}}
 */
export function whoLabel(t) {
  if (t.layoutKeeps && t.visibility !== 'directors') return { key: 'LayoutKeeps' };
  if (t.visibility === 'everyone') return { key: 'Everyone' };
  if (t.visibility === 'players') {
    return Number.isInteger(t.players) && t.players > 0
      ? { key: 'PlayersN', data: { n: t.players } }
      : { key: 'Players' };
  }
  return { key: 'Directors' };
}

/**
 * What one tracker draws: its value, the ring, bar or step chips, and what
 * the value means now.
 * @param {object} t - from cleanTracker
 */
export function trackerModel(t) {
  const out = {
    id: t.id,
    name: t.name,
    shape: t.shape,
    dm: t.visibility === 'directors' || t.layoutKeeps === true,
    who: whoLabel(t),
    value: String(t.value),
    ring: null,
    bar: null,
    steps: [],
    now: t.now,
  };
  if (t.shape === 'clock') {
    const max = t.max !== null && t.max > 0 ? t.max : 0;
    const value = clamp(t.value, 0, max || t.value);
    out.value = max ? `${value} of ${max}` : String(value);
    if (max && max <= SEGMENT_CAP) out.ring = lit(value, max);
  } else if (t.shape === 'steps') {
    const n = t.steps.length;
    const at = n ? clamp(t.value, 0, n - 1) : 0;
    out.steps = t.steps.map((s, i) => ({ name: s.name, on: i <= at, current: i === at }));
    out.value = n ? `${at + 1} of ${n}` : '';
  } else if (t.min !== null && t.max !== null && t.max > t.min) {
    const span = t.max - t.min;
    const filled = clamp(t.value - t.min, 0, span);
    out.bar = span <= SEGMENT_CAP
      ? { segments: lit(filled, span) }
      : { percent: Math.round((filled / span) * 100) };
  }
  return out;
}

/**
 * The board as the tab draws it: groups by page, each with its trackers. A
 * viewer who is a player never gets a Director-only tracker, whatever the
 * answer holds.
 * @param {any} body
 * @param {{viewer?: 'gm'|'player'}} [opts]
 * @returns {Array<{pageId: string, pageName: string, trackers: object[]}>}
 */
export function boardModel(body, { viewer = 'gm' } = {}) {
  const groups = [];
  for (const g of unwrapBoard(body)) {
    const trackers = (Array.isArray(g?.trackers) ? g.trackers : [])
      .map(cleanTracker)
      .filter((t) => t && (viewer === 'gm' || t.visibility !== 'directors'))
      .map(trackerModel);
    if (!trackers.length) continue;
    groups.push({ pageId: str(g?.page?.id, 80), pageName: str(g?.page?.name, NAME_MAX).trim(), trackers });
  }
  return groups;
}

/**
 * What a player's client may receive of a board: the groups with only the
 * fields the tab draws, and nothing the Director alone sees (hidden
 * trackers, who else is shown one, logs, change rights).
 * @param {any} body
 * @returns {{data: object[]}}
 */
export function playerBoard(body) {
  const data = [];
  for (const g of unwrapBoard(body)) {
    const trackers = (Array.isArray(g?.trackers) ? g.trackers : [])
      .map(cleanTracker)
      .filter((t) => t && t.visibility !== 'directors')
      .map((t) => ({
        id: t.id, kindId: t.kindId, name: t.name, shape: t.shape, visibility: t.visibility,
        // Step names only: a step's text is never drawn, so it never leaves the GM.
        value: t.value, min: t.min, max: t.max, steps: t.steps.map((st) => ({ name: st.name, text: '' })), now: t.now,
      }));
    if (trackers.length) data.push({ page: { id: str(g?.page?.id, 80), name: str(g?.page?.name, NAME_MAX) }, trackers });
  }
  return { data };
}

/** How many trackers a board holds. */
export function trackerCount(groups) {
  return groups.reduce((n, g) => n + g.trackers.length, 0);
}

/**
 * The ring of a clock: one wedge per segment, lit up to the value, drawn in
 * the accent colour from the stylesheet's tokens.
 * @param {boolean[]} ring
 */
export function ringSvg(ring) {
  const n = ring.length;
  const r = 15;
  const cx = 18;
  const gap = n > 1 ? 0.07 : 0;
  const wedges = ring.map((on, i) => {
    const a0 = (i / n) * 2 * Math.PI - Math.PI / 2 + gap;
    const a1 = ((i + 1) / n) * 2 * Math.PI - Math.PI / 2 - gap;
    const pt = (a) => `${(cx + r * Math.cos(a)).toFixed(2)} ${(cx + r * Math.sin(a)).toFixed(2)}`;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const d = n === 1
      ? `M${cx} ${cx - r}A${r} ${r} 0 1 1 ${cx - 0.01} ${cx - r}Z`
      : `M${cx} ${cx}L${pt(a0)}A${r} ${r} 0 ${large} 1 ${pt(a1)}Z`;
    return `<path d="${d}" class="${on ? 'cs-trk-on' : 'cs-trk-off'}"/>`;
  }).join('');
  return `<svg class="cs-trk-ring" viewBox="0 0 36 36" aria-hidden="true" focusable="false">${wedges}</svg>`;
}

/**
 * One tracker as a read-only card. `words` carries the localised "who sees
 * it" line; the Director-only card gets an amber edge from its class.
 * @param {object} m - from trackerModel
 * @param {{who: string, change?: string, pin?: string, pinned?: boolean}} words - `pin`
 *   is the pin button's label; with it the card gets a button that keeps
 *   this tracker on the person's ribbon
 * @param {string} [url] - the page in Chronicle; with `words.change` it
 *   becomes the quiet "Change in Chronicle" link. Only http(s) is linked.
 * @returns {string} HTML, every Chronicle word escaped
 */
export function trackerHtml(m, words, url = '') {
  const e = escapeHtml;
  let body = '';
  if (m.ring) body = `<div class="cs-trk-clock">${ringSvg(m.ring)}${m.now ? `<span class="cs-trk-now">${e(m.now)}</span>` : ''}</div>`;
  else {
    if (m.bar?.segments) {
      body += `<div class="cs-trk-bar" aria-hidden="true">${m.bar.segments.map((on) => `<i class="${on ? 'cs-trk-on' : ''}"></i>`).join('')}</div>`;
    } else if (m.bar) {
      body += `<div class="cs-trk-bar" aria-hidden="true"><i class="cs-trk-on" style="flex:${m.bar.percent} 0 0"></i><i style="flex:${100 - m.bar.percent} 0 0"></i></div>`;
    }
    if (m.steps.length) {
      body += `<div class="cs-trk-steps">${m.steps.map((s) => `<span class="${s.current ? 'cs-trk-on is-current' : (s.on ? 'cs-trk-on' : '')}"${s.current ? ' aria-current="step"' : ''}>${e(s.name)}</span>`).join('')}</div>`;
    }
    if (m.now) body += `<div class="cs-trk-now">${e(m.now)}</div>`;
  }
  const link = words.change && /^https?:\/\//i.test(url)
    ? `<a class="cs-trk-link" href="${e(url)}" target="_blank" rel="noopener">${e(words.change)}</a>` : '';
  const pin = words.pin && m.id
    ? `<button type="button" class="cs-trk-pin" data-trk-pin="${e(m.id)}" aria-pressed="${words.pinned ? 'true' : 'false'}" title="${e(words.pin)}" aria-label="${e(words.pin)}"><i class="fa-solid fa-thumbtack" aria-hidden="true"></i></button>`
    : '';
  return `<div class="cs-trk${m.dm ? ' is-dm' : ''}">`
    + `<div class="cs-trk-top"><b>${e(m.name)}</b><span class="cs-trk-who">${e(words.who)}</span>`
    + `${m.value ? `<span class="cs-trk-val">${e(m.value)}</span>` : ''}${pin}</div>${body}${link}</div>`;
}
