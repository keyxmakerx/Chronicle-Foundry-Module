/**
 * Chronicle Sync - tell a player why the GM's client couldn't do what they
 * asked (no room for a companion, a mount too small). The work runs on the
 * active GM's client, so its warning would otherwise show only there. Only a
 * GM's notice counts, only the named player shows it, and only for the keys
 * listed here; names are escaped where it is shown.
 */

import { MODULE_ID } from './constants.mjs';
import { noticeText } from './_escape-html.mjs';

const CHANNEL = `module.${MODULE_ID}`;
const MSG = 'party:notice';

/** The notices a GM may send a player. */
const KEYS = new Set([
  'CHRONICLE.Companions.NoRoom',
  ...['same', 'riding', 'mount_riding', 'no_size', 'too_small', 'too_far'].map((c) => `CHRONICLE.Riding.No.${c}`),
  'CHRONICLE.Wagon.Stuck',
]);

function show(key, data) {
  if (!KEYS.has(key)) return;
  ui.notifications?.warn(game.i18n.format(key, {
    name: noticeText(data?.name), rider: noticeText(data?.rider), mount: noticeText(data?.mount),
  }));
}

/**
 * Warn the asker: here when it is this client, else over the socket to them.
 * @param {User} user - the asker
 * @param {string} key - one of KEYS
 * @param {{name?: string, rider?: string, mount?: string}} data - plain names
 */
export function tellAsker(user, key, data) {
  if (!user || !KEYS.has(key)) return;
  if (user.id === game.user.id) {
    show(key, data);
    return;
  }
  const plain = { name: String(data?.name ?? ''), rider: String(data?.rider ?? ''), mount: String(data?.mount ?? '') };
  game.socket.emit(CHANNEL, { type: MSG, toUserId: user.id, key, data: plain }, { recipients: [user.id] });
}

/** Listen on every client. */
export function registerAskerNotices() {
  game.socket.on(CHANNEL, (msg, senderId) => {
    if (msg?.type !== MSG || msg.toUserId !== game.user.id) return;
    if (!game.users.get(senderId)?.isGM) return;
    show(msg.key, msg.data);
  });
}
