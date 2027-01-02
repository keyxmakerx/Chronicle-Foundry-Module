/**
 * The built-in calendar's pure logic: stepping a date, labels, the month
 * grid, the sky colour for the hour, and the player-safe snapshot the GM's
 * client shares with every player. No Foundry globals, so all of it is
 * unit-tested by `tools/test-calendar-view-model.mjs`.
 *
 * `cal` is the `GET /calendar` JSON (or the snapshot's copy of it); a date is
 * `{year, month, day, hour, minute}` with 1-based month and day.
 */

import {
  addDays, dayIndex, monthDays, monthCount, weekdayCol, weekLen, shiftMonth,
} from './_chronicle-caldate.mjs';

/** Snapshot format; a player client ignores any other version. */
export const SNAPSHOT_VERSION = 1;

/** Events kept in the snapshot, so the world setting stays small. */
export const SNAPSHOT_EVENT_LIMIT = 300;

function hoursPerDay(cal) {
  const h = Number(cal?.hours_per_day);
  return Number.isFinite(h) && h > 0 ? Math.floor(h) : 24;
}

function minutesPerHour(cal) {
  const m = Number(cal?.minutes_per_hour);
  return Number.isFinite(m) && m > 0 ? Math.floor(m) : 60;
}

/**
 * Move `date` by `n` steps of `unit` ('hour' | 'day' | 'week'), carrying
 * hours into days with the calendar's own day length and walking days with
 * Chronicle's leap-aware month lengths. Unknown units leave the date as is.
 */
export function stepDate(cal, date, unit, n = 1) {
  if (!cal || !date) return date;
  const out = { ...date, hour: date.hour ?? 0, minute: date.minute ?? 0 };
  const count = Math.trunc(Number(n) || 0);
  let dayDelta = 0;
  if (unit === 'hour') {
    const hpd = hoursPerDay(cal);
    const total = out.hour + count;
    dayDelta = Math.floor(total / hpd);
    out.hour = ((total % hpd) + hpd) % hpd;
  } else if (unit === 'day') {
    dayDelta = count;
  } else if (unit === 'week') {
    dayDelta = count * weekLen(cal);
  } else {
    return date;
  }
  if (dayDelta) {
    const d = addDays(cal, { y: out.year, m: out.month, d: out.day }, dayDelta);
    out.year = d.y; out.month = d.m; out.day = d.d;
  }
  return out;
}

/** Clamp a hand-entered date into the calendar, or null when it can't fit. */
export function clampDate(cal, date) {
  if (!cal || !date) return null;
  const year = Math.trunc(Number(date.year));
  const month = Math.trunc(Number(date.month));
  const day = Math.trunc(Number(date.day));
  if (![year, month, day].every(Number.isFinite)) return null;
  if (month < 1 || month > monthCount(cal)) return null;
  const len = monthDays(cal, month - 1, year);
  if (day < 1 || day > len) return null;
  const hour = Math.min(Math.max(Math.trunc(Number(date.hour) || 0), 0), hoursPerDay(cal) - 1);
  const minute = Math.min(Math.max(Math.trunc(Number(date.minute) || 0), 0), minutesPerHour(cal) - 1);
  return { year, month, day, hour, minute };
}

export function monthName(cal, month) {
  return cal?.months?.[month - 1]?.name || String(month);
}

/** "7 Mirtul 1492" — day, month name, year, the order Chronicle's pages use. */
export function formatDate(cal, date) {
  if (!date) return '';
  return `${date.day} ${monthName(cal, date.month)} ${date.year}`;
}

/** "14:05", padded to the calendar's own minute width. */
export function formatTime(cal, date) {
  if (!date) return '';
  const width = String(minutesPerHour(cal) - 1).length;
  return `${String(date.hour ?? 0).padStart(2, '0')}:${String(date.minute ?? 0).padStart(Math.max(width, 2), '0')}`;
}

/**
 * The month view: weekday headers and rows of day cells (null pads the
 * first and last week). A festival month outside the week
 * (`month_starts_new_week`) is one plain row of its days.
 */
