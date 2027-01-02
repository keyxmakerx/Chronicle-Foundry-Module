/**
 * Chronicle Sync - the hand of cards on the table
 *
 * Chronicle's card decks drawn as the cards themselves, with no panel behind
 * them: a player's hand fanned above the hotbar, and the decks they may draw
 * from as piles beside it. Choosing a pile draws a card, which travels into
 * the hand with Chronicle's own draw move; clicking a card opens it big with
 * quiet words under it (play, show the table, put back where the deck allows
 * it). The Director gets the decks as piles: a drawn card waits in the fan
 * to be dealt to a hero, laid on the table or put back.
 *
 * The cards are Chronicle's own markup, stylesheet and moves, copied into
 * vendor/chronicle/ unchanged (deck_card_markup.js, decks_card.css,
 * deck_cards.js). A player's reads and moves go through the GM's client
 * (decks-relay.mjs) as their own member, so Chronicle's rules decide; the GM
 * reads Chronicle directly. The hand wears the widget rail (lock, fold into
 * a pile, put away) and keeps its spot per person. Nothing here is written to
 * a Foundry document, and a failure only hides the hand.
 */

import { MODULE_ID } from './constants.mjs';
import { escapeHtml as esc } from './_escape-html.mjs';
import { getSetting, setSetting } from './settings.mjs';
import { currentMotion } from './motion.mjs';
import { clampPlace } from './_calendar-view-model.mjs';
import { cleanScreen } from './_deck-view.mjs';
import { deckErrorFrom } from './_decks-relay.mjs';
import { DECKS_CHANGED_HOOK, askDecks } from './decks-relay.mjs';
import {
  SIZES, arrivals, deckLayout, directorView, fanDepth, freshAsk, pileWords, fanSpots, fanWidth, handSpot, openWords, playerFan, playerPiles,
} from './_card-hand.mjs';
import { loadVendored, loadVendoredStyles } from './vendor-chronicle.mjs';
import { putAwayWidget } from './widget-drawer.mjs';
import { armRail, railFocus, railHtml, restoreRailFocus } from './widget-rail.mjs';

/** Fired when what the Director asks this player to draw may have changed. */
export const DECK_ASKS_HOOK = 'chronicleDeckAsksChanged';
/** Fired when this person's hand setting or spot changes. */
export const CARD_HAND_HOOK = 'chronicleCardHandChanged';

const REFETCH_DELAY_MS = 300;
const ERROR_MS = 5000;
/** The card's width at hand size in Chronicle's stylesheet, and how much bigger the fan draws it. */
const CARD_W = 92;
const SCALE = 1.15;
const PILE_GAP = 18;
const DRAG_PX = 4;

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.CardHand.${key}`, data)
  : game.i18n.localize(`CHRONICLE.CardHand.${key}`));
const td = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Decks.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Decks.${key}`));

/** @type {() => import('./api-client.mjs').ChronicleAPI|null} */
let getApi = () => null;
/** @type {HTMLElement|null} */
let wid = null;
/** @type {HTMLElement|null} */
let opened = null;
/**
 * What is drawn now.
 * @type {{director: boolean, fan: object[], piles: object[], decks: Object<string, {name: string, look: object|null, discard: boolean}>, heroes: object[]}|null}
 */
let view = null;
/** Copy ids in the fan at the last draw, to tell which cards are new. */
let seen = null;
/** The pile a card was just drawn from, so it travels in from there. */
let drawnFrom = null;
/** The deck chosen from a fan of several, drawn from as a plain pile. */
let chosenDeck = null;
/** The Director's asks to draw this client has already popped up, kept on this computer. */
const ASKS_SEEN_KEY = `${MODULE_ID}.deckAsksSeen`;
const ASKS_SEEN_MAX = 50;
let asksSeen = null;

function seenAsks() {
  if (asksSeen) return asksSeen;
  let list = [];
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(ASKS_SEEN_KEY) ?? '[]');
    if (Array.isArray(raw)) list = raw.filter((k) => typeof k === 'string').slice(-ASKS_SEEN_MAX);
  } catch { /* a broken list starts again */ }
  asksSeen = new Set(list);
  return asksSeen;
}

function markAskSeen(key) {
  const seen = seenAsks();
  seen.add(key);
  try {
    globalThis.localStorage?.setItem(ASKS_SEEN_KEY, JSON.stringify([...seen].slice(-ASKS_SEEN_MAX)));
  } catch { /* storage full or off: it pops up again next time, no harm */ }
}
let seq = 0;
let timer = null;
let busy = 0;
let pendingLoad = false;
let drag = null;
let errTimer = null;
let markup = null;

