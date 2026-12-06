/**
 * Which world copies of Chronicle pictures to blank because only pages
 * players can't open show them. A copy is a world file anyone with its
 * address or the file browser can load, so a copy made before sync stopped
 * copying those pages' pictures still gives them away.
 *
 * A copy is blanked only when at least one hidden page names its id and
 * nothing else in the world does: an open page, an actor, a scene, a chat
 * card or anything sync can't classify keeps it. A page whose visibility
 * isn't known yet keeps it too, and says the caller should find out. A copy
 * nothing names is left alone; it may be used somewhere this scan can't
 * see, such as a compendium.
 *
 * Pure: `tools/test-picture-sweep.mjs`.
 */
import { copyIdOf } from './_inline-pictures.mjs';

const UUID_G = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * @typedef {object} PictureSource
 * @property {string} text everything the document holds, as one string
 * @property {'hidden'|'open'|'unknown'} state 'hidden' only for a page known closed to every player
 * @property {*} [ref] what to rewrite once the copy is blanked (hidden pages)
 */

/**
 * @param {string[]} files paths of the copies in the picture folder
 * @param {PictureSource[]} sources every document in the world that could name a copy
 * @param {Iterable<string>} [blanked] ids already blank, skipped so a rerun is quiet
 * @returns {{sweep: {id: string, path: string, refs: any[]}[], unsure: boolean}} copies to
 *   blank with the hidden pages that name each; `unsure` when a copy was kept only
 *   because a page naming it has unknown visibility
 */
export function sweepPlan(files, sources, blanked = []) {
  const done = new Set([...blanked].map((id) => String(id).toLowerCase()));
  /** @type {Map<string, {open: boolean, unknown: boolean, refs: any[]}>} */
  const named = new Map();
  for (const s of sources || []) {
    const ids = new Set((String(s?.text || '').match(UUID_G) || []).map((x) => x.toLowerCase()));
    for (const id of ids) {
      const n = named.get(id) ?? { open: false, unknown: false, refs: [] };
      if (s.state === 'hidden') {
        if (s.ref !== undefined) n.refs.push(s.ref);
      } else if (s.state === 'unknown') {
        n.unknown = true;
      } else {
        n.open = true;
      }
      named.set(id, n);
    }
  }
  const sweep = [];
  const seen = new Set();
  let unsure = false;
  for (const path of files || []) {
    const id = copyIdOf(path);
    if (!id || done.has(id) || seen.has(path)) continue;
    seen.add(path);
    const n = named.get(id);
    if (!n || n.open) continue;
    if (n.unknown) {
      unsure = true;
      continue;
    }
    sweep.push({ id, path, refs: n.refs });
  }
  return { sweep, unsure };
}
