/**
 * Chronicle Sync - Table tools
 *
 * The GM's window for what acts on this Foundry world's scenes, tokens and
 * chat, which Chronicle's page can't. The world, the party's state, rules and
 * reveals are on Chronicle's own DM Screen (chronicle-screen.mjs), one word
 * away at the end of the tab row; they are not drawn here, so nothing here
 * can fall behind that page. Each tab reads what it needs and says so itself
 * when it can't, so one failed read never takes the others with it.
 *
 * Opening it plays the site's opening: a d20 rolls out of the toolbar
 * button, lands on 20, and the window rises out of it while the faces fall
 * and settle. One click or Escape skips it; reduced motion gets a fade.
 * Nothing loops. GM only. Its Encounters tab (encounters.mjs) loads a planned fight as a roster for the scene, Cast
 * (dm-cast.mjs) lists the scene's NPCs and Party (dm-party.mjs) shows the
 * shared stashes and the shops. Tables (dm-tables.mjs) rolls Chronicle's
 * rolling tables, Trackers (dm-trackers.mjs) shows the page trackers and
 * Waiting (dm-waiting.mjs) answers the Homebrew asks, with a count on its tab,
 * and Cards (dm-cards.mjs) draws and deals from Chronicle's card decks.
 */

import { currentMotion } from './motion.mjs';
import { openScreenTab } from './chronicle-screen.mjs';
import { EncountersPane } from './encounters.mjs';
import { CastPane } from './dm-cast.mjs';
import { PartyPane } from './dm-party.mjs';
import { TablesPane } from './dm-tables.mjs';
import { TrackersPane } from './dm-trackers.mjs';
import { WaitingPane } from './dm-waiting.mjs';
import { CardsPane } from './dm-cards.mjs';
import { waitingCount } from './hero-requests.mjs';
import { ASKS_HOOK } from './homebrew-asks.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const t = (key) => game.i18n.localize(`CHRONICLE.DMScreen.${key}`);

// The die is ten flat facets: a hexagon split around the centre face, in
// percentages of the die box, so each facet can fall on its own.
const H = [[50, 3], [93, 27], [93, 73], [50, 97], [7, 73], [7, 27]];
const T = [[50, 24], [77, 67], [23, 67]];
const FACETS = [
  { p: [T[0], T[1], T[2]], shade: 0, face: true },
  { p: [H[5], H[0], T[0]], shade: 18 }, { p: [H[0], H[1], T[0]], shade: 10 },
  { p: [H[1], T[1], T[0]], shade: -8 }, { p: [H[1], H[2], T[1]], shade: -18 },
  { p: [H[2], H[3], T[1]], shade: -24 }, { p: [H[3], T[2], T[1]], shade: -12 },
  { p: [H[3], H[4], T[2]], shade: -20 }, { p: [H[4], H[5], T[2]], shade: -4 },
  { p: [H[5], T[0], T[2]], shade: 6 },
];
const DIE = 120; // px
const BREAK = 1560; // ms: the screen pushes out and the die comes apart
const FADE = BREAK + 1900;

const reduceMotion = () => currentMotion() !== 'full';

/** The toolbar button the die rolls out of, or null when it isn't drawn. */
function toolButton() {
  return document.querySelector('[data-tool="table-tools"]');
}

