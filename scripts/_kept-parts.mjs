/**
 * What a Chronicle page's layout shows only to the Director's team.
 *
 * The GM's key gets such a page whole, with `kept_from_players` naming the
 * parts kept. Foundry sends a journal and an actor to every player's browser,
 * so a kept part is never written where a player could read it. A name this
 * module doesn't know counts as every part kept, and its journal closes to
 * players. An older Chronicle says nothing, and then what was last said holds.
 * `tools/test-kept-parts.mjs`.
 */

/** Parts this module knows how to keep back. */
export const KEPT_PARTS = Object.freeze(['picture', 'words', 'notes', 'fields']);

const said = (entity) => (Array.isArray(entity?.kept_from_players) ? entity.kept_from_players.map(String) : null);

/**
 * @param {object} entity - a page as Chronicle answers it
 * @param {string[]} [last] - what was last said, for a copy that doesn't say
 * @returns {string[]} sorted, without repeats
 */
export function keptParts(entity, last) {
  const names = said(entity) ?? (Array.isArray(last) ? last.map(String) : []);
  const all = names.some((n) => !KEPT_PARTS.includes(n)) ? [...KEPT_PARTS, ...names] : names;
  return [...new Set(all)].sort();
}

/** Whether a page keeps something this module can't name, so players get none of it. */
export function keepsUnknown(entity) {
  return (said(entity) ?? []).some((n) => !KEPT_PARTS.includes(n));
}

/** Whether two answers name the same parts. */
export function sameParts(a, b) {
  const x = keptParts({ kept_from_players: a ?? [] });
  const y = keptParts({ kept_from_players: b ?? [] });
  return x.length === y.length && x.every((n, i) => n === y[i]);
}

/**
 * Every page that keeps something, asked of Chronicle. A layout change moves
 * no page's version, so this is the only way to learn of one made while
 * Foundry was closed.
 * @param {{get: Function, dropLastErrorLogEntry?: Function}} api
 * @returns {Promise<Map<string, string[]>|null>} null when Chronicle can't
 *   say: an older one, or a failed ask. What was last said then stands.
 */
export async function readKeptPages(api) {
  const path = '/entities/kept-from-players';
  try {
    const answer = await api.get(path);
    const list = Array.isArray(answer) ? answer : answer?.data;
    if (!Array.isArray(list)) return null;
    return new Map(list.map((p) => [String(p?.id ?? ''), keptParts({ kept_from_players: p?.parts ?? [] })]));
  } catch (err) {
    // An older Chronicle reads the address as a page that isn't there.
    if ((err?.status ?? err?.statusCode) === 404) api.dropLastErrorLogEntry?.({ path, status: 404 });
    else console.warn('Chronicle: could not ask which pages keep parts from players', err);
    return null;
  }
}
