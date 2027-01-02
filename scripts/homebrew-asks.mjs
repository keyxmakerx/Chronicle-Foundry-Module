/**
 * Chronicle Sync - Homebrew "Ask the Director"
 *
 * A Homebrew rule that stops to ask the Director waits in Chronicle. This is
 * the GM client's side of it: it keeps the waiting list for Table tools'
 * Waiting tab, posts one whispered GM chat card per ask (from the active GM
 * only, once per run, found again from the chat log after a reload) and
 * marks the card answered whichever way the ask was answered. The ask's
 * words go to the GMs' cards and Table tools only; players never see them
 * and nothing is written to a document players can read. The rules are in
 * _homebrew-ask.mjs.
 */

import { FLAG_SCOPE } from './constants.mjs';
import { isAnsweringGM } from './_stash-relay.mjs';
import { isGmAuthored } from './_stash-cards.mjs';
import {
  CARD_STATE, answerBody, answerPath, askEvent, asksNeedingCards, cardHtml, cardModel, cleanAsks,
  modelFromFlag, settleModel, settledLine, settledState, staleCards,
} from './_homebrew-ask.mjs';

const FLAG = 'homebrewAsk';

/** Hook fired when the waiting list or a card changed. */
export const ASKS_HOOK = 'chronicleHomebrewAsksChanged';

/** @type {HomebrewAsks|null} */
let instance = null;

