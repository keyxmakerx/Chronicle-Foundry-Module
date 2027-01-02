/**
 * Chronicle Sync - the one screen
 *
 * One screen for the Director, and one for each player, worn in the size that
 * suits the moment: a slim bar over the map whose turn order slides down in a
 * fight, a panel in Foundry's sidebar that also stands loose on the map, and
 * the full screen. The sizes share one set of panels (screen-director.mjs,
 * screen-player.mjs, screen-cards.mjs), one pencil that changes what is there
 * and one palette for how it fills and looks. What each person keeps is their
 * own, in this browser (`screenState`); nothing here is written to a Foundry
 * document. screen-switch.mjs starts it for whoever turned it on and ends it
 * again; a panel that throws ends it too, and the older screen comes back.
 *
 * A panel is an object: { id, who, name (a lang key) or title(), icon, width,
 * hooks, has(ctx), chip(ctx) -> safe HTML, line(ctx) -> plain text,
 * mount(el, ctx) -> optional tidy-up }, plus barOnly, fullOnly, tall, busy(ctx)
 * (a bar that fills itself brings it up) and hang (it shows by itself).
 * ctx is { size, user, actor, combat, t, open(id), close(), redraw(id) }.
 */

import { MODULE_ID } from './constants.mjs';
import { getSetting, setSetting } from './settings.mjs';
import { currentMotion } from './motion.mjs';
import { escapeHtml as esc } from './_escape-html.mjs';
import { icon } from './_screen-icons.mjs';
import {
  FILLS, FULLS, LOOKS, TEMPLATES, addPiece, askSpot, asideAt, cleanScreen, fitCount, fullColumns, hangAt, leafAt, moveTo, onBar, removePiece,
  restOf, roleOf, setFill, setTemplate, sideList, swapTabs, mostHurt,
} from './_screen-shell.mjs';
import { clampPlace } from './_calendar-view-model.mjs';
import { muted, word } from './_screen-parts.mjs';
import { LAYOUTS } from './screen-full.mjs';
import { dateParts, directorPanels, fightPanel, onStep, partyActors, personOf, personPanel, stepWords } from './screen-director.mjs';
import { waitingCount } from './screen-waiting.mjs';
import { dicePanel, mountPlayerFront, playerPanels } from './screen-player.mjs';
import { turnOf } from './screen-player-turn.mjs';
import { cardsPanel } from './screen-cards.mjs';
import { HANDS_HOOK, answerHand, heroOf, myHandUp, handIsSeen, raiseMyHand, raisedHands } from './screen-hands.mjs';
import { closeDrops, hostTurnOrder, renderTurnRibbon, screenFight, turnOrder, whenScreenAway } from './turn-ribbon.mjs';
import { CALENDAR_HOOK, calendarView } from './calendar-bar.mjs';
import { refreshSky, skyBackground } from './screen-sky.mjs';
import { switchScreen } from './screen-switch.mjs';
import { closeScreenTab, openScreenTab, openScreenWindow, setSideScreen, screenTabInSight, showSideTab, sideScreenBox } from './chronicle-screen.mjs';

const LOOSE = Object.freeze({ width: 312, height: 620 });
const SAVE_MS = 400;
const MORPH_MS = 430;
const EASE = 'cubic-bezier(.2,0,0,1)';

