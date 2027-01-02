/**
 * Shared rolls, the pure rules. Chronicle sends a finished roll
 * (`roll.made`); the active GM's client posts it to Foundry chat with
 * Chronicle's dice values, never re-rolled. The other way, a roll in Foundry
 * chat becomes a `POST /rolls` body. Everything that touches Foundry lives in
 * roll-relay.mjs; this file is plain data in, plain data out, pinned by
 * tools/test-roll-relay.mjs.
 *
 * GM-only content: a `gm` or `blind` roll is only ever built as a whisper to
 * GM users (plus the roller for `gm`), so Foundry never sends it to anyone
 * else. A Foundry message that is private to someone other than the GMs is
 * never sent to Chronicle.
 */

import { cleanLook, hasLook } from './_dice-engine.mjs';
import { FLAG_SCOPE } from './constants.mjs';
import { practiceMessage } from './_fight-practice.mjs';
import { escapeHtml } from './_escape-html.mjs';
import { abilityOf, critTagsFor } from './_crit-rule.mjs';
import { abilityUuidOf } from './_spell-fx.mjs';

export const ROLL_MESSAGE_TYPE = 'roll.made';
/** Flag key under the module scope: `{id, origin}`, with `bent` once a fate card changed the roll. */
export const ROLL_FLAG = 'roll';

/** Flag key for Chronicle's settled dice on a Foundry roll's message, by roll index. */
export const PICK_FLAG = 'dicePick';

const MIN_SIDES = 2;
const MAX_SIDES = 1000;
const MAX_DICE = 100;
const MAX_LABEL = 200;
/** Chronicle clips a card's note to this. */
const MAX_BENT = 160;
const MAX_NAME = 100;
const MAX_CHARACTER_ID = 64;
const SEEN_LIMIT = 500;

const isInt = (n) => Number.isInteger(n);

/**
 * Whether a `roll.made` payload is one to post in Foundry: Chronicle's own
 * roll, in full, not private to one player.
 * @returns {{ok: true}|{ok: false, reason: string}}
 */
export function judgeIncoming(payload) {
  if (!payload || typeof payload !== 'object') return { ok: false, reason: 'empty' };
  if (typeof payload.id !== 'string' || !payload.id) return { ok: false, reason: 'no-id' };
  if (payload.origin !== 'chronicle') return { ok: false, reason: 'foreign-origin' };
  if (payload.hidden) return { ok: false, reason: 'hidden' };
  if (!['public', 'gm', 'blind'].includes(payload.mode)) return { ok: false, reason: 'mode' };
  if (!isInt(payload.total)) return { ok: false, reason: 'total' };
  const dice = cleanDice(payload.dice);
  if (!dice.length) return { ok: false, reason: 'dice' };
  return { ok: true };
}

/** The payload's dice that are well-formed; anything else is dropped. */
export function cleanDice(dice) {
  return keptDice(dice).map((d) => ({ sides: d.sides, value: d.value }));
}

/** The dice cleanDice keeps, as sent, in order; the chat roll's results are these. */
function keptDice(dice) {
  if (!Array.isArray(dice)) return [];
  return dice
    .filter((d) => d && isInt(d.sides) && isInt(d.value)
      && d.sides >= MIN_SIDES && d.sides <= MAX_SIDES && d.value >= 1 && d.value <= d.sides)
    .slice(0, MAX_DICE);
}

/**
 * The look and crits a relayed Chronicle roll carries on its chat message:
 * the roller's settled dice and the server's verdict for each die the chat
 * roll holds, in the same order, so every client throws what Chronicle threw.
 * @param {object} payload - a Chronicle roll that passed judgeIncoming
 */
export function chronicleThrowFlag(payload) {
  const crits = keptDice(payload?.dice).map((d) => (d.crit === 'succ' || d.crit === 'fail' ? d.crit : ''));
  return { look: cleanLook(payload?.rollerDice), crits };
}

