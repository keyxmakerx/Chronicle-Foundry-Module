/**
 * The Homebrew Workshop's "Ask the Director" step in Foundry, as pure
 * decisions: the waiting list, the GM chat card for each ask and which asks
 * still need one.
 *
 * Chronicle lists the waiting runs at `GET /homebrew/asks` (owner or co-DM
 * key) and takes an answer at `POST /homebrew/asks/:runID/answer`. The live
 * messages `homebrew.ask` and `homebrew.answered` carry only `{id, state}`,
 * so every screen that hears one reads the list again. The ask's words are
 * the Director's: they go into the whispered GM card and the DM Screen only,
 * never to a player and never into a document players can read. Every word is
 * escaped because a chat message is HTML. tools/test-homebrew-ask.mjs pins it.
 */

import { escapeHtml } from './_escape-html.mjs';

/** The answers a Director can give. */
export const ASK_ANSWERS = Object.freeze(['yes', 'no', 'other']);

/** The longest written reply Chronicle keeps with an Other answer. */
export const REPLY_MAX = 200;

/** Card states stored in the message flag besides the three answers. */
export const CARD_STATE = Object.freeze({ WAITING: 'waiting', TAKEN_BACK: 'taken_back', GONE: 'gone' });

const ID_MAX = 80;
const WORDS_MAX = 300;
const LATER_MAX = 8;

const str = (v, max = WORDS_MAX) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Whether a string can be a run id. */
export function isRunId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id) && id.length <= ID_MAX;
}

/**
 * Chronicle's waiting list (`{data: […]}` or a bare array), keeping only the
 * asks a Director can answer: a run waiting on a player's roll (kind "roll")
 * is not one.
 * @param {any} body
 * @returns {Array<{id: string, recipe: string, asker: string, ask: string, later: string[]}>}
 */
export function cleanAsks(body) {
  const rows = Array.isArray(body) ? body : (Array.isArray(body?.data) ? body.data : []);
  const out = [];
  for (const r of rows) {
    if (!r || typeof r !== 'object' || r.kind === 'roll' || !isRunId(r.id) || !r.ask || typeof r.ask !== 'object') continue;
    out.push({
      id: r.id,
      recipe: str(r.recipe, 120).trim(),
      asker: str(r.ask.asker, 80).trim(),
      ask: str(r.ask.ask, 120).trim(),
      later: (Array.isArray(r.ask.later) ? r.ask.later : []).slice(0, LATER_MAX)
        .map((s) => str(s?.label, 80).trim()).filter(Boolean),
    });
  }
  return out;
}

/**
 * The body of an answer, or null for anything Chronicle would not take. A
 * reply goes only with Other, with control characters folded away.
 * @param {string} answer
 * @param {string} [reply]
 * @returns {{answer: string, reply?: string}|null}
 */