const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.Table.Screen.${key}`, data) : game.i18n.localize(`CHRONICLE.Table.Screen.${key}`));
const reduce = () => currentMotion() !== 'full';

let getApi = () => null;
let role = 'gm';
/** This person's choices for their role. */
let screen = cleanScreen(null, 'gm');
/** @type {Map<string, object>} */
let panels = new Map();
let extraPanels = () => [];
/** What is open right now; none of it is kept. */
const live = {
  pop: '', anchor: null, edit: false, palette: false, face: 'pieces', tab: 'now', swap: 'rules', more: false, risen: '', spare: [], fight: false, shut: false,
};
/** The size on show: '', 'bar', 'pill', 'side', 'loose' or 'full'. */
let shown = '';
/** @type {HTMLElement|null} */
let root = null;
/** @type {HTMLElement|null} what hangs from the bar or folds out of the side */
let hang = null;
/** @type {HTMLElement|null} where the turn order's own panels hang */
let drops = null;
/** @type {HTMLElement|null} what a player is shown without asking: their turn, and what is asked of them */
let hung = null;
/** Mounted panels by place: {id, el, off}. */
const mounts = new Map();
const grew = new ResizeObserver(() => seat());
const grewHung = new ResizeObserver(() => seatHung());
/** What hangs follows the bar when it grows, as its faces arrive. */
const grewRoot = new ResizeObserver(() => { seat(); seatHung(); if (shown === 'side' && !!hung !== asking()) drawHung(); });
let ready = false;
/** Told once when a part of the screen throws; the older screen takes over. */
let broke = () => {};

// ---- Panels ------------------------------------------------------------------------

const on = () => ready && !!getSetting('screenOn');
const screenName = () => t(role === 'player' ? 'NamePlayer' : 'Name');

const ctx = () => ({
  size: shown === 'pill' ? 'bar' : shown,
  user: game.user,
  actor: role === 'player' ? heroOf(game.user) : null,
  combat: screenFight(),
  t,
  open: openPanel,
  close: closePanel,
  redraw: () => soon(),
});

function panelOf(id) {
  if (panels.has(id)) return panels.get(id);
  if (role === 'gm' && id.startsWith('person:')) return personPanel(id.slice(7));
  return extraPanels().find((p) => p.id === id) ?? null;
}

function has(p) {
  try { return p.has ? !!p.has(ctx()) : true; } catch (err) { broke(err, p.id); return false; }
}

/** Every panel there is something for, in the order offered. */
const everything = () => [...panels.values(), ...extraPanels()].filter((p) => !p.hang && has(p));
// A player's bar has the turn order itself, and nothing to set up.
const barIds = () => everything().filter((p) => !p.fullOnly && !(role === 'player' && p.id === 'fight')).map((p) => p.id);
const sideIds = () => everything().filter((p) => !p.fullOnly && !p.barOnly && p.id !== 'world').map((p) => p.id);
const fullIds = () => [...everything().filter((p) => !p.barOnly), ...[panels.get('turn')].filter((p) => p && has(p))].map((p) => p.id);

const nameOf = (p) => (p ? (p.title?.() ?? game.i18n.localize(p.name)) : '');
function saidBy(p, what) {
  try { return String(p[what]?.(ctx()) ?? ''); } catch (err) { broke(err, p.id); return ''; }
}
/** A piece's own words or picture, with the panel's icon in front where it has neither picture nor icon. */
function chipOf(p) {
  const chip = saidBy(p, 'chip') || `<span>${esc(nameOf(p))}</span>`;
  if (/<(?:img|i|svg)\b|scr-sky/.test(chip) || !p.icon) return chip;
  return `<i class="${esc(p.icon.includes(' ') ? p.icon : `fa-solid ${p.icon}`)}" aria-hidden="true"></i>${chip}`;
}
const lineOf = (p) => esc(saidBy(p, 'line'));

/** What a bar that fills itself goes by. */
function rightNowFacts() {
  return {
    fight: !!screenFight(),
    hurt: role === 'gm' && !!mostHurt(partyActors().map((a) => personOf(a))),
    cards: !!panels.get('cards')?.busy?.(ctx()),
    waiting: role === 'gm' && waitingCount() > 0,
  };
}

/** At the side a fight stands open by itself, until this person folds it. */
const isOpen = (id) => screen.open.includes(id) || (id === 'fight' && !live.shut && !!screenFight());

const barNow = () => onBar(screen, role, rightNowFacts(), barIds());

/** Put a panel in `el` and keep it until `drop`. */
function mount(place, id, el) {
  const was = mounts.get(place);
  if (was?.id === id) { if (was.el !== el) el.replaceWith(was.el); return was.el; }
  drop(place);
  const p = panelOf(id);
  el.dataset.panel = id;
  let off = null;
  try { off = p?.mount(el, ctx()) ?? null; } catch (err) {
    broke(err, id);
    el.innerHTML = muted(t('Failed'));
  }
  mounts.set(place, { id, el, off });
  return el;
}

function drop(place) {
  const m = mounts.get(place);
  if (!m) return;
  mounts.delete(place);
  try { m.off?.(); } catch (err) { console.debug('Chronicle Sync | a screen panel did not close cleanly', m.id, err?.message); }
}

/** Drop every mounted panel under `prefix` that `keep` does not name. */
function sweep(prefix, keep = new Set()) {
  for (const place of [...mounts.keys()]) if (place.startsWith(prefix) && !keep.has(place)) drop(place);
}

// ---- Lists that keep what is open ---------------------------------------------------

/** Move a node without starting its page again, where the browser can. */
function put(parent, node, before) {
  if (node.isConnected && parent.moveBefore) parent.moveBefore(node, before); else parent.insertBefore(node, before);
}

/**
 * Make `parent` hold `wanted` ({key, html}) in order, keeping the nodes that
 * are still wanted where they stand: a Chronicle page taken out and put back
 * would load again and lose its place.
 */
function arrange(parent, wanted) {
  const old = new Map([...parent.children].map((el) => [el._key, el]));
  const nodes = wanted.map(({ key, html }) => {
    const was = old.get(key);
    if (was?._html === html) { old.delete(key); return was; }
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    return Object.assign(tpl.content.firstElementChild, { _key: key, _html: html });
  });
  for (const el of old.values()) el.remove();
  let at = parent.firstElementChild;
  for (const node of nodes) {
    if (node === at) at = at.nextElementSibling; else put(parent, node, at);
  }
}

// ---- Choices -----------------------------------------------------------------------

let saving = null;
/** Take a change to this person's choices and keep it. */
function keep(next) {
  screen = cleanScreen(next, role);
  clearTimeout(saving);
  saving = setTimeout(() => {
    setSetting('screenState', { ...(getSetting('screenState') ?? {}), [role]: screen }).catch((err) => {
      console.debug('Chronicle Sync | the screen could not keep a choice', err?.message);
    });
  }, SAVE_MS);
}

// ---- Shared markup -----------------------------------------------------------------

const ib = (act, name, label, extra = '') => `<button type="button" class="scr-ib" data-act="${act}" aria-label="${esc(label)}" data-tooltip="${esc(label)}" ${extra}>${icon(name)}</button>`;

const handBadge = (up, risen) => (up ? `<span class="scr-hnd${risen ? ' is-rising' : ''}">${icon('hand')}</span>` : '');

/** The heads of whoever has a hand up, which open who and what to say. */
function handsChip() {
  if (role === 'player') return !myHandUp() && !handIsSeen() ? '' : ib('hand', 'hand', t(myHandUp() ? 'Hand.Lower' : 'Hand.Raise'), `aria-pressed="${myHandUp()}"`);
  const up = raisedHands();
  if (!up.length || shown === 'side' || shown === 'loose') return '';
  return `<button type="button" class="scr-hnp${live.risen ? ' is-in' : ''}" data-open="hands" aria-expanded="${live.pop === 'hands'}" aria-label="${esc(t('Hand.Up', { names: up.map((h) => h.name).join(', ') }))}" data-tooltip="${esc(t('Hand.Up', { names: up.map((h) => h.name).join(', ') }))}">`
    + `${up.slice(0, 4).map((h) => `<span class="im"><img src="${esc(h.img)}" alt="">${handBadge(true, live.risen === h.key)}</span>`).join('')}</button>`;
}

const handRow = (h) => `<div class="scr-hrw"><span class="im"><img src="${esc(h.img)}" alt="">${handBadge(true, live.risen === h.key)}</span>`
  + `<span>${t('Hand.Row', { name: `<b>${esc(h.name)}</b>` })}</span><span class="scr-ws">${word(t('Hand.GoAhead'), { hand: h.key, go: '1' })}${word(t('Hand.LowerIt'), { hand: h.key })}</span></div>`;

/** The controls every size wears, always in the same order. */
function ends() {
  const at = shown === 'loose' ? 'side' : shown;
  const size = [['bar', t('Size.bar')], ['side', t('Size.side')], ['full', t('Size.full')]]
    .map(([k, label]) => ib(`size:${k}`, k, label, `aria-pressed="${at === k}"`)).join('');
  return `${live.edit ? '' : handsChip()}${live.edit ? ib('palette', 'palette', t('Palette.label'), `aria-pressed="${live.palette}"`) : ''}`
    + `${ib('edit', live.edit ? 'check' : 'pencil', t(live.edit ? 'Done' : 'Edit'), `aria-pressed="${live.edit}"`)}`
    + `<span class="scr-sz" role="group" aria-label="${esc(t('Size.label'))}">${size}</span>${ib('fold', 'fold', t('Fold'))}`;
}

const wordsOf = (list) => `<div class="scr-ws">${list.join('')}</div>`;

/** The palette: every choice of look and layout in one place, there only while editing. */
function paletteHtml() {
  const pick = (act, sel, inner, cls) => `<button type="button" class="scr-pk ${cls}" data-act="${act}" aria-pressed="${sel}">${inner}</button>`;
  const sets = (sel) => wordsOf(TEMPLATES[role].map((tpl, i) => `<button type="button" class="scr-w${sel === i ? ' is-sel' : ''}" data-act="template:${i}" aria-pressed="${sel === i}">${esc(t(`Template.${tpl.key}`))}</button>`));
  const thumb = (act, sel, img, name) => pick(act, sel, `<img src="modules/${MODULE_ID}/assets/screen/${img}.webp" alt=""><span>${esc(name)}</span>`, 'is-thumb');
  const fills = FILLS.map((k) => pick(`fill:${k}`, screen.fill === k, `<i></i><span><b>${esc(t(`Fill.${k}`))}</b>${esc(t(`Fill.${k}Hint`))}</span>`, 'is-row')
    + (screen.fill === k && k !== 'auto' ? `<div class="scr-sub">${k === 'hand' ? `<span class="scr-mut">${esc(t('Fill.startFrom'))}</span>` : ''}${sets(k === 'template' ? screen.template : -1)}</div>` : '')).join('');
  return `<div class="scr-pal"><section><h3>${esc(t('Palette.bar'))}</h3>${fills}</section><div>`
    + `<section><h3>${esc(t('Palette.full'))}${shown === 'full' ? '' : word(t('Palette.see'), { act: 'size:full' })}</h3><div class="scr-ths">${FULLS.map((k) => thumb(`full:${k}`, screen.full === k, `full-${k}`, t(`Full.${k}`))).join('')}</div></section>`
    + `<section><h3>${esc(t('Palette.look'))}</h3><div class="scr-ths">${LOOKS.map((k) => thumb(`look:${k}`, screen.look === k, `look-${k}`, t(`Look.${k}`))).join('')}</div></section></div>`
    + `<p class="scr-mut">${esc(t('Palette.yours'))} ${word(t('Palette.old'), { act: 'off' })}</p></div>`;
}

// ---- Where there is room -------------------------------------------------------------

const box = (...sel) => { for (const s of sel) { const r = document.querySelector(s)?.getBoundingClientRect(); if (r?.width) return r; } return null; };
const view = () => ({ width: window.innerWidth, height: window.innerHeight });

/** The map's free stretch between the tools on the left and the sidebar. */
function room() {
  const v = view();
  const tools = box('#scene-controls', '#controls');
  const scenes = box('#scene-navigation', '#navigation');
  const side = box('#ui-right', '#sidebar');
  const right = side && side.left > v.width / 2 ? side.left : v.width;
  let left = tools && tools.left < v.width / 3 ? tools.right : 0;
  // The scene list stays clear where that still leaves the bar its width.
  if (scenes && scenes.top < 60 && right - scenes.right > 620) left = Math.max(left, scenes.right);
  return { left: Math.round(left), right: Math.round(right) };
}

// ---- The bar -----------------------------------------------------------------------

function buildBar() {
  root = document.createElement('div');
  root.className = 'scr scr-bar';
  root.setAttribute('role', 'region');
  root.innerHTML = `<span class="scr-grip" data-drag="bar" data-tooltip="${esc(t('Drag'))}">${icon('dots')}</span>`
    + '<div class="scr-faces"><div class="scr-face is-pieces"></div><div class="scr-face is-turns"><div class="scr-turns" data-strip></div></div></div><div class="scr-ends"></div>';
  document.body.append(root);
  drops = document.createElement('div');
  drops.className = 'scr scr-pop scr-drops';
  drops.hidden = true;
  document.body.append(drops);
}

/** The order of the bar's pieces as last drawn, for telling whether they changed. */
let pieces = [];

function drawBar() {
  const fight = !!turnOrder();
  const turned = fight !== live.fight;
  live.fight = fight;
  if (turned && !fight) { hostTurnOrder(null); live.face = 'pieces'; }
  pieces = barNow();
  const el = root.querySelector('.is-pieces');
  const html = pieces.map((id) => {
    const p = panelOf(id);
    const rm = live.edit ? `<span class="scr-ib scr-rm" role="button" tabindex="0" data-act="remove:${esc(id)}" aria-label="${esc(t('TakeOff', { name: nameOf(p) }))}">${icon('close')}</span>` : '';
    return `<${live.edit ? 'div' : 'button type="button"'} class="scr-pc" data-open="${esc(id)}" aria-expanded="${live.pop === id}" aria-label="${esc([nameOf(p), saidBy(p, 'line')].filter(Boolean).join(': '))}">${chipOf(p)}${rm}</${live.edit ? 'div' : 'button'}>`;
  }).join('') + `<button type="button" class="scr-pc scr-more" data-open="more" aria-expanded="${live.pop === 'more'}" aria-label="${esc(t('More'))}" hidden><b></b></button>`;
  if (el._html !== html) { el.innerHTML = html; el._html = html; }
  root.querySelector('.scr-ends').innerHTML = `${fight && !live.edit ? `<span class="scr-arr">${ib('face:pieces', 'up', t('ToBar'), live.face === 'pieces' ? 'disabled' : '')}${ib('face:turns', 'down', t('ToTurns'), live.face === 'turns' ? 'disabled' : '')}</span>` : ''}${ends()}`;
  root.classList.toggle('is-edit', live.edit);
  layoutBar();
  if (!turned || !fight) return;
  hostTurnOrder({ strip: root.querySelector('[data-strip]'), drop: drops, onDraw: onTurnDrawn });
  // A fight starting slides the turn order down, unless the person is arranging things.
  if (!live.edit) requestAnimationFrame(() => { if (root && shown === 'bar') turnTo('turns'); });
}

/** Both faces share one width, as wide as the wider one needs and the map allows. */
function layoutBar() {
  if (shown !== 'bar' || !root) return;
  const turns = live.face === 'turns' && live.fight;
  root.classList.toggle('is-turned', turns);
  root.classList.remove('is-tight');
  const faces = root.querySelector('.scr-faces');
  const a = root.querySelector('.is-pieces');
  const b = root.querySelector('.is-turns');
  a.inert = turns;
  b.inert = !turns;
  const r = room();
  const chrome = root.offsetWidth - faces.offsetWidth;
  const free = Math.max(220, r.right - r.left - 20 - chrome);
  const list = [...a.querySelectorAll('.scr-pc:not(.scr-more)')];
  const more = a.querySelector('.scr-more');
  for (const p of list) p.hidden = false;
  more.hidden = false;
  const widths = list.map((p) => p.offsetWidth);
  const n = live.edit ? list.length : fitCount(widths, free, more.offsetWidth);
  list.forEach((p, i) => { p.hidden = i >= n; });
  more.hidden = n >= list.length;
  more.querySelector('b').textContent = `+${list.length - n}`;
  live.spare = pieces.slice(n);
  const natural = (el) => { el.style.width = 'max-content'; const w = el.offsetWidth; el.style.width = ''; return w; };
  const strip = live.fight && !live.edit ? natural(b) : 0;
  const want = Math.max(natural(a), strip) + 2;
  // With no room for every face beside the rest, the faces take a row of their own.
  root.classList.toggle('is-tiny', free < 300);
  root.classList.toggle('is-tight', strip > free);
  const width = Math.min(want, free);
  faces.style.width = `${Math.ceil(width)}px`;
  const size = { width: width + chrome, height: root.offsetHeight };
  const spot = screen.barAt ?? { x: r.left + (r.right - r.left - size.width) / 2, y: 14 };
  const at = clampPlace(spot, size, view());
  root.style.left = `${Math.round(at.x)}px`;
  root.style.top = `${Math.round(at.y)}px`;
}

function turnTo(face) {
  live.face = face;
  closePanel({ quiet: true });
  closeDrops();
  drawBar();
  renderTurnRibbon();
}

/** The turn order was drawn again: hang its open panel from the face it belongs to. */
function onTurnDrawn({ open, key }) {
  if (!drops) return;
  drops.hidden = !open;
  if (open && live.pop) closePanel({ quiet: true });
  if (shown === 'full') glideOrbs();
  if (open) {
    const strip = root.querySelector('[data-strip], [data-people]');
    const face = open === 'actions' ? strip?.querySelector('[data-tr="bar"]') ?? root.querySelector('[data-tr="bar"]') : strip?.querySelector(`[data-key="${CSS.escape(key)}"]`);
    seatUnder(drops, face ?? root);
  }
  if (shown === 'bar') layoutBar();
  drawHung();
}

// ---- What hangs, folds out and floats ---------------------------------------------------

/** Place `el` under (or over) `anchor`, which sits on the bar or the full screen. */
function seatUnder(el, anchor) {
  const a = anchor.getBoundingClientRect();
  const bar = shown === 'bar' ? root.getBoundingClientRect() : a;
  const r = shown === 'bar' ? room() : { left: 0, right: view().width };
  el.style.maxHeight = '';
  const at = hangAt({ bar, anchor: a, width: el.offsetWidth, height: el.offsetHeight, view: view(), ...r });
  el.classList.toggle('is-up', at.up);
  el.style.left = `${at.x}px`;
  el.style.top = at.up ? '' : `${at.y}px`;
  el.style.bottom = at.up ? `${view().height - at.y}px` : '';
  el.style.maxHeight = `${at.max}px`;
}

/** Put whatever hangs back in its place: it grew, or what it hangs from moved. */
function seat() {
  if (!hang || !root) return;
  if (shown === 'side' || shown === 'loose') {
    const p = root.getBoundingClientRect();
    const from = live.palette ? null : root.querySelector(`[data-row="${CSS.escape(live.pop)}"]`) ?? live.anchor;
    hang.style.maxHeight = '';
    const r = room();
    const at = leafAt({ panel: p, rowTop: from?.isConnected ? from.getBoundingClientRect().top : p.top + 60, width: hang.offsetWidth, height: hang.offsetHeight, view: view(), left: r.left });
    hang.classList.toggle('is-right', at.side === 'right');
    hang.style.left = `${at.x}px`;
    hang.style.top = `${at.y}px`;
    hang.style.maxHeight = `${at.max}px`;
    return;
  }
  const open = live.pop && !live.palette && !live.edit;
  const anchor = (open && (root.querySelector(`[data-open="${CSS.escape(live.pop)}"]:not([hidden])`) ?? (live.spare.includes(live.pop) ? root.querySelector('.scr-more') : null) ?? (live.anchor?.isConnected ? live.anchor : null)))
    || (live.palette ? root.querySelector('[data-act="palette"]') : null) || root.querySelector('.scr-faces, .scr-ends') || root;
  seatUnder(hang, anchor);
}

function unhang() {
  drop('pop');
  grew.disconnect();
  hang?.remove();
  hang = null;
}

/** What is asked to hang now, as a key and how to draw it. */
function wanted() {
  if (live.edit && live.palette) return { key: 'palette', html: paletteHtml(), cls: 'is-palette', width: shown === 'side' || shown === 'loose' ? 340 : 620 };
  if (live.edit && shown === 'bar') {
    const left = barIds().filter((id) => !pieces.includes(id));
    return {
      key: 'tray', cls: 'is-tray', width: 560,
      html: `${screen.fill === 'auto' ? `<p class="scr-mut">${esc(t('Tray.auto'))}</p>` : ''}${left.length ? wordsOf(left.map((id) => word(nameOf(panelOf(id)), { act: `add:${id}` }))) : muted(t('Tray.all'))}`,
    };
  }
  if (live.edit || !live.pop) return null;
  const lines = (ids) => ids.map((id) => `<button type="button" class="scr-row" data-go="${esc(id)}"><b>${esc(nameOf(panelOf(id)))}</b><span>${lineOf(panelOf(id))}</span></button>`).join('') || muted(t('Tray.all'));
  if (live.pop === 'hands') return { key: 'hands', html: raisedHands().map(handRow).join('') || muted(t('Hand.None')), cls: 'is-hands', width: 340 };
  if (live.pop === 'more') return { key: 'more', html: lines(live.spare), width: 320 };
  if (live.pop === 'rest') return { key: 'rest', html: lines(restOf(screen, sideIds())), title: t('More'), width: 320 };
  const p = panelOf(live.pop);
  return p ? { key: `panel:${live.pop}`, panel: p, title: nameOf(p), width: p.width ?? 320 } : null;
}

/** A fold-out as wide as it asks, or as the map beside the panel leaves it. */
function leafWidth(wish) {
  const p = root.getBoundingClientRect();
  return Math.min(wish, Math.max(300, p.left - room().left - 16, view().width - p.right - 16));
}

function drawHang() {
  const w = wanted();
  if (!w) { unhang(); return; }
  const side = shown === 'side' || shown === 'loose';
  if (!hang || hang.dataset.key !== w.key) {
    unhang();
    hang = document.createElement('div');
    hang.dataset.key = w.key;
    hang.className = `scr scr-pop ${side ? 'scr-leaf' : ''} ${shown === 'full' ? 'is-over' : ''} ${w.cls ?? ''}`;
    hang.setAttribute('role', 'dialog');
    hang.setAttribute('aria-label', w.title ?? screenName());
    hang.style.width = `${Math.min(side ? leafWidth(w.width) : w.width, view().width - 16)}px`;
    const head = side && w.title ? `<div class="scr-lh"><b>${esc(w.title)}</b>${w.panel && !w.panel.title && w.panel.id !== 'world' && !screen.open.includes(w.panel.id) ? word(t('KeepInList'), { act: `keep:${w.panel.id}` }) : ''}${ib('shut', 'close', t('Close'))}</div>` : '';
    hang.innerHTML = `${head}<div class="scr-body${w.panel?.tall ? ' is-tall' : ''}"></div>`;
    document.body.append(hang);
    wear(hang);
    if (w.panel) mount('pop', w.panel.id, hang.querySelector('.scr-body'));
    grew.observe(hang);
  }
  if (w.html !== undefined) hang.querySelector('.scr-body').innerHTML = w.html;
  seat();
}

/** Open one panel where this size opens them; the same one again closes it. */
export function openPanel(id, anchor = null) {
  if (live.pop === id) { closePanel(); return; }
  if (id === 'fight') live.shut = false;
  closeDrops();
  live.pop = id;
  live.anchor = anchor ?? live.anchor;
  draw();
  if (drops && !drops.hidden) renderTurnRibbon();
}

function closePanel({ quiet = false } = {}) {
  live.pop = '';
  live.anchor = null;
  if (quiet) unhang(); else draw();
}

// ---- What shows by itself ------------------------------------------------------------------

/** What stands open without being asked for, where this size has room for it. */
function hungIds() {
  if (role !== 'player' || live.edit) return [];
  const ids = ['asks', 'turn'].filter((id) => panels.has(id) && has(panels.get(id)));
  if (shown === 'bar') return ids.filter((id) => id === 'asks' || (live.face === 'turns' && live.fight));
  return shown === 'pill' || shown === 'full' ? ids.filter((id) => id === 'asks') : ids;
}

/** The side screen is there, but another of Foundry's tabs is in front of it or the sidebar is shut. */
const outOfSight = () => shown === 'side' && !!root && !root.getClientRects().length;
/** Something waits for this player's answer and the side list cannot show it. */
const asking = () => outOfSight() && hungIds().includes('asks');

/**
 * The player's turn and asks under the bar. Opening something else puts the
 * turn out of the way; what is asked of them moves beside it, never away.
 */
function drawHung() {
  const aside = outOfSight() || !!live.pop || !!(drops && !drops.hidden);
  const inList = (shown === 'side' || shown === 'loose') && !outOfSight();
  const ids = inList ? [] : hungIds().filter((id) => !aside || id === 'asks');
  if (!ids.length) { sweep('hung:'); hung?.remove(); hung = null; return; }
  if (!hung) {
    hung = document.createElement('div');
    hung.className = `scr scr-pop scr-hung${shown === 'full' ? ' is-over' : ''}`;
    document.body.append(hung);
    grewHung.observe(hung);
  }
  hung.classList.toggle('is-aside', aside);
  wear(hung);
  sweep('hung:', new Set(ids.map((id) => `hung:${id}`)));
  hung.replaceChildren(...ids.map((id) => mounts.get(`hung:${id}`)?.el ?? mount(`hung:${id}`, id, Object.assign(document.createElement('div'), { className: 'scr-body' }))));
  const wide = ids.includes('asks') || turnOf(screenFight(), heroOf(game.user)).mine;
  hung.style.width = `${Math.min(aside || shown === 'full' ? 340 : wide ? 720 : 360, view().width - 16)}px`;
  seatHung();
}

function seatHung() {
  if (!hung || !root) return;
  if (hung.classList.contains('is-aside')) {
    const r = shown === 'full' ? { left: 0, right: view().width } : room();
    const open = hang ?? (drops && !drops.hidden ? drops : null);
    const size = { width: hung.offsetWidth, height: hung.offsetHeight };
    const at = open ? asideAt({ panel: open.getBoundingClientRect(), ...size, view: view(), ...r }) : askSpot({ ribbon: document.getElementById('chronicle-turn-ribbon')?.getBoundingClientRect() ?? null, ...size, view: view(), right: r.right });
    Object.assign(hung.style, { left: `${at.x}px`, top: `${at.y}px`, bottom: '', maxHeight: '' });
    hung.classList.remove('is-up');
    return;
  }
  seatUnder(hung, shown === 'full' ? root.querySelector('.scr-corner') : root.querySelector('.scr-faces') ?? root);
}

// ---- The side --------------------------------------------------------------------------

function sideInto(el) {
  el.innerHTML = `<div class="scr-head" data-drag="${shown}"><span class="scr-sky"></span><div class="scr-ends"></div><button type="button" class="scr-when" data-row="world"></button></div><div class="scr-steps"></div><div class="scr-list"></div>`;
}

function buildSide() {
  const into = sideScreenBox();
  root = document.createElement('div');
  root.className = 'scr scr-side';
  sideInto(root);
  into.replaceChildren(root);
}

function buildLoose() {
  root = document.createElement('div');
  root.className = 'scr scr-side scr-loose';
  root.setAttribute('role', 'region');
  sideInto(root);
  document.body.append(root);
  placeLoose();
}

function placeLoose() {
  const v = view();
  const size = { width: Math.min(LOOSE.width, v.width - 16), height: Math.min(LOOSE.height, v.height - 70) };
  root.style.width = `${size.width}px`;
  root.style.height = `${size.height}px`;
  const at = clampPlace(screen.looseAt ?? { x: room().right - size.width - 40, y: 60 }, size, v);
  root.style.left = `${Math.round(at.x)}px`;
  root.style.top = `${Math.round(at.y)}px`;
}

function drawSide() {
  const d = dateParts();
  root.querySelector('.scr-ends').innerHTML = `${shown === 'loose' && canDock() ? ib('size:side', 'dock', t('Dock')) : ''}${ends()}`;
  const when = root.querySelector('.scr-when');
  when.innerHTML = d ? `<b>${esc(d.date)}, ${esc(d.time)}</b><span>${esc(d.weather)}</span>` : `<b>${esc(screenName())}</b>`;
  when.disabled = !d;
  root.querySelector('.scr-steps').innerHTML = live.edit ? '' : stepWords();
  root.querySelector('.scr-head').classList.toggle('is-plain', !d);

  const ids = sideList(screen, { fight: !!screenFight(), edit: live.edit, available: sideIds() });
  const rest = restOf(screen, sideIds());
  const open = live.edit ? [] : ids.filter(isOpen);
  const hands = live.edit || role !== 'gm' ? [] : raisedHands();
  const list = root.querySelector('.scr-list');
  const asked = hungIds();
  sweep('sec:', new Set([...asked, ...open].map((id) => `sec:${id}`)));
  const row = (id) => {
    const name = esc(nameOf(panelOf(id)));
    if (live.edit) return { key: `edit:${id}`, html: `<div class="scr-sec is-edit" data-sec="${esc(id)}"><span class="scr-grip">${icon('dots')}</span><b>${name}</b>${ib(`unlist:${esc(id)}`, 'close', t('TakeOff', { name: nameOf(panelOf(id)) }))}</div>` };
    const out = open.includes(id);
    return { key: `${out ? 'open' : 'row'}:${id}`, html: `<div class="scr-sec"><button type="button" class="scr-row" data-row="${esc(id)}" aria-expanded="${out}"><b>${name}</b><span></span>${icon(out ? 'up' : 'left')}</button>${out ? `<div class="scr-bd" data-body="${esc(id)}"></div>` : ''}</div>` };
  };
  arrange(list, [
    ...hands.map((h) => ({ key: `hand:${h.key}`, html: `<div class="scr-sec is-hand">${handRow(h)}</div>` })),
    ...asked.map((id) => ({ key: `hung:${id}`, html: `<div class="scr-sec is-hung"><div class="scr-bd" data-body="${esc(id)}"></div></div>` })),
    ...ids.map(row),
    ...(live.edit ? [{ key: 'add', html: `<div class="scr-add"><h3>${esc(t('Add'))}</h3>${rest.length ? wordsOf(rest.map((id) => word(nameOf(panelOf(id)), { act: `list:${id}` }))) : muted(t('Tray.list'))}</div>` }]
      : rest.length ? [{ key: 'rest', html: `<div class="scr-sec"><button type="button" class="scr-row" data-row="rest" aria-expanded="false"><b>${esc(t('More'))}</b><span>${esc(t('NotInList', { n: rest.length }))}</span>${icon('left')}</button></div>` }] : []),
  ]);
  for (const id of [...asked, ...open]) mount(`sec:${id}`, id, list.querySelector(`[data-body="${CSS.escape(id)}"]`));
  if (!live.edit) {
    for (const id of ids) {
      const said = list.querySelector(`[data-row="${CSS.escape(id)}"] span`);
      const html = open.includes(id) ? '' : lineOf(panelOf(id));
      if (said && said._html !== html) { said.innerHTML = html; said._html = html; }
    }
  }
  for (const r of root.querySelectorAll('[data-row]')) r.classList.toggle('is-out', r.dataset.row === live.pop);
}

// ---- The full screen -----------------------------------------------------------------------

/** What the full screen was built for, so a change builds it again. */
let builtFull = '';

function buildFull() {
  root = document.createElement('div');
  root.setAttribute('role', 'region');
  document.body.append(root);
  drops = document.createElement('div');
  drops.className = 'scr scr-pop scr-drops is-over';
  drops.hidden = true;
  document.body.append(drops);
  builtFull = '';
}

function drawFull() {
  const layout = LAYOUTS[screen.full];
  const model = turnOrder();
  const available = fullIds();
  const cols = fullColumns(screen, role, { fight: !!model, tab: live.tab, available });
  const key = JSON.stringify([screen.full, !!model, cols, live.edit, live.tab, screen.off, role === 'player' && heroOf(game.user)?.id]);
  if (key !== builtFull) {
    builtFull = key;
    hostTurnOrder(null);
    live.fight = false;
    drop('front');
    sweep('full:', new Set(cols.flat().map((id) => `full:${id}`)));
    const frame = `${screen.full}:${cols.length}`;
    if (root.dataset.frame !== frame) {
      // Another layout is another page: everything in it starts again.
      sweep('full:');
      root.dataset.frame = frame;
      root.innerHTML = `${layout.html(cols)}<div class="scr-corner scr-ends"></div><div class="scr-fadd"></div>`;
    }
    root.className = `scr scr-full is-${screen.full}${model ? ' is-fight' : ''}${live.edit ? ' is-edit' : ''}`;
    wear(root);
    const people = root.querySelector('[data-people]');
    people.classList.remove('is-front');
    people.replaceChildren();
    people._html = '';
    const add = root.querySelector('.scr-fadd');
    add.hidden = !live.edit;
    add.innerHTML = live.edit ? `<b>${esc(t('Add'))}</b>${screen.off.length ? wordsOf(screen.off.filter((id) => panelOf(id)).map((id) => word(nameOf(panelOf(id)), { act: `bring:${id}` }))) : muted(t('Tray.full'))}` : '';
    root.querySelectorAll('[data-slot]').forEach((el, i) => arrange(el, (cols[i] ?? []).map((id) => ({
      key: id,
      html: id === 'swap' ? '<section class="scr-sect is-swap" data-sect="swap"><div class="scr-tabs" role="tablist"></div><div class="scr-body"></div></section>'
        : `<section class="scr-sect" data-sect="${esc(id)}"><h3></h3><div class="scr-body${panelOf(id)?.tall ? ' is-tall' : ''}"></div></section>`,
    }))));
    for (const id of cols.flat()) {
      if (id === 'swap') continue;
      const sect = root.querySelector(`[data-sect="${CSS.escape(id)}"]`);
      const name = nameOf(panelOf(id));
      sect.querySelector('h3').innerHTML = `${esc(name)}${live.edit ? ib(`away:${esc(id)}`, 'close', t('TakeOff', { name })) : ''}`;
      mount(`full:${id}`, id, sect.querySelector('.scr-body'));
    }
    if (model) {
      live.fight = true;
      hostTurnOrder({ strip: root.querySelector('[data-people]'), drop: drops, step: root.querySelector('[data-when]'), draw: layout.turns, onDraw: onTurnDrawn });
    }
    drawSwap(available);
  }
  root.querySelector('.scr-corner').innerHTML = ends();
  const d = dateParts();
  const when = root.querySelector('[data-when]');
  const html = layout.when(model, d, stepWords());
  if (when._html !== html) { when.innerHTML = html; when._html = html; }
  const marks = root.querySelector('[data-marks]');
  if (marks) marks.innerHTML = layout.marks(dayShare());
  const tabs = root.querySelector('[data-tabs]');
  if (tabs) tabs.innerHTML = layout.tabs.map((k) => `<button type="button" role="tab" aria-selected="${live.tab === k}" data-act="tab:${k}">${esc(t(`Tab.${k}`))}</button>`).join('');
  const front = role === 'player' && screen.full === 'horizon' && !model;
  if (!front) drop('front');
  else if (!mounts.has('front')) {
    const el = root.querySelector('[data-people]');
    el.classList.add('is-front');
    mounts.set('front', { id: 'front', el, off: mountPlayerFront(el, ctx()) });
  }
  if (!model && !front) {
    const up = new Map(raisedHands().map((h) => [h.actorId, h]));
    const people = role === 'gm' ? partyActors().map((a) => personOf(a)) : partyActors().map((a) => {
      const p = personOf(a);
      // A player sees the others' faces; the figures are their owner's.
      return a.testUserPermission?.(game.user, 'OWNER') ? p : { ...p, stamina: null, right: '', tag: '' };
    });
    const el = root.querySelector('[data-people]');
    const faces = layout.heroes(people, (id) => handBadge(up.has(id), up.get(id)?.key === live.risen));
    if (el._html !== faces) { el.innerHTML = faces; el._html = faces; }
  }
}

/** How much of the calendar's own day has gone, 0 to 1. */
function dayShare() {
  const v = calendarView();
  if (!v) return NaN;
  const hours = Number(v.calendar.hours_per_day) || 24;
  return ((v.date.hour ?? 0) + (v.date.minute ?? 0) / (Number(v.calendar.minutes_per_hour) || 60)) / hours;
}

/** The corner that swaps: its tabs, and the one shown or the list of everything else. */
function drawSwap(available = fullIds()) {
  const el = root.querySelector('[data-sect="swap"]');
  if (!el) { drop('full:swap'); return; }
  const tabs = swapTabs(available, live.swap);
  if (!tabs.includes(live.swap)) live.swap = tabs[0] ?? '';
  const placed = new Set([...root.querySelectorAll('[data-sect]')].map((s) => s.dataset.sect));
  const others = available.filter((id) => !tabs.includes(id) && !placed.has(id));
  el.querySelector('.scr-tabs').innerHTML = tabs.map((id) => `<button type="button" role="tab" aria-selected="${!live.more && live.swap === id}" data-act="swap:${esc(id)}">${esc(nameOf(panelOf(id)))}</button>`).join('')
    + (others.length ? `<button type="button" role="tab" aria-selected="${live.more}" data-act="swapmore">${esc(t('More'))}</button>` : '');
  const fresh = () => { const b = document.createElement('div'); b.className = `scr-body${panelOf(live.swap)?.tall ? ' is-tall' : ''}`; el.querySelector('.scr-body').replaceWith(b); return b; };
  if (live.more) {
    drop('full:swap');
    fresh().innerHTML = others.map((id) => `<button type="button" class="scr-row" data-act="swap:${esc(id)}"><b>${esc(nameOf(panelOf(id)))}</b><span>${lineOf(panelOf(id))}</span></button>`).join('');
  } else if (live.swap && mounts.get('full:swap')?.el.parentElement !== el) { mount('full:swap', live.swap, fresh()); } else if (live.swap && mounts.get('full:swap')?.id !== live.swap) { drop('full:swap'); mount('full:swap', live.swap, fresh()); }
}

/** Where each face stood, so the next turn carries them round instead of jumping. */
let stood = new Map();
function glideOrbs() {
  const next = new Map();
  for (const el of root.querySelectorAll('[data-orb]')) {
    const r = el.getBoundingClientRect();
    const at = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    next.set(el.dataset.orb, at);
    const was = stood.get(el.dataset.orb);
    if (was && !reduce() && Math.hypot(was.x - at.x, was.y - at.y) > 2) {
      el.animate([{ translate: `${was.x - at.x}px ${was.y - at.y}px` }, { translate: '0 0' }], { duration: 520, easing: EASE });
    }
  }
  stood = next;
}

// ---- Drawing -----------------------------------------------------------------------------

/** The look's colours, and the sky behind whatever shows it. */
function wear(el) {
  if (!el) return;
  for (const k of LOOKS) el.classList.toggle(`look-${k}`, screen.look === k);
  const sky = skyBackground();
  el.style.setProperty('--scr-sky', sky || 'none');
}

function buildPill() {
  root = document.createElement('button');
  root.type = 'button';
  root.className = 'scr scr-pill';
  root.dataset.act = 'unfold';
  root.dataset.drag = 'bar';
  document.body.append(root);
}

function drawPill() {
  const d = dateParts();
  const model = turnOrder();
  const hands = role === 'gm' ? raisedHands() : [];
  root.innerHTML = `<span class="scr-sky"></span><span>${esc(model ? t('Fight.Round', { n: model.v.round }) : d?.time ?? screenName())}</span>`
    + `${hands.slice(0, 3).map((h) => `<span class="im"><img src="${esc(h.img)}" alt="">${handBadge(true, live.risen === h.key)}</span>`).join('')}${icon('right')}`;
  root.setAttribute('aria-label', [t('Unfold'), hands.length ? t('Hand.Up', { names: hands.map((h) => h.name).join(', ') }) : ''].filter(Boolean).join('. '));
  const r = room();
  const at = clampPlace(screen.barAt ?? { x: r.left + 14, y: 14 }, root.getBoundingClientRect(), view());
  root.style.left = `${Math.round(at.x)}px`;
  root.style.top = `${Math.round(at.y)}px`;
}

const BUILD = { bar: buildBar, pill: buildPill, side: buildSide, loose: buildLoose, full: buildFull };
const DRAW = { bar: drawBar, pill: drawPill, side: drawSide, loose: drawSide, full: drawFull };

function teardown() {
  unhang();
  hung?.remove();
  hung = null;
  grewRoot.disconnect();
  hostTurnOrder(null);
  live.fight = false;
  for (const place of [...mounts.keys()]) drop(place);
  root?.remove();
  drops?.remove();
  root = null;
  drops = null;
  shown = '';
  stood = new Map();
}

/** Show the size this person wants, as things stand now. */
function draw() {
  if (!screenFight()) live.shut = false;
  const want = !on() ? '' : screen.folded ? 'pill' : screen.size === 'side' && !sideScreenBox() ? 'loose' : screen.size;
  try {
    if (want !== shown) {
      teardown();
      shown = want;
      if (want) { BUILD[want](); grewRoot.observe(root); }
    }
    if (!want) return;
    wear(root);
    wear(drops);
    wear(hang);
    DRAW[want]();
    if (want !== 'pill') drawHang();
    drawHung();
  } catch (err) {
    broke(err, 'drawing');
  }
  live.risen = '';
}

const soon = foundry.utils.debounce(() => { if (ready) draw(); }, 60);

// ---- Going from one size to another ------------------------------------------------------

/** The sky carries over: it grows out of one size and into the next. */
function morph(from) {
  const to = root?.getBoundingClientRect();
  if (!from?.width || !to?.width || reduce()) return;
  const m = document.createElement('div');
  m.className = 'scr scr-morph';
  wear(m);
  document.body.append(m);
  const px = (b) => ({ left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` });
  m.animate([{ ...px(from), opacity: 0.85 }, { ...px(to), opacity: 1, offset: 0.72 }, { ...px(to), opacity: 0 }], { duration: MORPH_MS, easing: EASE }).finished
    .catch(() => {}).then(() => m.remove());
  root.animate([{ opacity: 0 }, { opacity: 0, offset: 0.6 }, { opacity: 1 }], { duration: MORPH_MS });
}

