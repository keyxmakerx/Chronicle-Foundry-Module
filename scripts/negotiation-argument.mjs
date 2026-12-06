/**
 * Chronicle Sync - record a negotiation argument from Foundry.
 *
 * The Director records an argument on the Chronicle NPC sheet's Talk tab, or
 * presses a word under a test roll in chat while an NPC's token is talking.
 * Both write the same record to the page's Draw Steel negotiation tracker in
 * Chronicle (`PUT .../system-state/drawsteel/negotiation`, both halves), read
 * fresh just before, so the tracker stays Chronicle's and the mirror and the
 * sheet follow from Chronicle's own change message. Director only: the GM
 * half holds what players must not see, and the write needs an owner key.
 *
 * Nothing the Director alone may know is saved in Foundry: the chat words
 * are drawn on the Director's screen at render time, and the message keeps
 * only a yes/no flag that it was used. Pure rules: _negotiation-argument.mjs.
 */

import { FLAG_SCOPE } from './constants.mjs';
import { log } from './logger.mjs';
import { escapeHtml } from './_escape-html.mjs';
import { LINK_FLAG, TALK_FLAG } from './npc-presence.mjs';
import { isTalkLive } from './_npc-presence.mjs';
import { motiveKey, npcPageId } from './_npc-looks.mjs';
import {
  MOTIVE_NAMES, applyArgument, argumentChoices, argumentOutcome, derivePublic, isTracker, parseChoice, testFromMessage,
} from './_negotiation-argument.mjs';

/** The chat message flag that says a roll was used as an argument (no names, no numbers). */
export const USED_FLAG = 'argumentRecorded';

/** A test older than this gets no offer: it belongs to an earlier scene. */
const OFFER_MAX_AGE_MS = 2 * 60 * 60 * 1000;

/** How long a tracker read for the chat offer is reused (ms). */
const OFFER_TTL_MS = 30 * 1000;

const statePath = (entityId) => `/entities/${entityId}/system-state/drawsteel/negotiation`;

let getApi = () => null;

/** One write at a time per page, so two quick presses can't lose one. */
const queues = new Map();

/** Tracker reads for the chat offer: entityId → {at, gm}. In memory only. */
const offerCache = new Map();

const t = (key, data) => (data ? (game.i18n.format?.(key, data) ?? key) : game.i18n.localize(key));

/** Draw Steel's name for a tracker slug, as the NPC sheet shows it. */
export function motiveLabel(slug) {
  const key = motiveKey(slug);
  const label = globalThis.ds?.CONFIG?.negotiation?.motivations?.[key]?.label;
  return label ? game.i18n.localize(label) : (MOTIVE_NAMES[slug] ?? key);
}

/** The words an argument choice shows: its motivation, or what it is. */
export function choiceWords(choice) {
  if (choice.type === 'appeal') return choice.again ? t('CHRONICLE.NpcSheet.Argue.Again', { name: choice.label }) : choice.label;
  if (choice.type === 'pitfall') return t('CHRONICLE.NpcSheet.Argue.Touches', { name: choice.label });
  return t(choice.type === 'lie' ? 'CHRONICLE.NpcSheet.Argue.Lie' : 'CHRONICLE.NpcSheet.Argue.None');
}

/** "Interest 3 → 4 · Patience 2 → 1". */
export function outcomeWords(outcome) {
  if (!outcome) return '';
  return t('CHRONICLE.NpcSheet.Argue.Outcome', {
    i0: outcome.interest[0], i1: outcome.interest[1], p0: outcome.patience[0], p1: outcome.patience[1],
  });
}

/**
 * Record one argument on a page's tracker. Reads the tracker fresh, applies
 * the argument, and writes both halves.
 * @param {string} entityId
 * @param {string} choiceId  from argumentChoices
 * @param {{tier?: number, natural?: number|boolean|null, repeat?: boolean}} roll
 * @returns {Promise<{ok: true, outcome: object, gm: object}|{ok: false, reason: string}>}
 */
export function recordArgument(entityId, choiceId, roll = {}) {
  const run = async () => {
    const api = getApi();
    if (!api || !game.user?.isGM) return { ok: false, reason: 'offline' };
    let doc;
    try {
      doc = await api.get(statePath(entityId));
    } catch (err) {
      return { ok: false, reason: err?.status === 404 ? 'noTracker' : 'offline' };
    }
    const gm = doc?.gm;
    if (!isTracker(gm)) return { ok: false, reason: 'noTracker' };
    if (gm.over === true) return { ok: false, reason: 'over' };
    const choice = parseChoice(gm, choiceId);
    if (!choice) return { ok: false, reason: 'changed' };
    const arg = { type: choice.type, slug: choice.slug, tier: roll.tier, natural: roll.natural ?? undefined, repeat: roll.repeat === true };
    const outcome = argumentOutcome(gm, arg);
    const next = applyArgument(gm, arg);
    try {
      await api.put(statePath(entityId), { gm: next, public: derivePublic(next) });
    } catch (err) {
      log.warn('Negotiation argument not saved', err);
      return { ok: false, reason: err?.status === 403 ? 'forbidden' : 'offline' };
    }
    offerCache.delete(entityId);
    // Chronicle's change message follows; this redraws this client's sheets at once.
    Hooks.callAll('chronicleSyncNegotiation', entityId);
    return { ok: true, outcome, gm: next };
  };
  const prev = queues.get(entityId) ?? Promise.resolve();
  const next = prev.then(run, run);
  queues.set(entityId, next.catch(() => {}));
  return next;
}

