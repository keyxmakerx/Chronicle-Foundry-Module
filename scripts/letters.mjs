/**
 * Chronicle Sync - letters one hero holds
 *
 * The Director hands a synced page to a hero from the journal's right-click
 * menu. It opens as paper on that player's screen and nobody else's; the rest
 * see who is reading and what the outside looks like. The holder can keep it
 * in the Satchel, pass it on, or show everyone.
 *
 * Who holds what is a world setting every client reads, so it never carries
 * the words. They are read from Chronicle by the active GM's client each time
 * a letter is opened and sent sealed to the one client that asked
 * (_stash-crypto.mjs), and kept nowhere. The rules are in _letter.mjs.
 */

import { FLAG_SCOPE } from './constants.mjs';
import { bindContextEntry, rowId } from './context-entries.mjs';
import { PendingRequests } from './_stash-relay.mjs';
import { decryptReply, encryptReply, generateRequestKeys } from './_stash-crypto.mjs';
import { makeAskLimiter } from './_quest-relay.mjs';
import { LETTER_TAGS, secretKeyer } from './_gm-secrets.mjs';
import { getSetting } from './settings.mjs';
import { stateBlock } from './_state-block.mjs';
import * as L from './_letter.mjs';
import { CHANNEL, ask, esc, isActiveGM, leave, onEscape, partyActors, patch, plays, sharedState } from './moments.mjs';

