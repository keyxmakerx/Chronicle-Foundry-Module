/**
 * Chronicle Sync - Built-in calendar
 *
 * Chronicle's own calendar inside Foundry, in the look each person picks: a
 * thin strip with the date, time and weather over a tiny live sky, which
 * anyone can drag anywhere, the Sky Clock (`sky-clock.mjs`), a glass globe
 * in a corner, or the hourglass (`hourglass.mjs`), a small 3D glass with the
 * sky above the day's sand. Each shrinks to a small globe (the spot, look and
 * size are kept per person). Clicking the strip's date opens Chronicle's
 * calendar window, or the month for a person who isn't connected; the
 * hourglass opens a day panel that leads to both. In the month each day up to
 * today shows its sky and weather. The GM's strip has small arrows that step
 * an hour, and the month has Set date and Add
 * event; all of it writes to Chronicle through CalendarSync. Players draw
 * from the `calendarSnapshot` world setting the GM's client publishes
 * (players hold no key). Events stay Chronicle's own: nothing here creates a
 * Foundry document.
 */

import { escapeHtml as esc, noticeText } from './_escape-html.mjs';
import { getSetting, setSetting } from './settings.mjs';
import { promptDialog } from './_dialogs.mjs';
import { openCalendarWindow } from './player-notebook.mjs';
import { currentMotion } from './motion.mjs';
import { SkyClock } from './sky-clock.mjs';
import { Hourglass } from './hourglass.mjs';
import { momentsOf } from './_hourglass.mjs';
import { putAwayWidget } from './widget-drawer.mjs';
import { armRail, fitRail, railFocus, railHtml, restoreRailFocus } from './widget-rail.mjs';