function savedPlace() {
  const p = getSetting('cardHandPlace');
  return p && typeof p === 'object' ? p : {};
}

function savePlace(patch) {
  setSetting('cardHandPlace', { ...savedPlace(), ...patch }).catch((err) => {
    console.debug('Chronicle: saving the card hand spot failed', err?.message);
  });
}

// ---- Chronicle's card, brought in once ----

/**
 * Chronicle's card markup, moves and stylesheet, loaded on first use. The
 * stylesheet names Chronicle's own font addresses; the faces the module
 * ships are declared after it so they win.
 */
export async function ensureCards() {
  if (markup) return markup;
  await loadVendoredStyles(['decks_card.css']);
  const shim = await loadVendored(['deck_card_markup.js', 'deck_cards.js']);
  if (!document.getElementById('cs-ch-fonts')) {
    const fonts = `modules/${MODULE_ID}/fonts`;
    const style = document.createElement('style');
    style.id = 'cs-ch-fonts';
    style.textContent = [
      `@font-face { font-family: 'DK Cinzel'; font-weight: 600; font-display: swap; src: url(${fonts}/Cinzel-600-latin.woff2) format('woff2'); }`,
      `@font-face { font-family: 'DK Oswald'; font-weight: 500 600; font-display: swap; src: url(${fonts}/Oswald-600-latin.woff2) format('woff2'); }`,
      `@font-face { font-family: 'DK Marcellus'; font-weight: 400; font-display: swap; src: url(${fonts}/Marcellus-400-latin.woff2) format('woff2'); }`,
      `@font-face { font-family: 'DK Kalam'; font-weight: 700; font-display: swap; src: url(${fonts}/Kalam-700-latin.woff2) format('woff2'); }`,
    ].join('\n');
    document.head.appendChild(style);
  }
  markup = shim.deckCardMarkup ?? globalThis.Chronicle?.deckCardMarkup ?? null;
  if (!markup || !globalThis.DeckCards) throw new Error('the card scripts did not load');
  return markup;
}

// ---- Reading ----

/** The player's view through the GM, or null when there is nothing to show. */
async function readPlayer() {
  const got = await askDecks({ op: 'hand' });
  if (!got.ok || !got.hand) return null;
  const h = got.hand;
  const decks = {};
  for (const [id, d] of Object.entries(h.decks)) decks[id] = { name: d.name, look: d.look, discard: d.discard, canPeek: d.canPeek, showAll: d.showAll };
  return { director: false, fan: playerFan(h), piles: playerPiles(h), decks, heroes: [], asks: h.asks };
}

/** The Director's view from Chronicle, or null without a key or decks. */
async function readDirector() {
  const api = getApi();
  if (!api) return null;
  let body;
  try {
    body = await api.get('/decks/screen');
  } catch (err) {
    if (err?.status === 404) api.dropLastErrorLogEntry?.({ path: '/decks/screen', status: 404 });
    return null;
  }
  const s = cleanScreen(body);
  const decks = {};
  for (const d of s.decks) decks[d.id] = { name: d.name, look: d.look, discard: true };
  return { director: true, ...directorView(s), decks };
}

async function load() {
  if (!getSetting('cardHand')) { view = null; seen = null; render(); Hooks.callAll(DECK_ASKS_HOOK); return; }
  // A card mid-move is not pulled out from under it; the read waits for the move.
  if (busy) { pendingLoad = true; return; }
  const mine = ++seq;
  let next = null;
  try {
    await ensureCards();
    next = game.user.isGM ? await readDirector() : await readPlayer();
  } catch (err) {
    console.debug('Chronicle: the card hand could not read the decks', err?.message);
  }
  if (mine !== seq) return;
  // A move that started while this read was out is not redrawn under.
  if (busy) { pendingLoad = true; return; }
  view = next && (next.fan.length || next.piles.length) ? next : null;
  render();
  Hooks.callAll(DECK_ASKS_HOOK);
  const ask = view && !view.director ? freshAsk(view.asks, seenAsks(), view.piles) : null;
  if (ask) popAsk(ask);
}

function soon() {
  clearTimeout(timer);
  timer = setTimeout(load, REFETCH_DELAY_MS);
}

/** A move that never settles lets the hand go after this long. */
const HOLD_MAX_MS = 8000;

/** Run a move with reads held back until it ends. */
async function holding(fn) {
  busy++;
  let cap;
  try {
    return await Promise.race([fn(), new Promise((r) => { cap = setTimeout(r, HOLD_MAX_MS); })]);
  } finally {
    clearTimeout(cap);
    busy--;
    if (!busy && pendingLoad) { pendingLoad = false; soon(); }
  }
}

