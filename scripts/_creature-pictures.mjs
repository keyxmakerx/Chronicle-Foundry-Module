/**
 * Chronicle Sync - creature pictures (pure)
 *
 * A creature page's art is its page picture (`image_path`) and its token the
 * `token_image` field; both are Chronicle media ids, copied into the world by
 * the picture store. The portrait prefers the art and the token prefers the
 * token, each falling back to the other, then to the page's stand-in (the
 * picture of its first tag that has one, which Chronicle sends as
 * `standin.image_path`, or else the drawn figure it names in `standin.figure`,
 * which the module carries in `assets/standins/`), then to the module's
 * generic monster token. A picture is set only when Chronicle's choice changes, so a token the
 * GM swapped in Foundry stays until the page's picture changes. An actor made
 * before pictures synced keeps any picture the GM gave it.
 *
 * A creature set to Moving (`token_motion`) with a loop (`token_loop`) uses
 * the copied loop for its token; if the loop could not be copied it keeps the
 * still, and when the page goes back to Still the still returns unless the GM
 * swapped the token by hand since. The page's framed picture (`framed_image`)
 * is copied too, for hover art.
 */

import { MEDIA_ID_RE } from './_inline-pictures.mjs';
import { FLAG_SCOPE } from './constants.mjs';

export const TOKEN_FIELD = 'token_image';
export const LOOP_FIELD = 'token_loop';
export const MOTION_FIELD = 'token_motion';
export const FRAMED_FIELD = 'framed_image';
export const GENERIC_TOKEN = 'modules/chronicle-sync/assets/generic-monster-token.svg';
/**
 * Actor flag: the picture choice last applied, `{ img, token }`, with the
 * world paths sync set (`imgPath`, `tokenPath`) so a GM's own pick is told apart.
 */
export const PICTURES_FLAG = 'creaturePictures';
const GENERIC = 'generic';

/** A media id from a stored value; older pages hold "2026/03/<id>.jpg". */
export function mediaId(value) {
  const s = String(value ?? '').split('/').pop().replace(/\.[a-z0-9]+$/i, '');
  return MEDIA_ID_RE.test(s) ? s.toLowerCase() : '';
}

/**
 * The drawn stand-ins this module carries, copies of Chronicle's own
 * (`static/img/standins/`). Chronicle names one in `standin.figure` for a page
 * with no picture and no tag picture; only these names are taken.
 */
export const STAND_IN_FIGURES = new Set(['animal', 'beast', 'clerk', 'construct', 'devil', 'driver', 'elemental', 'fey', 'goblin', 'guard', 'insect', 'keeper', 'merchant', 'monstrous', 'noble', 'priest', 'soldier', 'townsfolk', 'undead', 'veteran']);
const FIGURE_PREFIX = 'figure:';

/**
 * The page's stand-in: its tag's picture as a media id, else its drawn figure
 * as `figure:<name>`, or ''.
 */
export function standInChoice(entity) {
  const id = mediaId(entity?.standin?.image_path);
  if (id) return id;
  const f = String(entity?.standin?.figure ?? '');
  return STAND_IN_FIGURES.has(f) ? FIGURE_PREFIX + f : '';
}

/** The module's file for a `figure:` choice, or '' for anything else. */
export function figurePath(key) {
  const k = String(key ?? '');
  if (!k.startsWith(FIGURE_PREFIX)) return '';
  const f = k.slice(FIGURE_PREFIX.length);
  return STAND_IN_FIGURES.has(f) ? `modules/chronicle-sync/assets/standins/${f}.svg` : '';
}

/** Whether a choice is a media id the picture store must copy. */
export function isMediaChoice(key) {
  return !!key && key !== GENERIC && !figurePath(key);
}

/** The moving token's media id when the page is set to Moving, else ''. */
export function loopChoice(entity) {
  const f = entity?.fields_data;
  return f?.[MOTION_FIELD] === 'moving' ? mediaId(f?.[LOOP_FIELD]) : '';
}

/**
 * Which media each role wants: an id, or 'generic'. `loop` (the moving token)
 * and `framed` (hover art) are present only when the page has them; `token`
 * stays the still, which is what the token falls back to.
 */
export function pictureChoice(entity) {
  const art = mediaId(entity?.image_path);
  const token = mediaId(entity?.fields_data?.[TOKEN_FIELD]);
  const loop = loopChoice(entity);
  const framed = mediaId(entity?.fields_data?.[FRAMED_FIELD]);
  const standIn = standInChoice(entity);
  return {
    img: art || token || standIn || GENERIC,
    token: token || art || standIn || GENERIC,
    ...(loop ? { loop } : {}),
    ...(framed ? { framed } : {}),
  };
}