/** Put the calendar away and say where it comes back from, since nothing left on the table would. */
async function putAway() {
  closeMonth();
  await putAwayWidget('calendar');
  ui.notifications.info(t('PutAwayDone'));
}
import {
  clampPlace, comingUpEvents, daySky, expandOccurrences, formatDate, formatTemperature, formatTime,
  isUsableSnapshot, marksOn, monthGrid, monthLines, monthName, moonSvg, movedFrom, shiftMonth, skyGradient,
  skyParticles, snapshotEntries, weatherIconClass,
} from './_calendar-view-model.mjs';

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.CalendarBar.${key}`, data)
  : game.i18n.localize(`CHRONICLE.CalendarBar.${key}`));

/** Fired on this client when the date, sky or events it shows may have changed. */
export const CALENDAR_HOOK = 'chronicleCalendarChanged';

/** Time without a pointer or key before the mini sky comes to rest. */
const REST_AFTER_MS = 20000;

/** @type {import('./calendar-sync.mjs').CalendarSync|null} the GM's live source. */
let source = null;
/** @type {HTMLElement|null} */
let wid = null;
/** @type {HTMLElement|null} */
let popover = null;
/** @type {SkyClock|null} the globe, while the calendar shows as one. */
let globe = null;
/** @type {Hourglass|null} the 3D glass, while the calendar shows as one. */
let glass = null;
/** Set when the glass could not draw here (no WebGL, or three.js or the sky failed to load); the globe stands in. */
let hourglassFailed = false;
/** What the open popover shows: the month, or the hourglass's day panel. */
let popKind = 'month';
/** Month the open month view shows. */
let shown = null;
/** GM: events and day weather fetched for months outside the nearby window, keyed "y-m". */
const extraMonths = new Map();

/**
 * What to draw: the GM's live view, or the players' snapshot. Null hides
 * the calendar (sync off, no calendar, or one players may not see).
 */
function currentView() {
  return getSetting('calendarStrip') ? calendarView() : null;
}

/** The calendar this client knows, whether or not it is on the table; null with none. */
export function calendarView() {
  if (!getSetting('syncEnabled') || !getSetting('syncCalendar')) return null;
  if (game.user.isGM && source) {
    const v = source.gmView;
    if (v.calendar && v.date) {
      const info = v.dateInfo || {};
      const w = info.current_weather;
      return {
        gm: true,
        calendar: v.calendar,
        date: v.date,
        season: info.current_season || null,
        era: info.current_era || null,
        weather: w ? {
          label: w.preset_label || w.description, icon: w.icon, temperature_celsius: w.temperature_celsius,
          preset_id: w.preset_id, preset_label: w.preset_label, precipitation: w.precipitation,
          wind: w.wind, look: w.look,
        } : null,
        moons: (info.current_moon_phases || []).map((m) => ({ name: m.moon_name, phase_name: m.phase_name, phase_icon: m.phase_icon })),
        events: v.events,
        dayWeather: v.dayWeather,
        readOnly: !!(info.tracks_real_time ?? v.calendar.tracks_real_time),
      };
    }
    // Not connected: fall back to the players' snapshot, without controls.
  }
  const snap = getSetting('calendarSnapshot');
  if (!isUsableSnapshot(snap)) return null;
  return {
    gm: false, ...snap, events: snapshotEntries(snap.calendar, snap.events),
    dayWeather: snap.dayWeather || [], readOnly: true,
  };
}

/** Move Chronicle's date on for the one screen (GM): false when it could not. */
export async function stepCalendar(unit, n) {
  const v = calendarView();
  if (!v?.gm || v.readOnly || !source) return false;
  const ok = await source.step(unit, n);
  if (!ok) ui.notifications.warn(t('StepRefused'));
  return ok;
}

function particlesHtml(kind) {
  if (kind === 'none') return '';
  const n = kind === 'stars' ? 14 : 16;
  let h = '';
  for (let i = 0; i < n; i++) {
    const left = (i * (kind === 'stars' ? 7 : 13) + 3) % 98;
    if (kind === 'stars') h += `<span class="ccal-star" style="left:${left}%;top:${(i * 37) % 90}%;animation-delay:${(i % 5) * 0.6}s"></span>`;
    else h += `<span class="ccal-${kind}" style="left:${left}%;animation-delay:${(i % 8) * 0.33}s"></span>`;
  }
  return h;
}

function moreText(v) {
  const unit = getSetting('calendarTemperatureUnit') || 'C';
  const parts = [];
  if (v.season?.name) parts.push(esc(v.season.name));
  const temp = formatTemperature(v.weather?.temperature_celsius, unit);
  if (temp) parts.push(esc(temp));
  const moons = v.moons || [];
  for (const m of moons.slice(0, 3)) {
    parts.push(`${esc(m.name || '')} ${esc(m.phase_name || '')} ${moonSvg(m.phase_icon)}`);
  }
  // The strip is narrow: the rest are counted here and named in the day panel.
  if (moons.length > 3) parts.push(`+${moons.length - 3}`);
  return parts.join(' · ');
}

function stripHtml(v) {
  const arrow = (dir) => (v.gm
    ? `<button type="button" class="ccal-step" data-dir="${dir}" ${v.readOnly ? 'disabled' : ''} title="${esc(v.readOnly ? t('RealTime') : t(dir < 0 ? 'BackHour' : 'ForwardHour'))}" aria-label="${esc(t(dir < 0 ? 'BackHour' : 'ForwardHour'))}">${dir < 0 ? '&#8249;' : '&#8250;'}</button>`
    : '');
  const weather = v.weather
    ? `<i class="fa-solid ${weatherIconClass(v.weather.icon)} ccal-wx" title="${esc(v.weather.label || '')}" aria-label="${esc(v.weather.label || '')}"></i>` : '';
  const more = moreText(v);
  return `<div class="ccal-sky"></div>
    ${v.locked ? '' : `<span class="ccal-grip" title="${esc(t('Drag'))}" aria-hidden="true">&#8942;&#8942;</span>`}
    ${arrow(-1)}
    <button type="button" class="ccal-open" aria-haspopup="dialog" aria-expanded="${popover ? 'true' : 'false'}" title="${esc(t('OpenCalendar'))}">
      <b>${esc(formatDate(v.calendar, v.date))}</b> <span class="ccal-time">${esc(formatTime(v.calendar, v.date))}</span>
    </button>
    ${weather}${more ? `<span class="ccal-more">${more}</span>` : ''}
    ${arrow(1)}
    ${railHtml({ label: t('Label'), locked: v.locked, lock: 'ccal-lock', shrink: 'ccal-shrink', away: 'ccal-away', shrinkLabel: t('Shrink'), look: 'ccal-look', lookLabel: t('Look') })}`;
}

/** The person's saved spot and size; per client so each player keeps their own. */
function savedPlace() {
  const p = getSetting('calendarBarPlace');
  return p && typeof p === 'object' ? p : {};
}

function applyPlace() {
  if (!wid) return;
  const p = savedPlace();
  const box = wid.getBoundingClientRect();
  const fallback = { x: (window.innerWidth - box.width) / 2, y: 8 };
  const at = clampPlace(Number.isFinite(p.x) ? p : fallback, box, { width: window.innerWidth, height: window.innerHeight });
  wid.style.left = `${at.x}px`;
  wid.style.top = `${at.y}px`;
}

function savePlace(patch) {
  setSetting('calendarBarPlace', { ...savedPlace(), ...patch }).catch((err) => {
    console.debug('Chronicle: saving the calendar spot failed', err?.message);
  });
}

/** The person's look; an hourglass that can't draw here shows as the globe. */
function look() {
  const chosen = getSetting('calendarLook');
  return chosen === 'hourglass' && hourglassFailed ? 'globe' : chosen;
}

/** The Sky Clock shows for the globe look, and for any look while shrunk. */
function showsGlobe(place) {
  return !!place.mini || look() === 'globe';
}

/** Take the strip or the glass off the table. */
function dropWid() {
  glass?.destroy(); glass = null;
  wid?.remove(); wid = null;
}

function renderGlobe(v, place) {
  dropWid(); closeMonth();
  if (!globe) {
    globe = new SkyClock({
      t: (key, data) => (data ? game.i18n.format(`CHRONICLE.SkyClock.${key}`, data) : game.i18n.localize(`CHRONICLE.SkyClock.${key}`)),
      source,
      savePlace,
      putAway,
      pickLook: openLookMenu,
      motion: currentMotion,
      // A shrunk calendar grows back to the person's look; the strip comes back with its month open.
      grow: async () => {
        await setSetting('calendarBarPlace', { ...savedPlace(), mini: false }).catch((err) => {
          console.debug('Chronicle: saving the calendar size failed', err?.message);
        });
        renderCalendarBar();
        if (look() === 'strip') openMonth();
      },
    });
  }
  globe.show(v, place);
}

/** Draw (or remove) the calendar for the current view. */
export function renderCalendarBar() {
  const v = currentView();
  if (!v) {
    dropWid(); closeMonth();
    globe?.destroy(); globe = null;
    return;
  }
  const place = savedPlace();
  if (showsGlobe(place)) { renderGlobe(v, place); return; }
  globe?.destroy(); globe = null;
  v.locked = !!place.locked;
  const hourglass = look() === 'hourglass';
  if (wid && wid.classList.contains('ccal-hourglass') !== hourglass) dropWid();
  if (hourglass) { renderHourglass(v); return; }
  if (!wid) {
    wid = document.createElement('div');
    wid.id = 'chronicle-calendar-bar';
    wid.setAttribute('role', 'group');
    wid.setAttribute('aria-label', t('Label'));
    document.body.appendChild(wid);
    wid.addEventListener('click', onClick);
    wid.addEventListener('pointerdown', onDragStart);
  }
  wid.classList.toggle('ccal-locked', v.locked);
  wid.classList.toggle('ccal-gm', v.gm);
  wid.style.setProperty('--ccal-sky', skyGradient(v.calendar, v.date.hour));
  const focused = railFocus(wid);
  wid.innerHTML = stripHtml(v);
  const sky = wid.querySelector('.ccal-sky');
  if (sky) sky.innerHTML = particlesHtml(skyParticles(v.calendar, v.date.hour, v.weather?.icon));
  applyPlace();
  armRail(wid);
  restoreRailFocus(wid, focused);
  if (popover) { renderPopover(); placeMonth(); }
}

/** The glass's size on screen, in CSS pixels. */
const GLASS_PX = 150;

/**
 * The painted frame: rows of its picture, from the top, where the glass's two
 * ends tuck in (under the top cap's collar, down to the front lip of the
 * bottom cap's bowl). The frame comes in two layers: all of it behind the
 * glass, and the parts that pass in front of it (the top cap and the bowl's
 * front lip) over it, so the glass sits inside the bowl rather than on it.
 */
const FRAME_TOP = 0.18;
const FRAME_BOTTOM = 0.8;
/** The glass's half-height in scene units (`L` in `_hourglass.mjs`). */
const GLASS_HALF = 1.34;
/** The frame's two layers, newest of each: while a turned-over frame fades out, its upright copy is laid out. */
function frameLayers() {
  const newest = (cls) => [...(wid?.querySelectorAll(cls) || [])].pop();
  return [newest('.ccal-hg-back'), newest('.ccal-hg-front')].filter(Boolean);
}
/** A notch of the wheel moves the hour once in this long, so a fast spin is not twenty hours. */
const WHEEL_MS = 180;

/** The reading that hangs off the sand line on hover: the time, the date, and the GM's hint. */
function hourglassTools(v) {
  const hint = v.gm && !v.readOnly ? `<span class="ccal-hg-hint">${esc(t('HourglassScroll'))}</span>` : '';
  return `<div class="ccal-hg-tag" aria-hidden="true"><span class="ccal-hg-rule"></span><span class="ccal-hg-words">`
    + `<span class="ccal-hg-time">${esc(formatTime(v.calendar, v.date))}</span>`
    + `<span class="ccal-hg-day">${esc(formatDate(v.calendar, v.date))}</span>${hint}</span></div>`;
}

/**
 * The reading hangs on the side away from the fan of controls, which opens
 * towards the side with more room (`fanSpot`), and the hour marks move with it.
 */
function placeLevelTag() {
  const tag = wid?.querySelector('.ccal-hg-tag');
  const [frame] = frameLayers();
  if (!tag || !glass || !frame) return;
  const box = frame.getBoundingClientRect();
  const fanRight = window.innerWidth - box.right >= box.left;
  const side = fanRight ? -1 : 1;
  glass.markSide?.(side);
  const at = glass.levelPx?.(side);
  tag.classList.toggle('ccal-hg-left', side < 0);
  if (!at) { tag.hidden = true; return; }
  tag.hidden = false;
  const c = wid.querySelector('canvas').getBoundingClientRect();
  const w = wid.getBoundingClientRect();
  tag.style.top = `${c.top - w.top + at.y}px`;
  tag.style.left = `${c.left - w.left + at.x + side * 4}px`;
}

/** Lay the painted frame over the glass, its caps on the glass's ends. */
function fitFrame() {
  const layers = frameLayers();
  const n = glass?.neckPx?.();
  if (!layers.length || !n) return false;
  const h = (2 * GLASS_HALF * n.unit) / (FRAME_BOTTOM - FRAME_TOP);
  const mid = (FRAME_TOP + FRAME_BOTTOM) / 2;
  for (const frame of layers) {
    frame.style.height = `${h}px`;
    frame.style.top = `${n.y - h * mid}px`;
    frame.style.left = `${n.x}px`;
    frame.style.transformOrigin = `50% ${mid * 100}%`;
    frame.classList.add('ccal-fit');
  }
  return true;
}

/**
 * The frame turns with the glass at midnight. The glass is the same either
 * way up and snaps back upright once over; the painted frame is not (its
 * lower cap is a bowl), so it fades to upright instead of jumping.
 */
function turnFrame(a) {
  const over = frameAngle > Math.PI / 2 && a === 0;
  frameAngle = a;
  for (const f of frameLayers()) {
    if (!over || typeof f.animate !== 'function') { f.style.rotate = `${-a}rad`; continue; }
    const up = f.cloneNode();
    up.style.rotate = '0rad';
    f.after(up);
    f.removeAttribute('data-rail-fit');
    const fade = { duration: FRAME_SETTLE_MS, easing: 'ease-out' };
    up.animate([{ opacity: 0 }, { opacity: 1 }], fade);
    f.animate([{ opacity: 1 }, { opacity: 0 }], { ...fade, fill: 'forwards' }).finished.then(() => f.remove(), () => f.remove());
  }
}
let frameAngle = 0;
/** How long the turned-over frame takes to fade to upright. */
const FRAME_SETTLE_MS = 240;

/** Over the glass, the GM's wheel moves the hour: down pours on, up runs back. */
function onGlassWheel(ev) {
  const v = currentView();
  if (!v?.gm || v.readOnly || !source) return;
  ev.preventDefault();
  ev.stopPropagation();
  const now = Date.now();
  // One step at a time: a slow round trip to Chronicle never lets two race.
  if (stepping || now - wheelAt < WHEEL_MS || !ev.deltaY) return;
  wheelAt = now;
  stepping = true;
  source.step('hour', ev.deltaY > 0 ? 1 : -1).then((ok) => {
    if (!ok) ui.notifications.warn(t('StepRefused'));
  }).finally(() => { stepping = false; renderCalendarBar(); });
}
let wheelAt = 0;
let stepping = false;
/** The hourglass's last rail markup. */
let hourglassRail = '';

/** What the glass says to a screen reader and on hover: the date, the time and today's moments. */
function hourglassLabel(v) {
  const moments = momentsOf(v)
    .map((m) => `${formatTime(v.calendar, m.time)} ${m.name}${m.off ? ` (${t('TitleCalledOff')})` : ''}`);
  const date = t('HourglassLabel', { date: formatDate(v.calendar, v.date), time: formatTime(v.calendar, v.date) });
  return moments.length ? `${date} ${t('HourglassMoments', { list: moments.join(', ') })}` : date;
}

/**
 * The hourglass look. The glass's canvas is made once and kept across
 * renders (it holds the WebGL context); only the reading and the buttons
 * round it are redrawn. If the glass can't draw here, the globe takes its
 * place.
 */
function renderHourglass(v) {
  if (!wid) {
    wid = document.createElement('div');
    wid.id = 'chronicle-calendar-bar';
    wid.className = 'ccal-hourglass';
    wid.setAttribute('role', 'group');
    wid.setAttribute('aria-label', t('Label'));
    const frameSrc = new URL('../assets/hourglass/frame.webp', import.meta.url).href;
    const frontSrc = new URL('../assets/hourglass/frame-front.webp', import.meta.url).href;
    frameAngle = 0;
    // The frame marks the fan's reach (data-rail-fit): the canvas is square, the hourglass is not.
    wid.innerHTML = `<button type="button" class="ccal-open ccal-glass" aria-haspopup="dialog" aria-expanded="false"><img class="ccal-hg-frame ccal-hg-back" data-rail-fit src="${esc(frameSrc)}" alt="" draggable="false"><canvas width="${GLASS_PX}" height="${GLASS_PX}" aria-hidden="true"></canvas><img class="ccal-hg-frame ccal-hg-front" src="${esc(frontSrc)}" alt="" draggable="false"></button>
      <div class="ccal-hg-tools"></div><div class="ccal-hg-tip" aria-hidden="true"></div>`;
    document.body.appendChild(wid);
    wid.addEventListener('click', onClick);
    wid.addEventListener('pointerdown', onDragStart);
    wid.addEventListener('pointerenter', placeLevelTag);
    const canvas = wid.querySelector('canvas');
    canvas.addEventListener('pointermove', onGlassHover);
    canvas.addEventListener('pointerleave', () => showTip(null));
    canvas.addEventListener('wheel', onGlassWheel, { passive: false });
    const made = new Hourglass(canvas, {
      size: GLASS_PX,
      motion: currentMotion,
      onLevel: () => { if (glass === made) { if (!wid?.querySelector('.ccal-hg-frame.ccal-fit')) fitFrame(); placeLevelTag(); } },
      onAngle: (a) => { if (glass === made) turnFrame(a); },
    });
    glass = made;
    made.start().catch((err) => {
      if (glass !== made) return;
      console.warn('Chronicle Sync | the hourglass can\'t draw here; showing the Sky Clock instead', err?.message);
      hourglassFailed = true;
      dropWid();
      renderCalendarBar();
    });
  }
  wid.classList.toggle('ccal-locked', v.locked);
  wid.classList.toggle('ccal-gm', v.gm);
  const focused = railFocus(wid);
  // Rewritten only when the words change, so the reading doesn't blink out while it is read.
  const tools = wid.querySelector('.ccal-hg-tools');
  const words = hourglassTools(v);
  if (tools.dataset.words !== words) { tools.innerHTML = words; tools.dataset.words = words; }
  // Redrawn only when it changes (the lock), so moving the hour doesn't fling the open fan out again.
  const rail = railHtml({ label: t('Label'), locked: v.locked, lock: 'ccal-lock', shrink: 'ccal-shrink', away: 'ccal-away', shrinkLabel: t('Shrink'), look: 'ccal-look', lookLabel: t('Look') });
  const oldRail = wid.querySelector(':scope > .cs-rail');
  if (!oldRail || hourglassRail !== rail) {
    oldRail?.remove();
    wid.insertAdjacentHTML('beforeend', rail);
    hourglassRail = rail;
  }
  const open = wid.querySelector('.ccal-glass');
  const label = hourglassLabel(v);
  open.setAttribute('aria-label', `${label} ${t('InfoOpen')}`);
  open.removeAttribute('title');
  open.setAttribute('aria-expanded', popover ? 'true' : 'false');
  glass?.show(v);
  applyPlace();
  if (fitFrame()) fitRail(wid);
  placeLevelTag();
  armRail(wid);
  restoreRailFocus(wid, focused);
  if (popover) { renderPopover(); placeMonth(); }
}

/** Over a stone, a small label names its moment. */
function onGlassHover(ev) {
  const m = glass?.momentAt(ev.clientX, ev.clientY);
  const v = m && currentView();
  showTip(m && v ? { m, v, x: ev.clientX, y: ev.clientY } : null);
}

function showTip(at) {
  const tip = wid?.querySelector('.ccal-hg-tip');
  if (!tip) return;
  if (!at) { tip.classList.remove('ccal-on'); return; }
  tip.innerHTML = `<span class="ccal-dot" style="--ccal-dot:${esc(at.m.color)}"></span>${esc(formatTime(at.v.calendar, at.m.time))} · ${esc(at.m.name)}`;
  const box = wid.getBoundingClientRect();
  tip.style.left = `${at.x - box.left + 12}px`;
  tip.style.top = `${at.y - box.top - 10}px`;
  tip.classList.add('ccal-on');
}

/** The three looks, in the order the menu lists them. */
const LOOKS = [['strip', 'fa-grip-lines'], ['globe', 'fa-globe'], ['hourglass', 'fa-hourglass-half']];
const LOOK_NAMES = { strip: 'Strip', globe: 'Globe', hourglass: 'Hourglass' };
/** @type {HTMLElement|null} the open look menu */
let lookMenu = null;
/** The widget whose fan opened the menu: its controls stay out while the menu is open. */
let lookHost = null;

function closeLookMenu() {
  if (!lookMenu) return;
  lookHost?.classList.remove('cs-rail-on');
  lookHost = null;
  document.removeEventListener('pointerdown', onLookOutside, true);
  lookMenu.remove();
  lookMenu = null;
}

function onLookOutside(ev) {
  if (!lookMenu?.contains(ev.target) && !ev.target.closest?.('.ccal-look, .csc-look')) closeLookMenu();
}

/**
 * The look menu, from the fan's look button: strip, Sky Clock or hourglass.
 * The choice is kept per person, and this menu is the only place to make it.
 * Picking from the small globe also grows it, so the new look shows at once.
 */
function openLookMenu(anchor) {
  if (lookMenu) { closeLookMenu(); return; }
  const current = getSetting('calendarLook');
  lookMenu = document.createElement('div');
  lookMenu.id = 'chronicle-calendar-looks';
  lookMenu.setAttribute('role', 'menu');
  lookMenu.setAttribute('aria-label', t('LookMenu'));
  lookMenu.innerHTML = LOOKS.map(([id, icon]) => {
    const name = game.i18n.localize(`CHRONICLE.Settings.CalendarLook.${LOOK_NAMES[id]}`);
    return `<button type="button" role="menuitemradio" data-look="${id}" aria-checked="${id === current}"><i class="fa-solid ${icon}" aria-hidden="true"></i><span>${esc(name)}</span></button>`;
  }).join('');
  document.body.appendChild(lookMenu);
  // The pointer leaves the widget for the menu; without this its fan would fold
  // and leave the menu hanging from nothing.
  lookHost = anchor.closest('.cs-rail-host');
  lookHost?.classList.add('cs-rail-on');
  // Under the button (over it near the bottom), its right edge on the button's, kept on screen.
  const at = anchor.getBoundingClientRect();
  const w = lookMenu.offsetWidth; const h = lookMenu.offsetHeight;
  const top = at.bottom + 6 + h <= window.innerHeight ? at.bottom + 6 : at.top - 6 - h;
  lookMenu.style.left = `${Math.max(4, Math.min(at.right - w, window.innerWidth - w - 4))}px`;
  lookMenu.style.top = `${Math.max(4, top)}px`;
  const items = [...lookMenu.querySelectorAll('button')];
  lookMenu.addEventListener('click', async (ev) => {
    const pick = ev.target.closest('[data-look]')?.dataset.look;
    if (!pick) return;
    closeLookMenu();
    // The open month or day panel belongs to the old look's shape.
    closeMonth();
    if (savedPlace().mini) await setSetting('calendarBarPlace', { ...savedPlace(), mini: false }).catch(() => {});
    if (pick === 'hourglass') hourglassFailed = false;
    await setSetting('calendarLook', pick).catch((err) => console.debug('Chronicle: saving the calendar look failed', err?.message));
    renderCalendarBar();
  });
  lookMenu.addEventListener('keydown', (ev) => {
    const i = items.indexOf(document.activeElement);
    if (ev.key === 'Escape') { ev.stopPropagation(); closeLookMenu(); anchor.focus?.(); } else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      items[(i + (ev.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
    }
  });
  document.addEventListener('pointerdown', onLookOutside, true);
  (items.find((b) => b.dataset.look === current) || items[0]).focus();
}

let drag = null;

// The hourglass moves by its glass as well as by the dots: a press that
// travels is a drag, one that doesn't is still a click that opens the day.
function onDragStart(ev) {
  if (!ev.target.closest('.ccal-grip, .ccal-hourglass .ccal-glass') || ev.button !== 0) return;
  // Locked means it stays put.
  if (savedPlace().locked) return;
  const box = wid.getBoundingClientRect();
  drag = { dx: ev.clientX - box.left, dy: ev.clientY - box.top, x0: ev.clientX, y0: ev.clientY, moved: false, id: ev.pointerId };
  wid.addEventListener('pointermove', onDragMove);
  wid.addEventListener('pointerup', onDragEnd, { once: true });
  wid.addEventListener('pointercancel', onDragEnd, { once: true });
}

function onDragMove(ev) {
  if (!drag) return;
  // A few pixels of wobble is still a click, not a drag.
  if (!drag.moved && Math.abs(ev.clientX - drag.x0) + Math.abs(ev.clientY - drag.y0) < 4) return;
  // Captured only once it is a drag: capturing on press would send a plain
  // click to the widget instead of the glass, and the day would not open.
  if (!drag.moved) wid.setPointerCapture(drag.id);
  drag.moved = true;
  const at = clampPlace({ x: ev.clientX - drag.dx, y: ev.clientY - drag.dy }, wid.getBoundingClientRect(),
    { width: window.innerWidth, height: window.innerHeight });
  wid.style.left = `${at.x}px`;
  wid.style.top = `${at.y}px`;
  if (popover) placeMonth();
}

function onDragEnd() {
  wid?.removeEventListener('pointermove', onDragMove);
  if (drag?.moved) {
    savePlace({ x: wid.offsetLeft, y: wid.offsetTop });
    // The click that ends a drag must not also open or restore anything. Not
    // every drag ends in a click, so the swallow lapses on its own and can
    // never eat a later, real click.
    const swallow = (e) => e.stopPropagation();
    const w = wid;
    w.addEventListener('click', swallow, { once: true, capture: true });
    setTimeout(() => w.removeEventListener('click', swallow, { capture: true }), 0);
  }
  drag = null;
}

async function onClick(ev) {
  const stepBtn = ev.target.closest('.ccal-step');
  if (stepBtn && source) {
    stepBtn.disabled = true;
    const ok = await source.step('hour', Number(stepBtn.dataset.dir));
    if (!ok) ui.notifications.warn(t('StepRefused'));
    renderCalendarBar();
    return;
  }
  if (ev.target.closest('.ccal-lock')) {
    savePlace({ locked: !savedPlace().locked });
    return;
  }
  if (ev.target.closest('.ccal-away')) { putAway(); return; }
  const lookBtn = ev.target.closest('.ccal-look');
  if (lookBtn) { openLookMenu(lookBtn); return; }
  if (ev.target.closest('.ccal-shrink')) {
    closeMonth();
    savePlace({ mini: true });
    return;
  }
  if (ev.target.closest('.ccal-open')) {
    if (popover) return closeMonth();
    // The hourglass opens its day panel; the full calendar is one click on from there.
    if (wid?.classList.contains('ccal-hourglass')) { openInfo(); return; }
    // The date opens Chronicle's full calendar; the small month view is the
    // fallback for a player who isn't connected (or says "Not now").
    if (!(await openCalendarWindow())) openMonth();
  }
}

function placeMonth() {
  if (!popover || !wid) return;
  const box = wid.getBoundingClientRect();
  const w = popover.offsetWidth || 300;
  const h = popover.offsetHeight || 260;
  if (wid.classList.contains('ccal-hourglass')) {
    // Beside the glass, on the side with more room, its top level with the glass's.
    const right = window.innerWidth - box.right >= box.left;
    popover.style.left = `${right ? Math.min(box.right + 8, window.innerWidth - w - 4) : Math.max(4, box.left - w - 8)}px`;
    popover.style.top = `${Math.max(4, Math.min(box.top, window.innerHeight - h - 4))}px`;
    return;
  }
  const below = box.bottom + 6 + h <= window.innerHeight;
  popover.style.left = `${Math.max(4, Math.min(box.left, window.innerWidth - w - 4))}px`;
  popover.style.top = `${below ? box.bottom + 6 : Math.max(4, box.top - h - 6)}px`;
}

function renderPopover() {
  if (popKind === 'info') renderInfo(); else renderMonth();
}

/** The hourglass's day panel: the day at a glance, the GM's time steps, today's moments and what comes next. */
function openInfo() {
  const v = currentView();
  if (!v || popover) return;
  popKind = 'info';
  popover = document.createElement('div');
  popover.id = 'chronicle-calendar-info';
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', t('InfoLabel'));
  document.body.appendChild(popover);
  popover.addEventListener('click', onInfoClick);
  renderInfo();
  placeMonth();
  document.addEventListener('pointerdown', onOutside, true);
  document.addEventListener('keydown', onKey, true);
  wid?.querySelector('.ccal-open')?.setAttribute('aria-expanded', 'true');
  popover.querySelector('button')?.focus({ preventScroll: true });
}

function renderInfo() {
  const v = currentView();
  if (!popover || !v) { closeMonth(); return; }
  const unit = getSetting('calendarTemperatureUnit') || 'C';
  const line = [formatTime(v.calendar, v.date), v.weather?.label, v.season?.name, v.era?.name, formatTemperature(v.weather?.temperature_celsius, unit)]
    .filter(Boolean).map((x) => esc(x)).join(' · ');
  const moons = (v.moons || [])
    .map((m) => `<span>${moonSvg(m.phase_icon)} ${esc(m.name || '')} ${esc(m.phase_name || '')}</span>`).join('');
  const step = (u, n, label) => `<button type="button" data-step="${u}" data-n="${n}" ${v.readOnly ? 'disabled' : ''}>${esc(label)}</button>`;
  const gm = v.gm ? `<div class="ccal-info-steps" role="group" aria-label="${esc(t('InfoTime'))}"><span>${esc(t('InfoTime'))}</span>${step('hour', -1, t('InfoBackHour'))}${step('hour', 1, t('InfoForwardHour'))}${step('day', 1, t('InfoForwardDay'))}</div>` : '';
  const moments = momentsOf(v);
  const momentRows = moments.length
    ? moments.map((m) => `<li${m.off ? ` class="ccal-off" title="${esc(t('CalledOff'))}"` : ''}><span class="ccal-dot" style="--ccal-dot:${esc(m.color)}"></span>${esc(formatTime(v.calendar, m.time))} · <span class="ccal-name">${esc(m.name)}</span></li>`).join('')
    : `<li class="ccal-info-none">${esc(t('InfoNoMoments'))}</li>`;
  const next = comingUpEvents(v.calendar, v.events, v.date, 4).map((e) => `<li><span class="ccal-info-when">${esc(formatDate(v.calendar, { year: e.year, month: e.month, day: e.day }))}</span> ${esc(e.name || '')}</li>`).join('');
  popover.innerHTML = `<button type="button" class="ccal-info-close" aria-label="${esc(t('InfoClose'))}" title="${esc(t('InfoClose'))}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
    <h3>${esc(formatDate(v.calendar, v.date))}</h3>
    <div class="ccal-info-line">${line}</div>
    ${moons ? `<div class="ccal-info-moons">${moons}</div>` : ''}
    ${gm}
    <h4>${esc(t('InfoMoments'))}</h4><ul class="ccal-info-list">${momentRows}</ul>
    ${next ? `<h4>${esc(t('InfoNext'))}</h4><ul class="ccal-info-list">${next}</ul>` : ''}
    <footer><button type="button" class="ccal-info-month">${esc(t('InfoMonth'))}</button><button type="button" class="ccal-info-full">${esc(t('InfoOpenFull'))}</button></footer>`;
}

async function onInfoClick(ev) {
  const b = ev.target.closest('button');
  if (!b) return;
  if (b.classList.contains('ccal-info-close')) { closeMonth(); wid?.querySelector('.ccal-open')?.focus(); return; }
  if (b.classList.contains('ccal-info-month')) { closeMonth(); openMonth(); return; }
  if (b.classList.contains('ccal-info-full')) { closeMonth(); if (!(await openCalendarWindow())) openMonth(); return; }
  if (b.dataset.step && source && !b.disabled) {
    b.disabled = true;
    const ok = await source.step(b.dataset.step, Number(b.dataset.n));
    if (!ok) ui.notifications.warn(t('StepRefused'));
    renderCalendarBar();
  }
}

function openMonth() {
  const v = currentView();
  if (!v || popover) return;
  popKind = 'month';
  shown = { y: v.date.year, m: v.date.month };
  popover = document.createElement('div');
  popover.id = 'chronicle-calendar-month';
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', t('MonthLabel'));
  document.body.appendChild(popover);
  popover.addEventListener('click', onMonthClick);
  renderMonth();
  placeMonth();
  document.addEventListener('pointerdown', onOutside, true);
  document.addEventListener('keydown', onKey, true);
  wid?.querySelector('.ccal-open')?.setAttribute('aria-expanded', 'true');
}

function closeMonth() {
  document.removeEventListener('pointerdown', onOutside, true);
  document.removeEventListener('keydown', onKey, true);
  popover?.remove();
  popover = null;
  wid?.querySelector('.ccal-open')?.setAttribute('aria-expanded', 'false');
}

// Nothing in the month view is ever unsaved, so a click outside just closes it.
function onOutside(ev) {
  if (popover?.contains(ev.target) || wid?.contains(ev.target)) return;
  closeMonth();
}

function onKey(ev) {
  // Not stopped: an open Set date or Add event dialog still gets its Escape.
  if (ev.key === 'Escape' && popover) closeMonth();
}

function monthData(v, y, m) {
  const key = `${y}-${m}`;
  if (v.gm && extraMonths.has(key)) return extraMonths.get(key);
  // The grid and list pick this month's events out themselves: one may start
  // in an earlier month and run into this one.
  return { events: v.events || [], days: (v.dayWeather || []).filter((x) => x.year === y && x.month === m) };
}

/** GM: load a month outside the nearby window once, then redraw. */
async function ensureMonth(v, y, m) {
  if (!v.gm || !source?._api) return;
  const key = `${y}-${m}`;
  // The months either side of today are already read.
  const near = [-1, 0, 1].some((delta) => {
    const n = shiftMonth(v.calendar, v.date.year, v.date.month, delta);
    return n.y === y && n.m === m;
  });
  if (extraMonths.has(key) || near) return;
  extraMonths.set(key, { events: [], days: [] });
  try {
    const unwrap = (p) => (Array.isArray(p) ? p : (p?.data || []));
    const [events, days] = await Promise.all([
      source._api.get(`/calendar/events?year=${y}&month=${m}`),
      source._api.get(`/calendar/weather/days?year=${y}&month=${m}`).catch(() => []),
    ]);
    extraMonths.set(key, { events: expandOccurrences(v.calendar, unwrap(events)), days: unwrap(days) });
    renderMonth();
  } catch (err) {
    // Forget the month so reopening it tries again.
    extraMonths.delete(key);
    console.debug('Chronicle: month read failed', err?.message);
  }
}

function isPast(v, y, m, d) {
  const n = v.date;
  return y < n.year || (y === n.year && (m < n.month || (m === n.month && d <= n.day)));
}

/** One row under the grid; a called-off name is struck through, a moved one says where to or from. */
function monthLineHtml(v, { day, e, ghost, off }) {
  const gmOnly = e.visibility === 'gm-only';
  const from = movedFrom(e);
  let note = '';
  if (ghost) note = t('MovedTo', { date: formatDate(v.calendar, e) });
  else if (off) note = t('CalledOff');
  else if (e.occurrence_from) note = t('MovedFrom', { date: formatDate(v.calendar, e.occurrence_from) });
  else if (from) note = `${t('Moved')}, ${t('PlannedFor', { date: formatDate(v.calendar, from) })}`;
  const cls = [gmOnly ? 'ccal-gmline' : '', off ? 'ccal-off' : '', ghost ? 'ccal-moved' : ''].filter(Boolean).join(' ');
  return `<div${cls ? ` class="${cls}"` : ''}><b>${Number(day) || ''}</b> <span class="ccal-name">${esc(e.name)}</span>${note ? ` <small>${esc(note)}</small>` : ''}${gmOnly ? ` (${esc(t('GmOnly'))})` : ''}</div>`;
}

function renderMonth() {
  const v = currentView();
  if (!popover || !v || !shown) { closeMonth(); return; }
  const g = monthGrid(v.calendar, shown.y, shown.m);
  const { events, days } = monthData(v, shown.y, shown.m);
  ensureMonth(v, shown.y, shown.m);
  const wxByDay = new Map(days.map((d) => [d.day, d]));
  const cell = (d) => {
    if (!d) return '<div class="ccal-pad"></div>';
    const marks = marksOn(v.calendar, events, shown.y, shown.m, d);
    const wx = isPast(v, shown.y, shown.m, d) ? wxByDay.get(d) : null;
    const today = shown.y === v.date.year && shown.m === v.date.month && d === v.date.day;
    const cls = [today ? 'ccal-today' : '', wx ? 'ccal-wxday' : '',
      marks.length ? (marks.every((x) => x.e.visibility === 'gm-only') ? 'ccal-gmev' : 'ccal-ev') : '',
      marks.length && marks.every((x) => x.off) ? 'ccal-off' : '',
      marks.length && marks.every((x) => x.ghost) ? 'ccal-moved' : ''].filter(Boolean).join(' ');
    const style = wx ? ` style="background:${daySky(wx.icon)}"` : '';
    const named = (x) => {
      if (x.ghost) return `${x.e.name}, ${t('TitleMovedTo', { date: formatDate(v.calendar, x.e) })}`;
      return x.off ? `${x.e.name} (${t('TitleCalledOff')})` : x.e.name;
    };
    const title = [wx?.label, ...marks.map(named)].filter(Boolean).join(' · ');
    return `<div class="${cls}"${style}${title ? ` title="${esc(title)}"` : ''}>${d}${wx ? `<i class="fa-solid ${weatherIconClass(wx.icon)}" aria-hidden="true"></i>` : ''}</div>`;
  };
  const head = g.headers.length ? `<div class="ccal-head">${g.headers.map((h) => `<span>${esc(h)}</span>`).join('')}</div>` : '';
  const cols = g.festival ? Math.max(1, Math.min(g.rows[0].length, 7)) : g.headers.length;
  const body = `<div class="ccal-grid" style="grid-template-columns:repeat(${cols},1fr)">${g.rows.flat().map(cell).join('')}</div>`;
  const listed = monthLines(v.calendar, events, shown.y, shown.m).slice(0, 8)
    .map((line) => monthLineHtml(v, line)).join('');
  const gmTools = v.gm
    ? `<div class="ccal-tools"><button type="button" data-act="set" ${v.readOnly ? 'disabled' : ''}>${esc(t('SetDate'))}&hellip;</button>
       <button type="button" data-act="add">${esc(t('AddEvent'))}</button></div>`
    : '';
  popover.innerHTML = `<header>
      <button type="button" data-act="prev" aria-label="${esc(t('PrevMonth'))}">&#8249;</button>
      <span>${esc(monthName(v.calendar, shown.m))} ${shown.y}</span>
      <button type="button" data-act="next" aria-label="${esc(t('NextMonth'))}">&#8250;</button>
    </header>${head}${body}
    ${listed || gmTools ? `<footer>${listed}${gmTools}</footer>` : ''}`;
}

async function onMonthClick(ev) {
  const btn = ev.target.closest('button[data-act]');
  if (!btn) return;
  const v = currentView();
  if (!v) return;
  const act = btn.dataset.act;
  if (act === 'prev' || act === 'next') {
    shown = shiftMonth(v.calendar, shown.y, shown.m, act === 'prev' ? -1 : 1);
    renderMonth();
    placeMonth();
  } else if (act === 'set' && source) {
    await setDateDialog(v);
  } else if (act === 'add' && source) {
    await addEventDialog(v);
  }
}

function dateFields(v, d) {
  const months = v.calendar.months.map((m, i) =>
    `<option value="${i + 1}" ${i + 1 === d.month ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
  return `<div class="form-group"><label>${esc(t('Day'))}</label><div class="form-fields">
      <input type="number" name="day" min="1" value="${d.day}" required>
      <select name="month">${months}</select>
      <input type="number" name="year" value="${d.year}" required></div></div>
    <div class="form-group"><label>${esc(t('Time'))}</label><div class="form-fields">
      <input type="number" name="hour" min="0" value="${d.hour ?? ''}" placeholder="${esc(t('AllDay'))}"> :
      <input type="number" name="minute" min="0" value="${d.minute ?? ''}"></div></div>`;
}

