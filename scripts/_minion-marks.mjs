/**
 * Chronicle Sync - which tokens carry a summoner's turn mark, and how the
 * mark moves (pure)
 *
 * While a summoner acts, its minions act with it, so the summoner and its
 * standing minions share one quiet ring at their base. Pointing at a minion
 * opens its summoner's strip and gives that one token a stronger ring. The
 * choices live here on plain values so the canvas code and the tests share them.
 */

import { visibleMinions } from './_summons.mjs';

/** How long the ring takes to settle after a turn starts, and how long a pointed-at ring takes to come up. */
export const SWELL_MS = 700;
export const POINT_MS = 160;
/** Waits before a pointed-at minion opens its summoner's strip, and before leaving closes it again. */
export const PEEK_OPEN_MS = 120;
export const PEEK_CLOSE_MS = 400;

const tokenOf = (m) => m.tokenId ?? m.token?.id ?? '';
const sceneOf = (m) => m.sceneId ?? m.token?.parent?.id ?? '';

/**
 * The tokens that carry the acting mark: the acting unit's standing, visible
 * minions on this scene, and the summoner's own token (the same mark, so the
 * two read as one turn). A summoner with no minion standing is not marked here.
 * @param {{id: string, members: object[], minions?: object[]}[]} units
 * @param {string|null} actingId the acting unit's id
 * @param {string} sceneId
 * @param {boolean} gm
 * @returns {Set<string>} token ids
 */
export function actingMarks(units, actingId, sceneId, gm) {
  const out = new Set();
  const unit = actingId ? (units ?? []).find((u) => u.id === actingId) : null;
  if (!unit) return out;
  const rows = visibleMinions(unit.minions, gm);
  const minions = rows.flatMap((r) => r.members).filter((m) => !m.defeated && sceneOf(m) === sceneId && tokenOf(m));
  if (!minions.length) return out;
  for (const m of minions) out.add(tokenOf(m));
  for (const m of unit.members ?? []) {
    if (m.defeated || (!gm && m.hidden) || sceneOf(m) !== sceneId || !tokenOf(m)) continue;
    out.add(tokenOf(m));
  }
  return out;
}

/**
 * The summoner a pointed-at token belongs to, when it is a standing minion
 * this person may see.
 * @returns {{unitId: string, tokenId: string}|null}
 */
export function minionPointedAt(units, tokenId, gm) {
  if (!tokenId) return null;
  for (const u of units ?? []) {
    for (const r of visibleMinions(u.minions, gm)) {
      if (r.members.some((m) => !m.defeated && tokenOf(m) === tokenId)) return { unitId: u.id, tokenId };
    }
  }
  return null;
}

/**
 * The ring as it should look `age` ms after it appeared or was pointed at.
 * Full: one soft swell (width and glow rise then settle, the ring a touch
 * wider at the crest). Calm: a short fade to its steady look. Off: steady at
 * once. Nothing loops: past the swell the answer no longer changes.
 * @param {'full'|'calm'|'off'} motion
 * @param {number} age ms
 * @param {boolean} strong a minion being pointed at
 * @returns {{alpha: number, width: number, grow: number, done: boolean}}
 */
export function ringLook(motion, age, strong) {
  const width = strong ? 3 : 2;
  const alpha = strong ? 0.95 : 0.7;
  if (motion === 'off') return { alpha, width, grow: 0, done: true };
  const ms = motion === 'calm' ? POINT_MS : (strong ? POINT_MS : SWELL_MS);
  const k = Math.min(1, Math.max(0, age / ms));
  if (motion === 'calm' || strong) return { alpha: alpha * k, width, grow: 0, done: k >= 1 };
  if (k >= 1) return { alpha, width, grow: 0, done: true };
  // Rise to a crest at 40% of the swell, then settle: a half sine each way.
  const crest = k < 0.4 ? Math.sin((k / 0.4) * Math.PI / 2) : Math.cos(((k - 0.4) / 0.6) * Math.PI / 2);
  return { alpha: Math.min(1, alpha * (0.35 + 0.65 * Math.min(1, k * 3)) + 0.25 * crest), width: width + 1.5 * crest, grow: 3 * crest, done: k >= 1 };
}
