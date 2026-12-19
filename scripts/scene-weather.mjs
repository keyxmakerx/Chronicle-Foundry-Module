/**
 * Chronicle Sync - which weather a scene shows, and that weather for the
 * calendar's day.
 *
 * A scene shows the party's weather from Chronicle's calendar unless the GM
 * chose otherwise on its right-click menu: a Chronicle place (scene flag
 * `weatherPlace`, the page id only, never its name) or no weather (flag
 * `weatherOff`). The active GM's client reads the party's weather and each
 * pinned place's on connect and whenever Chronicle says the date or weather
 * changed: a place as the GM sees it kept in memory for the GM's own screen
 * (the party's weather is the same for everyone, so it is read once, as
 * players see it), and the players' view (`?audience=players`, nothing
 * without the echo) saved in the
 * world settings `partyWeather` and `sceneWeather` with only
 * `playersReading`'s fields. Players hold no key, so those settings are all
 * they ever draw from. `edge-weather.mjs` draws it.
 */

import { escapeHtml } from './_escape-html.mjs';
import { hasWeather, playersReading, weatherSource } from './_edge-weather.mjs';
import { bindContextEntry, rowId } from './context-entries.mjs';
import { choiceDialog } from './_dialogs.mjs';
import { getSetting, setSetting } from './settings.mjs';
import { FLAG_SCOPE } from './constants.mjs';

export const PLACE_FLAG = 'weatherPlace';
export const OFF_FLAG = 'weatherOff';
const PARTY_PATH = '/calendar/weather?audience=players';

/** Chronicle messages after which a place's weather may read differently. */
const WEATHER_SIGNALS = new Set(['calendar.date.advanced', 'calendar.weather.changed', 'calendar.structure.updated']);

/** Where one scene's weather comes from. */
export function sourceOf(scene) {
  return weatherSource(scene?.getFlag?.(FLAG_SCOPE, PLACE_FLAG), scene?.getFlag?.(FLAG_SCOPE, OFF_FLAG));
}

/** The scenes pinned to a place, as [scene, page id]. */
function linkedScenes() {
  const out = [];
  for (const s of game.scenes ?? []) {
    const src = sourceOf(s);
    if (src.mode === 'place') out.push([s, src.place]);
  }
  return out;
}

/**
 * Today's reading for a scene on this client: the GM's own view when there
 * is one, else what the active GM saved for players.
 * @param {object|null} scene
 * @param {SceneWeather|null} sw
 */
export function sceneReading(scene, sw) {
  if (!scene?.id) return null;
  const src = sourceOf(scene);
  if (src.mode === 'off') return null;
  const gm = game.user?.isGM ? sw?.gmReading(scene.id, src) : null;
  if (gm) return gm;
  if (src.mode === 'party') return getSetting('partyWeather')?.r ?? null;
  const entry = (getSetting('sceneWeather') || {})[scene.id];
  return entry?.place === src.place ? entry.r ?? null : null;
}

export class SceneWeather {
  constructor() {
    this._api = null;
    this._gm = new Map();
    this._party = null;
    this._timer = null;
    this._running = null;
    this._again = false;
  }

  /** Reads follow the calendar part's own From Chronicle switch. */
  get syncPart() { return 'calendar'; }

  async init(api) {
    this._api = api;
  }

  async onInitialSync() {
    this.schedule(0);
  }

  onMessage(msg) {
    if (WEATHER_SIGNALS.has(msg?.type)) this.schedule();
  }

  destroy() {
    if (this._timer) clearTimeout(this._timer);
    this._timer = null;
    this._api = null;
  }

  /** Today's weather for a scene as the GM sees it, or null. */
  gmReading(sceneId, src = { mode: 'place' }) {
    return src.mode === 'party' ? this._party : this._gm.get(sceneId) ?? null;
  }

  /** Coalesce a burst of signals into one read. */
  schedule(delay = 800) {
    if (this._timer) clearTimeout(this._timer);
    this._timer = setTimeout(() => {
      this._timer = null;
      this.refresh().catch((err) => console.debug('Chronicle: scene weather read failed', err?.message));
    }, delay);
  }

  /**
   * Read every linked scene's place. Only the active GM's client writes the
   * players' setting, so two GMs never race; a read error keeps that scene's
   * last answer rather than blank it.
   */
  async refresh() {
    if (this._running) { this._again = true; return this._running; }
    this._running = this._refresh().finally(() => {
      this._running = null;
      if (this._again) { this._again = false; this.schedule(0); }
    });
    return this._running;
  }

  async _refresh() {
    if (!this._api || !game.user?.isGM || !getSetting('syncCalendar')) return;
    const before = getSetting('sceneWeather') || {};
    const players = {};
    const linked = linkedScenes();
    for (const [scene, placeId] of linked) {
      const path = `/calendar/weather/place/${encodeURIComponent(placeId)}`;
      try {
        const gm = await this._api.get(path);
        this._gm.set(scene.id, gm?.reading ?? null);
        Hooks.callAll('chronicleSyncSceneWeather');
      } catch (err) {
        if (err?.status === 404) {
          // The page is gone, or this Chronicle predates weather by place:
          // an expected answer, so it stays out of the error log, and the
          // players' read would only 404 too.
          this._api.dropLastErrorLogEntry?.({ path, status: 404 });
          console.debug(`Chronicle: no place weather for scene "${scene.name}" (404: the page is not in the campaign, or Chronicle is older than weather by place)`);
          this._gm.set(scene.id, null);
          Hooks.callAll('chronicleSyncSceneWeather');
          players[scene.id] = { place: placeId, r: null };
          continue;
        }
        console.debug('Chronicle: place weather read failed', err?.message);
      }
      try {
        const p = await this._api.get(`${path}?audience=players`);
        // Without the echo this Chronicle answered with the GM's view: players get nothing.
        players[scene.id] = { place: placeId, r: p?.audience === 'players' ? playersReading(p.reading) : null };
      } catch (err) {
        if (err?.status === 404) players[scene.id] = { place: placeId, r: null };
        else if (before[scene.id]?.place === placeId) players[scene.id] = before[scene.id];
      }
    }
    for (const id of [...this._gm.keys()]) if (!linked.some(([s]) => s.id === id)) this._gm.delete(id);
    const party = await this._readParty();
    if (game.users?.activeGM?.id !== game.user.id) return;
    await this._save('sceneWeather', before, players);
    if (party) await this._save('partyWeather', getSetting('partyWeather') || {}, party);
  }

