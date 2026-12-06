/**
 * Chronicle Sync - size every Draw Steel creature's token from its size.
 *
 * Heroes, NPCs and monsters alike: a Tiny or Small creature's picture is
 * drawn smaller inside its square, and size 2 and up fill that many squares.
 * Runs once for the world on ready and again whenever a creature's size
 * changes or a creature is made. Only the active GM writes, so two GMs never
 * race. What is set, and when a hand resize is kept, is decided in
 * `_token-size.mjs`.
 */

import { APPLY_OPTION, FLAG_SCOPE, syncOptions } from './constants.mjs';
import { TOKEN_SIZE_FLAG, tokenSizePlan, placedSizeIds } from './_token-size.mjs';

/** Whether this client is the one that writes. */
function writes() {
  const game = globalThis.game;
  if (game?.system?.id !== 'draw-steel' || !game.user?.isGM) return false;
  const active = game.users?.activeGM;
  return active ? active.isSelf ?? active.id === game.user.id : true;
}

/**
 * Size one creature's prototype token, and its placed tokens that were never
 * resized by hand. Never throws.
 * @param {Actor} actor
 */
export function fitTokenSize(actor) {
  // One run per actor at a time: a second size change waits for the first,
  // so it reads the flag the first wrote.
  const id = actor?.id ?? '';
  const run = (queue.get(id) ?? Promise.resolve()).then(() => fitNow(actor));
  queue.set(id, run);
  run.finally(() => { if (queue.get(id) === run) queue.delete(id); });
  return run;
}

/** @type {Map<string, Promise<void>>} */
const queue = new Map();

async function fitNow(actor) {
  try {
    // A token's own actor has no prototype token, and shares its base
    // actor's id, so sizing it would resize the base actor's tokens.
    if (actor?.isToken) return;
    const size = actor?.system?.combat?.size;
    if (!size) return;
    const proto = actor.prototypeToken ?? {};
    const plan = tokenSizePlan({
      size,
      token: { width: proto.width, height: proto.height, scaleX: proto.texture?.scaleX, scaleY: proto.texture?.scaleY },
      applied: actor.getFlag?.(FLAG_SCOPE, TOKEN_SIZE_FLAG) ?? null,
    });
    if (!plan) return;
    const update = { [`flags.${FLAG_SCOPE}.${TOKEN_SIZE_FLAG}`]: plan.flag };
    const look = plan.token;
    if (look) {
      update['prototypeToken.width'] = look.width;
      update['prototypeToken.height'] = look.height;
      update['prototypeToken.texture.scaleX'] = look.scale;
      update['prototypeToken.texture.scaleY'] = look.scale;
    }
    // Marked as applied, so actor sync never pushes it.
    await actor.update(update, syncOptions({ [APPLY_OPTION]: true }));
    if (!look) return;
    for (const scene of globalThis.game.scenes?.contents ?? []) {
      const tokens = scene.tokens.filter((t) => t.actorId === actor.id).map((t) => ({
        id: t.id, width: t.width, height: t.height, scaleX: t.texture?.scaleX, scaleY: t.texture?.scaleY,
      }));
      const ids = placedSizeIds({ tokens, previous: plan.previous });
      if (ids.length === 0) continue;
      await scene.updateEmbeddedDocuments('Token', ids.map((_id) => ({
        _id, width: look.width, height: look.height, 'texture.scaleX': look.scale, 'texture.scaleY': look.scale,
      })), syncOptions());
    }
  } catch (err) {
    console.warn(`Chronicle: could not size the token of "${actor?.name}"`, err);
  }
}

/** Size tokens on ready, on a size change and on a new creature. */
export function registerTokenSizes() {
  const Hooks = globalThis.Hooks;
  if (!Hooks) return;
  Hooks.once('ready', async () => {
    if (!writes()) return;
    for (const actor of globalThis.game.actors?.contents ?? []) await fitTokenSize(actor);
  });
  // A size Chronicle sync applied counts too; this module's own write never
  // touches the size, so it can't come back here.
  Hooks.on('updateActor', (actor, change) => {
    if (!writes()) return;
    if (globalThis.foundry?.utils?.getProperty?.(change, 'system.combat.size') === undefined) return;
    fitTokenSize(actor);
  });
  Hooks.on('createActor', (actor) => {
    if (writes()) fitTokenSize(actor);
  });
}