/** Change the size, or fold it away to the little pill. */
async function go(size, { folded = false } = {}) {
  const from = root?.getBoundingClientRect();
  Object.assign(live, { pop: '', anchor: null, edit: false, palette: false });
  const leaving = shown;
  const back = screen.size === 'full' ? screen.back : screen.size;
  keep({ ...screen, size, back, folded });
  if (size === 'side' && !folded) {
    if (showSideTab()) { draw(); morph(from); return; }
    keep({ ...screen, size: 'loose' });
  }
  draw();
  if (leaving === 'side') closeScreenTab();
  morph(from);
}

/** Show the screen, at `id`'s panel if one is named. Called from a button or a key. */
export async function showScreen(id = '', { focus = '' } = {}) {
  if (!on()) return false;
  if (screen.folded || (!shown && screen.size !== 'side')) await go(screen.size);
  else if (screen.size === 'side' && canDock()) { showSideTab(); draw(); }
  if (id && panelOf(id) && live.pop !== id) {
    const there = shown === 'full' ? root.querySelector(`[data-sect="${CSS.escape(id)}"]`) : mounts.get(`sec:${id}`)?.el;
    if (there) there.scrollIntoView({ block: 'nearest' });
    else if (shown === 'full' && root.querySelector('[data-sect="swap"]')) { live.swap = id; live.more = false; drawSwap(); } else openPanel(id);
  }
  if (focus) requestAnimationFrame(() => (hang ?? root)?.querySelector(focus)?.focus());
  return true;
}

