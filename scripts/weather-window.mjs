/**
 * Chronicle Sync - the weather window: the day's weather, moving in a small
 * round window on the table, or as a badge on the calendar's timepiece.
 *
 * While the calendar shows as the globe or the hourglass, there is no window:
 * the timepiece already shows the weather moving inside it, so a small badge
 * on its rim does the window's job and travels with it. Otherwise the window
 * sits on the table like the other widgets: drag it anywhere, and the fan of
 * buttons locks it, folds it to the weather's name, or puts it away (the
 * Widgets drawer brings it back). Each person keeps their own spot.
 *
 * Clicking the window or the badge turns this person's weather at the edges
 * on or off (it keeps showing the weather either way, ringed while the edges
 * are off); the little caret opens the settings drawer. When the weather
 * changes, it rings once in the weather's colour, names it for a few seconds
 * and the window sweeps the new weather in from the windward side. Under Calm
 * or Off motion it draws one still picture and a dot waits on it instead,
 * until the pointer or focus comes to it.
 *
 * It shows while the viewed scene has a reading (the party's weather, or its
 * linked place's; never on a scene with weather off), reads only what
 * edge-weather.mjs already holds, and asks Chronicle for nothing. While nobody
 * moves the mouse or the tab is hidden, it rests (startMotionRest).
 */