export function monthGrid(cal, year, month) {
  const len = monthDays(cal, month - 1, year);
  const wl = weekLen(cal);
  const headers = Array.from({ length: wl }, (_, i) => cal?.weekdays?.[i]?.name || '');
  if (weekdayCol(cal, year, month, 1) < 0) {
    return { year, month, name: monthName(cal, month), headers: [], festival: true,
      rows: [Array.from({ length: len }, (_, i) => i + 1)] };
  }
  const rows = [];
  let row = new Array(wl).fill(null);
  for (let d = 1; d <= len; d++) {
    const col = weekdayCol(cal, year, month, d);
    if (d > 1 && col === 0) { rows.push(row); row = new Array(wl).fill(null); }
    row[col] = d;
  }
  rows.push(row);
  return { year, month, name: monthName(cal, month), headers, festival: false, rows };
}

export { shiftMonth };

/**
 * Sky colours for the bar at an hour, scaled to the calendar's day length:
 * night, dawn, day and dusk, matching the sky pane's palette.
 */
const SKY = Object.freeze({
  night: ['#0b1026', '#1b2350'],
  dawn: ['#3a2a5c', '#e08a5b'],
  day: ['#2f6fb5', '#8fc3ea'],
  dusk: ['#47306b', '#d2694a'],
});

export function skyPhase(cal, hour) {
  const f = (Number(hour) || 0) / hoursPerDay(cal);
  if (f < 0.21 || f >= 0.85) return 'night';
  if (f < 0.3) return 'dawn';
  if (f < 0.75) return 'day';
  return 'dusk';
}

export function skyGradient(cal, hour) {
  const [a, b] = SKY[skyPhase(cal, hour)];
  return `linear-gradient(90deg, ${a}, ${b})`;
}

/** Only `#rgb`/`#rrggbb` colours reach a style attribute. */
export function safeColor(c) {
  return typeof c === 'string' && /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(c) ? c : null;
}

const WEATHER_ICONS = Object.freeze({
  clear: 'fa-sun', cloud: 'fa-cloud', rain: 'fa-cloud-rain', snow: 'fa-snowflake', storm: 'fa-cloud-bolt', fog: 'fa-smog',
});

/** Font Awesome class for a weather reading, as Chronicle's calendar draws it. */
export function weatherIconClass(icon) {
  return WEATHER_ICONS[icon] || 'fa-cloud-sun';
}

/** Where in its cycle each of Chronicle's eight phase icons sits (0 new, 0.5 full). */
const MOON_PHASES = Object.freeze({
  'circle-dot': 0, 'moon-waxing-crescent': 0.125, 'moon-first-quarter': 0.25, 'moon-waxing-gibbous': 0.375,
  moon: 0.5, 'moon-waning-gibbous': 0.625, 'moon-last-quarter': 0.75, 'moon-waning-crescent': 0.875,
});

/**
 * A moon phase as Chronicle draws it: a disc with the lit part over it,
 * waxing lit on the right, in either hemisphere. The path is Chronicle's
 * `litPath`. An unknown name leaves the disc unlit.
 */
export function moonSvg(phaseIcon) {
  const phase = Object.hasOwn(MOON_PHASES, phaseIcon) ? MOON_PHASES[phaseIcon] : 0;
  const r = 6;
  const num = (f) => (f === Math.trunc(f) ? String(f) : f.toFixed(2));
  let lit = '';
  if (phase > 0) {
    const waxing = phase < 0.5;
    const k = Math.cos(2 * Math.PI * phase);
    lit = `<path class="ccal-moon-lit" d="M0,${num(-r)} A${r},${r} 0 0 ${waxing ? 1 : 0} 0,${r} A${num(Math.abs(k) * r)},${r} 0 0 ${waxing === (k > 0) ? 0 : 1} 0,${num(-r)} Z"/>`;
  }
  return `<svg class="ccal-moon" viewBox="-7 -7 14 14" aria-hidden="true"><circle class="ccal-moon-disc" r="${r}"/>${lit}</svg>`;
}

