/**
 * Chronicle Sync - hero pictures (pure)
 *
 * A hero page's portrait is its page picture (`image_path`) and its token the
 * `token_image` field when the page has one; both are Chronicle media ids,
 * copied into the world by the picture store. Each role falls back to the
 * other, then to the page's stand-in (its tag's picture, `standin.image_path`,
 * or the drawn figure Chronicle names for an NPC, `standin.figure`),
 * and a page with none of these changes nothing: sync never clears a Foundry
 * picture and never invents one. A picture is replaced only while it is still
 * a stock default or still the very file sync last wrote, so a portrait or
 * token a GM chose by hand stays.
 *
 * A hero set to Moving (`token_motion`) with a loop (`token_loop`) wears the
 * copied loop as its token, and keeps the still when the loop could not be
 * copied. Going back to Still restores the still under the same hand-set rule.
 * The framed picture (`framed_image`) is copied for hover art.
 *
 * While a state the player has a look for is on, Chronicle names that look
 * (`tokenLook` on the hero's layers answer, kept on the actor) and the token
 * wears it as a still; when the state ends the token goes back. Chronicle
 * works the look out only from states the player can see, so a hidden one
 * never reaches the map.
 */

import { FLAG_SCOPE } from './constants.mjs';
import {
  mediaId, isStockPicture, TOKEN_FIELD, FRAMED_FIELD, loopChoice, noteFramed, flagChanged, standInChoice,
  figurePath, isMediaChoice,
} from './_creature-pictures.mjs';

/** Actor flag: what sync last applied, `{ img, token, imgPath, tokenPath }`. */
export const HERO_PICTURES_FLAG = 'heroPictures';

/** Actor flag: the look the token follows now, `{ state, name, tokenImage }`, or absent. */
export const TOKEN_LOOK_FLAG = 'tokenLook';

/** The look Chronicle named, kept to the fields the flag holds, or null. */
export function tokenLookOf(answer) {
  const l = answer?.tokenLook;
  const id = mediaId(l?.tokenImage);
  if (!id) return null;
  return { state: String(l.state ?? ''), name: String(l.name ?? ''), tokenImage: id };
}

/** Whether the kept look differs from the one Chronicle named. */
export function tokenLookChanged(kept, next) {
  return (kept?.tokenImage || '') !== (next?.tokenImage || '');
}

const ROLES = [
  ['img', 'img', 'imgPath'],
  ['token', 'prototypeToken.texture.src', 'tokenPath'],
];

/**
 * Which media each role wants: an id, or '' when the page has no picture.
 * `loop` and `framed` are present only when the page has them. `look` is the
 * kept look, whose picture the token wears instead while it is set.
 */
export function heroChoice(entity, look = null) {
  const art = mediaId(entity?.image_path);
  const lookId = mediaId(look?.tokenImage);
  const token = lookId || mediaId(entity?.fields_data?.[TOKEN_FIELD]);
  // A look is a still: the everyday moving token waits until it ends.
  const loop = lookId ? null : loopChoice(entity);
  const framed = mediaId(entity?.fields_data?.[FRAMED_FIELD]);
  const standIn = standInChoice(entity);
  return {
    img: art || token || standIn,
    token: token || art || standIn,
    ...(loop ? { loop } : {}),
    ...(framed ? { framed } : {}),
  };
}

/** The ids the store must copy as pictures for this choice. */
export function heroPictureIds(choice) {
  return [...new Set([choice.img, choice.token, choice.framed].filter(isMediaChoice))];
}

/** The ids the store must copy as moving tokens for this choice. */
export function heroLoopIds(choice) {
  return choice.loop ? [choice.loop] : [];
}

/**
 * Whether the actor already carries everything this choice asks for. With
 * `chronicleLeads`, a role kept as hand-set (seen, but no path written) is
 * not done yet.
 */
export function heroUpToDate(applied, choice, { chronicleLeads = false } = {}) {
  if (chronicleLeads && ROLES.some(([role, , pathKey]) => choice[role] && !applied?.[pathKey])) return false;
  return !!applied && applied.img === choice.img && applied.token === choice.token
    && (applied.loop || '') === (choice.loop || '') && (applied.framed || '') === (choice.framed || '');
}

/**
 * The actor changes for a choice. `local` maps id to the copied path; a role
 * whose copy failed is left alone and retried on the next pull. `applied` is
 * the actor's flag; `current` is its pictures now, `{ img, token }`, absent
 * for a new actor.
 *
 * `chronicleLeads` is for a linked NPC, whose pictures are never sent to
 * Chronicle: there the hand-set rule would keep the two apart for good, so a
 * picture chosen in Chronicle replaces Foundry's, and a role once kept as
 * hand-set is applied. A picture changed in Foundry afterwards still stays
 * until Chronicle's choice changes again (`heroUpToDate`).
 */
export function heroPicturePlan({ choice, local, applied, current, chronicleLeads = false }) {
  const changes = {};
  const done = { ...(applied || {}) };
  const loopPath = choice.loop ? local?.get(choice.loop) || '' : '';
  for (const [role, target, pathKey] of ROLES) {
    const want = choice[role];
    const onLoop = role === 'token' && !!loopPath;
    const key = onLoop ? choice.loop : want;
    const appliedKey = role === 'token' ? applied?.loop || applied?.[role] : applied?.[role];
    if (!want || (appliedKey === key && !(chronicleLeads && !applied?.[pathKey]))) continue;
    // A loop that fails to copy again leaves the one already on the token.
    if (role === 'token' && choice.loop && !loopPath && applied?.loop === choice.loop) continue;
    const path = onLoop ? loopPath : figurePath(want) || local?.get(want) || '';
    if (!path) continue;
    const now = current?.[role];
    const ours = applied?.[pathKey] && now === applied[pathKey];
    if (!chronicleLeads && current && !isStockPicture(now) && !ours) {
      // A hand-set picture: note the choice as seen, keep the file.
      done[role] = want;
      done[pathKey] = '';
      if (role === 'token') delete done.loop;
      continue;
    }
    changes[target] = path;
    done[role] = want;
    done[pathKey] = path;
    if (role === 'token') {
      if (onLoop) done.loop = choice.loop;
      else delete done.loop;
    }
  }
  noteFramed(choice, local, done);
  if (flagChanged(done, applied)) changes[`flags.${FLAG_SCOPE}.${HERO_PICTURES_FLAG}`] = done;
  return changes;
}
