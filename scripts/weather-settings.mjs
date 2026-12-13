/**
 * Chronicle Sync - each person's weather settings, in a small drawer that
 * hangs from the weather icon.
 *
 * Everything here is a client setting (settings.mjs): on or off, quality,
 * how far in the frame reaches and whether the icon flashes on a change.
 * Foundry's own settings list holds the same four, for anyone who has put
 * the icon away. The drawer reads the reading edge-weather.mjs already
 * holds; it asks Chronicle for nothing.
 */

import { escapeHtml } from './_escape-html.mjs';
import { weatherIconClass } from './_calendar-view-model.mjs';
import { currentMotion } from './motion.mjs';
import { getSetting, setSetting } from './settings.mjs';
import { edgeWeatherNow } from './edge-weather.mjs';

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.WeatherIcon.${key}`, data)
  : game.i18n.localize(`CHRONICLE.WeatherIcon.${key}`));

const QUALITIES = ['auto', 'high', 'medium', 'low'];
const REACHES = ['thin', 'medium', 'wide'];

/** @type {HTMLElement|null} */
let drawer = null;
/** @type {HTMLElement|null} */
let anchor = null;

function segment(key, setting, values, labelKey) {
  const now = getSetting(setting);
  const buttons = values.map((v) => {
    const label = game.i18n.localize(`CHRONICLE.Settings.${labelKey}.${v.charAt(0).toUpperCase()}${v.slice(1)}`)
      .replace(/\s*\(.*\)$/, '');
    return `<button type="button" data-set="${setting}" data-value="${v}" aria-pressed="${now === v}">${escapeHtml(label)}</button>`;
  }).join('');
  return `<div class="cs-wx-seg" role="group" aria-label="${escapeHtml(t(key))}">${buttons}</div>`;
}

function html() {
  const { reading, on } = edgeWeatherNow();
  const calm = currentMotion() !== 'full';
  const scene = globalThis.canvas?.scene;
  const name = reading?.preset_label || t('NoWeather');
  return `
    <div class="cs-wx-head">
      <span class="cs-wx-glyph"><i class="fa-solid ${weatherIconClass(reading?.icon)}" aria-hidden="true"></i></span>
      <div><b>${escapeHtml(name)}</b><small>${escapeHtml(t('Where', { scene: scene?.navName || scene?.name || '' }))}</small></div>
    </div>
    <label class="cs-wx-row"><span>${escapeHtml(t('On'))}</span>
      <span class="cs-switch"><input type="checkbox" data-set="edgeWeatherOn" ${on ? 'checked' : ''}><i aria-hidden="true"></i></span></label>
    <div class="cs-wx-row cs-wx-col"><span>${escapeHtml(t('Quality'))}</span>${segment('Quality', 'edgeWeather', QUALITIES, 'EdgeWeather')}
      <small>${escapeHtml(calm ? t('QualityCalm') : t('QualityAuto'))}</small></div>
    <div class="cs-wx-row cs-wx-col"><span>${escapeHtml(t('Reach'))}</span>${segment('Reach', 'edgeWeatherReach', REACHES, 'EdgeWeatherReach')}</div>
    <label class="cs-wx-row"><span>${escapeHtml(t('Flash'))}<small>${escapeHtml(calm ? t('FlashCalm') : t('FlashFull'))}</small></span>
      <span class="cs-switch"><input type="checkbox" data-set="edgeWeatherFlash" ${getSetting('edgeWeatherFlash') !== false ? 'checked' : ''}><i aria-hidden="true"></i></span></label>`;
}

function redraw() {
  if (!drawer) return;
  const focused = document.activeElement?.dataset?.set ? `[data-set="${document.activeElement.dataset.set}"]${document.activeElement.dataset.value ? `[data-value="${document.activeElement.dataset.value}"]` : ''}` : null;
  drawer.innerHTML = html();
  if (focused) drawer.querySelector(focused)?.focus();
}

async function onInput(e) {
  const el = e.target.closest('[data-set]');
  if (!el) return;
  const key = el.dataset.set;
  const value = el.type === 'checkbox' ? el.checked : el.dataset.value;
  await setSetting(key, value).catch((err) => console.debug('Chronicle: saving a weather setting failed', err?.message));
  redraw();
}

function onOutside(e) {
  if (!drawer || drawer.contains(e.target) || anchor?.contains(e.target)) return;
  closeWeatherSettings();
}

function onKey(e) {
  if (e.key !== 'Escape' || !drawer) return;
  e.stopPropagation();
  closeWeatherSettings(true);
}

/** Where the drawer hangs: under the anchor, kept on screen. */
function place() {
  if (!drawer || !anchor) return;
  const a = anchor.getBoundingClientRect();
  const w = drawer.offsetWidth || 300;
  const h = drawer.offsetHeight || 320;
  const left = Math.max(8, Math.min(window.innerWidth - w - 8, a.right - w));
  const below = a.bottom + 8;
  const top = below + h > window.innerHeight - 8 ? Math.max(8, a.top - h - 8) : below;
  Object.assign(drawer.style, { left: `${left}px`, top: `${top}px` });
  drawer.style.transformOrigin = `${a.left + a.width / 2 - left}px ${top >= below ? 0 : h}px`;
}

/** Open the drawer from `from`, the element that opened it, or close it if it is open there already. */
export function toggleWeatherSettings(from) {
  if (drawer && anchor === from) { closeWeatherSettings(true); return; }
  closeWeatherSettings();
  anchor = from;
  drawer = document.createElement('div');
  drawer.id = 'chronicle-weather-settings';
  drawer.className = 'cs-wx-drawer';
  drawer.setAttribute('role', 'dialog');
  drawer.setAttribute('aria-label', t('Title'));
  drawer.innerHTML = html();
  drawer.addEventListener('click', (e) => { if (e.target.closest('button[data-set]')) onInput(e); });
  drawer.addEventListener('change', onInput);
  drawer.addEventListener('keydown', onKey);
  document.body.append(drawer);
  place();
  requestAnimationFrame(() => drawer?.classList.add('open'));
  from?.setAttribute('aria-expanded', 'true');
  document.addEventListener('pointerdown', onOutside, true);
  window.addEventListener('resize', place);
  drawer.querySelector('input,button')?.focus({ preventScroll: true });
}

/** Put the drawer away; `refocus` hands focus back to what opened it. */
export function closeWeatherSettings(refocus = false) {
  if (!drawer) return;
  document.removeEventListener('pointerdown', onOutside, true);
  window.removeEventListener('resize', place);
  const el = drawer;
  drawer = null;
  el.classList.remove('open');
  setTimeout(() => el.remove(), currentMotion() === 'full' ? 180 : 0);
  anchor?.setAttribute('aria-expanded', 'false');
  if (refocus) anchor?.focus?.();
  anchor = null;
}

/** Keep an open drawer true to the settings and the weather when either changes elsewhere. */
export function registerWeatherSettings() {
  Hooks.on('chronicleSyncSceneWeather', redraw);
  Hooks.on('canvasTearDown', () => closeWeatherSettings());
}