function str(v, max = 200) {
  return typeof v === 'string' ? v.slice(0, max) : null;
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** The structure a client needs to draw the month view, nothing more. */
export function snapshotCalendar(cal) {
  if (!cal) return null;
  return {
    mode: str(cal.mode, 40),
    tracks_real_time: !!cal.tracks_real_time,
    hemisphere: cal.hemisphere === 'south' ? 'south' : 'north',
    hours_per_day: hoursPerDay(cal),
    minutes_per_hour: minutesPerHour(cal),
    leap_year_every: num(cal.leap_year_every) ?? 0,
    leap_year_offset: num(cal.leap_year_offset) ?? 0,
    month_starts_new_week: !!cal.month_starts_new_week,
    months: (cal.months || []).map((m) => ({
      name: str(m.name, 80) || '',
      days: Math.max(0, Math.trunc(num(m.days) ?? 0)),
      is_intercalary: !!m.is_intercalary,
      leap_year_days: Math.max(0, Math.trunc(num(m.leap_year_days) ?? 0)),
    })),
    weekdays: (cal.weekdays || []).map((w) => ({ name: str(w.name, 80) || '' })),
  };
}

/**
 * Is a calendar (as `GET /calendar` serves it) shown to every player? False
 * for a GM-only calendar and for one limited to named players; fails closed
 * on rules it cannot read.
 */
export function calendarOpenToPlayers(cal) {
  if (!cal) return false;
  if (cal.visibility !== undefined && cal.visibility !== null && cal.visibility !== 'everyone') return false;
  const raw = cal.visibility_rules;
  if (raw === undefined || raw === null || raw === '' || raw === 'null') return true;
  let rules = raw;
  if (typeof raw === 'string') {
    try { rules = JSON.parse(raw); } catch { return false; }
  }
  if (rules === null) return true;
  if (typeof rules !== 'object' || Array.isArray(rules)) return false;
  const named = (list) => Array.isArray(list) && list.length > 0;
  return !named(rules.allowed_users) && !named(rules.denied_users);
}

/**
 * Build what every player sees, from reads made with `?audience=players`.
 * Chronicle applies its player rules to those and says so by echoing
 * `"audience":"players"`; an older Chronicle ignores the parameter and
 * answers with the GM's view, so without that echo the moons, era and events
 * are left out. Fails closed on top: an event that is not plainly public
 * (`isPublic`) is dropped, and each kept field is copied by name, never
 * spread, so nothing Chronicle adds later reaches players by accident.
 *
 * @param {object} p
 * @param {object|null} p.calendar - GET /calendar, or null when players can't see it.
 * @param {object|null} p.dateInfo - players-audience GET /calendar/date.
 * @param {object[]} p.events - players-audience events.
 * @param {boolean} p.eventsConfirmed - every events page echoed the players audience.
 * @param {(e:object)=>boolean} p.isPublic - isChronicleEventPublic.
 */
export function buildPlayerSnapshot({
  calendar, dateInfo, events = [], eventsConfirmed = false, isPublic, dayWeather = [], dayWeatherConfirmed = false,
}) {
  if (!calendarOpenToPlayers(calendar) || !dateInfo) return { v: SNAPSHOT_VERSION, hidden: true };
  const filtered = dateInfo.audience === 'players';
  const w = dateInfo.current_weather;
  const keep = eventsConfirmed && typeof isPublic === 'function' ? events.filter((e) => isPublic(e)) : [];
  const seenMoons = filtered ? skyMoons(calendar.moons) : [];
  return {
    v: SNAPSHOT_VERSION,
    hidden: false,
    calendar: { ...snapshotCalendar(calendar), ...(filtered ? snapshotSky(calendar) : {}) },
    date: {
      year: num(dateInfo.year) ?? 0,
      month: num(dateInfo.month) ?? 1,
      day: num(dateInfo.day) ?? 1,
      hour: num(dateInfo.hour) ?? 0,
      minute: num(dateInfo.minute) ?? 0,
    },
    season: dateInfo.current_season
      ? { name: str(dateInfo.current_season.name, 80), color: safeColor(dateInfo.current_season.color) }
      : null,
    era: filtered && dateInfo.current_era ? { name: str(dateInfo.current_era.name, 80) } : null,
    weather: w
      ? {
        label: str(w.preset_label, 80) || str(w.description, 80),
        icon: str(w.icon, 20),
        preset_id: str(w.preset_id, 40),
        precipitation: skyPrecipitation(w.precipitation),
        wind: skyWind(w.wind),
        look: skyLook(w.look),
        color: safeColor(w.color),
        temperature_celsius: num(w.temperature_celsius),
      }
      : null,
    moons: filtered
      ? (dateInfo.current_moon_phases || []).map((m) => ({
        name: str(m.moon_name, 80), phase_name: str(m.phase_name, 80), phase_icon: str(m.phase_icon, 40),
      }))
      : [],
    skyMoons: seenMoons,
    events: groupRepeats(keep.map(snapshotEvent)).slice(0, SNAPSHOT_EVENT_LIMIT).map((e) => onlySeenMoons(e, seenMoons)),
    dayWeather: dayWeatherConfirmed ? pastDayWeather(dayWeather, dateInfo) : [],
  };
}

/**
 * Day readings up to `today`, reduced to what the month view draws. Chronicle
 * already holds future days back from players; this drops them again so a
 * forecast can never reach the snapshot.
 */
export function pastDayWeather(days, today) {
  const t = today && [num(today.year), num(today.month), num(today.day)];
  if (!t || t.some((v) => v === null)) return [];
  const onOrBefore = (d) => d.year < t[0] || (d.year === t[0] && (d.month < t[1] || (d.month === t[1] && d.day <= t[2])));
  return (days || [])
    .map((d) => ({
      year: num(d?.year), month: num(d?.month), day: num(d?.day), icon: str(d?.icon, 20),
      label: str(d?.preset_label, 80) || str(d?.description, 80), preset_id: str(d?.preset_id, 40),
      precipitation: skyPrecipitation(d?.precipitation), wind: skyWind(d?.wind), look: skyLook(d?.look),
    }))
    .filter((d) => d.year !== null && d.month !== null && d.day !== null && onOrBefore(d))
    .slice(0, SNAPSHOT_EVENT_LIMIT);
}

/** Background for a day cell: the sky that weather gives. */
const DAY_SKY = Object.freeze({
  clear: 'linear-gradient(#9cc7ea, #dfeaf2)',
  cloud: 'linear-gradient(#7d8fa3, #b9c3cc)',
  rain: 'linear-gradient(#5b6b80, #9aa6b4)',
  snow: 'linear-gradient(#c9d6e2, #eef1f4)',
  storm: 'linear-gradient(#4b5a73, #8b97a6)',
  fog: 'linear-gradient(#a7adb3, #d3d6d9)',
});

export function daySky(icon) {
  return DAY_SKY[icon] || DAY_SKY.cloud;
}

/** Which particles the strip's mini sky shows for a weather icon and hour. */
export function skyParticles(cal, hour, icon) {
  if (icon === 'snow') return 'snow';
  if (icon === 'rain' || icon === 'storm') return 'rain';
  const phase = skyPhase(cal, hour);
  if ((phase === 'night') && icon !== 'fog') return 'stars';
  return 'none';
}

/** Keep a dragged strip on screen. */
export function clampPlace(place, box, viewport) {
  const x = Math.min(Math.max(Number(place?.x) || 0, 0), Math.max(viewport.width - box.width, 0));
  const y = Math.min(Math.max(Number(place?.y) || 0, 0), Math.max(viewport.height - box.height, 0));
  return { x: Math.round(x), y: Math.round(y) };
}

/** The fields the month view shows for an event. */
export function snapshotEvent(e) {
  return {
    id: str(String(e.id), 80),
    name: str(e.name, 120) || '',
    year: num(e.year), month: num(e.month), day: num(e.day),
    start_hour: num(e.start_hour), start_minute: num(e.start_minute),
    all_day: !!e.all_day,
    // A comet or shower runs over several days; the sky counts it on each.
    end_year: num(e.end_year), end_month: num(e.end_month), end_day: num(e.end_day),
    is_recurring: !!e.is_recurring,
    color: safeColor(e.color) || safeColor(e.kind_color),
    sky: skyNight(e.payload),
    ...outcomeFields(e),
    ...(e.occurrence ? { occurrence: true } : {}),
  };
}

/** A called-off or moved event says so; every other one carries neither key. */
function outcomeFields(e) {
  if (e.status === 'called_off') return { status: 'called_off' };
  if (e.status !== 'moved') return {};
  const from = movedFrom(e);
  return {
    status: 'moved',
    ...(from ? { moved_from_year: from.year, moved_from_month: from.month, moved_from_day: from.day } : {}),
  };
}

/**
 * A repeating event goes into the snapshot once, with the dates it falls on,
 * so the world setting does not repeat its fields for every date.
 */
function groupRepeats(entries) {
  const byId = new Map();
  const out = [];
  for (const { occurrence, ...e } of entries) {
    if (!occurrence) { out.push(e); continue; }
    let rec = byId.get(e.id);
    if (!rec) { rec = { ...e, dates: [] }; byId.set(e.id, rec); out.push(rec); }
    rec.dates.push([e.year, e.month, e.day]);
  }
  return out;
}

/** The snapshot's events back as one entry per date. */
export function snapshotEntries(cal, events) {
  return (events || []).flatMap((e) => {
    if (!Array.isArray(e.dates)) return [e];
    const { dates, ...rec } = e;
    const length = spanDays(cal, rec);
    return dates.map(([year, month, day]) => onDate(cal, rec, { year, month, day }, length));
  });
}

/** Longest run an event is walked through, so a wild end date can't stall a draw. */
const MAX_SPAN_DAYS = 3660;

function hasEnd(e) {
  return [e.end_year, e.end_month, e.end_day].every((v) => v !== null && v !== undefined);
}

/** Days an event runs past its first one. */
export function spanDays(cal, e) {
  if (!hasEnd(e)) return 0;
  const n = dayIndex(cal, e.end_year, e.end_month, e.end_day) - dayIndex(cal, e.year, e.month, e.day);
  return Math.min(Math.max(n || 0, 0), MAX_SPAN_DAYS);
}

/** One date of a repeating event, a several-day one keeping its length. */
function onDate(cal, e, date, length) {
  const out = { ...e, year: date.year, month: date.month, day: date.day, occurrence: true };
  // Only someone who may edit the event is told one date was moved.
  if (date.moved_from) out.occurrence_from = date.moved_from;
  if (hasEnd(e)) {
    const end = addDays(cal, { y: date.year, m: date.month, d: date.day }, length);
    out.end_year = end.y; out.end_month = end.m; out.end_day = end.d;
  }
  return out;
}

/**
 * A month read sends a repeating event once, with the dates it lands on in
 * `occurrences` (rules, skips and moves already applied). This gives one entry
 * per date, skipped dates left out. An empty list means no date that month; an
 * event that came without a list keeps its own date.
 */
export function expandOccurrences(cal, events) {
  return (events || []).flatMap((e) => {
    if (!Array.isArray(e?.occurrences)) return [e];
    const { occurrences, ...rest } = e;
    const length = spanDays(cal, rest);
    return occurrences.filter((o) => o && !o.skipped).map((o) => onDate(cal, rest, o, length));
  });
}

/** The day a moved event was planned for, or null. */
export function movedFrom(e) {
  if (e?.status !== 'moved') return null;
  const year = e.moved_from_year;
  const month = e.moved_from_month;
  const day = e.moved_from_day;
  if ([year, month, day].some((v) => v === null || v === undefined)) return null;
  return { year, month, day };
}

/**
 * Does an entry mark this day? A several-day event marks each of its days; a
 * repeating one marks only the day each repeat starts, as Chronicle's month does.
 */
function covers(cal, e, year, month, day) {
  if (e.year === year && e.month === month && e.day === day) return true;
  if (e.occurrence || e.is_recurring || !hasEnd(e)) return false;
  const at = dayIndex(cal, year, month, day);
  const from = dayIndex(cal, e.year, e.month, e.day);
  return at >= from && at <= dayIndex(cal, e.end_year, e.end_month, e.end_day);
}

/** By start time, all-day first. */
function byStart(a, b) {
  return ((a.all_day ? -1 : a.start_hour ?? -1) - (b.all_day ? -1 : b.start_hour ?? -1))
    || ((a.start_minute ?? 0) - (b.start_minute ?? 0));
}

/**
 * What a day of the month shows: the events on it, then the ones moved away
 * from it (`ghost`), which keep a mark there. A called-off one stays (`off`).
 */
export function marksOn(cal, events, year, month, day) {
  const list = events || [];
  const here = list.filter((e) => covers(cal, e, year, month, day)).sort(byStart)
    .map((e) => ({ e, ghost: false, off: e.status === 'called_off' }));
  const gone = list.filter((e) => {
    const f = movedFrom(e);
    return !!f && f.year === year && f.month === month && f.day === day;
  }).map((e) => ({ e, ghost: true, off: false }));
  return [...here, ...gone];
}

/**
 * The month's list under the grid: each entry once, on its first day in this
 * month, plus the days events were moved away from.
 */
export function monthLines(cal, events, year, month) {
  const lines = [];
  const seen = new Set();
  const len = monthDays(cal, month - 1, year);
  for (let day = 1; day <= len; day++) {
    for (const mark of marksOn(cal, events, year, month, day)) {
      const key = `${mark.ghost}|${mark.e.id}|${mark.e.year}-${mark.e.month}-${mark.e.day}`;
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push({ day, ...mark });
    }
  }
  return lines;
}

/**
 * Events starting after today, soonest first, at most `n`: called-off ones
 * left out and a repeating event only once, as Chronicle's "coming up" does.
 */
export function comingUpEvents(cal, events, today, n) {
  const now = dayIndex(cal, today.year, today.month, today.day);
  const at = (e) => dayIndex(cal, e.year, e.month, e.day);
  const seen = new Set();
  return (events || [])
    .filter((e) => Number.isFinite(e.year) && e.status !== 'called_off' && at(e) > now)
    .sort((a, b) => at(a) - at(b) || byStart(a, b))
    .filter((e) => !seen.has(e.id) && seen.add(e.id))
    .slice(0, n);
}

/**
 * A public event can name a moon hidden from players; its id alone would
 * tell them the moon exists. Keep only the moons this snapshot carries, and
 * drop a sky that named moons and kept none (an eclipse would otherwise fall
 * back to the first moon players can see).
 */
export function onlySeenMoons(e, seen) {
  if (!e.sky || !e.sky.moons.length) return e;
  const ids = new Set(seen.map((m) => m.id));
  const moons = e.sky.moons.filter((id) => ids.has(id));
  return { ...e, sky: moons.length ? { ...e.sky, moons } : null };
}

/** The sky event kinds Chronicle's sky draws: the moon nights, then the rest. */
const SKY_NIGHTS = new Set([
  'blood', 'magic', 'conjunction', 'eclipse', 'harvest',
  'comet', 'meteor-shower', 'meteor-storm', 'shooting-star', 'star-fall', 'aurora', 'arcane-aurora',
  'eclipse-solar', 'blue-moon', 'hunters-moon', 'dark-night', 'custom',
]);
const COMPASS = new Set(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']);
const ALTITUDE = new Set(['low', 'mid', 'high']);
const SKY_WORDS = Object.freeze({
  subtype: new Set(['total', 'annular', 'partial']),
  shape: new Set(['streak', 'glow', 'ring', 'star', 'doorway', 'comet', 'curtain', 'veil']),
  size: new Set(['small', 'medium', 'large']),
});
const SKY_NUMBERS = ['intensity', 'rate_per_hour', 'tail_degrees', 'magnitude', 'duration_minutes', 'duration_hours'];
const HEX6 = /^#[0-9a-f]{6}$/i;

/**
 * An event's sky event (a blood moon, a comet, an eclipse) for the Sky Clock,
 * from its JSON `payload`, or null. Each field the sky reads is copied by
 * name and shape, so nothing else in a payload reaches players; the sky code
 * checks ranges again when it draws.
 */
export function skyNight(payload) {
  let p = payload;
  if (typeof p === 'string') { try { p = JSON.parse(p); } catch { return null; } }
  if (!p || typeof p !== 'object' || !SKY_NIGHTS.has(p.type)) return null;
  const moons = (Array.isArray(p.moons) ? p.moons : []).map(given).filter((n) => n !== null).slice(0, 8);
  const out = { type: p.type, moons };
  const d = p.direction;
  if (d && typeof d === 'object') {
    const dir = {};
    if (COMPASS.has(d.compass)) dir.compass = d.compass;
    if (ALTITUDE.has(d.altitude)) dir.altitude = d.altitude;
    if (Object.keys(dir).length) out.direction = dir;
  }
  if (typeof p.color === 'string' && HEX6.test(p.color)) out.color = p.color;
  if (Array.isArray(p.colors)) {
    const colors = p.colors.filter((c) => typeof c === 'string' && HEX6.test(c)).slice(0, 2);
    if (colors.length) out.colors = colors;
  }
  for (const k of SKY_NUMBERS) { const n = given(p[k]); if (n !== null) out[k] = n; }
  if (p.moonlit === true) out.moonlit = true;
  for (const [k, set] of Object.entries(SKY_WORDS)) if (set.has(p[k])) out[k] = p[k];
  return out;
}

/**
 * The moons the players' sky draws. Only ever built from a players-audience
 * read, which leaves hidden moons out; this keeps what the sky needs to
 * place and paint them, and drops lore links.
 */
export function skyMoons(moons) {
  // A hidden moon is left out here too, should an older Chronicle send one;
  // only a player's copy that Chronicle marked revealed_only gets through,
  // and the sky draws it on its revealed days alone.
  return (Array.isArray(moons) ? moons : []).filter((m) => m && (!m.hidden_from_players || m.revealed_only === true)).slice(0, 12).map((m) => ({
    id: given(m?.id),
    name: str(m?.name, 80) || '',
    cycle_days: num(m?.cycle_days) ?? 0,
    phase_offset: num(m?.phase_offset) ?? 0,
    color: safeColor(m?.color),
    base_design: str(m?.base_design, 60),
    tint: given(m?.tint),
    size: given(m?.size),
    ...handSet(m),
    ...revealedOnly(m),
  })).filter((m) => m.id !== null);
}

const HAND_STATES = new Set(['full', 'half', 'crescent', 'dark', 'vanished']);

/**
 * A moon the Director sets by hand has no cycle: the sky draws it from its
 * marks, and leaves it out before the first mark players were shown. Without
 * them the sky would draw it every night, so a moon not yet revealed would
 * show. The players-audience read already holds only the shown marks.
 */
function handSet(m) {
  if (m?.phase_mode !== 'manual') return {};
  const marks = (Array.isArray(m.marks) ? m.marks : []).slice(0, 2000)
    .map((k) => ({ year: given(k?.year), month: given(k?.month), day: given(k?.day), state: str(k?.state, 20) }))
    .filter((k) => k.year !== null && k.month !== null && k.day !== null && HAND_STATES.has(k.state));
  const names = {};
  const own = m.state_names && typeof m.state_names === 'object' ? m.state_names : {};
  for (const st of HAND_STATES) {
    const w = str(own[st], 40);
    if (w) names[st] = w;
  }
  return { phase_mode: 'manual', marks, state_names: names };
}

/**
 * A moon shown to players only on some days: the ranges they were shown, as
 * whole-number dates. With none valid it still says revealed_only, so the sky
 * leaves it out rather than drawing it every night.
 */
function revealedOnly(m) {
  if (m?.revealed_only !== true) return {};
  const date = (d) => {
    const o = { year: given(d?.year), month: given(d?.month), day: given(d?.day) };
    return Object.values(o).every(Number.isInteger) ? o : null;
  };
  const reveals = [];
  for (const r of (Array.isArray(m.reveals) ? m.reveals : []).slice(0, 2000)) {
    if (r?.kind !== 'days') continue;
    const start = date(r.start);
    const end = r.end ? date(r.end) : start;
    if (start && end) reveals.push({ kind: 'days', start, end });
  }
  return { revealed_only: true, reveals };
}

/** A number that was actually given: null, blanks and junk are null, never 0. */
function given(v) {
  return v === null || v === undefined || v === '' ? null : num(v);
}

/** Precipitation as the sky reads it: a type and an amount, nothing else. */
function skyPrecipitation(p) {
  if (!p || typeof p !== 'object') return null;
  const type = str(p.type, 20);
  return type ? { type, intensity: num(p.intensity) ?? 0 } : null;
}

/** Wind as the sky reads it: how strong and where from, nothing else. */
function skyWind(w) {
  if (!w || typeof w !== 'object') return null;
  const out = {
    speed_kph: num(w.speed_kph), speed_tier: str(w.speed_tier, 20) || null,
    direction: str(w.direction, 20) || null, direction_degrees: num(w.direction_degrees),
  };
  return Object.values(out).some((v) => v !== null) ? out : null;
}

/** How the sky draws one of the owner's kinds of weather: two ids of its own lists and a colour. */
function skyLook(l) {
  if (!l || typeof l !== 'object') return null;
  const like = str(l.like, 40);
  return like ? { like, effect: str(l.effect, 40) || null, tint: /^#[0-9a-f]{6}$/i.test(l.tint || '') ? l.tint : null } : null;
}

/**
 * What `GET /calendar` says the sky looks like for players: the land, its
 * seasons, the party's place's own sky and a sky shown to everyone. Only ever
 * from a read Chronicle filtered for players, since a place's sky can be a secret.
 */
export function snapshotSky(cal) {
  const out = {};
  if (str(cal?.sky_land, 20)) out.sky_land = str(cal.sky_land, 20);
  if (Array.isArray(cal?.sky_seasons)) {
    out.sky_seasons = cal.sky_seasons.slice(0, 4).map((s) => ({
      season: str(s?.season, 20), start_month: num(s?.start_month), start_day: num(s?.start_day),
      end_month: num(s?.end_month), end_day: num(s?.end_day),
    }));
  }
  const p = cal?.sky_place;
  if (p && typeof p === 'object') {
    out.sky_place = { id: str(p.id, 40), label: str(p.label, 80) };
    for (const k of ['when', 'weather', 'event']) if (str(p[k], 40)) out.sky_place[k] = str(p[k], 40);
  }
  const n = cal?.sky_now;
  if (n && typeof n === 'object') {
    out.sky_now = { label: str(n.label, 120), ends_at: str(n.ends_at, 40) };
    if (n.weather) out.sky_now.weather = { preset_id: str(n.weather.preset_id, 40), preset_label: str(n.weather.preset_label, 80), look: skyLook(n.weather.look) };
    if (str(n.event, 40)) out.sky_now.event = str(n.event, 40);
    if (Array.isArray(n.moons)) out.sky_now.moons = n.moons.map(num).filter((m) => m !== null).slice(0, 12);
    if (n.hour != null) { out.sky_now.hour = num(n.hour); out.sky_now.minute = num(n.minute) ?? 0; }
  }
  return out;
}

/** Events starting on one day of a list, ordered by start time (all-day first). */
export function eventsOn(events, year, month, day) {
  return (events || [])
    .filter((e) => e.year === year && e.month === month && e.day === day)
    .sort(byStart);
}

/** Is a snapshot something a player client should draw? */
export function isUsableSnapshot(s) {
  return !!s && s.v === SNAPSHOT_VERSION && !s.hidden && !!s.calendar && !!s.date
    && Array.isArray(s.calendar.months) && s.calendar.months.length > 0;
}

/** Temperature label in the reader's unit. */
export function formatTemperature(celsius, unit = 'C') {
  if (celsius === null || celsius === undefined || !Number.isFinite(Number(celsius))) return '';
  const c = Number(celsius);
  return unit === 'F' ? `${Math.round(c * 9 / 5 + 32)}°F` : `${Math.round(c)}°C`;
}
