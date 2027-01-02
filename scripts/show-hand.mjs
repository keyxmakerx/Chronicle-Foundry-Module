/**
 * Show your hand: the Director marks the squares a creature is about to
 * strike, from its token's menu, and the table sees them until the blow
 * lands, the Director calls it off or that creature's turn ends. Nothing in
 * the rules changes and nothing is saved.
 *
 * It only ever happens when the Director presses the button. The marks are
 * sent to players only for a creature that isn't hidden, never in a practice
 * fight, and each player's screen draws them only while it can see the
 * creature. Only a GM's message is believed.
 */

import { FLAG_SCOPE } from './constants.mjs';
import { escapeHtml as esc } from './_escape-html.mjs';
import { inPracticeFight } from './_fight-practice.mjs';
import { HAND_MSG, MAX_MARKS, facing, marksAfter, readHand, toggleSquare } from './_show-hand.mjs';
import { mark, unmark } from './ground-fx.mjs';
import { queueShown } from './spell-fx.mjs';
import { SOCKET_CHANNEL } from './stash-sync.mjs';
import { log } from './logger.mjs';

const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.ShowHand.${key}`, data) : game.i18n.localize(`CHRONICLE.ShowHand.${key}`));
const MARKS = 'hand.', DRAFT = 'hand-draft';

/** What is marked on this screen, by token id; on the Director's, also whether its turn has begun. */
const hands = new Map();
/** The marking under way: {token, squares, bar, painting}. */
let draft = null;
let bar = null;

const grid = () => canvas.grid?.size || 100;
const middle = (token) => ({ x: token.center.x / grid(), y: token.center.y / grid() });
const sceneToken = (id) => canvas.scene?.tokens?.get(id)?.object ?? null;

/** Who may be told about this creature's marks. */
function audience(tokenDoc) {
  if (tokenDoc.hidden || inPracticeFight(tokenDoc.actor, game.combats ?? [], FLAG_SCOPE)) return [];
  return game.users.filter((u) => u.active && !u.isGM).map((u) => u.id);
}

function send(op, tokenDoc, extra = {}, to = null) {
  const recipients = to ?? [...audience(tokenDoc), ...game.users.filter((u) => u.active && u.isGM && u !== game.user).map((u) => u.id)];
  if (recipients.length) game.socket.emit(SOCKET_CHANNEL, { type: HAND_MSG, op, sceneId: tokenDoc.parent.id, tokenId: tokenDoc.id, ...extra }, { recipients });
}

// ---- On every screen -----------------------------------------------------------------

function show(sceneId, tokenId, squares) {
  hands.set(tokenId, { sceneId, squares, acted: acting(tokenId) });
  const token = sceneId === canvas.scene?.id ? sceneToken(tokenId) : null;
  if (token) mark(MARKS + tokenId, { squares, turn: facing(middle(token), squares), elevation: token.document.elevation ?? 0, seen: () => !!token && !token.destroyed && token.visible && !token.document.isSecret });
}

function off(tokenId) {
  hands.delete(tokenId);
  unmark(MARKS + tokenId);
}

function land(tokenId) {
  const hand = hands.get(tokenId), token = sceneToken(tokenId);
  off(tokenId);
  if (!hand || !token) return;
  const g = grid(), on = (tk) => hand.squares.some((q) => q.x * g > tk.document.x && q.x * g < tk.document.x + tk.w && q.y * g > tk.document.y && q.y * g < tk.document.y + tk.h);
  const targets = canvas.tokens.placeables.filter((tk) => tk !== token && tk.actor && tk.visible && !tk.document.isSecret && tk.document.disposition !== token.document.disposition && on(tk));
  queueShown({ move: 'land', caster: token, targets, cells: hand.squares });
}

function onSocket(data, senderId) {
  const msg = readHand(data), sender = game.users.get(senderId);
  if (!msg || !sender) return;
  if (msg.op === 'ask') {
    if (game.users.activeGM !== game.user) return;
    for (const [id, hand] of hands) {
      const doc = hand.sceneId === msg.sceneId ? game.scenes.get(hand.sceneId)?.tokens.get(id) : null;
      if (doc && (sender.isGM || audience(doc).includes(senderId))) send('show', doc, { squares: hand.squares }, [senderId]);
    }
    return;
  }
  if (!sender.isGM) return;
  if (msg.op === 'show') show(msg.sceneId, msg.tokenId, msg.squares);
  else if (msg.sceneId === canvas.scene?.id && msg.op === 'land') land(msg.tokenId);
  else off(msg.tokenId);
}

// ---- The Director's ------------------------------------------------------------------

function acting(tokenId) {
  for (const combat of game.combats ?? []) {
    const c = combat.started ? combat.combatant : null;
    if (c && (c.tokenId === tokenId || (c.group && c.group === combat.combatants.find((x) => x.tokenId === tokenId)?.group))) return true;
  }
  return false;
}

function callOff(tokenDoc) {
  send('off', tokenDoc);
  off(tokenDoc.id);
  closeBar();
}

function closeBar() {
  bar?.remove();
  bar = null;
}

function openBar(name, hint, buttons) {
  closeBar();
  bar = document.createElement('div');
  bar.id = 'chronicle-hand-bar';
  bar.className = 'cs-askbar';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', t('Title'));
  bar.innerHTML = `<div class="cs-aimtext"><b>${esc(name)}</b><span aria-live="polite">${esc(hint)}</span></div><span class="cs-aimacts"></span>`;
  for (const [key, main, run] of buttons) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = main ? 'cs-fbtn go' : 'cs-fquiet';
    b.textContent = t(key);
    b.addEventListener('click', run);
    bar.lastElementChild.append(b);
  }
  document.body.append(bar);
}

function start(token) {
  stop();
  draft = { token, squares: hands.get(token.id)?.squares ?? [], painting: null };
  openBar(token.document.name, t('Hint'), [['Show', true, finish], ['Cancel', false, stop]]);
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('pointermove', onMove, true);
  document.addEventListener('pointerup', onUp, true);
  document.addEventListener('keydown', onKey, true);
  paint();
}

function stop() {
  if (!draft) return;
  draft = null;
  unmark(DRAFT);
  closeBar();
  document.removeEventListener('pointerdown', onDown, true);
  document.removeEventListener('pointermove', onMove, true);
  document.removeEventListener('pointerup', onUp, true);
  document.removeEventListener('keydown', onKey, true);
}

function paint() {
  const { token, squares } = draft;
  if (squares.length) mark(DRAFT, { squares, turn: facing(middle(token), squares), elevation: token.document.elevation ?? 0, seen: () => true });
  else unmark(DRAFT);
  const go = bar?.querySelector('.go');
  if (go) go.disabled = !squares.length;
  const hint = bar?.querySelector('span[aria-live]');
  if (hint) hint.textContent = squares.length >= MAX_MARKS ? t('Full', { n: MAX_MARKS }) : t('Hint');
}

function squareAt(ev) {
  const p = canvas.canvasCoordinatesFromClient?.({ x: ev.clientX, y: ev.clientY });
  return p ? { x: Math.floor(p.x / grid()) + 0.5, y: Math.floor(p.y / grid()) + 0.5 } : null;
}

function onDown(ev) {
  if (!draft || ev.button !== 0 || ev.target !== canvas.app?.view) return;
  const q = squareAt(ev);
  if (!q) return;
  ev.stopImmediatePropagation(); ev.preventDefault();
  // The first square says whether this drag marks or clears.
  draft.painting = { on: !draft.squares.some((s) => s.x === q.x && s.y === q.y) };
  draft.squares = toggleSquare(draft.squares, q, draft.painting.on);
  paint();
}

function onMove(ev) {
  if (!draft?.painting) return;
  ev.stopImmediatePropagation();
  const q = squareAt(ev);
  if (!q || draft.squares.some((s) => s.x === q.x && s.y === q.y) === draft.painting.on) return;
  draft.squares = toggleSquare(draft.squares, q, draft.painting.on);
  paint();
}

function onUp() { if (draft) draft.painting = null; }

function onKey(ev) {
  if (ev.key !== 'Escape' || !draft) return;
  const el = document.activeElement;
  if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
  ev.stopImmediatePropagation();
  stop();
}

function finish() {
  if (!draft?.squares.length) return;
  const { token, squares } = draft;
  stop();
  if (token.destroyed) return;
  show(token.document.parent.id, token.id, squares);
  send('show', token.document, { squares });
  // Said plainly, so a Director doesn't wait on players who were never shown anything.
  if (!audience(token.document).length && game.users.some((u) => u.active && !u.isGM)) ui.notifications?.info(t('OnlyYou'));
  waitBar(token);
}

/** The marks are out: land them or take them back. */
function waitBar(token) {
  openBar(token.document.name, t('Out'), [
    ['Land', true, () => { const doc = token.document; closeBar(); send('land', doc); land(doc.id); }],
    ['CallOff', false, () => callOff(token.document)],
  ]);
}

function onRenderHud(hud, html) {
  if (!game.user.isGM || !canvas.grid?.isSquare) return;
  const root = html instanceof HTMLElement ? html : html?.[0], col = root?.querySelector('.col.right'), token = hud?.object;
  if (!col || !token?.actor || token.actor.type === 'hero') return;
  col.querySelectorAll('.chronicle-hand-hud').forEach((el) => el.remove());
  const tag = col.querySelector('.control-icon')?.tagName === 'BUTTON' ? 'button' : 'div', el = document.createElement(tag);
  if (tag === 'button') el.type = 'button';
  el.className = `control-icon chronicle-hand-hud${hands.has(token.id) ? ' active' : ''}`;
  el.dataset.tooltip = t('Title');
  el.setAttribute('aria-label', t('Title'));
  el.innerHTML = '<i class="fa-solid fa-burst"></i>';
  el.addEventListener('click', (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    hud.close?.();
    if (hands.has(token.id)) { stop(); waitBar(token); } else start(token);
  });
  col.appendChild(el);
}

/** When a creature's turn ends, its marks go; the active GM's screen says so for everyone. */
function onTurn() {
  if (game.users.activeGM !== game.user) return;
  for (const [id, hand] of [...hands]) {
    const next = marksAfter(hand.acted, acting(id));
    hand.acted = next.acted;
    const doc = game.scenes.get(hand.sceneId)?.tokens.get(id);
    if (!next.over || !doc) { if (!doc) off(id); continue; }
    callOff(doc);
  }
}

/** Wire it; call once at ready. */
export function registerShowHand() {
  if (game.system?.id !== 'draw-steel') return;
  const safely = (fn) => (...args) => { try { fn(...args); } catch (err) { log.warn('Show your hand', err); } };
  game.socket.on(SOCKET_CHANNEL, safely(onSocket));
  Hooks.on('renderTokenHUD', safely(onRenderHud));
  Hooks.on('updateCombat', safely((_combat, change) => { if ('turn' in (change ?? {}) || 'round' in (change ?? {})) onTurn(); }));
  Hooks.on('deleteCombat', safely((combat) => {
    if (game.users.activeGM !== game.user) return;
    for (const [id] of [...hands]) { const c = combat.combatants.find((x) => x.tokenId === id); if (c?.token) callOff(c.token); }
  }));
  Hooks.on('deleteToken', safely((doc) => { if (hands.has(doc.id)) off(doc.id); if (draft?.token.id === doc.id) stop(); }));
  // A creature the Director hides takes its marks with it.
  Hooks.on('updateToken', safely((doc, change) => { if (change?.hidden && hands.has(doc.id) && game.users.activeGM === game.user) { const squares = hands.get(doc.id).squares; game.socket.emit(SOCKET_CHANNEL, { type: HAND_MSG, op: 'off', sceneId: doc.parent.id, tokenId: doc.id, squares: [] }); } }));
  const arrive = safely(() => {
    for (const [id, hand] of hands) if (hand.sceneId === canvas.scene?.id) show(hand.sceneId, id, hand.squares);
    const gm = game.users.activeGM;
    if (gm && gm !== game.user && canvas.scene) game.socket.emit(SOCKET_CHANNEL, { type: HAND_MSG, op: 'ask', sceneId: canvas.scene.id }, { recipients: [gm.id] });
  });
  Hooks.on('canvasTearDown', safely(() => { stop(); closeBar(); }));
  Hooks.on('canvasReady', arrive);
  if (canvas?.ready) arrive();
}
