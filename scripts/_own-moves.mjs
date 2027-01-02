/**
 * What a player makes for their own hero: the line their blade follows, and a
 * move built from parts for one ability. Both are kept on the hero as plain
 * data other people's computers draw, so everything read back is checked and
 * clamped here. Nothing in this file needs Foundry (tools/test-own-moves.mjs).
 */

import { abilityLookKey } from './_condition-variants.mjs';

/** The hero's flag both are kept under. */
export const OWN_FLAG = 'ownMoves';
/** What a built move can be made of. */
export const PARTS = Object.freeze({
  start: Object.freeze(['crouch', 'stamp', 'breath', 'vanish']),
  hit: Object.freeze(['cut', 'smash', 'drop', 'rush']),
  after: Object.freeze(['cracks', 'thorns', 'acid', 'crows']),
});
export const SAY_LENGTH = 32;
/** Blows a drawn line stands in for: the ones that cut. */
export const CUTTING = Object.freeze(['blade', 'dagger', 'claw']);
const POINTS = 24, REACH = 2, SHORTEST = 0.5, MOST_MADE = 12;

const long = (pts) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);

/**
 * A drawn line as it is kept: evenly spaced points round the target, a
 * one-square token being 1 across and the hero standing on its left. Null for
 * one too short to read or that isn't a line.
 * @param {unknown} raw  [[x, y], …]
 */
export function swingLine(raw) {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 2000) return null;
  const pts = [];
  for (const p of raw) {
    const x = Number(p?.[0]), y = Number(p?.[1]);
    if (!Array.isArray(p) || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    pts.push([Math.max(-REACH, Math.min(REACH, x)), Math.max(-REACH, Math.min(REACH, y))]);
  }
  const total = long(pts);
  if (total < SHORTEST) return null;
  const out = [];
  let i = 1, gone = 0;
  for (let k = 0; k < POINTS; k++) {
    const want = (total * k) / (POINTS - 1);
    let step = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    while (i < pts.length - 1 && gone + step < want) { gone += step; i++; step = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); }
    const u = step ? Math.min(1, (want - gone) / step) : 0;
    out.push([0, 1].map((a) => Math.round((pts[i - 1][a] + (pts[i][a] - pts[i - 1][a]) * u) * 1000) / 1000));
  }
  return out;
}

/** A built move with every part one we know, or null. */
export function madeMove(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!Object.entries(PARTS).every(([k, v]) => v.includes(raw[k]))) return null;
  return { start: raw.start, hit: raw.hit, after: raw.after, say: String(raw.say ?? '').replace(/\s+/g, ' ').trim().slice(0, SAY_LENGTH) };
}

/** The hero's own move for an ability, or null. */
export function madeFor(flag, abilityName) {
  const key = abilityLookKey(abilityName), made = flag?.made;
  return key && made && typeof made === 'object' && Object.hasOwn(made, key) ? madeMove(made[key]) : null;
}

/** The flag with one thing changed: `{swing}` or `{ability, made}`; null takes it away. */
export function changeOwn(flag, change) {
  const swing = 'swing' in change ? swingLine(change.swing) : swingLine(flag?.swing);
  const made = {};
  for (const [k, v] of Object.entries(flag?.made ?? {})) { const m = madeMove(v); if (m) made[k] = m; }
  const key = 'ability' in change ? abilityLookKey(change.ability) : '';
  if (key) { delete made[key]; const m = madeMove(change.made); if (m) made[key] = m; }
  return { swing, made: Object.fromEntries(Object.entries(made).slice(-MOST_MADE)) };
}

/** Whether an ability hands an ally a strike of their own, so the two can play it as one. */
export function lendsAStrike(text) {
  return /(?<!\byou )\b(?:can|may) (?:\w+ ){0,3}(?:make|use|uses?) (?:an?|their|the|one|any) (?:[\w-]+ ){0,4}(?:strike|signature ability|attack)\b|\b(?:ally|target|they) makes? an? (?:\w+ ){0,2}free strike\b/i.test(String(text ?? ''));
}
