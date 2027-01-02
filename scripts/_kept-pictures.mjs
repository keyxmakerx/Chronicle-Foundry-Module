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
 * Blank the world files the actor's own note says sync wrote. A copy the actor
 * only shows, with no note of it, may be the GM's doing and is left.
 * @param {{before: object|null, wore?: string[], pictures: {retire: Function}, inUse: (id: string) => boolean}} p
 *   `before`: the note; `wore`: paths the actor showed itself
 * @returns {Promise<boolean>} false when a copy is still there
 */
export async function retireWorn({ before, wore = [], pictures, inUse }) {
  const ours = new Set(COPY_PATHS.map((k) => before?.[k]).filter((p) => p && copyIdOf(p)));
  let gone = !wore.some((p) => p && copyIdOf(p) && !ours.has(p));
  for (const path of ours) {
    if (inUse(copyIdOf(path)) || !(await pictures.retire(path))) gone = false;
  }
  return gone;
}

/** How long the rest of the world gets to let go of a withdrawn picture. */
const SETTLE_MS = 5000;

/**
 * Blank now, and once more after a moment for a file something else was still
 * letting go of, such as a hero's token on a map. Only then is the GM told.
 * @param {() => Promise<boolean>} retire - true when no copy is left
 * @param {() => void} tell
 * @param {number} [wait]
 */
export async function retireOrTell(retire, tell, wait = SETTLE_MS) {
  if (await retire()) return;
  setTimeout(async () => {
    try {
      if (!(await retire())) tell();
    } catch (err) {
      console.warn('Chronicle: could not blank a stored picture', err);
      tell();
    }
  }, wait);
}
