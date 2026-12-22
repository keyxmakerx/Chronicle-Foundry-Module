/**
 * Chronicle Sync - the weather window: a small round window at the top of the
 * view, just left of Foundry's sidebar, with the day's weather moving in it.
 *
 * Clicking the glass turns this person's weather at the edges on or off (the
 * window keeps showing the weather either way, ringed while the edges are
 * off); the little caret beside it opens the settings drawer. When the
 * weather changes, the window rings once in the weather's colour, names it
 * for a few seconds and sweeps the new weather in from the windward side.
 * Under Calm or Off motion it draws one still picture and a dot waits on it
 * instead, until the pointer or focus comes to it.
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
import { currentMotion } from './motion.mjs';
import { getSetting } from './settings.mjs';
import { toggleEdgeWeather, WEATHER_CHANGE_HOOK, weatherPlanNow } from './edge-weather.mjs';
import { toggleWeatherSettings, closeWeatherSettings } from './weather-settings.mjs';

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.WeatherIcon.${key}`, data)
  : game.i18n.localize(`CHRONICLE.WeatherIcon.${key}`));

/** Canvas pixels across; drawn at twice the CSS size for sharp marks. */
const SIZE = 128;
/** The window's frame rate: it is small, so a low rate looks the same. */
const FPS = 15;
const SWEEP_MS = 900;
const SAY_MS = 4000;

class WeatherWindow {
  constructor() {
    this.el = null;
    this.glass = null;
    this.g = null;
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
    this._onResize = () => this.place();
  }

  /** Read the reading and plan again; show, update or put the window away. */
  async refresh() {
    const ask = ++this.asked;
    const { reading, plan } = await weatherPlanNow();
    if (ask !== this.asked) return;
    this.reading = reading;
    this.plan = plan;
    if (!reading) { this.remove(); return; }
    this.ensure();
    this.label();
    this.place();
    this.run();
    // Weather arriving on a scene that had none: the window was not there to ring yet.
    if (this.pending) { const e = this.pending; this.pending = null; this.signal(e); }
  }

  ensure() {
    if (this.el?.isConnected) return;
    const el = document.createElement('div');
    el.id = 'chronicle-weather-window';
    el.innerHTML = `
      <span class="cs-wxw-say" aria-hidden="true"></span>
      <button type="button" class="cs-wxw-glass">
        <canvas width="${SIZE}" height="${SIZE}" aria-hidden="true"></canvas>
        <span class="cs-wxw-shine" aria-hidden="true"></span>
        <span class="cs-wxw-glyph" aria-hidden="true"></span>
        <span class="cs-wxw-ring" aria-hidden="true"></span>
        <span class="cs-wxw-dot" aria-hidden="true"></span>
      </button>
      <button type="button" class="cs-wxw-caret" aria-expanded="false" aria-haspopup="dialog">
        <i class="fa-solid fa-caret-down" aria-hidden="true"></i>
      </button>`;
    document.body.append(el);
    this.el = el;
    this.glass = el.querySelector('.cs-wxw-glass');
    this.g = el.querySelector('canvas').getContext('2d');
    this.glass.addEventListener('click', () => {
      toggleEdgeWeather()?.catch?.((err) => console.debug('Chronicle: turning the weather off or on failed', err?.message));
    });
    const caret = el.querySelector('.cs-wxw-caret');
    caret.setAttribute('aria-label', t('Title'));
    caret.addEventListener('click', () => toggleWeatherSettings(caret));
    const seen = () => this.glass.classList.remove('is-unseen');
    this.glass.addEventListener('pointerenter', seen);
    this.glass.addEventListener('focus', seen);
    this.stopRest = startMotionRest(el);
    window.addEventListener('resize', this._onResize);
  }

  /** Name, state and colour, for the eye and for screen readers. */
  label() {
    if (!this.el) return;
    const on = getSetting('edgeWeatherOn') !== false;
    const name = this.reading?.preset_label || t('NoWeather');
    this.glass.classList.toggle('is-held', !on);
    this.glass.setAttribute('aria-pressed', String(on));
    this.glass.setAttribute('aria-label', t('WindowLabel', { weather: name }));
    this.glass.title = t(on ? 'WindowOn' : 'WindowOff', { weather: name });
    this.el.querySelector('.cs-wxw-glyph').innerHTML = `<i class="fa-solid ${weatherIconClass(this.reading?.icon)}"></i>`;
    this.el.style.setProperty('--cs-wx-c', ringColour(this.reading, this.plan));
  }

  /** Top of the view, left of the sidebar; steps left of the calendar globe if it sits there. */
  place() {
    if (!this.el) return;
    const side = document.getElementById('ui-right') || document.getElementById('sidebar');
    const s = side?.getBoundingClientRect?.();
    let right = s && s.width && s.left > window.innerWidth / 2 ? window.innerWidth - s.left + 10 : 10;
    const globe = document.getElementById('chronicle-sky-clock')?.getBoundingClientRect?.();
    if (globe && globe.width && globe.top < 90 && globe.right > window.innerWidth - right - 100) {
      right = Math.max(right, window.innerWidth - globe.left + 8);
    }
    this.el.style.right = `${right}px`;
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
    if (!this.el) { this.pending = { signal, reading }; return; }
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

  /** Moving under full motion; one still picture otherwise. */
  run() {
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
    });
  }

  remove() {
    this.asked++;
    this.pending = null;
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
  Hooks.on('updateSetting', (s) => {
    const key = s?.key ?? '';
    if (key.includes('.edgeWeather')) win.label();
  });
  // The motion setting is a client setting, which updateSetting does not report.
  new MutationObserver(() => { if (win.el) { win.stop(); win.run(); } })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-cs-motion'] });
  if (globalThis.canvas?.ready) refresh();
}
