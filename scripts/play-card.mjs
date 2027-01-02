/**
 * Chronicle Sync - an ability held like a card
 *
 * Pull an ability off the turn strip, or off a sheet by its roll button, and
 * it follows the pointer. Over a creature it turns to show the chance and
 * why; letting go there uses it on them, and letting go anywhere else puts it
 * back. Pressing an ability instead still works: then the same card shows
 * beside whichever creature is rested on. A finger presses and never drags,
 * because dragging scrolls.
 *
 * It only draws and points. What is known, what is allowed and what is used
 * are aim.mjs's, and every client draws its own.
 */

import { aimCard, aimNow, aimOver, answerAim, beginPlay, dropPlay, stripHero, watchAim } from './aim.mjs';
import { escapeHtml as esc } from './_escape-html.mjs';
import { log } from './logger.mjs';
import { currentMotion } from './motion.mjs';
import { cardFace } from './_play-words.mjs';

const p = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Fight.Play.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Fight.Play.${key}`));

/** What an ability can be pulled off by: the strip's press and the hero sheet's roll buttons. */
const HANDLES = '[data-sp="use"], [data-action="csRollAbility"]';
/** How far a press travels before it is a drag. */
const START_PX = 7;

/** A press that may become a drag: {item, x, y, held}. */
let press = null;
let card = null;
let line = null;
let shown = '';
/** Where the pointer last was while an ability is held. */
let at = { x: 0, y: 0 };
let clickAfter = false;

/** The ability a handle stands for. */
function itemOf(handle) {
  if (handle.dataset.sp === 'use') return stripHero()?.items?.get(handle.dataset.id) ?? null;
  const uuid = handle.closest('[data-document-uuid]')?.dataset.documentUuid;
  const item = uuid ? fromUuidSync(uuid, { strict: false }) : null;
  return item?.isOwner ? item : null;
}

/** The middle result's damage, when it is a plain number. */
function middleHit(item) {
  const effect = item.system.power?.effects?.documentsByType?.damage?.[0];
  const value = effect?.damage?.tier2?.value;
  if (value === undefined || value === '') return null;
  const plain = globalThis.ds?.utils?.simplifyRollFormula?.(value, item.getRollData()) ?? value;
  const n = Number(plain);
  return Number.isInteger(n) && n > 0 ? n : null;
}

// ---- Drawing ----------------------------------------------------------------------

function faceHtml(f) {
  const seg = f.odds ? `<span class="cs-pc-odds" aria-hidden="true">${f.odds.map((n) => `<i style="flex-grow:${n}"></i>`).join('')}</span>` : '';
  return `<b>${esc(f.title)}</b>${f.at ? `<span class="cs-pc-at">${esc(f.at)}</span>` : ''}`
    + (f.big ? `<span class="cs-pc-big">${esc(f.big)}</span><span>${esc(f.hits)}</span>${seg}` : '')
    + `${f.no ? `<span class="cs-play-no">${esc(f.no)}</span>` : ''}`
    + (f.lines.length ? `<span class="cs-pc-why">${f.lines.map((x) => `<span>${esc(x)}</span>`).join('')}</span>` : '');
}

/** Turn the card over to its new face; the words change while it is edge on. */
function turnTo(html, key) {
  const inner = card.firstElementChild;
  const first = !shown;
  shown = key;
  const motion = currentMotion();
  if (first || motion !== 'full' || !inner.animate) {
    inner.innerHTML = html;
    return;
  }
  inner.getAnimations().forEach((a) => a.cancel());
  inner.animate([{ transform: 'rotateY(0)' }, { transform: 'rotateY(90deg)' }], { duration: 80, easing: 'ease-in' }).finished.then(() => {
    if (shown !== key) return;
    inner.innerHTML = html;
    place();
    inner.animate([{ transform: 'rotateY(-90deg)' }, { transform: 'rotateY(0)' }], { duration: 120, easing: 'ease-out' });
  }).catch(() => { /* turned again before it was done */ });
}

/** A token's middle and half its width, on the screen. */
function spotOf(token) {
  const b = token.bounds;
  const from = canvas.clientCoordinatesFromCanvas({ x: b.x, y: b.y });
  const to = canvas.clientCoordinatesFromCanvas({ x: b.x + b.width, y: b.y + b.height });
  return { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2, r: Math.max(8, (to.x - from.x) / 2) };
}

/** Put the card where it can be read whole without covering who it is about. */
function place() {
  if (!card) return;
  const c = aimCard();
  const spot = c?.token ? spotOf(c.token) : { x: at.x, y: at.y, r: 0 };
  const w = card.offsetWidth;
  const h = card.offsetHeight;
  const gap = spot.r + 18;
  // On the side nearer the one using it, so it reads as held out to them.
  const left = spot.x - gap - w;
  const right = spot.x + gap;
  const from = c?.token && c.caster ? spotOf(c.caster) : null;
  // Not over the one using it, when the two stand close.
  const clear = !from || Math.abs(from.x - spot.x) > gap + w + from.r || Math.abs(from.y - spot.y) > h / 2;
  const wantLeft = !!from && (from.x <= spot.x) === clear;
  const fitsLeft = left >= 8;
  const fitsRight = right + w <= innerWidth - 8;
  const x = (wantLeft && fitsLeft) || !fitsRight ? Math.max(8, left) : right;
  const y = c?.token ? spot.y - h / 2 : spot.y - 14;
  card.style.translate = `${Math.round(Math.min(x, innerWidth - w - 8))}px ${Math.round(Math.min(Math.max(8, y), innerHeight - h - 8))}px`;
  drawLine(c, spot);
}

/** A dotted arc from the one using it to the creature under it. */
function drawLine(c, spot) {
  if (!c?.token || !c.caster || c.caster === c.token) { line?.remove(); line = null; return; }
  if (!line) {
    line = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    line.id = 'chronicle-play-line';
    line.setAttribute('aria-hidden', 'true');
    line.append(document.createElementNS('http://www.w3.org/2000/svg', 'path'));
    document.body.append(line);
  }
  const from = spotOf(c.caster);
  const lift = Math.min(90, Math.hypot(spot.x - from.x, spot.y - from.y) / 3);
  line.firstChild.setAttribute('d', `M${from.x} ${from.y} Q${(from.x + spot.x) / 2} ${Math.min(from.y, spot.y) - lift} ${spot.x} ${spot.y}`);
}

function clear() {
  card?.remove();
  line?.remove();
  card = null;
  line = null;
  shown = '';
}

function draw() {
  const c = aimCard();
  const held = !!press?.held;
  if (!c || (!held && !c.token)) { clear(); return; }
  if (!card) {
    card = document.createElement('div');
    card.id = 'chronicle-play-card';
    card.setAttribute('role', 'status');
    card.append(document.createElement('div'));
    document.body.append(card);
  }
  card.classList.toggle('is-held', held);
  const face = cardFace({ name: c.item.name, at: c.name, over: !!c.token, row: c.row, play: c.play, hit: middleHit(c.item), stop: c.stop }, p);
  const html = faceHtml(face);
  const key = `${c.token?.id ?? ''}|${html}`;
  if (key !== shown) turnTo(html, key);
  place();
}

// ---- Holding ------------------------------------------------------------------------

function onDown(ev) {
  clickAfter = false;
  if (ev.button !== 0 || ev.pointerType === 'touch' || press) return;
  const handle = ev.target.closest?.(HANDLES);
  if (!handle || handle.disabled) return;
  const item = itemOf(handle);
  if (item?.type !== 'ability') return;
  press = { item, x: ev.clientX, y: ev.clientY, held: false, window: handle.closest('.application, .scr-full') };
}

function onMove(ev) {
  at = { x: ev.clientX, y: ev.clientY };
  if (press && !press.held) {
    if (Math.hypot(ev.clientX - press.x, ev.clientY - press.y) < START_PX) return;
    press.held = true;
    if (!beginPlay(press.item, { drag: true })) { press = null; return; }
    // The sheet or full screen it came off would cover the map it is going to.
    press.window?.classList.add('cs-play-aside');
    document.documentElement.classList.add('cs-play-holding');
  }
  if (!aimNow()) return;
  // Asked for, or stopped: the card keeps to the creature it is about.
  if (press?.held || ev.pointerType !== 'touch') aimOver(ev.clientX, ev.clientY);
  if (press?.held) { ev.preventDefault(); draw(); }
}

/** Stop holding it. */
function letGo() {
  press?.window?.classList.remove('cs-play-aside');
  document.documentElement.classList.remove('cs-play-holding');
  press = null;
}

function onUp(ev) {
  if (!press) return;
  const { held } = press;
  if (!held) { letGo(); return; }
  // The press that began the drag must not also click what it is let go on.
  clickAfter = true;
  setTimeout(() => { clickAfter = false; }, 0);
  try {
    if (ev.type === 'pointercancel') answerAim('cancel');
    else dropPlay(ev.clientX, ev.clientY);
  } finally {
    // After the drop: what it came off stays out of the way of the map until then.
    letGo();
    draw();
  }
}

function onClick(ev) {
  if (!clickAfter) return;
  clickAfter = false;
  ev.stopImmediatePropagation();
  ev.preventDefault();
}

/** Wire it where the Combat tab runs. */
export function registerPlayCard(on) {
  if (!on || game.system?.id !== 'draw-steel') return;
  const safely = (fn) => (ev) => {
    try { fn(ev); } catch (err) { letGo(); clear(); log.warn('The held ability could not be drawn', err); }
  };
  document.addEventListener('pointerdown', safely(onDown), true);
  document.addEventListener('pointermove', safely(onMove), true);
  document.addEventListener('pointerup', safely(onUp), true);
  document.addEventListener('pointercancel', safely(onUp), true);
  document.addEventListener('click', onClick, true);
  // A sheet's row can be dragged by Foundry itself; not while it is held by this.
  document.addEventListener('dragstart', (ev) => { if (press) { ev.preventDefault(); ev.stopPropagation(); } }, true);
  watchAim(safely(() => {
    // Stopped from elsewhere (Esc, the map going): nothing is held any more.
    if (press?.held && !aimNow()) letGo();
    draw();
  }));
  Hooks.on('canvasPan', safely(place));
}
