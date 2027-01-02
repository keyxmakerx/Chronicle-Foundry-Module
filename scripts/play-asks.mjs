/**
 * Chronicle Sync - "Ask your Director", when something stops an ability
 *
 * A player's hero is short of its resource, or has used the action: one press
 * asks the Director, whose screen shows who asks, for what and why, with
 * Allow it and Not now. The player's own screen then goes on or stops. The
 * ask names the ability and the reason only; the Director's side reads the
 * rest from the sheet, and counts an ask only from somebody who plays that
 * hero. Nothing is written to any document.
 *
 * It also says in the chat line when an ability was used past something in
 * the way, and tells the Director alone when a creature the players can't
 * see changed a player's roll.
 */

import { escapeHtml as esc } from './_escape-html.mjs';
import { FLAG_SCOPE } from './constants.mjs';
import { log } from './logger.mjs';
import { abilityFigures } from './hero-abilities.mjs';
import { readPlay } from './ability-play.mjs';
import { PLAY_ANSWER, PLAY_ASK, PLAY_TAKEN_BACK, addAsk, dropAsk, readAnswer, readAsk } from './_play-asks.mjs';
import { shortWords } from './_play-words.mjs';
import { SOCKET_CHANNEL } from './stash-sync.mjs';

const p = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Fight.Play.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Fight.Play.${key}`));

/** The ask open on this player's screen. @type {{id: string, done: (yes: boolean) => void}|null} */
let open = null;
/** The asks on this Director's screen. */
let asks = [];
let panel = null;

// ---- The player's side ------------------------------------------------------------

/**
 * Ask the Director to allow an ability.
 * @param {object} item
 * @param {{why: string}} stop  what stands in the way
 * @param {(yes: boolean) => void} done
 * @returns {string}  the ask's id
 */
export function askDirector(item, stop, done) {
  const id = foundry.utils.randomID();
  open = { id, done };
  game.socket.emit(SOCKET_CHANNEL, { type: PLAY_ASK, askId: id, item: item.uuid, why: stop.why });
  return id;
}

/** Take an ask back. */
export function takeBack(id) {
  if (open?.id !== id) return;
  open = null;
  game.socket.emit(SOCKET_CHANNEL, { type: PLAY_TAKEN_BACK, askId: id });
}

// ---- The Director's side ----------------------------------------------------------

/** The hero's ability an ask names, for somebody who plays that hero. */
function known(senderId, uuid) {
  const item = fromUuidSync(uuid, { strict: false });
  const user = game.users.get(senderId);
  if (item?.type !== 'ability' || item.actor?.type !== 'hero' || !user || user.isGM || !item.actor.testUserPermission(user, 'OWNER')) return null;
  const core = item.actor.system.coreResource;
  const have = core ? Number(foundry.utils.getProperty(core.target, core.path)) || 0 : 0;
  const short = Math.max(0, (Number(item.system.resource) || 0) - have + (Number(core?.minimum) || 0));
  return { name: item.actor.name, ability: item.name, short, label: core?.name ?? '' };
}

function draw() {
  if (!asks.length) { panel?.remove(); panel = null; return; }
  if (!panel) {
    panel = document.createElement('div');
    panel.id = 'chronicle-play-asks';
    panel.setAttribute('role', 'status');
    panel.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-play-ask]');
      if (b) answer(b.dataset.playAsk, b.dataset.yes === '1');
    });
    document.body.append(panel);
  }
  panel.innerHTML = asks.map((a) => {
    const why = shortWords({ why: a.why, data: { short: a.short, label: a.label } }, p);
    return `<section><p><b>${esc(p('Wants', { name: a.name, ability: a.ability }))}</b><span>${esc(why)}</span></p>`
      + `<span class="cs-aimacts"><button type="button" class="cs-fbtn go" data-play-ask="${esc(a.id)}" data-yes="1">${esc(p('Allow'))}</button>`
      + `<button type="button" class="cs-fquiet" data-play-ask="${esc(a.id)}" data-yes="0">${esc(p('NotNow'))}</button></span></section>`;
  }).join('');
}

function answer(id, yes) {
  const ask = asks.find((a) => a.id === id);
  if (!ask) return;
  asks = dropAsk(asks, id);
  draw();
  game.socket.emit(SOCKET_CHANNEL, { type: PLAY_ANSWER, askId: id, toUserId: ask.from, yes });
}

// ---- The chat line ----------------------------------------------------------------

const WHYS = new Set(['NotYourTurn', 'ActionGone', 'TriggerGone', 'CantPay', 'StateForbids', 'TooFar', 'NoLine']);

/** What the line says when something was in the way and it was used anyway. */
function noteWords(note) {
  if (!note || !WHYS.has(note.why)) return '';
  const what = note.why === 'CantPay'
    ? p('Chat.Short', { n: Math.max(0, Math.trunc(Number(note.short)) || 0), label: String(note.label ?? '').slice(0, 40) })
    : p(`Chat.${note.why}`);
  return note.by === 'director' ? `${what} ${p('Chat.Allowed')}` : what;
}

/** What moved a player's roll that their screen couldn't say, worked out as the line arrives. */
const unseen = new Map();
const FRESH_MS = 15000;

function unseenWords(message) {
  if (unseen.has(message.id)) return unseen.get(message.id);
  if (Date.now() - message.timestamp > FRESH_MS || message.author?.isGM || !canvas?.ready) return '';
  const parts = [...(message.system?.parts ?? [])];
  const item = fromUuidSync(parts.find((x) => x.type === 'abilityUse')?.abilityUuid ?? '', { strict: false });
  const caster = item?.actor?.type === 'hero' ? item.actor.getActiveTokens().find((tk) => tk.scene === canvas.scene) : null;
  let words = '';
  if (caster) {
    const tokens = canvas.tokens.placeables;
    const shown = tokens.filter((tk) => !tk.document.hidden);
    const looks = new Map(parts.filter((x) => x.type === 'targetResult')
      .map((x) => fromUuidSync(x.tokenUuid ?? '', { strict: false })?.object).filter(Boolean).map((tk) => [tk, 'pick']));
    const figures = abilityFigures(item);
    const whys = (gm, list) => (readPlay(item, { gm, caster, looks, tokens: list, figures: figures.odds ? figures : null }).targets ?? [])
      .flatMap((x) => (x.roll?.reasons ?? []).map((r) => r.k));
    const all = whys(true, tokens);
    const theirs = new Set(whys(false, shown));
    const only = [...new Set(all)].filter((k) => !theirs.has(k));
    if (only.length) words = p('Chat.Unseen', { name: item.actor.name, why: only.map((k) => p(`Reason.${k}`)).join(', ') });
  }
  unseen.set(message.id, words);
  return words;
}

function onRender(message, html) {
  const lines = [noteWords(message.getFlag?.(FLAG_SCOPE, 'play'))];
  // On the Director's own screen only: a flag or a whisper would reach every client.
  if (game.user.isGM) lines.push(unseenWords(message));
  const at = html.querySelector?.('.message-content') ?? html;
  for (const line of lines.filter(Boolean)) {
    const el = document.createElement('p');
    el.className = 'cs-play-note';
    el.textContent = line;
    at.append(el);
  }
}

// ---- Wiring -----------------------------------------------------------------------

/** Listen on every client where the Combat tab runs. */
export function registerPlayAsks(on) {
  if (!on || game.system?.id !== 'draw-steel') return;
  game.socket.on(SOCKET_CHANNEL, (msg, senderId) => {
    if (game.user.isGM) {
      if (msg?.type === PLAY_TAKEN_BACK) { asks = dropAsk(asks, msg.askId, senderId); draw(); return; }
      // Answered on another Director's screen.
      if (msg?.type === PLAY_ANSWER && game.users.get(senderId)?.isGM) { asks = dropAsk(asks, msg.askId); draw(); return; }
      const ask = readAsk(msg, senderId, known);
      if (ask) { asks = addAsk(asks, ask); draw(); }
      return;
    }
    const yes = readAnswer(msg, { fromGM: !!game.users.get(senderId)?.isGM, userId: game.user.id, askId: open?.id });
    if (yes === null) return;
    const { done } = open;
    open = null;
    done(yes);
  });
  Hooks.on('userConnected', (user, connected) => {
    if (!connected && asks.some((a) => a.from === user.id)) { asks = asks.filter((a) => a.from !== user.id); draw(); }
  });
  Hooks.on('renderChatMessageHTML', (message, html) => {
    try { onRender(message, html); } catch (err) { log.debug('A chat line had no note added', err); }
  });
}