// ---- Drawing ----

const deckOf = (id) => view?.decks[id] ?? { name: '…', look: null, discard: false };

function cardMarkup(card, size) {
  const d = deckOf(card.deckId);
  const up = card.copy.faceUp && card.copy.face;
  return markup.card(card.look ?? d.look, up ? { up: true, face: card.copy.face } : { up: false }, { size, deckName: d.name });
}

function cardLabel(card) {
  const d = deckOf(card.deckId);
  if (!card.copy.face) return t('FaceDown', { deck: d.name });
  return card.who ? t('CardOf', { name: card.copy.face.name, who: card.who }) : card.copy.face.name;
}

function pileHtml(p) {
  const d = deckOf(p.deckId);
  const layers = Math.min(4, Math.max(1, p.pile ?? 1));
  const back = markup.card(d.look, { up: false }, { size: SIZES.fan, deckName: d.name });
  const label = view.director ? t('DeckWords', { deck: p.name })
    : p.askedFor ? t('AskedPile', { deck: p.name }) : t('DrawFrom', { deck: p.name });
  return `<div class="cs-ch-pile${p.askedFor ? ' is-asked' : ''}" role="button" tabindex="0" data-ch-pile="${esc(p.deckId)}" aria-label="${esc(label)}" title="${esc(label)}">`
    + Array.from({ length: layers }, (_, k) => `<span class="cs-ch-layer${k === layers - 1 ? ' is-top' : ''}" style="--k:${layers - 1 - k}" aria-hidden="true"><span class="cs-ch-scale">${back}</span></span>`).join('')
    + (p.pile !== null ? `<span class="cs-ch-count" aria-hidden="true">${p.pile}</span>` : '')
    + `<span class="cs-ch-name" aria-hidden="true">${esc(p.name)}</span></div>`;
}

/** Several decks fanned as their backs, to choose one to draw from. */
function deckFanHtml(piles) {
  const spots = fanSpots(piles.length);
  return `<div class="cs-ch-decks" role="group" aria-label="${esc(t('ChooseDeck'))}" style="--cs-ch-decks:${fanWidth(piles.length, Math.round(CARD_W * SCALE))}px">`
    + piles.map((p, i) => {
      const d = deckOf(p.deckId);
      const label = t('ChooseThis', { deck: p.name });
      return `<div class="cs-ch-slot cs-ch-deck" role="button" tabindex="0" data-ch-choose="${esc(p.deckId)}"`
        + ` style="--x:${spots[i].x}px;--y:${spots[i].y}px;--r:${spots[i].r}deg;z-index:${i + 1}" aria-label="${esc(label)}" title="${esc(label)}">`
        + `<span class="cs-ch-scale" aria-hidden="true">${markup.card(d.look, { up: false }, { size: SIZES.fan, deckName: d.name })}</span>`
        + `<span class="cs-ch-name" aria-hidden="true">${esc(p.name)}</span></div>`;
    }).join('')
    + `<span class="cs-ch-hint" aria-hidden="true">${esc(t('ChooseDeck'))}</span></div>`;
}

function decksHtml() {
  const lay = deckLayout(view.piles, chosenDeck);
  if (lay.mode === 'none') return '';
  if (lay.mode === 'fan') return deckFanHtml(lay.piles);
  const back = lay.others
    ? `<button type="button" class="cs-ch-others" data-ch="others">${esc(t('OtherDecks'))}</button>` : '';
  return `<div class="cs-ch-piles">${pileHtml(lay.pile)}${back}</div>`;
}

function fanHtml(fan) {
  const spots = fanSpots(fan.length);
  return fan.map((c, i) => `<div class="cs-ch-slot" role="button" tabindex="0" data-ch-card="${esc(c.copy.id)}"`
    + ` style="--x:${spots[i].x}px;--y:${spots[i].y}px;--r:${spots[i].r}deg;z-index:${i + 1}" aria-label="${esc(cardLabel(c))}">`
    + `<span class="cs-ch-scale" aria-hidden="true">${cardMarkup(c, SIZES.fan)}</span></div>`).join('');
}

function miniHtml() {
  const first = view.fan[0] ?? null;
  const d = deckOf(first?.deckId ?? view.piles[0]?.deckId);
  const n = view.fan.length;
  const back = markup.card(d.look, { up: false }, { size: SIZES.fan, deckName: d.name });
  return `<div class="cs-ch-pile is-hand" role="button" tabindex="0" data-ch="grow" aria-label="${esc(t('Grow', { n }))}" title="${esc(t('Grow', { n }))}">`
    + [2, 1, 0].map((k) => `<span class="cs-ch-layer" style="--k:${k}" aria-hidden="true"><span class="cs-ch-scale">${back}</span></span>`).join('')
    + `<span class="cs-ch-count" aria-hidden="true">${n}</span></div>`;
}