/** The notice for a refused record. */
export function failureText(reason) {
  return t(`CHRONICLE.NpcSheet.Argue.Failed.${reason}`);
}

/** The page of an NPC actor that has a negotiation (a character page, or one linked by a journal). */
function negotiationPage(actor) {
  if (actor?.type !== 'npc') return null;
  if (actor.getFlag?.(FLAG_SCOPE, 'creatureEntityId')) return null;
  return npcPageId({ pageId: actor.getFlag?.(FLAG_SCOPE, 'entityId'), linkedId: actor.getFlag?.(FLAG_SCOPE, LINK_FLAG) });
}

/** The NPCs talking on the viewed scene that have a Chronicle page, one per page. */
function talkingNpcs() {
  const now = Date.now();
  const seen = new Map();
  for (const token of canvas?.scene?.tokens ?? []) {
    if (!isTalkLive(token.getFlag?.(FLAG_SCOPE, TALK_FLAG), now)) continue;
    const pageId = negotiationPage(token.actor);
    if (pageId && !seen.has(pageId)) seen.set(pageId, { pageId, name: token.name || token.actor?.name || '' });
  }
  return [...seen.values()];
}

async function trackerFor(entityId) {
  const hit = offerCache.get(entityId);
  if (hit && Date.now() - hit.at < OFFER_TTL_MS) return hit.gm;
  const api = getApi();
  if (!api) return null;
  let gm = null;
  try {
    gm = (await api.get(statePath(entityId)))?.gm ?? null;
  } catch (err) {
    if (err?.status !== 404) log.warn('Negotiation tracker not read for the chat offer', err);
  }
  offerCache.set(entityId, { at: Date.now(), gm });
  return gm;
}

/** The offer under one test roll, for each talking NPC whose negotiation is open. */
async function drawOffer(message, root) {
  const roll = testFromMessage(message.system);
  if (!roll) return;
  if (message.getFlag?.(FLAG_SCOPE, USED_FLAG)) return;
  if (Date.now() - (message.timestamp ?? 0) > OFFER_MAX_AGE_MS) return;
  const npcs = talkingNpcs();
  if (!npcs.length) return;
  const blocks = [];
  for (const npc of npcs) {
    const gm = await trackerFor(npc.pageId);
    if (!isTracker(gm) || gm.over === true) continue;
    const words = argumentChoices(gm, motiveLabel).filter((c) => !c.again)
      .map((c) => `<button type="button" class="cs-arg-word" data-page="${escapeHtml(npc.pageId)}" data-choice="${escapeHtml(c.id)}">${escapeHtml(choiceWords(c))}</button>`);
    if (!words.length) continue;
    blocks.push(`<div class="cs-arg-offer"><div class="cs-arg-lab">${escapeHtml(t('CHRONICLE.NpcSheet.Argue.UseAs', { name: npc.name }))}</div>`
      + `<div class="cs-arg-words">${words.join('')}</div></div>`);
  }
  if (!blocks.length) return;
  const host = root.querySelector('.message-content') ?? root;
  host.querySelectorAll('.cs-arg-offer').forEach((el) => el.remove());
  host.insertAdjacentHTML('beforeend', blocks.join(''));
  host.querySelectorAll('.cs-arg-word').forEach((button) => {
    button.addEventListener('click', async (event) => {
      event.preventDefault();
      const all = host.querySelectorAll('.cs-arg-word');
      all.forEach((b) => { b.disabled = true; });
      const res = await recordArgument(button.dataset.page, button.dataset.choice, { tier: roll.tier, natural: roll.natural });
      if (!res.ok) {
        all.forEach((b) => { b.disabled = false; });
        ui.notifications.warn(failureText(res.reason));
        return;
      }
      ui.notifications.info(t('CHRONICLE.NpcSheet.Argue.Recorded', { words: button.textContent, tier: roll.tier, outcome: outcomeWords(res.outcome) }));
      try {
        await message.setFlag(FLAG_SCOPE, USED_FLAG, true);
      } catch (err) {
        // The record is saved in Chronicle; only the offer stays visible.
        log.warn('Chat message not marked as used for an argument', err);
        host.querySelectorAll('.cs-arg-offer').forEach((el) => el.remove());
      }
    });
  });
}

function onRenderChatMessage(message, html) {
  if (!game.user?.isGM || game.system?.id !== 'draw-steel') return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root) return;
  drawOffer(message, root).catch((err) => log.warn('Negotiation offer not drawn', err));
}

/**
 * Register the chat offer and give the recorder its API client.
 * @param {() => {get: Function, put: Function}|null} apiGetter
 */
export function registerNegotiationArguments(apiGetter) {
  if (typeof apiGetter === 'function') getApi = apiGetter;
  if (game.system?.id !== 'draw-steel') return;
  const generation = game.release?.generation ?? 12;
  Hooks.on(generation >= 13 ? 'renderChatMessageHTML' : 'renderChatMessage', onRenderChatMessage);
  // A tracker changed in Chronicle: the next offer reads it again.
  Hooks.on('chronicleSyncNegotiation', (entityId) => offerCache.delete(entityId));
}