/** The running service, or null on a client without one. */
export function getHomebrewAsks() {
  return instance;
}

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.HomebrewAsk.${key}`, data)
  : game.i18n.localize(`CHRONICLE.HomebrewAsk.${key}`));

/** The localised words the card and the Waiting list share. */
export function askWords() {
  return {
    wants: t('Wants'), asks: t('Asks'), rule: t('Rule'), after: t('After'), someone: t('Someone'),
    yes: t('Yes'), no: t('No'), other: t('Other'), send: t('Send'),
    replyLabel: t('ReplyLabel'), replyHint: t('ReplyHint'),
    answeredYes: t('AnsweredYes'), answeredNo: t('AnsweredNo'), answeredOther: t('AnsweredOther'),
    by: t('By'), takenBack: t('TakenBack'), gone: t('Gone'),
  };
}

/** The ask flag of a chat message, read back, or null. */
export function askFlagOf(message) {
  return modelFromFlag(message?.getFlag?.(FLAG_SCOPE, FLAG));
}

/** The words for a failed answer's code; an unknown code reads as unreachable. */
export function errorText(code) {
  const known = ['missing', 'off', 'answered', 'busy', 'unreachable'];
  return t(`Error.${known.includes(code) ? code : 'unreachable'}`);
}

/** The error code the Waiting tab words for a failed read or answer. */
export function codeOf(err) {
  const status = Number(err?.status);
  if (status === 404) return 'missing';
  if (status === 403) return 'off';
  if (status === 409) return 'answered';
  return 'unreachable';
}

export class HomebrewAsks {
  constructor() {
    /** @type {import('./api-client.mjs').ChronicleAPI|null} */
    this._api = null;
    /** @type {Array<object>} the waiting asks, oldest first */
    this.asks = [];
    this.loaded = false;
    /** @type {string} error code of the last read, '' when it worked */
    this.error = '';
    /** Run ids whose card is being posted right now. */
    this._posting = new Set();
    /** Run ids being answered right now. */
    this._answering = new Set();
    this._seq = 0;
    instance = this;
  }

  /** @param {import('./api-client.mjs').ChronicleAPI} api */
  async init(api) {
    this._api = api;
  }

  /** Connect catch-up: asks that came in while no client was listening. */
  async onInitialSync() {
    await this.refresh({ post: true });
  }

  destroy() {
    if (instance === this) instance = null;
  }

  /** @param {object} msg - a Chronicle WebSocket message */
  async onMessage(msg) {
    const ev = askEvent(msg);
    if (!ev) return;
    if (ev.type === 'homebrew.answered') await this._settleCard(ev.id, ev.state);
    await this.refresh({ post: ev.type === 'homebrew.ask' });
  }

  _active() {
    return isAnsweringGM(game.user, game.users?.activeGM);
  }

  _cards() {
    const out = [];
    for (const m of game.messages?.contents ?? []) {
      if (!isGmAuthored(m)) continue;
      const model = askFlagOf(m);
      if (model) out.push({ message: m, model });
    }
    return out;
  }

  /**
   * Read the waiting list again. On the active GM's client this also settles
   * cards whose ask was answered elsewhere and, when `post` is set, posts a
   * card for each ask without one.
   * @param {{post?: boolean}} [opts]
   */
  async refresh({ post = false } = {}) {
    if (!this._api) return;
    const mine = ++this._seq;
    let asks;
    try {
      asks = cleanAsks(await this._api.get('/homebrew/asks'));
      this.error = '';
    } catch (err) {
      if (mine !== this._seq) return;
      this.error = codeOf(err);
      this.loaded = true;
      Hooks.callAll(ASKS_HOOK);
      return;
    }
    if (mine !== this._seq) return;
    this.asks = asks;
    this.loaded = true;
    Hooks.callAll(ASKS_HOOK);
    if (!this._active()) return;
    const cards = this._cards();
    for (const runId of staleCards(cards.map((c) => ({ runId: c.model.runId, state: c.model.state })), asks.map((a) => a.id))) {
      await this._settleCard(runId, CARD_STATE.GONE);
    }
    if (post) {
      for (const ask of asksNeedingCards(asks, cards.map((c) => c.model.runId), this._posting)) await this._postCard(ask);
    }
  }

  async _postCard(ask) {
    // Refreshes overlap (connect catch-up and a live ask): check again here,
    // after the awaits, so one ask never gets two cards.
    if (this._posting.has(ask.id) || this._cards().some((c) => c.model.runId === ask.id)) return;
    this._posting.add(ask.id);
    try {
      const model = cardModel(ask);
      await ChatMessage.create({
        content: cardHtml(model, askWords()),
        // GMs only: the ask's words are the Director's.
        whisper: ChatMessage.getWhisperRecipients('GM').map((u) => u.id),
        speaker: { alias: 'Chronicle' },
        flags: { [FLAG_SCOPE]: { [FLAG]: model } },
      });
    } catch (err) {
      console.warn('Chronicle: could not post an ask card', err?.message);
    } finally {
      this._posting.delete(ask.id);
    }
  }

  /** Mark a run's card settled, once; a card already settled is left. */
  async _settleCard(runId, state, { by = '', reply = '' } = {}) {
    const card = this._cards().find((c) => c.model.runId === runId);
    if (!card || card.model.state !== CARD_STATE.WAITING) return;
    const next = settleModel(card.model, state, { by, reply });
    try {
      await card.message.update({
        content: cardHtml(next, askWords(), settledLine(next, askWords())),
        flags: { [FLAG_SCOPE]: { [FLAG]: next } },
      });
    } catch (err) {
      console.warn('Chronicle: could not mark an ask card answered', err?.message);
    }
  }

  /**
   * Answer one ask in Chronicle, from the card or the Waiting tab.
   * @param {string} runId
   * @param {string} answer - yes, no or other
   * @param {string} [reply] - written words, with Other only
   * @returns {Promise<{ok: true}|{ok: false, code: string}>}
   */
  async answer(runId, answer, reply = '') {
    const body = answerBody(answer, reply);
    if (!body || !this._api) return { ok: false, code: 'unreachable' };
    if (this._answering.has(runId)) return { ok: false, code: 'busy' };
    this._answering.add(runId);
    try {
      await this._api.post(answerPath(runId), body);
    } catch (err) {
      const code = codeOf(err);
      // Someone answered first: the lists catch up either way.
      if (code === 'answered') await this.refresh();
      return { ok: false, code };
    } finally {
      this._answering.delete(runId);
    }
    this.asks = this.asks.filter((a) => a.id !== runId);
    Hooks.callAll(ASKS_HOOK);
    await this._settleCard(runId, settledState(answer), { by: game.user?.name ?? '', reply: body.reply ?? '' });
    return { ok: true };
  }
}