function rail(place) {
  return railHtml({
    label: t('Label'), locked: !!place.locked, lock: 'cs-ch-lock',
    shrink: place.mini ? '' : 'cs-ch-shrink', shrinkLabel: t('Fold'), away: 'cs-ch-away',
  });
}

/** Draw (or remove) the hand from the view held now. */
function render() {
  if (!view || !markup) {
    closeOpen();
    wid?.remove(); wid = null;
    return;
  }
  if (!wid) {
    wid = document.createElement('div');
    wid.id = 'chronicle-card-hand';
    wid.className = 'dark';
    wid.setAttribute('role', 'group');
    wid.setAttribute('aria-label', t('Label'));
    document.body.appendChild(wid);
    wid.addEventListener('click', onClick);
    wid.addEventListener('keydown', onKey);
    wid.addEventListener('pointerdown', onDragStart);
  }
  const place = savedPlace();
  wid.classList.toggle('is-mini', !!place.mini);
  wid.classList.toggle('is-locked', !!place.locked);
  const focused = railFocus(wid);
  const cardW = Math.round(CARD_W * SCALE);
  // The fan is only as wide as the cards in it, so the rail stays beside the
  // cards; an empty fan takes no room at all.
  wid.style.setProperty('--cs-ch-fan', `${fanWidth(view.fan.length, cardW)}px`);
  wid.style.setProperty('--cs-ch-card', `${cardW}px`);
  const lay = deckLayout(view.piles, chosenDeck);
  const depth = Math.max(fanDepth(view.fan.length, cardW), lay.mode === 'fan' ? fanDepth(lay.piles.length, cardW) : 0);
  wid.style.setProperty('--cs-ch-depth', `${depth}px`);
  wid.innerHTML = place.mini
    ? `${miniHtml()}${rail(place)}`
    : `${decksHtml()}${view.fan.length ? `<div class="cs-ch-fan">${fanHtml(view.fan)}</div>` : ''}${rail(place)}`;
  wid.style.setProperty('--cs-ch-gap', `${PILE_GAP}px`);
  applyPlace();
  armRail(wid);
  restoreRailFocus(wid, focused);
  const ids = new Set(view.fan.map((c) => c.copy.id));
  const came = place.mini ? [] : arrivals(seen, view.fan);
  seen = ids;
  if (came.length) travelIn(came);
  if (opened && !ids.has(opened.dataset.chOpen ?? '') && opened.dataset.chOpen) closeOpen();
}

function applyPlace() {
  if (!wid) return;
  const p = savedPlace();
  const box = wid.getBoundingClientRect();
  const vp = { width: window.innerWidth, height: window.innerHeight };
  const hotbarTop = document.getElementById('hotbar')?.getBoundingClientRect().top;
  const at = clampPlace(Number.isFinite(p.x) && Number.isFinite(p.y) ? p : handSpot(box, vp, hotbarTop), box, vp);
  wid.style.left = `${at.x}px`;
  wid.style.top = `${at.y}px`;
}

/**
 * New cards travel in from the pile they were drawn from, with Chronicle's
 * draw move; the move follows the person's motion setting.
 */
function travelIn(ids) {
  const from = drawnFrom && wid?.querySelector(`[data-ch-pile="${CSS.escape(drawnFrom)}"]`);
  drawnFrom = null;
  const fromBox = from?.getBoundingClientRect();
  for (const id of ids) {
    const slot = wid.querySelector(`[data-ch-card="${CSS.escape(id)}"]`);
    const card = slot?.querySelector('[data-dk-card]');
    if (!card) continue;
    if (!fromBox || currentMotion() !== 'full') {
      holding(() => globalThis.DeckCards.move(card, 'draw', {})).catch(() => {});
      continue;
    }
    // The card starts on the pile (a translate under its own transform) and
    // the move carries it the rest of the way to its spot in the fan.
    const to = card.getBoundingClientRect();
    const dx = Math.round((to.left - fromBox.left) / SCALE);
    const dy = Math.round((to.top - fromBox.top) / SCALE);
    card.style.translate = `${-dx}px ${-dy}px`;
    holding(() => globalThis.DeckCards.move(card, 'draw', { dx, dy, done: (el) => { el.style.translate = ''; } })).catch(() => {});
  }
}

// ---- The opened card ----

/**
 * Open a card big over the table, or (with no card) just a row of words,
 * with quiet words under it. A click outside or Escape closes it.
 * @param {{card?: object, label?: string, words: {text: string, run: () => void}[]}} o
 */