/** The scene tools' button: show the screen, or fold it away when it is out. */
export function toggleScreen() {
  if (shown && shown !== 'pill' && shown !== 'side') return go(screen.size, { folded: true });
  return showScreen();
}

const canDock = () => !!sideScreenBox();

// ---- Presses --------------------------------------------------------------------------------

const ACT = {
  size: (k) => go(k),
  fold: () => go(screen.size, { folded: true }),
  unfold: () => go(screen.size),
  face: (k) => turnTo(k),
  hand: () => raiseMyHand(),
  edit() {
    live.edit = !live.edit;
    live.palette = false;
    live.pop = '';
    if (live.edit) { live.face = 'pieces'; closeDrops(); }
    draw();
    renderTurnRibbon();
  },
  palette() { live.palette = !live.palette; draw(); },
  shut: () => closePanel(),
  add(id) { keep(addPiece(screen, id, pieces)); draw(); },
  remove(id) { keep(removePiece(screen, id, pieces)); draw(); },
  fill(k) { keep(setFill(screen, k, barNow())); draw(); },
  template(n) { keep(setTemplate(screen, role, Number(n))); draw(); },
  full(k) { keep({ ...screen, full: k }); draw(); },
  look(k) { keep({ ...screen, look: k }); draw(); },
  list(id) { keep({ ...screen, list: [...screen.list, id] }); draw(); },
  unlist(id) { keep({ ...screen, list: screen.list.filter((x) => x !== id), open: screen.open.filter((x) => x !== id) }); draw(); },
  keep(id) { live.pop = ''; keep({ ...screen, list: screen.list.includes(id) ? screen.list : [...screen.list, id], open: [...screen.open, id] }); draw(); },
  away(id) { keep({ ...screen, off: [...screen.off, id] }); draw(); },
  bring(id) { keep({ ...screen, off: screen.off.filter((x) => x !== id) }); draw(); },
  tab(k) { live.tab = k; draw(); },
  swap(id) { live.swap = id; live.more = false; drawSwap(); },
  swapmore() { live.more = true; drawSwap(); },
  async off() {
    await switchScreen(false);
    await openScreenTab();
  },
};

