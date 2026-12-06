/**
 * Which world copies of Chronicle pictures to blank because only pages
 * players can't open show them. A copy is a world file anyone with its
 * address or the file browser can load, so a copy made before sync stopped
 * copying those pages' pictures still gives them away.
 *
 * A copy is blanked only when at least one hidden page shows it and nothing
 * else in the world names it: an open page, an actor, a scene, a chat card
 * or anything sync can't classify keeps it. A copy nothing names is left
 * alone; it may be used somewhere this scan can't see, such as a compendium.
 *
 * Pure: `tools/test-picture-sweep.mjs`.
 */
import { copyIdOf } from './_inline-pictures.mjs';

/**
 * @typedef {object} PictureSource
 * @property {string} text everything the document holds, as one string
 * @property {boolean} hidden true only for a page sync knows players can't open
 * @property {*} [ref] what to rewrite once the copy is blanked (hidden pages)
 */

/**
 * @param {string[]} files paths of the copies in the picture folder
 * @param {PictureSource[]} sources every document in the world that could name a copy
 * @param {Iterable<string>} [blanked] ids already blank, skipped so a rerun is quiet
 * @returns {{id: string, path: string, refs: any[]}[]} copies to blank, with the hidden pages that show each
 */
export function sweepPlan(files, sources, blanked = []) {
  const out = [];
  const seen = new Set();
  const done = new Set([...blanked].map((id) => String(id).toLowerCase()));
  const texts = (sources || []).map((s) => ({ ...s, lower: String(s?.text || '').toLowerCase() }));
  for (const path of files || []) {
    const id = copyIdOf(path);
    if (!id || done.has(id) || seen.has(path)) continue;
    seen.add(path);
    const naming = texts.filter((s) => s.lower.includes(id));
    if (naming.length === 0 || naming.some((s) => s.hidden !== true)) continue;
    out.push({ id, path, refs: naming.map((s) => s.ref).filter((r) => r !== undefined) });
  }
  return out;
}