function showOpen({ card = null, art = '', label = '', words }) {
  closeOpen();
  const back = document.activeElement;
  opened = document.createElement('div');
  opened.id = 'chronicle-card-open';
  opened.className = 'dark';
  if (card) opened.dataset.chOpen = card.copy.id;
  opened.setAttribute('role', 'dialog');
  opened.setAttribute('aria-label', card ? cardLabel(card) : label);
  const quiet = words.map((w, i) => `${i ? '<span class="cs-ch-sep" aria-hidden="true">·</span>' : ''}`
    + `<button type="button" data-ch-word="${i}">${esc(w.text)}</button>`).join('');
  opened.innerHTML = `<div class="cs-ch-held">${card ? cardMarkup(card, SIZES.open) : art}`
    + `<div class="cs-ch-quiet">${label ? `<span class="cs-ch-lbl">${esc(label)}</span>` : ''}${quiet}</div></div>`;
  document.body.appendChild(opened);
  const el = opened;
  el.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-ch-word]');
    if (b) {
      const w = words[Number(b.dataset.chWord)];
      closeOpen();
      w?.run();
      return;
    }
    if (!ev.target.closest('.cs-ch-held')) closeOpen();
  });
  el.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); closeOpen(); } });
  el.__back = back;
  if (currentMotion() === 'off') el.classList.add('is-on');
  else requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('is-on')));
  el.querySelector('[data-ch-word]')?.focus({ preventScroll: true });
}

function closeOpen() {
  if (!opened) return;
  const el = opened;
  opened = null;
  const back = el.__back;
  el.remove();
  if (back?.isConnected) back.focus({ preventScroll: true });
}

// ---- Moves ----

function sayError(text) {
  if (!wid) return;
  wid.querySelector('.cs-ch-err')?.remove();
  const p = document.createElement('p');
  p.className = 'cs-ch-err';
  p.setAttribute('role', 'alert');
  p.textContent = text;
  wid.appendChild(p);
  clearTimeout(errTimer);
  errTimer = setTimeout(() => p.remove(), ERROR_MS);
}

/** A player's ask through the GM, or the Director's own call. Resolves to whether it went through. */
async function ask(playerAsk, directorCall) {
  if (!view?.director) {
    const got = await askDecks(playerAsk);
    if (got.ok) return true;
    sayError(got.error?.message || td(got.error?.code === 'refused' ? 'Refused' : 'MoveFailed'));
    return false;
  }
  const api = getApi();
  if (!api) return false;
  try {
    await api.post(directorCall.path, directorCall.body);
    return true;
  } catch (err) {
    sayError(deckErrorFrom(err).message || td('MoveFailed'));
    return false;
  }
}

function slotCard(id) {
  return wid?.querySelector(`[data-ch-card="${CSS.escape(id)}"] [data-dk-card]`) ?? null;
}

/**
 * A card that leaves the hand: back to its pile when the pile lies on the
 * table, else up off the hand. The read after it redraws the fan.
 */
async function leave(card, toPile) {
  const el = slotCard(card.copy.id);
  if (!el) return;
  const pile = toPile ? wid.querySelector(`[data-ch-pile="${CSS.escape(card.deckId)}"]`) : null;
  const a = el.getBoundingClientRect();
  const b = pile?.getBoundingClientRect();
  const dx = b ? Math.round((b.left - a.left) / SCALE) : 0;
  const dy = b ? Math.round((b.top - a.top) / SCALE) : -140;
  // The card stays gone until the read after the move redraws the fan.
  await globalThis.DeckCards.move(el, 'play', { dx, dy, done: (e) => { e.style.visibility = 'hidden'; } });
}

async function playerMove(card, verb) {
  await holding(async () => {
    const ok = await ask({ op: 'move', verb, deckId: card.deckId, copyId: card.copy.id });
    if (!ok) return;
    // An ask-first card stays in the hand, waiting for the Director.
    if ((verb === 'play' && !card.copy.askFirst) || verb === 'discard') await leave(card, verb === 'discard');
  });
  load();
}

async function directorMove(card, w) {
  const path = `/decks/${card.deckId}/copies/${card.copy.id}`;
  const call = w.verb === 'deal-hero' ? { path: `${path}/deal`, body: { to: 'hand', heroId: w.heroId } }
    : w.verb === 'deal-table' ? { path: `${path}/deal`, body: { to: 'table' } }
      : { path: `${path}/put-back`, body: {} };
  await holding(async () => {
    const ok = await ask(null, call);
    if (ok) await leave(card, w.verb === 'put-back');
  });
  load();
}

