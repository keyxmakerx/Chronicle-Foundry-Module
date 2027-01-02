/**
 * A talk with an NPC on its way to one player, as pure decisions.
 *
 * The same road as the trackers (_trackers-relay.mjs): the player's client
 * asks the active GM's over the module socket, who is asking comes from
 * Foundry's own sender id, the member Chronicle answers for is the one that
 * user is matched to, and the answer travels sealed to the asking client's
 * one-off key. Chronicle already sends a player only what a player may see;
 * both ends still rebuild it from the listed fields, so the meters, what
 * moves the NPC and a page that isn't shown can't ride along.
 * `tools/test-npc-talk-relay.mjs` pins these.
 */

import { planBoardAsk } from './_trackers-relay.mjs';
import { absoluteChronicleLink } from './_avatar-sync.mjs';
import { _isAllowedImageHost } from './_url-validation.mjs';

export const TALK_MSG = Object.freeze({
  ASK: 'talk:ask',
  REPLY: 'talk:reply',
  CHANGED: 'talk:changed',
});

/** Chronicle's live message that someone's view of a talk differs. It carries nothing. */
export const TALK_WS = 'talk.changed';

export function isTalkMessage(msg) {
  return !!msg && typeof msg === 'object' && Object.values(TALK_MSG).includes(msg.type);
}

const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const whole = (v, lo, hi) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.trunc(v))) : lo);
const list = (v, max) => (Array.isArray(v) ? v.slice(0, max).filter((x) => x && typeof x === 'object') : []);
const word = (v, max = 100) => (typeof v === 'string' && v.length <= max ? v : null);

/**
 * Whether the GM's client does what a player asked, and the one Chronicle
 * call that does it for the asker's own member. Nothing of the request but
 * the three short words of a hand or a roll reaches Chronicle.
 * @returns {{ok: true, method: 'GET'|'POST', path: string, body?: object, rolled?: boolean}|{ok: false, code: string}}
 */
export function planTalkAsk(data, who) {
  const plan = planBoardAsk(data, who);
  if (!plan.ok) return plan;
  const path = (to) => `/talk/${to}?user=${encodeURIComponent(plan.member)}`;
  if (data.do === 'look') return { ok: true, method: 'GET', path: path('player') };
  const b = data.body;
  if (data.do === 'hand') {
    const hero = word(b?.hero);
    if (hero) return { ok: true, method: 'POST', path: path('hand'), body: { hero, up: b.up === true } };
  }
  if (data.do === 'roll') {
    const ask = word(b?.ask);
    const stat = word(b?.stat);
    const skill = word(b?.skill ?? '');
    if (ask && stat && skill !== null) return { ok: true, method: 'POST', path: path('roll'), body: { ask, stat, skill }, rolled: true };
  }
  return { ok: false, code: 'bad_request' };
}

/** The NPC's picture: only Chronicle's own address for a talk's picture, as a path. */
function picturePath(v) {
  return typeof v === 'string' && v.length <= 600 && /^\/talk-pictures\/[A-Za-z0-9-]+\?[\w=&%.~-]+$/.test(v) ? v : '';
}

/** The picture's whole address on the Chronicle this world is set to, or ''. */
export function pictureURL(path, apiUrl) {
  return absoluteChronicleLink(picturePath(path), apiUrl, _isAllowedImageHost);
}

/**
 * The address to draw: the one on show while it is still the same picture.
 * Chronicle signs a fresh link at every read, and a new address would load the
 * picture again and blink.
 */
export function keepPicture(shown, next) {
  const same = (u) => { try { const x = new URL(u); return `${x.origin}${x.pathname}|${x.searchParams.get('npc')}|${x.searchParams.get('v')}`; } catch { return null; } };
  return shown && next && same(shown) === same(next) ? shown : next;
}

const rows = (v) => list(v, 6).map((r) => ({ range: text(r.range, 40), words: text(r.words, 200) }));
/** A characteristic the sheet doesn't hold stays null: the button then says so. */
const value = (v) => (Number.isFinite(v) ? whole(v, -99, 99) : null);

function cleanAsk(a) {
  if (!a || typeof a !== 'object' || !word(a.id) || !a.id) return null;
  return {
    id: a.id,
    hero: text(a.hero, 200),
    reading: a.reading === true,
    stats: list(a.stats, 12).map((s) => ({ key: text(s.key, 60), label: text(s.label, 60), value: value(s.value) })),
    skills: list(a.skills, 200).map((s) => ({ name: text(s.name, 100), talking: s.talking === true })),
    skillValue: whole(a.skillValue, 0, 99),
    rows: rows(a.rows),
  };
}

/** One player's view of the talk. No link to the page: following it would leave Foundry. */
export function cleanTalk(v) {
  if (!v || typeof v !== 'object' || v.on !== true) return { on: false };
  const out = {
    on: true,
    name: text(v.name, 300),
    short: text(v.short, 300),
    picture: picturePath(v.picture),
    near: whole(v.near, 0, 5),
    candle: whole(v.candle, 0, 5),
    manner: text(v.manner, 500),
    over: v.over === true,
    known: list(v.known, 40).map((k) => ({ name: text(k.name, 200), offends: k.offends === true, text: text(k.text, 1000) })),
    heroes: list(v.heroes, 20).filter((h) => word(h.id) && h.id).map((h) => ({ id: h.id, name: text(h.name, 200), hand: h.hand === true })),
  };
  const ask = cleanAsk(v.ask);
  if (ask) out.ask = ask;
  return out;
}

/** What the player who rolled is told. */
export function cleanRolled(v) {
  const r = v?.roll;
  if (!r || typeof r !== 'object') return null;
  return {
    roll: {
      dice: (Array.isArray(r.dice) ? r.dice : []).slice(0, 4).map((n) => whole(n, 0, 99)),
      stat: text(r.stat, 60),
      statValue: whole(r.statValue, -99, 99),
      skill: text(r.skill, 100),
      skillValue: whole(r.skillValue, 0, 99),
      total: whole(r.total, -999, 999),
    },
    row: whole(v.row, 0, 6),
    words: text(v.words, 400),
    talk: cleanTalk(v.talk),
  };
}

const clean = (rolled, v) => (rolled ? cleanRolled(v) : cleanTalk(v));

/**
 * The sealed body for what Chronicle answered. Its own sentence passes on a
 * refusal (the roll was taken back, someone else's hero), because the player
 * needs to know; nothing else of an error does.
 */
export function talkReply(plan, { body, error }) {
  if (!error) return { ok: true, data: clean(plan.rolled, body) };
  const status = Number(error.status) || 502;
  return { ok: false, status, message: status < 500 ? refusal(error) : '' };
}

/** Chronicle's own sentence for a refusal; a 409 carries it in its body. */
export const refusal = (err) => text(err?.serverMessage ?? err?.data?.message, 300);

/** A reply as the asking client uses it: `{status, body}`, rebuilt once more. */
export function readTalkReply(rolled, reply) {
  if (reply?.ok === true) {
    const data = clean(rolled, reply.data);
    return data ? { status: 200, body: data } : { status: 502, body: {} };
  }
  const status = Number(reply?.status);
  return { status: status >= 400 && status < 600 ? status : 502, body: { message: text(reply?.message, 300) } };
}

/** The one Chronicle path of the Director's side a screen asked for, under `/talk`, or null. */
export function directorPath(rest) {
  if (rest === '/end') return '/talk/end';
  return /^\/npc\/[A-Za-z0-9-]{1,64}(\/start)?$/.test(rest) ? `/talk${rest}` : null;
}
