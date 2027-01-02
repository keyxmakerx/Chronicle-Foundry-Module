/**
 * Chronicle Sync - the sky on the one screen
 *
 * The campaign's sky as it is now, painted once by Chronicle's own sky and
 * held: on the bar's first piece, over the side panel and behind the full
 * screen. It is painted again only when the hour, the day or the weather
 * changes, so it costs nothing between. Until the sky has loaded, or where
 * it can't be drawn, the calendar's own gradient shows.
 */

import { calendarView } from './calendar-bar.mjs';
import { skyGradient } from './_calendar-view-model.mjs';
import { skyCalendar, skyEvents } from './_sky-clock.mjs';
import { SKY_FILES } from './sky-clock.mjs';
import { loadVendored } from './vendor-chronicle.mjs';

const WIDE = 1280;
const TALL = 560;

let loading = null;
let painted = { key: '', url: '', basic: true };
/** Whether a repaint is waiting for the painted sky's pictures to arrive. */
let waiting = false;

function load() {
  loading ??= loadVendored(SKY_FILES).then(() => window.SkyPane?.Scene ?? null).catch((err) => {
    console.debug('Chronicle Sync | the screen shows a plain sky', err?.message);
    return null;
  });
  return loading;
}

const keyOf = (v) => JSON.stringify([v.date, v.weather?.preset_id, v.weather?.icon, v.moons?.map((m) => m.phase_name)]);

function paint(Scene, view) {
  const cal = skyCalendar(view);
  if (!cal) return null;
  const cv = document.createElement('canvas');
  cv.width = WIDE; cv.height = TALL;
  const mph = view.calendar.minutes_per_hour || 60;
  const min = (view.date.hour ?? 12) * mph + (view.date.minute ?? 0);
  cal.current_hour = Math.floor(min / mph);
  cal.current_minute = min % mph;
  const model = {
    calendar: cal, todayEvents: skyEvents(view, Scene.eventsToday ? (all) => Scene.eventsToday(cal, all) : null), dayWeather: cal.weather,
    skym: window.SkyWorld.makeSkym(cal), landSeed: Scene.seed((cal.months || []).map((m) => m.name).join('|')),
    width: WIDE, height: TALL, reduced: true, glide: null,
  };
  const hold = {};
  const how = Scene.paint(cv.getContext('2d'), hold, Scene.state(model, 0, 0), 1, 0, false);
  window.SkyGL?.release?.(hold);
  return { url: cv.toDataURL('image/webp', 0.86), basic: how !== 'gl' };
}

/** The gradient that stands in for the sky, as a CSS background, or '' with no calendar. */
export function skyBackground() {
  const v = calendarView();
  if (!v) return '';
  return painted.key === keyOf(v) ? `url("${painted.url}")` : skyGradient(v.calendar, v.date.hour ?? 12);
}

/** Paint the sky as it is now if it changed; `done` runs when a new one is ready. */
export async function refreshSky(done) {
  const v = calendarView();
  if (!v || (painted.key === keyOf(v) && !painted.basic)) return;
  const Scene = await load();
  const at = calendarView();
  if (!Scene || !at) return;
  try {
    const next = paint(Scene, at);
    if (!next || (painted.key === keyOf(at) && next.basic)) return;
    painted = { key: keyOf(at), ...next };
    done?.();
    // The basic sky stands in until the painted one's pictures are here.
    if (next.basic && !waiting && window.SkyGL?.onChange) {
      waiting = true;
      const again = () => { window.SkyGL.offChange?.(again); waiting = false; refreshSky(done); };
      window.SkyGL.onChange(again);
    }
  } catch (err) {
    console.debug('Chronicle Sync | the screen could not paint the sky', err?.message);
  }
}