/** Turn a face-down card over where it lies, with its deck's own turn. */
function turnOver(card) {
  const el = slotCard(card.copy.id);
  if (!el) return;
  const d = deckOf(card.deckId);
  const loadFace = async () => {
    const ok = await ask({ op: 'move', verb: 'turn', deckId: card.deckId, copyId: card.copy.id });
    if (!ok) throw new Error('refused');
    const got = await askDecks({ op: 'hand' });
    const now = got.ok ? playerFan(got.hand).find((c) => c.copy.id === card.copy.id) : null;
    if (!now?.copy.face) throw new Error('no face');
    return markup.face(d.look, { face: now.copy.face }, { size: SIZES.fan });
  };
  holding(() => globalThis.DeckCards.turnOver(el, loadFace)).then(() => load());
}

/**
 * Look at a face-down card without turning it over. The face is drawn in the
 * opened card only and kept nowhere, so the next look asks again.
 */
async function peek(card) {
  const got = await holding(() => askDecks({ op: 'move', verb: 'peek', deckId: card.deckId, copyId: card.copy.id }));
  if (!got?.ok || !got.face) {
    sayError(got?.error?.message || td(got?.error?.code === 'refused' ? 'Refused' : 'MoveFailed'));
    load();
    return;
  }
  if (!view?.fan.some((c) => c.copy.id === card.copy.id)) return;
  showOpen({ card: { ...card, look: got.look, copy: { ...card.copy, faceUp: true, face: got.face } }, label: t('OnlyYouSaw'), words: [
    { text: td('TurnOver'), run: () => turnOver(card) },
    { text: t('LeaveDown'), run: () => {} },
  ] });
}

function openCard(card) {
  const d = deckOf(card.deckId);
  if (!card.copy.faceUp) {
    if (view.director || !card.acts) return;
    if (!d.canPeek) { turnOver(card); return; }
    const art = markup.card(d.look, { up: false }, { size: SIZES.open, deckName: d.name });
    showOpen({ art, label: t('FaceDownCard', { deck: d.name }), words: [
      { text: td('TurnOver'), run: () => turnOver(card) },
      { text: t('Peek'), run: () => peek(card) },
      { text: t('BackToHand'), run: () => {} },
    ] });
    return;
  }
  const list = openWords(card, { director: view.director, discard: d.discard, showAll: d.showAll, heroes: view.heroes });
  const words = list.map((w) => ({
    text: w.verb === 'deal-hero' ? w.name : td(w.key),
    run: () => (view?.director ? directorMove(card, w) : playerMove(card, w.verb)),
  }));
  const deal = list.some((w) => w.verb === 'deal-hero');
  words.push({ text: t('BackToHand'), run: () => {} });
  showOpen({ card, label: deal ? t('DealTo') : '', words });
}

/** @param {{pick: number, askKey: string}} [offer] - the card picked from an ask that offers a few */
async function drawFrom(pile, heroId, offer = {}) {
  drawnFrom = pile.deckId;
  const ok = await holding(() => ask(
    { op: 'draw', deckId: pile.deckId, heroId, ...offer },
    { path: `/decks/${pile.deckId}/draw`, body: { count: 1 } },
  ));
  if (!ok) drawnFrom = null;
  load();
}

/** The Director's ask to a hero's player, or taking an open ask back. */
async function directorAsk(pile, w) {
  const api = getApi();
  if (!api) return;
  try {
    if (w.verb === 'ask') await api.post(`/decks/${pile.deckId}/ask`, { heroId: w.heroId });
    else await api.delete(`/decks/${pile.deckId}/ask/${w.userId}`);
  } catch (err) {
    sayError(deckErrorFrom(err).message || td('MoveFailed'));
  }
  load();
}

function directorPile(pile) {
  const words = pileWords(pile).map((w) => ({
    text: w.verb === 'draw' ? t('DrawToLook')
      : w.verb === 'ask' ? t('AskToDraw', { hero: w.hero, player: w.player || w.hero }) : t('TakeBackAsk', { player: w.player }),
    run: () => (w.verb === 'draw' ? drawFrom(pile, '') : directorAsk(pile, w)),
  }));
  // With no one to ask, a pile draws at once.
  if (words.length === 1) { drawFrom(pile, ''); return; }
  showOpen({ label: pile.name, words });
}

/**
 * The Director asked this player to draw: the hand opens on that deck and
 * the deck comes up big, ready to draw; the card travels in from the pile.
 */