/**
 * Chronicle's echo of a Foundry roll: which message and roll it was, and the
 * dice Chronicle settled for it. Chronicle picks a themed set's crits at
 * random, so this is the only way Foundry can play the same one.
 * @param {object} payload - a `roll.made` payload
 * @returns {{messageId: string, index: number, look: object}|null}
 */
export function pickOf(payload) {
  if (payload?.origin !== 'foundry' || typeof payload.originId !== 'string') return null;
  const m = /^([A-Za-z0-9]{1,32})(?::(\d{1,2}))?$/.exec(payload.originId);
  const look = cleanLook(payload.rollerDice);
  if (!m || !hasLook(look)) return null;
  return { messageId: m[1], index: Number(m[2] ?? 0), look };
}

/** The dice Chronicle settled for a message's rolls, by roll index. */
export function picksOf(message) {
  const flag = message?.flags?.[FLAG_SCOPE]?.[PICK_FLAG];
  return flag && typeof flag === 'object' ? flag : {};
}

/** The roll indexes of a message that will be sent to Chronicle, so it will answer for them. */
export function sharedRolls(message, ctx) {
  return postBodies(message, ctx).map((b) => Number(b.originId.split(':')[1] ?? 0));
}

/**
 * Foundry `Roll` data (the shape `Roll.fromData` reads) carrying Chronicle's
 * results as already-evaluated terms. Runs of the same die size share one Die
 * term; the modifier follows as an operator and a number.
 * @param {object} payload
 * @returns {object} `{class:'Roll', formula, terms, total, evaluated, options}`
 */
export function buildRollData(payload) {
  const terms = [];
  const plus = () => terms.push({ class: 'OperatorTerm', operator: '+', evaluated: true, options: {} });
  let run = null;
  for (const d of cleanDice(payload.dice)) {
    if (run && run.faces === d.sides) {
      run.number += 1;
      run.results.push({ result: d.value, active: true });
      continue;
    }
    if (run) plus();
    run = {
      class: 'Die', number: 1, faces: d.sides, modifiers: [], evaluated: true, options: {},
      results: [{ result: d.value, active: true }],
    };
    terms.push(run);
  }
  const mod = isInt(payload.modifier) ? payload.modifier : 0;
  if (mod) {
    terms.push({ class: 'OperatorTerm', operator: mod < 0 ? '-' : '+', evaluated: true, options: {} });
    terms.push({ class: 'NumericTerm', number: Math.abs(mod), evaluated: true, options: {} });
  }
  const formula = terms.map((t) => {
    if (t.class === 'Die') return `${t.number}d${t.faces}`;
    if (t.class === 'OperatorTerm') return ` ${t.operator} `;
    return String(t.number);
  }).join('');
  return { class: 'Roll', options: {}, formula, terms, total: payload.total, evaluated: true };
}

/** The labels Chronicle gives a Draw Steel power roll: a characteristic or the plain roll, then any edge or bane. */
const POWER_LABEL = /^(Power roll|Might|Agility|Reason|Intuition|Presence)(?:, (double )?(edge|bane))?$/;

/**
 * The tier of a Draw Steel power roll Chronicle made, or null when the roll
 * isn't one. Chronicle's chat line otherwise names the roll with no result.
 * The rules are Chronicle's own reading (power_roll.js): 11 or less is tier 1,
 * 12 to 16 tier 2, 17 or more tier 3; a single edge or bane is already in the
 * total, a double one moves the tier; a natural 19 or 20 is always tier 3.
 * @param {object} payload
 * @returns {1|2|3|null}
 */
export function powerTierOf(payload) {
  const dice = Array.isArray(payload?.dice) ? payload.dice : [];
  const m = POWER_LABEL.exec(String(payload?.label ?? '').trim());
  const total = Number(payload?.total);
  if (!m || dice.length !== 2 || !dice.every((d) => d?.sides === 10) || !Number.isFinite(total)) return null;
  if (Number(dice[0].value) + Number(dice[1].value) >= 19) return 3;
  let tier = total <= 11 ? 1 : total <= 16 ? 2 : 3;
  if (m[2]) tier += m[3] === 'edge' ? 1 : -1;
  return Math.max(1, Math.min(3, tier));
}