const ours = (el) => !!el?.closest?.('.scr');

/** The click that ends a drag must not also press what it ended on. */
let swallow = false;

async function onClick(ev) {
  if (!ours(ev.target)) return;
  if (swallow) { ev.preventDefault(); ev.stopPropagation(); return; }
  // The folded pill is the button itself, so its own act counts too.
  const act = ev.target.closest('.scr [data-act], .scr[data-act]');
  if (act) {
    if (act.disabled) return;
    const [k, ...rest] = act.dataset.act.split(':');
    try { await ACT[k]?.(rest.join(':')); } catch (err) { console.warn('Chronicle Sync | the screen could not do that', k, err); ui.notifications?.error(t('Failed')); }
    return;
  }
  const hand = ev.target.closest('.scr [data-hand]');
  if (hand) { await answerHand(hand.dataset.hand, { go: hand.dataset.go === '1' }); return; }
  const step = ev.target.closest('.scr-steps [data-step], [data-when] [data-step]');
  if (step) { await onStep(ev); return; }
  const go1 = ev.target.closest('.scr [data-go]');
  if (go1) { openPanel(go1.dataset.go); return; }
  const open = ev.target.closest('.scr [data-open]');
  if (open) { if (!live.edit) openPanel(open.dataset.open, open); return; }
  const row = ev.target.closest('.scr [data-row]');
  if (row) {
    const id = row.dataset.row;
    if (!isOpen(id) || id === 'world') { openPanel(id, row); return; }
    if (id === 'fight') live.shut = true;
    keep({ ...screen, open: screen.open.filter((x) => x !== id) });
    draw();
    return;
  }
  // The full screen's own faces; inside a panel the panel answers for itself.
  const who = role === 'gm' ? ev.target.closest('.scr-full [data-people] [data-person]') : null;
  if (who) openPanel(`person:${who.dataset.person}`, who);
}

