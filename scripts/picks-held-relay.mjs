/**
 * Chronicle Sync - telling a player Chronicle held their change (every client)
 *
 * A player's sheet change goes to Chronicle from the GM's client, so only the
 * GM's client learns when Chronicle refuses part of it (an ancestry trait set
 * over its points, an off-list pick). The player's sheet still shows the
 * change, so the GM's client tells them over the module socket and their
 * client shows an error that stays until dismissed. The rules for who sends
 * and who listens are in `_player-picks-held.mjs`.
 */

import { SOCKET_CHANNEL } from './stash-sync.mjs';
import { noticeText } from './_escape-html.mjs';
import { PlayerHeldPacer, acceptsHeldMessage, heldPlayerMessage } from './_player-picks-held.mjs';

const pacer = new PlayerHeldPacer();
/** Player side: the toast showing for each refusal, by actor and reason. */
const shown = new Map();

/** Listen for held-change messages. Called once at ready on every client. */
export function registerPicksHeldSocket() {
  game.socket.on(SOCKET_CHANNEL, (data, senderId) => {
    if (!acceptsHeldMessage(data, game.users.get(senderId)?.isGM === true, game.user?.id)) return;
    const notice = game.i18n.format('CHRONICLE.ActorSync.YourPicksHeld', {
      actor: noticeText(data.actor),
      reasons: noticeText(data.reasons),
    });
    // The same refusal again replaces its toast rather than stacking a copy.
    const key = JSON.stringify([data.actor, data.reasons]);
    const prev = shown.get(key);
    try {
      if (prev && ui.notifications?.has?.(prev)) ui.notifications.remove(prev);
    } catch { /* an old toast left up is harmless */ }
    const note = ui.notifications?.error(notice, { permanent: true });
    if (note) shown.set(key, note);
  });
}

/**
 * GM side: tell the players behind a burst what Chronicle held.
 * @param {Actor} actor
 * @param {Array<{key: string, reason: string}>} held
 * @param {Iterable<string>|undefined} players - Foundry user ids.
 */
export function tellPlayersHeld(actor, held, players) {
  const msg = heldPlayerMessage({
    actorName: actor?.name,
    held,
    players,
    isGM: (id) => game.users.get(id)?.isGM === true,
  });
  if (!msg) return;
  msg.toUserIds = pacer.due(actor?.id ?? '', held, msg.toUserIds);
  if (!msg.toUserIds.length) return;
  try {
    game.socket.emit(SOCKET_CHANNEL, msg, { recipients: msg.toUserIds });
  } catch (err) {
    console.warn('Chronicle: could not tell the player their change was not saved', err);
  }
}