/**
 * The chat line's flavour: label, then the outcome in brackets. Foundry
 * renders a message's flavour as HTML on every client, and a label is text
 * any Chronicle player typed, so every part is escaped to stay literal. A
 * roll a fate card bent has the card's note on a line under it.
 */
export function flavorFor(payload, { powerRolls = false } = {}) {
  const label = escapeHtml(String(payload.label ?? '').trim().slice(0, MAX_LABEL));
  const tier = powerRolls ? powerTierOf(payload) : null;
  const outcome = escapeHtml(String(payload.outcome ?? '').trim().slice(0, MAX_LABEL) || (tier ? `Tier ${tier}` : ''));
  const line = label && outcome ? `${label} (${outcome})` : label || outcome;
  const note = escapeHtml(bentNote(payload));
  return line && note ? `${line}<br>${note}` : line || note;
}

/** The line a fate card left on a roll, or '' for a roll none bent. */
export function bentNote(payload) {
  return typeof payload?.bent === 'string' ? payload.bent.trim().slice(0, MAX_BENT) : '';
}

/**
 * The change that brings a roll's chat message up to date once a fate card
 * bent it: Chronicle sends the roll again under the same id, with its new
 * dice, total and label. Who may read the message stays as it was.
 * @param {object} payload - a Chronicle roll that passed judgeIncoming
 * @param {object|null} message - the chat message that carries this roll
 * @returns {object|null} null when there is nothing to change
 */
export function bentChange(payload, message, { powerRolls = false } = {}) {
  const note = bentNote(payload);
  const flag = rollFlag(message);
  if (!note || flag?.origin !== 'chronicle' || flag.id !== payload.id || flag.bent === note) return null;
  return {
    content: String(payload.total),
    flavor: flavorFor(payload, { powerRolls }),
    rolls: [buildRollData(payload)],
    [`flags.${FLAG_SCOPE}.${ROLL_FLAG}`]: { throw: chronicleThrowFlag(payload), bent: note },
  };
}

/**
 * The hero a roll was made for (`characterId`, a Chronicle page id), or null.
 * Chronicle sends it only for a roll of the hero's own numbers, after checking
 * the roller plays that hero.
 */
export function characterIdOf(payload) {
  const id = typeof payload?.characterId === 'string' ? payload.characterId.trim() : '';
  return id && id.length <= MAX_CHARACTER_ID ? id : null;
}

/**
 * The chat speaker for a roll made as a hero. Foundry's own speaker for the
 * linked actor (`ChatMessage.getSpeaker({actor})`, which picks its token on
 * the scene) is used when it names that actor; otherwise the actor alone
 * speaks, under its name. Null with no actor, so the roller's name stays.
 * @param {{actor?: string, token?: string|null, scene?: string|null, alias?: string}|null} speaker
 * @param {{id: string, name?: string}|null} actor
 */
export function heroSpeaker(speaker, actor) {
  if (!actor?.id) return null;
  const fits = speaker && speaker.actor === actor.id;
  const alias = String((fits && speaker.alias) || actor.name || '').slice(0, MAX_NAME);
  if (!alias) return null;
  if (!fits) return { scene: null, actor: actor.id, token: null, alias };
  return { scene: speaker.scene ?? null, actor: actor.id, token: speaker.token ?? null, alias };
}