const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.Letter.${key}`, data) : game.i18n.localize(`CHRONICLE.Letter.${key}`));

/** Fired on every client when a letter is handed, passed, shown or taken back. */
export const LETTERS_HOOK = 'chronicleLettersChanged';
const NOTE_MS = 7000;

/** @type {() => object|null} the journal sync module, on the GM's client */
let getJournals = () => null;
let openTab = () => {};

const store = sharedState('heldLetters');
const askLimit = makeAskLimiter();
const pending = new PendingRequests({ timeoutMs: 15000 });
/** Each waiting request's private key, by request id. */
const keys = new Map();

/** The state last drawn, to tell what a change changed. */
let last = null;
/** The open letter: {id, html, plain, error, loading}. Its words live here only while it is open. */
let reading = null;
let root = null;
let note = null;

const nameOf = (actorId) => game.actors?.get(actorId)?.name ?? t('Someone');
const holds = (user, actorId) => plays(user, actorId);

/** The letters this person sees in the Satchel: a player's own and those shown to all, and every one for a GM. */
export function myLetters() {
  const list = L.lettersIn(store.read());
  return game.user.isGM ? list : list.filter((l) => holds(game.user, l.holder) || l.shown);
}

// ---------------------------------------------------------------- GM side

/** A page's mark in the shared state: only a client with the GM's key can tell which page it is. */
const markOf = (entityId) => secretKeyer(getSetting('apiKey'), 'letter')(entityId);

/** The page a letter was made from, or '' when its journal is gone or the key was changed since. */
async function pageOf(letter) {
  for (const j of game.journal ?? []) {
    const id = j.getFlag(FLAG_SCOPE, 'entityId');
    if (id && await markOf(id) === letter.page) return id;
  }
  return '';
}

async function wordsOf(entityId) {
  if (!entityId) return { error: 'Gone' };
  const journals = getJournals();
  if (!journals) throw new Error('not connected');
  const html = await journals.playerWords(entityId);
  if (!html.replace(/<[^>]*>|&nbsp;|\s/g, '')) return { error: 'Empty' };
  if (html.length > L.MAX_LETTER_CHARS) return { error: 'TooLong' };
  return { html };
}

function failed(err) {
  console.warn('Chronicle Sync | Letter change failed', err);
  ui.notifications?.warn(t('Errors.Change'));
}

const inParty = (actorId) => partyActors().some((a) => a.id === actorId);

async function onSocket(data, senderId) {
  if (typeof data?.type !== 'string' || !data.type.startsWith('letter:')) return;
  if (data.type === L.LETTER_MSG.REPLY) {
    if (data.toUserId === game.user.id && game.users.get(senderId)?.isGM === true) onReply(data);
    return;
  }
  if (!isActiveGM()) return;
  const user = game.users.get(senderId);
  if (!user || user.isGM || !askLimit(senderId)) return;
  const rules = { holds: (actorId) => holds(user, actorId), inParty };
  if (data.type !== L.LETTER_MSG.READ) {
    store.change((s) => {
      const ok = L.allowed(data, s, rules);
      if (!ok) return null;
      return ok.to ? L.pass(s, ok.letter.id, ok.to) : L.show(s, ok.letter.id);
    }).catch(failed);
    return;
  }
  const req = L.readRequest(data);
  if (!req) return;
  let answer = { error: 'NotYours' };
  const ok = L.allowed(data, store.read(), rules);
  if (ok) {
    try {
      answer = await wordsOf(await pageOf(ok.letter));
    } catch (err) {
      console.warn('Chronicle Sync | Letter could not be read', err);
      answer = { error: 'Read' };
    }
    // It may have been passed on or taken back while Chronicle answered.
    if (!L.allowed(data, store.read(), rules)) answer = { error: 'NotYours' };
  }
  try {
    const envelope = await encryptReply(req.publicKey, answer);
    game.socket.emit(CHANNEL, { type: L.LETTER_MSG.REPLY, requestId: req.requestId, toUserId: senderId, envelope }, { recipients: [senderId] });
  } catch (err) {
    console.warn('Chronicle Sync | Letter could not be sent', err?.message);
  }
}

async function onReply(data) {
  const key = typeof data.requestId === 'string' ? keys.get(data.requestId) : null;
  if (!key) return;
  let answer = { error: 'Read' };
  try {
    answer = await decryptReply(key, data.envelope);
  } catch (err) {
    console.warn('Chronicle Sync | Letter could not be opened', err?.message);
  }
  pending.settle(data.requestId, answer);
}

/** The Director hands a page: to whom, and what the others see of it. */
async function handPage(entry) {
  if (!isActiveGM()) { ui.notifications.warn(t('Errors.NotActiveGM')); return; }
  const entityId = entry?.getFlag(FLAG_SCOPE, 'entityId');
  const heroes = partyActors();
  if (!entityId) return;
  if (!heroes.length) { ui.notifications.info(t('Errors.NoHeroes')); return; }
  try {
    const words = await wordsOf(entityId);
    const why = words.error && t(`Errors.${words.error}`);
    if (why) { ui.notifications.warn(why); return; }
  } catch (err) {
    console.warn('Chronicle Sync | Letter could not be read', err);
    ui.notifications.warn(t('Errors.Read'));
    return;
  }
  const form = await ask({
    title: t('Hand.Title', { name: entry.name }), icon: 'fa-solid fa-envelope-open-text', ok: t('Hand.Go'),
    content: `<label>${esc(t('Hand.To'))}<select name="to">${heroes.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></label>
      <label>${esc(t('Hand.Outside'))}<input type="text" name="outside" maxlength="${L.MAX_OUTSIDE}" value="${esc(t('Hand.OutsideDefault'))}"></label>
      <p class="hint">${esc(t('Hand.Hint'))}</p>`,
    read: (f) => ({ to: f.elements.to.value, outside: f.elements.outside.value }),
  });
  if (!form) return;
  const page = await markOf(entityId);
  const done = await store.change((s) => L.hand(s, { id: foundry.utils.randomID(), page, holder: form.to, outside: form.outside }))
    .catch((err) => { failed(err); return true; });
  if (!done) ui.notifications.warn(t('Errors.TooMany'));
}

// ---------------------------------------------------------------- Asking

function send(type, payload) {
  if (isActiveGM()) {
    // The Director may pass or show any letter from their own list.
    store.change((s) => (type === L.LETTER_MSG.PASS ? L.pass(s, payload.id, payload.to) : L.show(s, payload.id))).catch(failed);
  } else if (!game.users.activeGM) ui.notifications?.warn(t('Errors.NoGM'));
  else game.socket.emit(CHANNEL, { type, ...payload });
}

async function fetchWords(letter) {
  if (game.user.isGM) {
    try { return await wordsOf(await pageOf(letter)); } catch { return { error: 'Read' }; }
  }
  if (!game.users.activeGM) return { error: 'NoGM' };
  let pair;
  // Browsers only seal messages on https pages (and on the computer itself), and a letter is never sent unsealed.
  try { pair = await generateRequestKeys(); } catch { return { error: 'NotSecure' }; }
  const { id, promise } = pending.create();
  keys.set(id, pair.privateKey);
  promise.then(() => keys.delete(id));
  game.socket.emit(CHANNEL, { type: L.LETTER_MSG.READ, id: letter.id, requestId: id, publicKey: pair.publicJwk });
  const answer = await promise;
  if (typeof answer?.html === 'string') return { html: answer.html };
  return { error: answer?.error?.code === 'timeout' ? 'NoAnswer' : typeof answer?.error === 'string' ? answer.error : 'Read' };
}

/** Open a letter on this screen. */
export async function readLetter(id) {
  const letter = myLetters().find((l) => l.id === id);
  if (!letter) return;
  dropNote();
  const mine = { id, html: '', plain: false, sure: false, error: '', loading: true };
  reading = mine;
  render();
  const answer = await fetchWords(letter);
  if (reading !== mine) return;
  Object.assign(mine, { loading: false, html: answer.html ?? '', error: answer.error ?? '' });
  render();
}

// ---------------------------------------------------------------- Drawing

const ALLOWED = new Set(LETTER_TAGS);

/** The words as nodes, only the shapes a letter keeps, whatever was sent. */
function wordsNode(html) {
  const box = document.createElement('div');
  const copy = (from, to) => {
    for (const n of from.childNodes) {
      if (n.nodeType === 3) to.append(n.data);
      else if (n.nodeType === 1) {
        const tag = n.localName;
        if (!ALLOWED.has(tag)) { copy(n, to); continue; }
        const el = document.createElement(tag);
        copy(n, el);
        to.append(el);
      }
    }
  };
  // DOMParser's document never runs scripts or loads pictures.
  copy(new DOMParser().parseFromString(html, 'text/html').body, box);
  return box;
}

function panelHtml(letter) {
  const holder = holds(game.user, letter.holder);
  const lead = holder && !letter.shown ? t('OnlyYou') : letter.shown ? t('Everyone') : t('Held', { hero: nameOf(letter.holder) });
  const others = partyActors().filter((a) => a.id !== letter.holder && (game.user.isGM || a.testUserPermission(game.user, 'LIMITED')));
  const may = holder || isActiveGM();
  return `<div class="cs-lt-head"><div><div class="cs-mo-cap">${esc(lead)}</div><h2>${esc(holder ? t('YouHold') : t('ALetter'))}</h2></div>
      <button type="button" class="cs-lt-x" data-do="close" aria-label="${esc(t('Close'))}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    ${may && others.length ? `<h3>${esc(t('PassTo'))}</h3><div class="cs-lt-faces">${others.map((a) => `<button type="button" data-do="pass" data-id="${esc(a.id)}"><img src="${esc(a.img)}" alt=""><span>${esc(a.name)}</span></button>`).join('')}</div>` : ''}
    <div class="cs-lt-links">${may && !letter.shown ? (reading.sure
    ? `<div class="cs-lt-sure"><span>${esc(t('ShowSure'))}</span><button type="button" data-do="showgo">${esc(t('ShowGo'))}</button><button type="button" data-do="shownot">${esc(t('ShowNot'))}</button></div>`
    : `<button type="button" data-do="show">${esc(t('ShowAll'))}</button>`) : ''}
    <button type="button" data-do="plain" aria-pressed="${reading.plain}">${esc(t(reading.plain ? 'OnPaper' : 'Plain'))}</button></div>
    <button type="button" class="cs-mo-go" data-do="close">${esc(holder ? t('Keep') : t('Close'))}</button>`;
}

function render() {
  const letter = reading && myLetters().find((l) => l.id === reading.id);
  if (!letter) {
    reading = null;
    leave(root);
    root = null;
    return;
  }
  if (!root?.isConnected) {
    root = document.createElement('section');
    root.id = 'cs-letter';
    root.className = 'cs-mo';
    root.setAttribute('role', 'dialog');
    root.tabIndex = -1;
    root.setAttribute('aria-label', t('ALetter'));
    root.addEventListener('click', onClick);
    document.body.appendChild(root);
  }
  const paper = patch(root, 'paper', `<div class="cs-lt-sheet${reading.plain ? ' plain' : ''}"><div class="cs-lt-words" tabindex="0">${
    reading.loading ? `<p>${esc(t('Opening'))}</p>` : reading.error ? `<p>${esc(t(`Errors.${reading.error}`))}</p>` : ''}</div></div>`);
  const box = paper.querySelector('.cs-lt-words');
  if (reading.html && !box.childElementCount) {
    const words = wordsNode(reading.html);
    box.append(...words.childNodes);
    paper.firstElementChild.classList.toggle('long', box.textContent.length > 330);
  }
  patch(root, 'panel', panelHtml(letter));
  if (!root.contains(document.activeElement)) root.focus({ preventScroll: true });
}

function close() {
  const letter = reading && L.lettersIn(store.read()).find((l) => l.id === reading.id);
  reading = null;
  render();
  if (letter && holds(game.user, letter.holder)) say(t('InSatchel'), letter.outside, '', letter.id);
}

function onClick(ev) {
  const b = ev.target.closest('[data-do]');
  if (!b || !reading) return;
  switch (b.dataset.do) {
    case 'close': return close();
    case 'plain': reading.plain = !reading.plain; return render();
    // Words once read can't be unread, so showing everyone asks first.
    case 'show': reading.sure = true; render(); root?.querySelector('[data-do="showgo"]')?.focus(); return;
    case 'shownot': reading.sure = false; return render();
    case 'showgo': reading.sure = false; return send(L.LETTER_MSG.SHOW, { id: reading.id });
    case 'pass': return send(L.LETTER_MSG.PASS, { id: reading.id, to: b.dataset.id });
  }
}

function dropNote() {
  clearTimeout(note?.timer);
  leave(note?.el);
  note = null;
}

/** The small note over the hotbar; the person it is for can open the letter from it. */
function say(title, line, img, openId = '') {
  dropNote();
  const el = document.createElement(openId ? 'button' : 'div');
  if (openId) {
    el.type = 'button';
    el.addEventListener('click', () => { dropNote(); openTab(); });
  }
  el.id = 'cs-letter-note';
  el.innerHTML = `${img ? `<img src="${esc(img)}" alt="">` : '<i class="fa-solid fa-envelope" aria-hidden="true"></i>'}<span role="status"><b>${esc(title)}</b><span>${esc(line)}</span></span>`;
  document.body.appendChild(el);
  const mine = { el, timer: setTimeout(() => { if (note === mine) dropNote(); }, NOTE_MS) };
  note = mine;
}

function onChanged() {
  const now = store.read();
  const c = L.changes(last, now);
  last = now;
  Hooks.callAll(LETTERS_HOOK);
  render();
  const [moved] = [...c.given, ...c.passed].slice(-1);
  if (moved) {
    const img = game.actors.get(moved.holder)?.img ?? '';
    if (holds(game.user, moved.holder)) readLetter(moved.id);
    else say(c.passed.includes(moved) ? t('HasNow', { hero: nameOf(moved.holder) }) : t('IsReading', { hero: nameOf(moved.holder) }), moved.outside, img);
  }
  const [shown] = c.shown.slice(-1);
  if (shown && reading?.id !== shown.id && !game.user.isGM) readLetter(shown.id);
}

// ---------------------------------------------------------------- The Satchel

/** The Satchel's Letters tab: what this person holds, or for the GM who holds what. */
export function mountLettersTab(pane) {
  const draw = () => {
    const list = myLetters();
    if (!list.length) {
      pane.replaceChildren(stateBlock('envelope', t('NoneTitle'), t(game.user.isGM ? 'NoneGM' : 'None')));
      return;
    }
    const ul = document.createElement('ul');
    ul.className = 'cs-lt-list';
    ul.innerHTML = list.map((l) => {
      const mine = holds(game.user, l.holder);
      return `<li><i class="fa-solid fa-envelope" aria-hidden="true"></i><span><b>${esc(l.outside || t('ALetter'))}</b><span>${esc([
        mine ? t('YouHaveIt') : t('Held', { hero: nameOf(l.holder) }), l.shown ? t('Everyone') : ''].filter(Boolean).join(' · '))}</span></span>
        <button type="button" data-lt="read" data-id="${esc(l.id)}">${esc(t('Read'))}</button>${game.user.isGM ? `<button type="button" data-lt="back" data-id="${esc(l.id)}">${esc(t('TakeBack'))}</button>` : ''}</li>`;
    }).join('');
    pane.replaceChildren(ul);
  };
  const click = (ev) => {
    const b = ev.target.closest('[data-lt]');
    if (!b) return;
    if (b.dataset.lt === 'read') { readLetter(b.dataset.id); return; }
    if (!isActiveGM()) { ui.notifications.warn(t('Errors.NotActiveGM')); return; }
    store.change((s) => L.takeBack(s, b.dataset.id)).catch(failed);
  };
  pane.addEventListener('click', click);
  const hook = Hooks.on(LETTERS_HOOK, draw);
  draw();
  return { destroy() { Hooks.off(LETTERS_HOOK, hook); pane.removeEventListener('click', click); } };
}

/**
 * Every client: open what is handed over, and on the GM's hand letters out
 * and answer who may read them.
 * @param {{journals: () => object|null, satchel: () => void}} p
 */
export function registerLetters({ journals, satchel }) {
  getJournals = journals;
  openTab = satchel;
  last = store.read();
  game.socket.on(CHANNEL, onSocket);
  Hooks.on('chronicleHeldLettersChanged', onChanged);
  onEscape(() => !!root?.isConnected, close);
  if (game.user.isGM) {
    const entryOf = (row) => game.journal?.get(rowId(row));
    bindContextEntry('handLetter', {
      visible: (row) => game.user.isGM && !!entryOf(row)?.getFlag(FLAG_SCOPE, 'entityId') && !!getJournals(),
      run: (row) => handPage(entryOf(row)),
    });
    return;
  }
  // Handed over while this player was away.
  const waiting = myLetters().filter((l) => holds(game.user, l.holder));
  if (waiting.length) say(t(waiting.length === 1 ? 'Waiting' : 'WaitingMany', { n: waiting.length }), waiting.at(-1).outside, '', waiting.at(-1).id);
}