export function answerBody(answer, reply = '') {
  if (!ASK_ANSWERS.includes(answer)) return null;
  if (answer !== 'other') return { answer };
  // eslint-disable-next-line no-control-regex
  const text = String(reply ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? { answer, reply: [...text].slice(0, REPLY_MAX).join('') } : { answer };
}

/** The Chronicle path that answers one ask. */
export function answerPath(runId) {
  return `/homebrew/asks/${encodeURIComponent(runId)}/answer`;
}

/**
 * A `homebrew.ask` or `homebrew.answered` message, checked: the run and its
 * state, nothing else.
 * @param {any} msg
 * @returns {{type: string, id: string, state: string}|null}
 */
export function askEvent(msg) {
  if (msg?.type !== 'homebrew.ask' && msg?.type !== 'homebrew.answered') return null;
  const id = msg.payload?.id;
  if (!isRunId(id)) return null;
  return { type: msg.type, id, state: str(msg.payload?.state, 40) };
}

/**
 * The state a card settles in for an answered message's state: the three
 * answers and a taken-back ask keep their own; anything else (a roll made
 * or set aside) only says the ask is no longer waiting.
 * @param {string} state
 */
export function settledState(state) {
  if (ASK_ANSWERS.includes(state)) return state;
  return state === CARD_STATE.TAKEN_BACK ? CARD_STATE.TAKEN_BACK : CARD_STATE.GONE;
}

/**
 * The asks that have no card yet and are not being posted right now.
 * @param {Array<{id: string}>} asks
 * @param {Iterable<string>} carded - run ids already on a card in chat
 * @param {Iterable<string>} [posting] - run ids being posted this moment
 */
export function asksNeedingCards(asks, carded, posting = []) {
  const have = new Set([...carded, ...posting]);
  return asks.filter((a) => !have.has(a.id));
}

/**
 * The cards still saying "waiting" for runs that are no longer on the
 * waiting list: answered in Chronicle while no client was listening.
 * @param {Array<{runId: string, state: string}>} cards
 * @param {Iterable<string>} waitingIds
 * @returns {string[]} run ids
 */
export function staleCards(cards, waitingIds) {
  const waiting = new Set(waitingIds);
  return cards.filter((c) => c.state === CARD_STATE.WAITING && !waiting.has(c.runId)).map((c) => c.runId);
}

/**
 * The card model stored in the message flag.
 * @param {{id: string, recipe: string, asker: string, ask: string, later: string[]}} ask
 */
export function cardModel(ask) {
  return { runId: ask.id, state: CARD_STATE.WAITING, recipe: ask.recipe, asker: ask.asker, ask: ask.ask, later: ask.later, by: '', reply: '' };
}

/**
 * A flag read back, tolerating one from another build; null when it is not
 * a card of ours.
 * @param {any} flag
 */
export function modelFromFlag(flag) {
  if (!flag || typeof flag !== 'object' || !isRunId(flag.runId)) return null;
  const states = [CARD_STATE.WAITING, CARD_STATE.TAKEN_BACK, CARD_STATE.GONE, ...ASK_ANSWERS];
  return {
    runId: flag.runId,
    state: states.includes(flag.state) ? flag.state : CARD_STATE.WAITING,
    recipe: str(flag.recipe, 120),
    asker: str(flag.asker, 80),
    ask: str(flag.ask, 120),
    later: (Array.isArray(flag.later) ? flag.later : []).slice(0, LATER_MAX).map((s) => str(s, 80)),
    by: str(flag.by, 80),
    reply: str(flag.reply, REPLY_MAX),
  };
}

/** The card model once settled. */
export function settleModel(model, state, { by = '', reply = '' } = {}) {
  return { ...model, state: settledState(state), by, reply };
}

/**
 * The words a card or the Waiting list shows for an ask, filled by `words`
 * (localised strings; `{asker}` `{ask}` `{recipe}` `{later}` placeholders
 * filled here).
 * @param {{asker: string, ask: string, recipe: string, later: string[]}} m
 * @param {{wants: string, asks: string, rule: string, after: string, someone: string}} words
 */
export function askLines(m, words) {
  const fill = (s, d) => String(s).replace(/\{(\w+)\}/g, (_, k) => d[k] ?? '');
  const asker = m.asker || words.someone;
  return {
    title: m.ask ? fill(words.wants, { asker, ask: m.ask }) : fill(words.asks, { asker }),
    rule: m.recipe ? fill(words.rule, { recipe: m.recipe }) : '',
    after: m.later.length ? fill(words.after, { later: m.later.join(', ') }) : '',
  };
}

/** The line a settled card shows in place of its buttons. */
export function settledLine(model, words, viewerName = '') {
  const by = model.by || viewerName;
  const fill = (s, d) => String(s).replace(/\{(\w+)\}/g, (_, k) => d[k] ?? '');
  if (model.state === CARD_STATE.TAKEN_BACK) return words.takenBack;
  if (model.state === CARD_STATE.GONE) return words.gone;
  const key = { yes: 'answeredYes', no: 'answeredNo', other: 'answeredOther' }[model.state];
  if (!key) return '';
  const line = by ? fill(words.by, { answer: words[key], who: by }) : words[key];
  return model.state === 'other' && model.reply ? `${line}: ${model.reply}` : line;
}

/**
 * The shared markup of one ask's buttons, for the card and the Waiting tab.
 * `attr` is the data attribute the click handler reads.
 * @param {string} attr - e.g. `data-hb-action`
 * @param {string} runId
 * @param {{yes: string, no: string, other: string, replyLabel: string, send: string, replyHint: string}} words
 */
export function answerButtonsHtml(attr, runId, words) {
  const e = escapeHtml;
  const id = e(runId);
  return `<div class="chronicle-hb-actions">`
    + `<button type="button" class="chronicle-hb-yes" ${attr}="yes" data-hb-run="${id}">${e(words.yes)}</button>`
    + `<button type="button" ${attr}="no" data-hb-run="${id}">${e(words.no)}</button>`
    + `<button type="button" ${attr}="other" data-hb-run="${id}" aria-expanded="false">${e(words.other)}</button>`
    + `</div>`
    + `<div class="chronicle-hb-reply" hidden>`
    + `<input type="text" maxlength="${REPLY_MAX}" aria-label="${e(words.replyLabel)}" placeholder="${e(words.replyHint)}" data-hb-reply>`
    + `<button type="button" ${attr}="send-other" data-hb-run="${id}">${e(words.send)}</button></div>`;
}

/**
 * The GM chat card for one ask.
 * @param {object} model - from cardModel
 * @param {object} words - localised strings (see askLines, settledLine, answerButtonsHtml)
 * @param {string} [settled] - the settled line, empty while waiting
 */
export function cardHtml(model, words, settled = '') {
  const e = escapeHtml;
  const lines = askLines(model, words);
  let body = `<div class="chronicle-hb-title"><i class="fa-solid fa-circle-question" aria-hidden="true"></i> ${e(lines.title)}</div>`;
  if (lines.rule) body += `<div class="chronicle-hb-rule">${e(lines.rule)}</div>`;
  if (model.state === CARD_STATE.WAITING) {
    body += answerButtonsHtml('data-hb-action', model.runId, words);
    if (lines.after) body += `<div class="chronicle-hb-after">${e(lines.after)}</div>`;
  } else {
    body += `<div class="chronicle-hb-answer chronicle-hb-${e(model.state)}">${e(settled)}</div>`;
  }
  return `<div class="chronicle-hb-card" data-hb-run="${e(model.runId)}" data-state="${e(model.state)}">${body}</div>`;
}