function centerOf(el) {
  const r = el?.getBoundingClientRect?.();
  if (!r || !r.width) return null;
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** @type {DMScreenWindow|null} */
let screen = null;

/**
 * Open Table tools, or bring it forward when it is already open.
 * @param {() => import('./api-client.mjs').ChronicleAPI|null} getApi
 * @param {{tab?: string}} [opts] - a tab to land on, such as `trackers` or `waiting`
 */
export function openDMScreen(getApi, { tab = '' } = {}) {
  if (!game.user.isGM) return;
  if (screen?.rendered) {
    screen.bringToFront?.();
    if (tab) screen.showTab(tab);
    return;
  }
  screen = new DMScreenWindow(getApi);
  if (tab) screen._tab = tab;
  screen.render({ force: true });
}

class DMScreenWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: 'chronicle-dm-screen',
    classes: ['chronicle-dm-screen'],
    window: { title: 'CHRONICLE.DMScreen.Title', icon: 'fa-solid fa-dice-d20', resizable: true },
    position: { width: 700, height: 'auto' },
    actions: {
      dmsTab: DMScreenWindow._onTab,
      toScreen: DMScreenWindow._onToScreen,
    },
  };

  static PARTS = {
    screen: { template: 'modules/chronicle-sync/templates/dm-screen.hbs' },
  };

  constructor(getApi) {
    super();
    this._tab = 'encounters';
    this._encounters = new EncountersPane(getApi);
    this._cast = new CastPane();
    this._party = new PartyPane();
    this._tables = new TablesPane(getApi);
    this._trackers = new TrackersPane(getApi);
    this._waiting = new WaitingPane();
    this._cards = new CardsPane(getApi);
    this._asksHook = Hooks.on(ASKS_HOOK, () => this._badge());
    this._fx = { anims: [], nodes: [], raf: 0, playing: false, onKey: null };
  }

  /** @override */
  _onRender(context, options) {
    super._onRender?.(context, options);
    const root = this.element.querySelector('[data-dms-root]');
    if (!root) return;
    this.showTab(this._tab);
    const encounters = root.querySelector('[data-dms-enc]');
    if (encounters) this._encounters.mount(encounters);
    const cast = root.querySelector('[data-dms-cast]');
    if (cast) this._cast.mount(cast);
    const party = root.querySelector('[data-dms-partytab]');
    if (party) this._party.mount(party);
    const tables = root.querySelector('[data-dms-tables]');
    if (tables) this._tables.mount(tables);
    const trackers = root.querySelector('[data-dms-trackers]');
    if (trackers) this._trackers.mount(trackers);
    const waiting = root.querySelector('[data-dms-waiting-tab]');
    if (waiting) this._waiting.mount(waiting);
    const cards = root.querySelector('[data-dms-cards]');
    if (cards) this._cards.mount(cards);
    this._badge();
    if (options.isFirstRender) this._playOpening(root);
  }

  /** Switch to a tab by name; an unknown name leaves the screen as it is. */
  showTab(name) {
    const btn = this.element?.querySelector(`[data-action="dmsTab"][data-tab="${name}"]`);
    if (!btn) return;
    this._tab = name;
    selectTab(this.element, btn);
  }

  /** The count of waiting asks on the Waiting tab. */
  _badge() {
    const badge = this.element?.querySelector('[data-dms-badge]');
    if (!badge) return;
    const n = waitingCount();
    badge.hidden = n === 0;
    badge.textContent = String(n);
    badge.setAttribute('aria-label', game.i18n.format('CHRONICLE.HomebrewAsk.Count', { n }));
  }

  // ---- Opening and closing -------------------------------------------

  _anim(target, frames, opts) {
    const a = target.animate(frames, { fill: 'backwards', easing: 'cubic-bezier(.2,.8,.2,1)', ...opts });
    this._fx.anims.push(a);
    return a;
  }

  /** A full-window layer for the die; a click on it skips the opening. */
  _fxLayer() {
    const layer = document.createElement('div');
    layer.className = 'chronicle-dms-fx';
    const skip = document.createElement('span');
    skip.className = 'dms-skip';
    skip.textContent = t('Skip');
    layer.append(skip);
    layer.addEventListener('click', () => this._finish());
    document.body.append(layer);
    this._fx.nodes.push(layer);
    return layer;
  }

  _buildDie(layer, x, y) {
    const wrap = document.createElement('div');
    wrap.className = 'dms-die';
    wrap.style.left = `${x - DIE / 2}px`;
    wrap.style.top = `${y - DIE / 2}px`;
    const pieces = FACETS.map((f) => {
      const el = document.createElement('div');
      el.className = 'dms-piece';
      el.style.clipPath = `polygon(${f.p.map(([a, b]) => `${a}% ${b}%`).join(',')})`;
      el.style.filter = `brightness(${100 + f.shade}%)`;
      if (f.face) {
        const b = document.createElement('b');
        b.textContent = '20';
        el.append(b);
      }
      const cx = (f.p[0][0] + f.p[1][0] + f.p[2][0]) / 3;
      const cy = (f.p[0][1] + f.p[1][1] + f.p[2][1]) / 3;
      el.style.transformOrigin = `${cx}% ${cy}%`;
      wrap.append(el);
      return { el, cx, cy, face: !!f.face };
    });
    layer.append(wrap);
    return { wrap, pieces };
  }

  // The faces are knocked loose by the rising screen, fall under gravity,
  // bounce on the bottom of the window, slide to rest, then fade.
  _shatter(die, start) {
    const W = window.innerWidth;
    const Hh = window.innerHeight;
    const wl = parseFloat(die.wrap.style.left);
    const wt = parseFloat(die.wrap.style.top);
    const bodies = die.pieces.map((p) => {
      const px = (p.cx / 100) * DIE;
      const py = (p.cy / 100) * DIE;
      const r = p.face ? 16 : 11;
      return {
        el: p.el, x: 0, y: 0, a: 0,
        vx: (p.cx - 50) * 9 + (Math.random() - 0.5) * 90,
        vy: (p.cy - 50) * 7 - 420 - Math.random() * 260,
        va: (Math.random() < 0.5 ? -1 : 1) * (240 + Math.random() * 420),
        floor: Hh - 6 - r - (wt + py),
        xmin: -(wl + px) + r,
        xmax: W - (wl + px) - r,
      };
    });
    let last = start;
    const step = (now) => {
      const time = now - start;
      const dt = Math.min(0.033, (now - last) / 1000);
      last = now;
      if (time >= BREAK) {
        for (const b of bodies) {
          b.vy += 2400 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.a += b.va * dt;
          if (b.y > b.floor) {
            b.y = b.floor;
            if (b.vy > 90) { b.vy = -b.vy * 0.42; b.vx *= 0.7; b.va = -b.va * 0.5 + b.vx * 0.6; }
            else { b.vy = 0; b.vx *= 0.86; b.va *= 0.8; }
          }
          if (b.x < b.xmin) { b.x = b.xmin; b.vx = -b.vx * 0.5; }
          if (b.x > b.xmax) { b.x = b.xmax; b.vx = -b.vx * 0.5; }
          b.el.style.transform = `translate(${b.x.toFixed(1)}px,${b.y.toFixed(1)}px) rotate(${b.a.toFixed(1)}deg)`;
          b.el.style.opacity = time < FADE ? 1 : Math.max(0, 1 - (time - FADE) / 700);
        }
      }
      if (time < FADE + 700) this._fx.raf = requestAnimationFrame(step);
      else this._clearFx();
    };
    this._fx.raf = requestAnimationFrame(step);
  }

  _playOpening(root) {
    const win = this.element;
    if (reduceMotion()) {
      if (currentMotion() === 'calm') this._anim(win, [{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
      return;
    }
    this._setPlaying(true);
    const layer = this._fxLayer();
    const box = win.getBoundingClientRect();
    const cx = box.left + box.width / 2;
    const cy = box.top + Math.min(box.height * 0.42, 360);
    const from = centerOf(toolButton()) ?? { x: 40, y: window.innerHeight / 2 };
    const die = this._buildDie(layer, cx, cy);
    const sx = from.x - cx;
    const sy = from.y - cy;
    this._anim(die.wrap, [
      { transform: `translate(${sx}px,${sy}px) rotate(-30deg) scale(.25)`, opacity: 0 },
      { transform: `translate(${sx * 0.55}px,${sy * 0.55 - 70}px) rotate(260deg) scale(.8)`, opacity: 1, offset: 0.3 },
      { transform: 'translate(0,0) rotate(520deg) scale(1)', offset: 0.58 },
      { transform: 'translate(0,-34px) rotate(610deg) scale(1)', offset: 0.7 },
      { transform: 'translate(0,0) rotate(700deg) scale(1)', offset: 0.82 },
      { transform: 'translate(0,-8px) rotate(715deg) scale(1)', offset: 0.9 },
      { transform: 'translate(0,0) rotate(720deg) scale(1)', opacity: 1 },
    ], { duration: 1150, easing: 'cubic-bezier(.3,.6,.4,1)', fill: 'both' });
    // A beat so the 20 reads, then a small tremor as it gives way.
    this._anim(die.wrap, [{ translate: '0 0' }, { translate: '-2px 0' }, { translate: '2px 1px' }, { translate: '-1px 0' }, { translate: '0 0' }],
      { duration: 200, delay: 1340, easing: 'linear', composite: 'add' });
    this._shatter(die, performance.now());
    this._unfold(win, root, cx, cy, BREAK);
  }

  // The window rises out of where the die stood, and its panel swings up.
  _unfold(win, root, fromX, fromY, delay) {
    const rect = win.getBoundingClientRect();
    const dx = fromX - (rect.left + rect.width / 2);
    const dy = fromY - (rect.top + rect.height / 2);
    const rise = this._anim(win, [
      { transform: `translate(${dx}px,${dy}px) scale(.1)`, opacity: 0 },
      { transform: `translate(${dx * 0.6}px,${dy * 0.6}px) scale(.22)`, opacity: 1, offset: 0.2 },
      { transform: `translate(${dx * 0.3}px,${dy * 0.3}px) scale(.6)`, opacity: 1, offset: 0.55 },
      { transform: 'none', opacity: 1 },
    ], { duration: 950, delay, easing: 'cubic-bezier(.3,.5,.3,1)' });
    const leaf = root.querySelector('[data-dms-leaf]');
    if (leaf) this._anim(leaf, [{ transform: 'rotateX(-80deg)' }, { transform: 'rotateX(-80deg)', offset: 0.15 }, { transform: 'rotateX(6deg)', offset: 0.8 }, { transform: 'none' }], { duration: 800, delay });
    rise.onfinish = () => this._setPlaying(false);
  }

  _setPlaying(on) {
    const fx = this._fx;
    fx.playing = on;
    if (on && !fx.onKey) {
      // Escape skips the opening instead of closing the window.
      fx.onKey = (e) => {
        if (e.key !== 'Escape' || !fx.playing) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        this._finish();
      };
      window.addEventListener('keydown', fx.onKey, true);
    }
    if (!on) {
      if (fx.onKey) window.removeEventListener('keydown', fx.onKey, true);
      fx.onKey = null;
      // The falling faces may still be settling; only the skip hint goes.
      fx.nodes.forEach((n) => { n.style.pointerEvents = 'none'; n.querySelector('.dms-skip')?.remove(); });
    }
  }

  _clearFx() {
    if (this._fx.raf) cancelAnimationFrame(this._fx.raf);
    this._fx.raf = 0;
    this._fx.nodes.forEach((n) => n.remove());
    this._fx.nodes = [];
  }

  // Skip: jump every animation to its end and clear the falling pieces.
  _finish() {
    this._clearFx();
    for (const a of this._fx.anims) {
      try { a.finish(); } catch { /* already gone */ }
    }
    this._fx.anims = [];
    this._setPlaying(false);
  }

  _stopAll() {
    this._clearFx();
    for (const a of this._fx.anims) {
      try { a.cancel(); } catch { /* already gone */ }
    }
    this._fx.anims = [];
    this._setPlaying(false);
  }

  /** @override */
  _onClose(options) {
    this._encounters.destroy();
    this._cast.destroy();
    this._party.destroy();
    this._tables.destroy();
    this._trackers.destroy();
    this._waiting.destroy();
    this._cards.destroy();
    Hooks.off(ASKS_HOOK, this._asksHook);
    super._onClose?.(options);
  }

  /** @override Fold back into the toolbar button, as the site does. */
  async close(options = {}) {
    this._stopAll();
    const win = this.element;
    const to = centerOf(toolButton());
    if (!this.rendered || !win || !to || reduceMotion() || options.animate === false) return super.close(options);
    const rect = win.getBoundingClientRect();
    const dx = to.x - (rect.left + rect.width / 2);
    const dy = to.y - (rect.top + rect.height / 2);
    const a = win.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${dx}px,${dy}px) scale(.1)`, opacity: 0 }],
      { duration: 380, easing: 'cubic-bezier(.5,0,.75,0)', fill: 'forwards' });
    await a.finished.catch(() => {});
    return super.close({ ...options, animate: false });
  }

  static _onTab(_event, target) {
    this._tab = target.dataset.tab;
    selectTab(this.element, target);
  }

  static _onToScreen() {
    openScreenTab();
  }
}

function selectTab(root, tab) {
  const name = tab.dataset.tab;
  root.querySelectorAll('[data-action="dmsTab"]').forEach((b) => {
    b.setAttribute('aria-selected', b === tab ? 'true' : 'false');
  });
  root.querySelectorAll('[data-dms-pane]').forEach((p) => {
    p.hidden = p.dataset.dmsPane !== name;
  });
}