/**
 * The ChatMessage data for an incoming roll.
 * @param {object} payload - A roll that passed judgeIncoming.
 * @param {object} ctx
 * @param {string[]} ctx.gmIds - Ids of the GM users.
 * @param {string|null} [ctx.rollerFoundryId] - Foundry user linked to the roller.
 * @param {string} [ctx.fallbackAlias] - Speaker name when Chronicle sent none.
 * @param {string|null} [ctx.authorId] - Foundry user the message is from.
 * @param {object|null} [ctx.speaker] - The hero's actor as speaker (heroSpeaker);
 *   without it the roller's name speaks.
 * @param {boolean} [ctx.powerRolls] - The world plays Draw Steel, so a power roll's tier is named.
 */
export function buildChatData(payload, { gmIds = [], rollerFoundryId = null, fallbackAlias = '', authorId = null, speaker = null, powerRolls = false } = {}) {
  const rolls = [buildRollData(payload)];
  const bent = bentNote(payload);
  const data = {
    content: String(payload.total),
    speaker: speaker ?? { alias: String(payload.rollerName || fallbackAlias).slice(0, MAX_NAME) },
    flavor: flavorFor(payload, { powerRolls }),
    rolls,
    // Every client throws the dice Chronicle threw: the roller's look and the server's crits.
    flags: { [FLAG_SCOPE]: { [ROLL_FLAG]: { id: payload.id, origin: 'chronicle', throw: chronicleThrowFlag(payload), ...(bent && { bent }) } } },
  };
  if (authorId) data.author = authorId;
  if (payload.mode === 'gm') {
    data.whisper = unique([...gmIds, rollerFoundryId]);
  } else if (payload.mode === 'blind') {
    data.whisper = unique(gmIds);
    data.blind = true;
  }
  return data;
}

function unique(ids) {
  return [...new Set(ids.filter((id) => typeof id === 'string' && id))];
}

/** Bounded memory of roll ids already posted, so a repeat delivery posts once. */
export class SeenRolls {
  constructor(limit = SEEN_LIMIT) {
    this._limit = limit;
    this._ids = new Set();
  }

  /** @returns {boolean} true the first time an id is seen, false after. */
  add(id) {
    if (this._ids.has(id)) return false;
    this._ids.add(id);
    if (this._ids.size > this._limit) this._ids.delete(this._ids.values().next().value);
    return true;
  }

  has(id) { return this._ids.has(id); }
}

/** The roll flag on a message (a document or plain data), or null. */
export function rollFlag(message) {
  const flag = message?.flags?.[FLAG_SCOPE]?.[ROLL_FLAG];
  return flag && typeof flag === 'object' ? flag : null;
}

/** The chat message that carries this Chronicle roll id, or null. */
export function rollMessage(messages, id) {
  for (const m of messages ?? []) if (rollFlag(m)?.id === id) return m;
  return null;
}

/** Whether any chat message already carries this Chronicle roll id. */
export function hasRollMessage(messages, id) {
  return !!rollMessage(messages, id);
}

/**
 * Which audience a Foundry chat message has, in Chronicle's words: `public`,
 * `blind`, `gm` (whispered to at least one GM and to someone besides the
 * author alone) or null for anything that must stay in Foundry (a self roll,
 * or a whisper that includes no GM).
 * @param {{blind?: boolean, whisper?: string[], author?: {id: string}, user?: {id: string}}} message
 * @param {(userId: string) => boolean} isGM
 */
export function modeOf(message, isGM) {
  if (message?.blind) return 'blind';
  const whisper = Array.isArray(message?.whisper) ? message.whisper : [];
  if (!whisper.length) return 'public';
  const authorId = message.author?.id ?? message.user?.id ?? message.author ?? null;
  if (whisper.length === 1 && whisper[0] === authorId) return null;
  return whisper.some(isGM) ? 'gm' : null;
}