/** A press away from the screen closes what hangs, and one on Foundry leaves the pencil. */
function onPressAway(ev) {
  if (ours(ev.target) || ev.target.closest?.('dialog, .application, .app, #tooltip, .chronicle-dms-fx')) return;
  if (!live.pop && !live.edit) return;
  // The encounters and trackers panels ask for a press on the map; they stay.
  if (live.pop && ev.target.closest?.('#board') && hang?.querySelector('[data-enc-listview]')) return;
  Object.assign(live, { pop: '', anchor: null, edit: false, palette: false });
  draw();
}

function onKey(ev) {
  if (!shown) return;
  if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches?.('.scr span[role="button"]')) { ev.preventDefault(); ev.target.click(); return; }
  if (ev.key !== 'Escape') return;
  const inside = ours(document.activeElement) || shown === 'full';
  const something = live.pop || live.edit || (drops && !drops.hidden);
  if (!something && !(shown === 'full' && !document.querySelector('.application:not(.sidebar-tab):not(#sidebar) .window-header'))) return;
  if (!inside && !something) return;
  ev.preventDefault();
  ev.stopImmediatePropagation();
  if (live.pop || live.edit) {
    Object.assign(live, { pop: '', anchor: null, edit: false, palette: false });
    draw();
  } else if (something) { closeDrops(); renderTurnRibbon(); } else go(screen.back);
}

