/**
 * An actor whose Chronicle page keeps its picture from players.
 *
 * An actor and the files it names reach every player's browser, so such a page
 * counts as having no picture: a copy sync made earlier comes off the actor and
 * its file is blanked. A picture that is the GM's own file, chosen in Foundry,
 * is theirs to show and stays. Chronicle draws its own maps by the same rule.
 * `tools/test-kept-pictures.mjs`.
 */
import { FLAG_SCOPE } from './constants.mjs';
import { copyIdOf } from './_inline-pictures.mjs';
import { keptParts } from './_kept-parts.mjs';

const ROLES = [
  ['img', 'img', 'imgPath'],
  ['token', 'prototypeToken.texture.src', 'tokenPath'],
];
const COPY_PATHS = ['imgPath', 'tokenPath', 'framedPath'];

/** Whether the page keeps its picture; a copy that doesn't say follows what the actor last heard. */
export function keepsPicture(entity, applied) {
  return keptParts(entity, applied?.kept ? ['picture'] : []).includes('picture');
}

/**
 * The changes that take sync's own copies off an actor.
 * @param {{applied: object|null, current: {img?: string, token?: string}|null, stock: string, none?: string, flag: string}} p
 *   `stock`/`none`: the picture of a page without one, and how the flag names
 *   that choice; `applied` is the pictures flag named `flag`; `current` null for a new actor
 * @returns {object} dot-path changes
 */
export function keptPicturePlan({ applied, current, stock, none = '', flag }) {
  const changes = {};
  // Every key is written: Foundry merges a flag, so one left out would stay.
  const done = { ...(applied ?? {}), loop: '', framed: '', framedPath: '', kept: true };
  for (const [role, target, pathKey] of ROLES) {
    if (!current || copyIdOf(current[role])) {
      changes[target] = stock;
      done[role] = none;
      done[pathKey] = stock;
    } else {
      // The GM's own file is worn and stays, now and when the page shows its
      // picture again. Sync's note of its own goes: naming it here would
      // count as a use and keep its file.
      done[role] = '';
      done[pathKey] = '';
    }
  }
  if (!applied?.kept || Object.keys(changes).length) changes[`flags.${FLAG_SCOPE}.${flag}`] = done;
  return changes;
}

/** A later plan's changes with the kept mark taken off. */
export function shownAgain(changes, applied, flag) {
  if (!applied?.kept) return changes;
  const key = `flags.${FLAG_SCOPE}.${flag}`;
  return { ...changes, [key]: { ...applied, ...changes[key], kept: false } };
}

/**
 * Blank the world files of copies an actor wore before its picture was kept.
 * @param {{before: object|null, wore?: string[], pictures: {retire: Function}, inUse: (id: string) => boolean}} p
 *   `wore`: paths the actor showed itself, whatever its flag said
 * @returns {Promise<boolean>} false when a copy is still there
 */
export async function retireWorn({ before, wore = [], pictures, inUse }) {
  let gone = true;
  const paths = new Set([...COPY_PATHS.map((k) => before?.[k]), ...wore].filter((p) => p && copyIdOf(p)));
  for (const path of paths) {
    if (inUse(copyIdOf(path)) || !(await pictures.retire(path))) gone = false;
  }
  return gone;
}