function readDate(root) {
  const f = root?.querySelector('form') ?? root;
  const val = (n) => f?.querySelector(`[name="${n}"]`)?.value;
  const opt = (n) => (val(n) === '' || val(n) === undefined ? null : Number(val(n)));
  return {
    year: Number(val('year')), month: Number(val('month')), day: Number(val('day')),
    hour: opt('hour'), minute: opt('minute'),
    name: val('name') || '', gmOnly: !!f?.querySelector('[name="gmOnly"]')?.checked,
  };
}

async function setDateDialog(v) {
  const res = await promptDialog({
    title: t('SetDate'),
    content: `<form class="ccal-form">${dateFields(v, v.date)}</form>`,
    label: t('SetDate'),
    callback: readDate,
  });
  if (!res) return;
  const ok = await source.setDate({ ...res, hour: res.hour ?? 0, minute: res.minute ?? 0 });
  if (!ok) ui.notifications.warn(t('SetRefused'));
}

async function addEventDialog(v) {
  const day = shown && !(shown.y === v.date.year && shown.m === v.date.month)
    ? { year: shown.y, month: shown.m, day: 1 } : { ...v.date, hour: null, minute: null };
  const res = await promptDialog({
    title: t('AddEvent'),
    content: `<form class="ccal-form">
      <div class="form-group"><label>${esc(t('EventName'))}</label><div class="form-fields"><input type="text" name="name" maxlength="200" required autofocus></div></div>
      ${dateFields(v, day)}
      <div class="form-group"><label>${esc(t('GmOnly'))}</label><div class="form-fields"><input type="checkbox" name="gmOnly"></div></div>
    </form>`,
    label: t('AddEvent'),
    callback: readDate,
  });
  if (!res) return;
  if (!res.name.trim()) { ui.notifications.warn(t('NameNeeded')); return; }
  const ok = await source.addEvent({ ...res, hour: Number.isFinite(res.hour) ? res.hour : undefined });
  if (ok) ui.notifications.info(t('EventAdded', { name: noticeText(res.name.trim()) }));
  else ui.notifications.warn(t('AddRefused'));
}