function stripTags(text) {
  return String(text ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Every die result still counting toward a roll's total. */
export function activeDice(roll) {
  const out = [];
  for (const term of roll?.dice ?? []) {
    for (const r of term.results ?? []) {
      if (r.active === false || r.discarded || r.rerolled) continue;
      out.push({ sides: term.faces, value: r.result });
    }
  }
  return out;
}

/** The name the system wrote on a roll's dice, as in "2d10[Presence Test] + 2". */
function diceName(roll) {
  return stripTags(/^\s*\d*d\d+\s*\[([^\]]+)\]/i.exec(String(roll?.formula ?? ''))?.[1]);
}

/**
 * What a chat roll was for. Draw Steel leaves an ability card's flavour empty
 * and names the ability in the roll's options, so a label built from the
 * flavour alone is blank there. A flavour the message does have ("Spent 5
 * Wrath") follows the name.
 */
export function rollLabel(message, roll, abilityNameOf) {
  const uuid = abilityOf(roll) ?? abilityUuidOf(message);
  let name = '';
  try { name = uuid && abilityNameOf ? stripTags(abilityNameOf(uuid)) : ''; } catch { name = ''; }
  name ||= diceName(roll);
  const flavor = stripTags(message?.flavor);
  if (!name || flavor.toLowerCase().includes(name.toLowerCase())) return flavor.slice(0, MAX_LABEL);
  return (flavor ? `${name}, ${flavor}` : name).slice(0, MAX_LABEL);
}

/**
 * The `POST /rolls` bodies for a Foundry chat message, one per roll Chronicle
 * can hold. A roll with no dice, a die it cannot store, more than 100 dice or
 * a non-whole total is left out whole rather than sent with a total the dice
 * do not add up to. Empty for a Chronicle roll, a self roll or no rolls.
 * @param {object} message - A ChatMessage document or its plain data.
 * @param {object} ctx
 * @param {(userId: string) => boolean} ctx.isGM
 * @param {string} ctx.foundryUserId - Foundry user who made the message.
 * @param {string} [ctx.userName] - That user's name, when no speaker alias.
 * @param {(abilityUuid: string) => string|undefined} [ctx.abilityTypeOf] - An
 *   ability's action type; with it, a main-action ability roll carries `critTags`.
 * @param {(abilityUuid: string) => string|undefined} [ctx.abilityNameOf] - An ability's name.
 * @param {string} [ctx.heroName] - The hero's own name when a player's hero
 *   rolled, so a renamed token does not log one hero under two names.
 * @param {(roll: object) => number|null} [ctx.tierFor] - A Draw Steel power
 *   roll's tier, sent as the outcome.
 */
export function postBodies(message, { isGM, foundryUserId, userName = '', abilityTypeOf, abilityNameOf, heroName = '', tierFor }) {
  // A practice roll is the Director's alone and never reaches Chronicle.
  if (!message?.id || rollFlag(message) || practiceMessage(message, FLAG_SCOPE)) return [];
  const rolls = Array.isArray(message.rolls) ? message.rolls : [];
  if (!rolls.length) return [];
  const mode = modeOf(message, isGM);
  if (!mode) return [];
  const bodies = [];
  rolls.forEach((roll, index) => {
    const dice = activeDice(roll);
    if (!dice.length || dice.length > MAX_DICE) return;
    if (!cleanDice(dice).length || cleanDice(dice).length !== dice.length) return;
    if (!isInt(roll.total) || !roll.formula) return;
    const critTags = critTagsFor(roll, abilityTypeOf);
    const tier = tierFor?.(roll);
    bodies.push({
      originId: index === 0 ? message.id : `${message.id}:${index}`,
      foundryUserId,
      rollerName: (heroName || message.speaker?.alias || userName || '').slice(0, MAX_NAME),
      label: rollLabel(message, roll, abilityNameOf),
      formula: String(roll.formula).slice(0, 200),
      dice,
      total: roll.total,
      mode,
      ...(critTags ? { critTags } : {}),
      ...(tier ? { outcome: `Tier ${tier}` } : {}),
    });
  });
  return bodies;
}

/**
 * Whether a failed POST means this Chronicle has no rolls route, so sending
 * stops for the session. Anything else (400, a network error) is one roll's
 * trouble and does not stop the next.
 */
export function isRouteMissing(err) {
  return err?.status === 404;
}