/** The ids the store must copy as pictures for this choice. */
export function pictureIds(choice) {
  return [...new Set([choice.img, choice.token, choice.framed].filter(isMediaChoice))];
}

/** The ids the store must copy as moving tokens for this choice. */
export function loopIds(choice) {
  return choice.loop ? [choice.loop] : [];
}

/** Whether the actor already carries everything this choice asks for. */
export function pictureUpToDate(applied, choice) {
  return !!applied && applied.img === choice.img && applied.token === choice.token
    && (applied.loop || '') === (choice.loop || '') && (applied.framed || '') === (choice.framed || '');
}

/**
 * Record the framed picture's copy on `done` (the flag being built), so hover
 * art can find it. A page that no longer has one drops it; one whose copy
 * failed keeps the old path until the next pull retries.
 */
export function noteFramed(choice, local, done) {
  if (!choice.framed) {
    delete done.framed;
    delete done.framedPath;
    return;
  }
  const p = local?.get(choice.framed);
  if (p) {
    done.framed = choice.framed;
    done.framedPath = p;
  }
}

/**
 * The token-document ids to repaint after sync changes an actor's token
 * picture: placed tokens still showing the path sync last applied. A token
 * whose picture is anything else is a GM's own choice and is left alone.
 * @param {{appliedPath?: string, newPath?: string, tokens: Array<{id: string, src?: string}>}} p
 */
export function placedRepaintIds({ appliedPath, newPath, tokens }) {
  if (!appliedPath || !newPath || appliedPath === newPath) return [];
  return (tokens || []).filter((t) => t.src === appliedPath).map((t) => t.id);
}

/**
 * The copy of the page's framed picture that hover art may use: only while the
 * actor's portrait is still the file sync applied, so a GM's own portrait wins.
 * @param {string} actorImg
 * @param {...object} flags - the pictures flags (creature, hero) to look in
 */
export function framedPathFor(actorImg, ...flags) {
  for (const f of flags) {
    if (f?.framedPath && f.imgPath && f.imgPath === actorImg) return f.framedPath;
  }
  return '';
}

/** Whether two flag records differ in any key, absent keys counting. */
export function flagChanged(done, applied) {
  const keys = new Set([...Object.keys(done), ...Object.keys(applied || {})]);
  return [...keys].some((k) => done[k] !== applied?.[k]);
}

/**
 * A picture Foundry, the system or this module's drawn stand-ins put there,
 * not one a GM chose, so it is replaced freely and never pushed to Chronicle.
 */
export function isStockPicture(path) {
  const p = String(path ?? '');
  return p === '' || /mystery-man/i.test(p) || p.startsWith('systems/')
    || p.startsWith('modules/chronicle-sync/assets/standins/');
}

/**
 * The actor changes for a choice. `local` maps id to the copied path; a role
 * whose copy failed is left as it is and retried on the next change.
 * `applied` is the choice last written (the actor's flag); `current` is the
 * actor's pictures now, `{ img, token }`, absent for a new actor.
 */
export function picturePlan({ choice, local, applied, current }) {
  const changes = {};
  const done = { ...(applied || {}) };
  const path = (key) => (key === GENERIC ? GENERIC_TOKEN : figurePath(key) || local?.get(key) || '');
  // The token's media: the loop when it was copied, else the still.
  const loopPath = choice.loop ? local?.get(choice.loop) || '' : '';
  const keys = { img: choice.img, token: loopPath ? choice.loop : choice.token };
  const appliedKeys = { img: applied?.img, token: applied?.loop || applied?.token };
  for (const [role, target] of [['img', 'img'], ['token', 'prototypeToken.texture.src']]) {
    if (applied && appliedKeys[role] === keys[role]) continue;
    // A loop that fails to copy again leaves the one already on the token.
    if (role === 'token' && choice.loop && !loopPath && applied?.loop === choice.loop) continue;
    const onLoop = role === 'token' && !!loopPath;
    const hand = role === 'token' && applied?.loop && !onLoop
      ? current && current.token !== applied.tokenPath && !isStockPicture(current.token)
      : !applied?.[role] && current && !isStockPicture(current[role]);
    if (hand) {
      done[role] = choice[role];
      if (role === 'token') { delete done.loop; delete done.tokenPath; } else done.imgPath = '';
      continue;
    }
    const p = onLoop ? loopPath : path(choice[role]);
    if (!p) continue;
    changes[target] = p;
    done[role] = choice[role];
    if (role === 'token') {
      done.tokenPath = p;
      if (onLoop) done.loop = choice.loop; else delete done.loop;
    } else {
      done.imgPath = p;
    }
  }
  noteFramed(choice, local, done);
  if (flagChanged(done, applied)) changes[`flags.${FLAG_SCOPE}.${PICTURES_FLAG}`] = done;
  return changes;
}