/**
 * Like every looping animation in Chronicle, the mini sky slows to still
 * when the person steps away and starts again when they come back.
 */
function registerRest() {
  let timer = null;
  const rest = () => document.body.classList.add('ccal-rest');
  const wake = () => {
    document.body.classList.remove('ccal-rest');
    clearTimeout(timer);
    timer = setTimeout(rest, REST_AFTER_MS);
  };
  for (const ev of ['pointermove', 'keydown', 'wheel']) document.addEventListener(ev, wake, { passive: true });
  document.addEventListener('visibilitychange', () => (document.hidden ? rest() : wake()));
  wake();
}

/**
 * Mount the built-in calendar. Every user calls this; the GM passes the live
 * CalendarSync, players draw from the shared snapshot.
 * @param {import('./calendar-sync.mjs').CalendarSync|null} calendarSync
 */
export function registerCalendarBar(calendarSync) {
  source = game.user.isGM ? calendarSync : null;
  source?.onChange(() => { extraMonths.clear(); renderCalendarBar(); Hooks.callAll(CALENDAR_HOOK); });
  Hooks.on('chronicleSyncCalendarSnapshot', () => { renderCalendarBar(); Hooks.callAll(CALENDAR_HOOK); });
  window.addEventListener('resize', () => applyPlace());
  registerRest();
  renderCalendarBar();
}
