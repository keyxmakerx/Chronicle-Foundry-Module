/**
 * Chronicle Sync - repaint tokens already on scenes
 *
 * Changing an actor's prototype token does not touch tokens already placed, so
 * a Moving/Still switch would only show on new ones. The tokens that still wear
 * the file sync last applied are moved to the new one; anything else is a GM's
 * own pick (`placedRepaintIds`). A failure is logged and never stops the pull.
 */

import { syncOptions } from './constants.mjs';
import { placedRepaintIds } from './_creature-pictures.mjs';
import { nameplateChange } from './_npc-stance.mjs';

/**
 * @param {Actor} actor
 * @param {string} appliedPath - the token path sync last applied, read before the update
 * @param {object} changes - the dot-path changes just applied to the actor
 */
export async function repaintPlacedTokens(actor, appliedPath, changes) {
  const newPath = changes?.['prototypeToken.texture.src'];
  if (!appliedPath || !newPath || appliedPath === newPath) return;
  for (const scene of game.scenes?.contents ?? []) {
    try {
      const tokens = scene.tokens.filter((t) => t.actorId === actor.id).map((t) => ({ id: t.id, src: t.texture?.src }));
      const ids = placedRepaintIds({ appliedPath, newPath, tokens });
      if (ids.length === 0) continue;
      await scene.updateEmbeddedDocuments('Token', ids.map((_id) => ({ _id, 'texture.src': newPath })), syncOptions());
    } catch (err) {
      console.warn(`Chronicle: could not update the tokens of "${actor?.name}" on "${scene?.name}"`, err);
    }
  }
}

/**
 * A page's friend-or-foe reaches the actor's tokens already on scenes, since
 * a prototype change does not. Called when the page's stance differs from the
 * prototype token, so a token the GM set by hand keeps its setting until the
 * page's stance and the prototype part again. Turning an enemy or Hidden,
 * or back, also hides or shows the name, as on the prototype.
 * @param {Actor} actor
 * @param {number} disposition
 */
export async function restancePlacedTokens(actor, disposition) {
  for (const scene of game.scenes?.contents ?? []) {
    try {
      const updates = scene.tokens.filter((t) => t.actorId === actor.id && t.disposition !== disposition).map((t) => {
        const nameplate = nameplateChange(t.disposition, disposition);
        return { _id: t.id, disposition, ...(nameplate === null ? {} : { displayName: nameplate }) };
      });
      if (updates.length === 0) continue;
      await scene.updateEmbeddedDocuments('Token', updates, syncOptions());
    } catch (err) {
      console.warn(`Chronicle: could not update the tokens of "${actor?.name}" on "${scene?.name}"`, err);
    }
  }
}