function popAsk(ask) {
  markAskSeen(ask.key);
  const pile = view.piles.find((p) => p.deckId === ask.deckId);
  if (!pile) return;
  chosenDeck = ask.deckId;
  if (savedPlace().mini) savePlace({ mini: false });
  else render();
  if (ask.cards.length) { popOffer(ask, pile); return; }
  const d = deckOf(ask.deckId);
  const hero = pile.heroes.find((x) => x.id === ask.heroId)?.name ?? '';
  showOpen({
    art: markup.card(d.look, { up: false }, { size: SIZES.open, deckName: d.name }),
    label: t('AskedTitle', { deck: ask.deckName || pile.name }),
    words: [
      { text: hero ? t('DrawForHero', { hero }) : td('Draw'), run: () => drawFrom(pile, ask.heroId) },
      { text: t('Later'), run: () => {} },
    ],
  });
}

/**
 * The Director lets this player pick one of a few cards: they stand face up
 * side by side, a press reads one, and the button keeps it.
 */
function popOffer(ask, pile) {
  const d = deckOf(ask.deckId);
  const hero = pile.heroes.find((x) => x.id === ask.heroId)?.name ?? '';
  let picked = null;
  showOpen({
    art: `<div class="cs-ch-offer" role="radiogroup" aria-label="${esc(t('PickOne'))}">${ask.cards.map((c) => `<button type="button" role="radio" aria-checked="false" data-ch-offer="${c.place}" ${c.face ? '' : 'disabled'}`
      + ` aria-label="${esc(c.face?.name ?? t('OfferGone'))}">${markup.card(d.look, c.face ? { up: true, face: c.face } : { up: false }, { size: SIZES.fan, deckName: d.name })}</button>`).join('')}</div>`
      + `<p class="cs-ch-read" role="status">${esc(t('PressToRead'))}</p>`,
    label: hero ? t('PickTitleFor', { deck: ask.deckName || pile.name, hero }) : t('PickTitle', { deck: ask.deckName || pile.name }),
    words: [
      { text: t('TakeThis'), run: () => { if (picked) drawFrom(pile, ask.heroId, { pick: picked.place, askKey: ask.key }); } },
      { text: t('Later'), run: () => {} },
    ],
  });
  const el = opened;
  const take = el.querySelector('[data-ch-word="0"]');
  take.disabled = true;
  const radios = [...el.querySelectorAll('[data-ch-offer]')];
  const choose = (b) => {
    picked = ask.cards.find((c) => c.place === Number(b.dataset.chOffer));
    for (const r of radios) r.setAttribute('aria-checked', String(r === b));
    const read = el.querySelector('.cs-ch-read');
    read.innerHTML = `<b>${esc(picked.face.name)}</b>${picked.face.words ? `<br>${esc(picked.face.words)}` : ''}`;
    take.disabled = false;
  };
  for (const r of radios) r.addEventListener('click', () => choose(r));
  radios.find((r) => !r.disabled)?.focus({ preventScroll: true });
}

/** The Director's asks this player has not drawn for yet, each with its deck. */
export function openDeckAsks() {
  if (!view || view.director) return [];
  return (view.asks ?? []).map((ask) => ({ ask, pile: view.piles.find((p) => p.deckId === ask.deckId) }))
    .filter((a) => a.pile)
    .map(({ ask, pile }) => ({ key: ask.key, deck: ask.deckName || pile.name, hero: pile.heroes.find((x) => x.id === ask.heroId)?.name ?? '' }));
}

/** Draw for one of those asks; the card travels into the hand as from a pile. */
export function drawForAsk(key) {
  const ask = view?.asks?.find((a) => a.key === key);
  const pile = ask && view.piles.find((p) => p.deckId === ask.deckId);
  if (pile && !busy) { if (ask.cards.length) popOffer(ask, pile); else drawFrom(pile, ask.heroId); }
}

/** Chronicle's card back for one of those asks, as markup; empty before the cards have loaded. */
export function askCardBack(key) {
  const ask = view?.asks?.find((a) => a.key === key);
  if (!ask || !markup) return '';
  const d = deckOf(ask.deckId);
  return markup.card(d.look, { up: false }, { size: SIZES.fan, deckName: d.name });
}

function choosePile(pile) {
  if (view.director) { directorPile(pile); return; }
  if (pile.askedFor) { drawFrom(pile, pile.askedFor); return; }
  if (pile.heroes.length < 2) { drawFrom(pile, pile.heroes[0]?.id); return; }
  showOpen({
    label: t('DrawFor', { deck: pile.name }),
    words: pile.heroes.map((h) => ({ text: h.name, run: () => drawFrom(pile, h.id) })),
  });
}

// ---- Clicks, keys and dragging ----