import { escapeHtml } from './_escape-html.mjs';
import { weatherIconClass } from './_calendar-view-model.mjs';
import { startMotionRest } from './_map-motion-rest.mjs';
import { flashLimiter, nextStrike } from './_edge-weather.mjs';
import { drawWindow, ringColour, windWords } from './_weather-window-draw.mjs';
import { BADGE_PX, SAY_ROOM, badgeSpot, clampSpot, saysRight, windowPlace } from './_weather-window-place.mjs';
import { currentMotion } from './motion.mjs';
import { getSetting, setSetting } from './settings.mjs';
import { toggleEdgeWeather, WEATHER_CHANGE_HOOK, weatherPlanNow } from './edge-weather.mjs';
import { toggleWeatherSettings, closeWeatherSettings } from './weather-settings.mjs';
import { putAwayWidget } from './widget-drawer.mjs';
import { armRail, railFocus, railHtml, restoreRailFocus } from './widget-rail.mjs';

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.WeatherIcon.${key}`, data)
  : game.i18n.localize(`CHRONICLE.WeatherIcon.${key}`));

/** Canvas pixels across; drawn at twice the CSS size for sharp marks. */
const SIZE = 128;
/** The window's frame rate: it is small, so a low rate looks the same. */
const FPS = 15;
const SWEEP_MS = 900;
const SAY_MS = 4000;
/** How long the badge keeps following a timepiece after it moved: the globe glides into a corner. */
const FOLLOW_MS = 700;
/** Called when this person's weather window settings change (settings.mjs). */
export const WEATHER_WINDOW_HOOK = 'chronicleWeatherWindowChanged';

/** The calendar's globe or hourglass while one is on screen, else null. */
function timepiece() {
  const el = document.getElementById('chronicle-sky-clock')
    ?? document.querySelector('#chronicle-calendar-bar.ccal-hourglass');
  return el?.isConnected && el.getClientRects().length ? el : null;
}

/** The timepiece's drawn shape: the hourglass marks its glass, smaller than its element. */
function fitOf(el) {
  const shape = el.querySelector('[data-rail-fit]')?.getBoundingClientRect();
  return shape?.width && shape?.height ? shape : el.getBoundingClientRect();
}

const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });

function savedPlace() {
  return windowPlace(getSetting('weatherWindowPlace'));
}

/** Save part of the spot; the setting's change redraws the window (weatherWindowChanged). */
function savePlace(patch) {
  const was = getSetting('weatherWindowPlace');
  return setSetting('weatherWindowPlace', { ...(was && typeof was === 'object' ? was : {}), ...patch }).catch((err) => {
    console.debug('Chronicle: saving the weather window spot failed', err?.message);
  });
}

class WeatherWindow {
  constructor() {
    this.el = null;
    this.glass = null;
    this.g = null;
    this.scratch = null;
    this.mode = null;
    this.built = '';
    this.reading = null;
    this.plan = null;
    this.raf = 0;
    this.last = 0;
    this.t0 = performance.now();
    this.sweepAt = -1e9;
    this.strikes = [];
    this.flashOk = flashLimiter(3);
    this.stopRest = null;
    this.asked = 0;
    this.pending = null;
    this.drag = null;
    this.followUntil = 0;
    this._onResize = () => this.place();
    this.watchedTp = null;
    this._watch = new MutationObserver((records) => this.follow(records.some((r) => r.target !== document.body)));
  }

  /** What shows now: the badge on a timepiece, the window on the table, or nothing. */
  wanted() {
    // Put away means gone in either form; the Widgets drawer brings it back.
    if (!this.reading || getSetting('weatherWindow') === false) return null;
    return timepiece() ? 'badge' : 'window';
  }

  /** Read the reading and plan again; show, update or put the window away. */
  async refresh() {
    const ask = ++this.asked;
    const { reading, plan } = await weatherPlanNow();
    if (ask !== this.asked) return;
    this.reading = reading;
    this.plan = plan;
    this.redraw();
    // Weather arriving on a scene that had none: the window was not there to ring yet.
    if (this.el && this.pending) { const e = this.pending; this.pending = null; this.signal(e); }
  }

  /** Build or update for what shows now, without reading the weather again. */
  redraw() {
    const mode = this.wanted();
    if (!mode) {
      this.remove(false);
      // Still watched, so putting the timepiece away brings the window back.
      if (this.reading) this.watch();
      return;
    }
    this.mode = mode;
    this.ensure();
    this.label();
    this.place();
    this.run();
  }

  ensure() {
    const p = savedPlace();
    const key = this.mode === 'badge' ? 'badge' : `window${p.mini ? '-mini' : ''}${p.locked ? '-locked' : ''}`;
    if (this.el?.isConnected && this.built === key) return;
    const focused = this.el ? railFocus(this.el) : '';
    const hadFocus = this.el?.contains(document.activeElement) ? document.activeElement.className : '';
    const el = this.el?.isConnected ? this.el : document.createElement('div');
    el.id = 'chronicle-weather-window';
    el.classList.toggle('cs-wxw-badge', this.mode === 'badge');
    el.classList.toggle('cs-wxw-folded', this.mode === 'window' && p.mini);
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', t('Label'));
    const caret = `<button type="button" class="cs-wxw-caret" aria-expanded="false" aria-haspopup="dialog" aria-label="${escapeHtml(t('Title'))}">
        <i class="fa-solid fa-caret-down" aria-hidden="true"></i></button>`;
    const marks = `<span class="cs-wxw-glyph" aria-hidden="true"></span>
        <span class="cs-wxw-ring" aria-hidden="true"></span>
        <span class="cs-wxw-dot" aria-hidden="true"></span>`;
    if (this.mode === 'badge') {
      el.innerHTML = `<span class="cs-wxw-say" aria-hidden="true"></span>
        <button type="button" class="cs-wxw-glass">${marks}</button>${caret}`;
    } else if (p.mini) {
      el.innerHTML = `<span class="cs-wxw-say" aria-hidden="true"></span>
        <button type="button" class="cs-wxw-glass cs-wxw-chip">${marks}<b class="cs-wxw-name"></b></button>`;
    } else {
      el.innerHTML = `<span class="cs-wxw-say" aria-hidden="true"></span>
        <button type="button" class="cs-wxw-glass">
          <canvas width="${SIZE}" height="${SIZE}" aria-hidden="true"></canvas>
          <span class="cs-wxw-shine" aria-hidden="true"></span>${marks}
        </button>${caret}`;
    }
    if (this.mode === 'window') {
      el.insertAdjacentHTML('beforeend', railHtml({
        label: t('Label'), locked: p.locked, lock: 'cs-wxw-lock', shrink: 'cs-wxw-shrink', away: 'cs-wxw-away',
        shrinkLabel: t(p.mini ? 'Unfold' : 'Fold'),
      }));
    }
    if (!el.isConnected) {
      document.body.append(el);
      el.addEventListener('click', (ev) => this.onClick(ev));
      el.addEventListener('pointerdown', (ev) => this.onDragStart(ev));
      el.addEventListener('pointerenter', () => el.querySelector('.cs-wxw-glass')?.classList.remove('is-unseen'));
      el.addEventListener('focusin', () => el.querySelector('.cs-wxw-glass')?.classList.remove('is-unseen'));
      this.stopRest = startMotionRest(el);
      window.addEventListener('resize', this._onResize);
    }
    this.el = el;
    this.built = key;
    this.glass = el.querySelector('.cs-wxw-glass');
    const canvas = el.querySelector('canvas');
    this.g = canvas ? canvas.getContext('2d') : null;
    if (this.g && !this.scratch) this.scratch = document.createElement('canvas');
    if (this.mode === 'window') {
      armRail(el);
      restoreRailFocus(el, focused);
    }
    if (hadFocus && !focused) {
      const again = hadFocus.includes('cs-wxw-caret') ? '.cs-wxw-caret' : '.cs-wxw-glass';
      el.querySelector(again)?.focus({ preventScroll: true });
    }
    this.watch();
  }

  onClick(ev) {
    if (ev.target.closest('.cs-wxw-caret')) { toggleWeatherSettings(ev.target.closest('.cs-wxw-caret')); return; }
    if (ev.target.closest('.cs-wxw-lock')) { savePlace({ locked: !savedPlace().locked }); return; }
    if (ev.target.closest('.cs-wxw-shrink')) { this.fold(!savedPlace().mini); return; }
    if (ev.target.closest('.cs-wxw-away')) { this.putAway(); return; }
    if (ev.target.closest('.cs-wxw-chip')) { this.fold(false); return; }
    if (ev.target.closest('.cs-wxw-glass')) {
      toggleEdgeWeather()?.catch?.((err) => console.debug('Chronicle: turning the weather off or on failed', err?.message));
    }
  }

  /** Fold to the weather's name, or open back out, keeping the spot. */
  fold(mini) {
    closeWeatherSettings();
    savePlace({ mini, ...(this.el ? this.spotNow() : {}) });
  }

  /** Put it away and say where it comes back from, since nothing left on the table would. */
  async putAway() {
    closeWeatherSettings();
    await putAwayWidget('weather');
    if (getSetting('weatherWindow') === false) ui.notifications.info(t('PutAwayDone'));
  }

  /** Where the window is now, as a saved spot. */
  spotNow() {
    const r = this.el.getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top) };
  }

  onDragStart(ev) {
    if (this.mode !== 'window' || ev.button !== 0) return;
    const grip = ev.target.closest('.cs-wxw-glass');
    if (!grip || savedPlace().locked) return;
    const box = this.el.getBoundingClientRect();
    this.drag = { dx: ev.clientX - box.left, dy: ev.clientY - box.top, x0: ev.clientX, y0: ev.clientY, moved: false, id: ev.pointerId, grip };
    // Followed on the window: the window's own box lets the pointer through
    // everywhere but its buttons, so a quick drag leaves it at once.
    const move = (e) => { if (e.pointerId === this.drag?.id) this.onDragMove(e); };
    const end = (e) => {
      if (this.drag && e.pointerId !== this.drag.id) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      this.onDragEnd();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }

  onDragMove(ev) {
    const d = this.drag;
    if (!d || !this.el) return;
    // A few pixels of wobble is still a click, which turns the edges on or off.
    if (!d.moved && Math.abs(ev.clientX - d.x0) + Math.abs(ev.clientY - d.y0) < 4) return;
    // Captured by the pressed glass only once it is a drag, so a plain click still reaches it.
    if (!d.moved) {
      try { d.grip.setPointerCapture(d.id); } catch { /* the pointer already ended */ }
      closeWeatherSettings();
    }
    d.moved = true;
    const box = this.el.getBoundingClientRect();
    this.moveTo(clampSpot({ x: ev.clientX - d.dx, y: ev.clientY - d.dy }, box, viewport()));
  }

  onDragEnd() {
    if (this.drag?.moved && this.el) {
      savePlace(this.spotNow());
      // The click that ends a drag must not also turn the edges off. Not every
      // drag ends in a click, so the swallow lapses on its own.
      const swallow = (e) => e.stopPropagation();
      const el = this.el;
      el.addEventListener('click', swallow, { once: true, capture: true });
      setTimeout(() => el.removeEventListener('click', swallow, { capture: true }), 0);
    }
    this.drag = null;
  }

  moveTo({ x, y }) {
    this.el.style.left = `${x}px`;
    this.el.style.top = `${y}px`;
    this.el.style.right = 'auto';
    this.el.classList.toggle('says-right', saysRight(this.el.getBoundingClientRect()));
    this.el.classList.remove('says-below');
  }

  /** Name, state and colour, for the eye and for screen readers. */
  label() {
    if (!this.el) return;
    const on = getSetting('edgeWeatherOn') !== false;
    const name = this.reading?.preset_label || t('NoWeather');
    this.glass.classList.toggle('is-held', !on);
    if (this.el.classList.contains('cs-wxw-folded')) {
      // Folded, a click opens the window again; the edges' switch is in the window.
      this.glass.removeAttribute('aria-pressed');
      this.glass.setAttribute('aria-label', t('ChipTitle', { weather: name }));
      this.glass.title = t('ChipTitle', { weather: name });
      this.el.querySelector('.cs-wxw-name').textContent = name;
    } else {
      this.glass.setAttribute('aria-pressed', String(on));
      this.glass.setAttribute('aria-label', t('WindowLabel', { weather: name }));
      this.glass.title = t(on ? 'WindowOn' : 'WindowOff', { weather: name });
    }
    this.el.querySelector('.cs-wxw-glyph').innerHTML = `<i class="fa-solid ${weatherIconClass(this.reading?.icon)}"></i>`;
    this.el.style.setProperty('--cs-wx-c', ringColour(this.reading, this.plan));
  }

  /**
   * On a timepiece: on its rim, away from its fan. On the table: the person's
   * spot, kept on screen; with none yet, the top of the view, left of the sidebar.
   */
  place() {
    if (!this.el) return;
    if (this.mode === 'badge') {
      const tp = timepiece();
      if (!tp) { this.redraw(); return; }
      // An open month or day panel covers the rim; the badge steps aside for it.
      this.el.hidden = tp.classList.contains('csc-open');
      const at = badgeSpot(fitOf(tp), viewport(), tp.querySelectorAll('.cs-rail-btn').length || 3);
      this.moveTo(at);
      const box = tp.getBoundingClientRect();
      // The caret goes outward, off the timepiece. The name goes outward too,
      // or under the badge when the sidebar or the screen's edge leaves no room.
      const left = at.x + BADGE_PX / 2 < box.left + box.width / 2;
      this.el.classList.toggle('caret-left', left);
      const side = document.getElementById('ui-right') || document.getElementById('sidebar');
      const s = side?.getBoundingClientRect?.();
      const edge = s && s.width && s.left > window.innerWidth / 2 ? s.left : window.innerWidth;
      const roomRight = edge - (at.x + BADGE_PX + 22) >= SAY_ROOM;
      const roomLeft = at.x - 22 >= SAY_ROOM;
      this.el.classList.toggle('says-right', !left && roomRight);
      this.el.classList.toggle('says-below', left ? !roomLeft : !roomRight);
      return;
    }
    this.el.hidden = false;
    const p = savedPlace();
    if (p.x !== null) { this.moveTo(clampSpot(p, this.el.getBoundingClientRect(), viewport())); return; }
    const side = document.getElementById('ui-right') || document.getElementById('sidebar');
    const s = side?.getBoundingClientRect?.();
    const right = s && s.width && s.left > window.innerWidth / 2 ? window.innerWidth - s.left + 10 : 10;
    this.el.style.left = 'auto';
    this.el.style.top = '';
    this.el.style.right = `${right}px`;
    this.el.classList.remove('says-right');
  }

  /** Follow the timepiece as it is dragged, glides into a corner, shrinks or comes and goes. */
  watch() {
    this._watch.disconnect();
    this._watch.observe(document.body, { childList: true });
    const tp = timepiece();
    this.watchedTp = tp;
    if (tp) this._watch.observe(tp, { attributes: true, attributeFilter: ['style', 'class'] });
  }

  /** `moved` when the timepiece itself changed; other changes to the page only re-check which form shows. */
  follow(moved = true) {
    if (!this.reading) return;
    const want = this.wanted();
    if (!want && !this.mode) return;
    if (want !== this.mode || !this.el?.isConnected) { this.built = ''; this.redraw(); return; }
    if (this.mode !== 'badge') return;
    // The calendar swaps its element when it shrinks, grows or changes look.
    if (timepiece() !== this.watchedTp) { this.watch(); moved = true; }
    this.place();
    if (!moved) return;
    const already = this.followUntil > performance.now();
    this.followUntil = performance.now() + FOLLOW_MS;
    if (already) return;
    const step = () => {
      if (!this.el || this.mode !== 'badge') return;
      this.place();
      if (performance.now() < this.followUntil) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /** Words for the pill: the weather's name and, if there is any, its wind. */
  sayText() {
    const name = escapeHtml(this.reading?.preset_label || t('NoWeather'));
    const w = windWords(this.reading);
    if (!w) return `<b>${name}</b>`;
    const strength = t(`Wind.${w.strength}`);
    const more = w.from ? t('WindFrom', { wind: strength, from: t(`Dir.${w.from}`) }) : strength;
    return `<b>${name}</b> <span>· ${escapeHtml(more)}</span>`;
  }

  /** The weather changed on this scene (edge-weather.mjs works out when). */
  signal({ signal, reading }) {
    if (!this.el) {
      // Only weather arriving on a scene that had none waits to ring; a window put away does not ring later.
      if (!this.reading) this.pending = { signal, reading };
      return;
    }
    // The change arrives before refresh() has read it; name the new weather, not the old.
    if (reading) this.reading = reading;
    if (signal === 'dot') { this.glass.classList.add('is-unseen'); return; }
    const say = this.el.querySelector('.cs-wxw-say');
    say.innerHTML = this.sayText();
    this.el.classList.add('is-saying');
    clearTimeout(this._say);
    this._say = setTimeout(() => this.el?.classList.remove('is-saying'), SAY_MS);
    this.glass.classList.remove('is-flashing');
    void this.glass.offsetWidth;
    this.glass.classList.add('is-flashing');
    clearTimeout(this._ring);
    this._ring = setTimeout(() => this.glass?.classList.remove('is-flashing'), 950);
    this.sweepAt = performance.now();
    this.last = 0;
  }

  /** Moving under full motion; one still picture otherwise. Only the open window has a picture. */
  run() {
    if (!this.g) { this.stop(); return; }
    if (currentMotion() !== 'full') {
      this.stop();
      this.paint(performance.now(), true);
      return;
    }
    if (this.raf) return;
    const tick = (now) => {
      this.raf = requestAnimationFrame(tick);
      if (document.hidden || this.el?.classList.contains('cs-motion-rest')) return;
      if (now - this.last < 1000 / FPS - 2) return;
      this.last = now;
      this.paint(now, false);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  paint(now, still) {
    if (!this.g) return;
    let flash = 0;
    const k = this.plan?.flash || 0;
    if (k && !still) {
      if (!this.strikes.length) this.strikes = nextStrike(now, k, Math.random());
      if (now >= this.strikes[0]) {
        const at = this.strikes.shift();
        if (now - at < 90 && this.flashOk(now)) flash = k;
      }
    }
    const since = now - this.sweepAt;
    drawWindow(this.g, this.plan, still ? 0 : (now - this.t0) / 1000, SIZE, {
      flash,
      sweep: !still && since < SWEEP_MS ? since / SWEEP_MS : null,
      sweepColour: ringColour(this.reading, this.plan),
      scratch: this.scratch,
    });
  }

  /** Take it off the table; `all` also forgets the weather (the scene went away). */
  remove(all = true) {
    if (all) { this.asked++; this.pending = null; this.reading = null; }
    this.stop();
    this.stopRest?.();
    this.stopRest = null;
    clearTimeout(this._say);
    clearTimeout(this._ring);
    window.removeEventListener('resize', this._onResize);
    if (this.el) closeWeatherSettings();
    this.el?.remove();
    this.el = null;
    this.glass = null;
    this.g = null;
    this.mode = null;
    this.built = '';
    this._watch.disconnect();
  }
}

let win = null;

/** Start the weather window on every client. Call once at ready, after registerEdgeWeather. */
export function registerWeatherWindow() {
  win = new WeatherWindow();
  const refresh = () => { win.refresh().catch((err) => console.debug('Chronicle Sync | weather window', err?.message)); };
  Hooks.on('canvasReady', refresh);
  Hooks.on('canvasTearDown', () => win.remove());
  Hooks.on('chronicleSyncSceneWeather', refresh);
  Hooks.on(WEATHER_CHANGE_HOOK, (e) => win.signal(e || {}));
  Hooks.on('collapseSidebar', () => setTimeout(() => win.place(), 50));
  Hooks.on(WEATHER_WINDOW_HOOK, weatherWindowChanged);
  Hooks.on('updateSetting', (s) => {
    const key = s?.key ?? '';
    if (key.includes('.edgeWeather')) win.label();
  });
  // The motion setting is a client setting, which updateSetting does not report.
  new MutationObserver(() => { if (win.el) { win.stop(); win.run(); } })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-cs-motion'] });
  if (globalThis.canvas?.ready) refresh();
}

/** The window's own settings changed: put away, put back, moved, folded or locked. */
function weatherWindowChanged() {
  if (!win) return;
  if (win.reading) win.redraw();
  else win.refresh().catch((err) => console.debug('Chronicle Sync | weather window', err?.message));
}
