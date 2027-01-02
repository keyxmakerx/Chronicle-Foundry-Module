/**
 * What the party has worked out, on its way to one player, as pure decisions.
 *
 * The same road as the trackers (_trackers-relay.mjs): the player's client
 * asks the active GM's over the module socket, who is asking comes from
 * Foundry's own sender id, the member read is the one that user is matched
 * to, and the answer travels sealed to the asking client's one-off key. A
 * player with no matched member gets nothing. Both ends rebuild the answer
 * from the four fields the panel draws, so nothing else can ride along.
 * `tools/test-worked-out-relay.mjs` pins these.
 */

import { planBoardAsk } from './_trackers-relay.mjs';

export const WORKED_OUT_MSG = Object.freeze({
  LIST: 'worked-out:list',
  LIST_REPLY: 'worked-out:list-reply',
  CHANGED: 'worked-out:changed',
});

/** Chronicle's live message that what players read may differ. */
export const WORKED_OUT_WS = 'worked_out.changed';
/** A page's own change can open or close it to a player, and its name goes with that. */
const PAGE_WS = new Set(['entity.updated', 'entity.deleted']);

/** @returns {'now'|'soon'|null} when to have players ask again after a live message */
export function askAgainAfter(type) {
  if (type === WORKED_OUT_WS) return 'now';
  return PAGE_WS.has(type) ? 'soon' : null;
}

export function isWorkedOutMessage(msg) {
  return !!msg && typeof msg === 'object' && Object.values(WORKED_OUT_MSG).includes(msg.type);
}

/** Whether the GM's client answers, and the path it reads for the asker's own member. */
export function planWorkedOutAsk(data, who) {
  const plan = planBoardAsk(data, who);
  return plan.ok ? { ok: true, member: plan.member, path: `/worked-out?user=${encodeURIComponent(plan.member)}` } : plan;
}

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** The groups as the panel draws them; a group with no line in it is dropped. */
export function cleanGroups(raw) {
  const out = [];
  for (const g of Array.isArray(raw) ? raw : []) {
    const lines = (Array.isArray(g?.lines) ? g.lines : [])
      .map((l) => ({ body: text(l?.body, 400), page: text(l?.page, 300), at: text(l?.at, 40) }))
      .filter((l) => l.body);
    if (lines.length) out.push({ heading: text(g.heading, 300), lines });
  }
  return out;
}

/**
 * The sealed body for a read. A 403 or 404 says only that there is nothing to
 * read; anything else may pass, so the player's client keeps what it has.
 */
export function workedOutReply({ body, error }) {
  if (!error) return { ok: true, data: cleanGroups(body?.data) };
  return { ok: false, gone: [403, 404].includes(Number(error.status)) };
}

/**
 * What a player's client holds after a reply.
 * @param {object[]} had
 * @param {any} reply
 */
export function afterReply(had, reply) {
  if (reply?.ok === true) return cleanGroups(reply.data);
  return reply?.gone === true ? [] : had;
}

export const countLines = (groups) => groups.reduce((n, g) => n + g.lines.length, 0);