// ---- Dragging ---------------------------------------------------------------------------------

let drag = null;

function onDown(ev) {
  swallow = false;
  if (ev.button || !ours(ev.target) || ev.target.closest('.scr-rm')) return;
  const sec = live.edit ? ev.target.closest('.scr-sec.is-edit') : null;
  const piece = live.edit && screen.fill !== 'auto' ? ev.target.closest('.scr-bar .scr-pc:not(.scr-more)') : null;
  const h = ev.target.closest('.scr [data-drag], .scr[data-drag]');
  if (sec ? ev.target.closest('.scr-ib') : !piece && (!h || (h !== root && ev.target.closest('button:not(.scr-when)')))) return;
  const b = root.getBoundingClientRect();
  drag = {
    kind: sec ? 'row' : piece ? 'piece' : h.dataset.drag, id: sec?.dataset.sec ?? piece?.dataset.open ?? '',
    x: ev.clientX, y: ev.clientY, dx: ev.clientX - b.left, dy: ev.clientY - b.top, moved: false, ghost: null,
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

function onMove(ev) {
  if (!drag || !root) return;
  if (!drag.moved && Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) < 5) return;
  drag.moved = true;
  if (drag.kind === 'row' || drag.kind === 'piece') {
    const row = drag.kind === 'row';
    const all = [...root.querySelectorAll(row ? '.scr-sec.is-edit' : '.is-pieces .scr-pc:not(.scr-more)')];
    const idOf = (el) => el.dataset.sec ?? el.dataset.open;
    const over = all.find((el) => { const r = el.getBoundingClientRect(); return row ? ev.clientY > r.top && ev.clientY < r.bottom : ev.clientX > r.left && ev.clientX < r.right; });
    if (over && idOf(over) !== drag.id) {
      const r = over.getBoundingClientRect();
      const ids = all.map(idOf);
      const later = ids.indexOf(idOf(over)) > ids.indexOf(drag.id);
      // Past its middle, so two pieces of different widths never trade places back and forth.
      const past = row ? ev.clientY > r.top + r.height / 2 : ev.clientX > r.left + r.width / 2;
      if (later === past) {
        if (row) keep({ ...screen, list: moveTo(screen.list, drag.id, idOf(over)) });
        else {
          if (screen.fill === 'template') keep({ ...screen, fill: 'hand', bar: [...pieces] });
          keep({ ...screen, bar: moveTo(screen.bar, drag.id, idOf(over)) });
        }
        draw();
      }
    }
    root.querySelector(`${row ? '[data-sec' : '.scr-pc[data-open'}="${CSS.escape(drag.id)}"]`)?.classList.add('is-drag');
    return;
  }
  if (live.pop) closePanel();
  if (drag.kind === 'side') {
    drag.ghost ??= document.body.appendChild(Object.assign(document.createElement('div'), { className: `scr scr-ghost look-${screen.look}`, textContent: screenName() }));
    drag.ghost.style.left = `${ev.clientX - 30}px`;
    drag.ghost.style.top = `${ev.clientY - 16}px`;
    return;
  }
  const at = clampPlace({ x: ev.clientX - drag.dx, y: ev.clientY - drag.dy }, root.getBoundingClientRect(), view());
  root.style.left = `${Math.round(at.x)}px`;
  root.style.top = `${Math.round(at.y)}px`;
}

function onUp(ev) {
  const d = drag;
  drag = null;
  window.removeEventListener('pointermove', onMove);
  window.removeEventListener('pointerup', onUp);
  window.removeEventListener('pointercancel', onUp);
  d?.ghost?.remove();
  if (!d?.moved || !root) return;
  swallow = true;
  setTimeout(() => { swallow = false; }, 0);
  if (d.kind === 'row' || d.kind === 'piece') { draw(); return; }
  if (ev.type === 'pointercancel') { if (d.kind !== 'side') draw(); return; }
  if (d.kind === 'side') {
    if (ev.clientX < room().right) { keep({ ...screen, looseAt: { x: ev.clientX - 60, y: ev.clientY - 20 } }); go('loose'); }
    return;
  }
  const b = root.getBoundingClientRect();
  if (d.kind === 'loose') {
    if (canDock() && ev.clientX > room().right + 20) { go('side'); return; }
    keep({ ...screen, looseAt: { x: b.left, y: b.top } });
  } else keep({ ...screen, barAt: { x: b.left, y: b.top } });
  draw();
}

// ---- Starting up ---------------------------------------------------------------------------------

/** Something else in the module asked for the screen, or for one card on it. */
function onAsked(card) {
  const id = card?.section ?? '';
  if (!id || panelOf(id)) showScreen(id, card?.focus === 'search' ? { focus: '[data-q], input[type="search"]' } : {});
  else openScreenWindow(card);
}

/** The Chronicle tab was opened in the sidebar: the screen is at the side now. */
function onSideShown() {
  // Back in sight, the faces come back from the ribbon that floated meanwhile.
  setTimeout(renderTurnRibbon);
  if (!on() || (shown === 'side' && !screen.folded)) return;
  Object.assign(live, { pop: '', anchor: null, edit: false, palette: false });
  keep({ ...screen, size: 'side', back: screen.size === 'full' ? screen.back : screen.size, folded: false });
  draw();
}

/** An uncaught error from one of the screen's own files, as one in a panel's own redraw is. */
const oursThrew = (err) => /\/scripts\/(?:_?screen-|roll-ask|worked-out)/.test(String(err?.stack ?? '').split('\n').slice(0, 3).join('\n'));

/**
 * Start the screen for this person. screen-run.mjs calls it.
 * @param {() => object|null} apiGetter
 * @param {{life: import('./_screen-life.mjs').Life, broke: (err: Error, what: string) => void}} owner
 */
export function registerScreen(apiGetter, { life, broke: onBroke }) {
  getApi = apiGetter;
  broke = onBroke;
  role = roleOf(game.user.isGM);
  screen = cleanScreen(getSetting('screenState')?.[role], role);
  const api = { getApi, redraw: () => soon(), life };
  const mine = role === 'gm' ? directorPanels(api) : { panels: [fightPanel(getApi), ...playerPanels], extra: () => [] };
  panels = new Map([...mine.panels, cardsPanel(getApi), dicePanel].filter((p) => p.who === 'both' || p.who === role).map((p) => [p.id, p]));
  extraPanels = mine.extra;

  const hooks = new Set([...panels.values()].flatMap((p) => p.hooks ?? []));
  for (const h of ['createCombat', 'updateCombat', 'deleteCombat', 'updateCombatant', 'canvasReady', CALENDAR_HOOK, 'userConnected', 'updateUser', 'chronicleTurnRibbonChanged']) hooks.add(h);
  for (const h of hooks) life.hook(h, () => soon());
  life.hook(CALENDAR_HOOK, () => { refreshSky(() => soon()); });
  // At the side behind the chat, the turn order floats as it used to.
  whenScreenAway(() => shown === 'side' && !screenTabInSight());
  for (const hook of ['changeSidebarTab', 'collapseSidebar']) life.hook(hook, () => setTimeout(renderTurnRibbon));
  life.hook(HANDS_HOOK, ({ risen } = {}) => { live.risen = risen ?? ''; if (live.pop === 'hands' && !raisedHands().length) live.pop = ''; draw(); });
  life.hook('collapseSidebar', () => setTimeout(() => draw(), 320));
  life.listen(document, 'click', onClick);
  life.listen(document, 'pointerdown', onPressAway);
  life.listen(document, 'pointerdown', onDown);
  // A browser drag of selected words or a picture would cancel ours halfway.
  for (const name of ['dragstart', 'selectstart']) life.listen(document, name, (ev) => { if (drag) ev.preventDefault(); });
  life.listen(document, 'keydown', onKey, true);
  life.listen(window, 'resize', () => { if (shown === 'loose') placeLoose(); soon(); });
  life.listen(window, 'error', (ev) => { if (oursThrew(ev.error)) broke(ev.error, 'a panel'); });
  life.atEnd(() => {
    ready = false;
    teardown();
    Object.assign(live, { pop: '', anchor: null, edit: false, palette: false, face: 'pieces', shut: false });
    whenScreenAway(() => false);
    setSideScreen(null);
  });

  ready = true;
  setSideScreen({ shown: onSideShown, open: onAsked, loose: () => go('loose') });
  draw();
  renderTurnRibbon();
  refreshSky(() => soon());
  // Turned on from the old screen's tab: that tab is the new one's side now, empty at any other size.
  if (screen.size === 'side' && !screen.folded) { if (showSideTab()) draw(); } else if (screenTabInSight()) closeScreenTab();
}