function activate(target) {
  if (target.closest('.cs-ch-lock')) { savePlace({ locked: !savedPlace().locked }); return; }
  if (target.closest('.cs-ch-shrink')) { closeOpen(); savePlace({ mini: true }); return; }
  if (target.closest('.cs-ch-away')) { closeOpen(); putAwayWidget('cards'); return; }
  if (target.closest('[data-ch="grow"]')) { savePlace({ mini: false }); return; }
  if (target.closest('[data-ch="others"]')) { chosenDeck = null; render(); return; }
  const chooseEl = target.closest('[data-ch-choose]');
  if (chooseEl) {
    chosenDeck = chooseEl.dataset.chChoose;
    render();
    wid?.querySelector(`[data-ch-pile="${CSS.escape(chosenDeck)}"]`)?.focus({ preventScroll: true });
    return;
  }
  const pileEl = target.closest('[data-ch-pile]');
  if (pileEl) {
    const pile = view?.piles.find((p) => p.deckId === pileEl.dataset.chPile);
    if (pile) choosePile(pile);
    return;
  }
  const slot = target.closest('[data-ch-card]');
  const card = slot && view?.fan.find((c) => c.copy.id === slot.dataset.chCard);
  if (card) openCard(card);
}

function onClick(ev) {
  if (busy && !ev.target.closest('.cs-rail')) return;
  activate(ev.target);
}

function onKey(ev) {
  if (ev.key !== 'Enter' && ev.key !== ' ') return;
  if (!ev.target.matches('[data-ch-card], [data-ch-pile], [data-ch-choose], [data-ch="grow"]')) return;
  ev.preventDefault();
  if (!busy) activate(ev.target);
}

function onDragStart(ev) {
  if (ev.button !== 0 || savedPlace().locked || ev.target.closest('.cs-rail')) return;
  const box = wid.getBoundingClientRect();
  drag = { dx: ev.clientX - box.left, dy: ev.clientY - box.top, x0: ev.clientX, y0: ev.clientY, moved: false, id: ev.pointerId };
  wid.addEventListener('pointermove', onDragMove);
  wid.addEventListener('pointerup', onDragEnd);
  wid.addEventListener('pointercancel', onDragEnd);
}

function onDragMove(ev) {
  if (!drag) return;
  // A few pixels of wobble is still a click on a card.
  if (!drag.moved) {
    if (Math.abs(ev.clientX - drag.x0) + Math.abs(ev.clientY - drag.y0) < DRAG_PX) return;
    drag.moved = true;
    wid.setPointerCapture(drag.id);
    wid.classList.add('is-dragging');
  }
  const at = clampPlace({ x: ev.clientX - drag.dx, y: ev.clientY - drag.dy }, wid.getBoundingClientRect(),
    { width: window.innerWidth, height: window.innerHeight });
  wid.style.left = `${at.x}px`;
  wid.style.top = `${at.y}px`;
}

function onDragEnd(ev) {
  wid?.removeEventListener('pointermove', onDragMove);
  wid?.removeEventListener('pointerup', onDragEnd);
  wid?.removeEventListener('pointercancel', onDragEnd);
  wid?.classList.remove('is-dragging');
  if (drag?.moved && wid) {
    savePlace({ x: wid.offsetLeft, y: wid.offsetTop });
    // The click that ends a drag must not also open a card; the swallow
    // lapses on its own so it can never eat a later, real click.
    if (ev?.type === 'pointerup') {
      const swallow = (e) => e.stopPropagation();
      wid.addEventListener('click', swallow, { once: true, capture: true });
      const w = wid;
      setTimeout(() => w.removeEventListener('click', swallow, { capture: true }), 0);
    }
  }
  drag = null;
}

/**
 * Mount the hand. Every user calls this at ready; it draws nothing until
 * there is a card or a pile to show.
 * @param {() => import('./api-client.mjs').ChronicleAPI|null} apiGetter
 */
export function registerCardHand(apiGetter) {
  getApi = apiGetter;
  // The spot and fold are this client's own: redraw from what is held. Only
  // switching the hand on (or off) reads Chronicle.
  Hooks.on(CARD_HAND_HOOK, () => {
    if (busy) pendingLoad = true;
    else if (getSetting('cardHand') && view) render();
    else load();
  });
  Hooks.on(DECKS_CHANGED_HOOK, () => { if (getSetting('cardHand')) soon(); });
  // A GM coming changes what a player can read; the GM's key is not ready at ready.
  Hooks.on('userConnected', (user) => { if (user?.isGM && getSetting('cardHand')) soon(); });
  window.addEventListener('resize', () => { if (wid) applyPlace(); });
  // Escape closes an opened card before Foundry's own Escape sees it.
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || !opened) return;
    ev.preventDefault(); ev.stopPropagation();
    closeOpen();
  }, { capture: true });
  load();
}