  /**
   * The party's weather today, which every scene shows unless the GM chose
   * otherwise. Players get it only from a Chronicle that echoes the players'
   * audience; an older one answers with the key's own view, which only the
   * GM's screen shows. Null when the read failed, so the last answer stands.
   */
  async _readParty() {
    let res;
    try {
      res = await this._api.get(PARTY_PATH);
    } catch (err) {
      // A Chronicle without the route answers 404: expected, so out of the error log.
      if (err?.status === 404) this._api.dropLastErrorLogEntry?.({ path: PARTY_PATH, status: 404 });
      console.debug('Chronicle: party weather read failed', err?.message);
      return null;
    }
    this._party = hasWeather(res) ? playersReading(res) : null;
    Hooks.callAll('chronicleSyncSceneWeather');
    return { r: res?.audience === 'players' ? this._party : null };
  }

  async _save(key, before, value) {
    if (JSON.stringify(value) === JSON.stringify(before)) return;
    try {
      await setSetting(key, value);
    } catch (err) {
      console.debug(`Chronicle: saving ${key} failed`, err?.message);
    }
  }
}

/** The page choices: every Chronicle page synced into this world, by name. */
function pageChoices() {
  const out = [];
  for (const j of game.journal ?? []) {
    const id = j.getFlag?.(FLAG_SCOPE, 'entityId');
    if (typeof id === 'string' && id) out.push({ id, name: j.name || id, folder: j.folder?.name || '' });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** The weather dialog for one scene: the party's weather, a place, or none. */
async function openLinkDialog(scene, sceneWeather) {
  const t = (k, d) => game.i18n.format(`CHRONICLE.EdgeWeather.${k}`, d);
  const pages = pageChoices();
  const src = sourceOf(scene);
  const current = src.mode === 'place' ? src.place : src.mode;
  const opt = (value, label) => `<option value="${escapeHtml(value)}"${value === current ? ' selected' : ''}>${escapeHtml(label)}</option>`;
  const places = pages.map((p) => opt(p.id, p.folder ? `${p.name} (${p.folder})` : p.name)).join('');
  const content = `<p>${escapeHtml(t('Intro'))}</p><div class="form-group"><label for="cs-weather-place">${escapeHtml(t('Place'))}</label>`
    + `<select id="cs-weather-place" name="place">${opt('party', t('Party'))}${opt('off', t('Off'))}`
    + (places ? `<optgroup label="${escapeHtml(t('Places'))}">${places}</optgroup>` : '')
    + '</select></div>';
  const res = await choiceDialog({
    title: t('Title', { scene: scene.name }),
    content,
    buttons: [{ action: 'save', label: t('Save'), icon: 'fa-solid fa-check', default: true }],
    read: (root) => root?.querySelector?.('select[name="place"]')?.value || '',
  });
  if (!res?.value || res.value === current) return;
  if (res.value === 'party' || res.value === 'off') {
    await scene.unsetFlag(FLAG_SCOPE, PLACE_FLAG);
    if (res.value === 'off') await scene.setFlag(FLAG_SCOPE, OFF_FLAG, true);
    else await scene.unsetFlag(FLAG_SCOPE, OFF_FLAG);
    ui.notifications.info(t(res.value === 'off' ? 'Unlinked' : 'Following', { scene: scene.name }));
  } else {
    await scene.setFlag(FLAG_SCOPE, PLACE_FLAG, res.value);
    await scene.unsetFlag(FLAG_SCOPE, OFF_FLAG);
    const place = pages.find((p) => p.id === res.value)?.name || '';
    ui.notifications.info(t('Linked', { scene: scene.name, place }));
  }
  sceneWeather?.schedule(0);
}

/** Bind the scene's "Chronicle weather" entry and re-read when a choice changes. Call once at ready. */
export function registerSceneWeather(sceneWeather) {
  bindContextEntry('sceneWeather', {
    visible: () => !!game.user?.isGM,
    run: (row) => {
      const id = rowId(row);
      const scene = id ? game.scenes.get(id) : null;
      if (scene) return openLinkDialog(scene, sceneWeather);
      return null;
    },
  });
  Hooks.on('updateScene', (_scene, change) => {
    const flags = change?.flags?.[FLAG_SCOPE];
    if (!flags) return;
    const touched = [PLACE_FLAG, OFF_FLAG].some((k) => k in flags || `-=${k}` in flags);
    if (touched) {
      if (game.user?.isGM) sceneWeather.schedule(300);
      Hooks.callAll('chronicleSyncSceneWeather');
    }
  });
}
