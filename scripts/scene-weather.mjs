/**
 * Chronicle Sync - which Chronicle place a scene shows the weather of, and
 * that weather for the calendar's day.
 *
 * The GM links a scene to a Chronicle page from the scene's context menu
 * (scene flag `weatherPlace`: the page id only, never its name). The active
 * GM's client reads each linked place's weather on connect and whenever
 * Chronicle says the date or weather changed: once as the GM sees it, kept
 * in memory for the GM's own screen, and once as players see it
 * (`?audience=players`), saved in the `sceneWeather` world setting with only
 * `playersReading`'s fields. Players hold no key, so that setting is all
 * they ever draw from. `edge-weather.mjs` draws it.
 */

import { escapeHtml } from './_escape-html.mjs';
import { playersReading } from './_edge-weather.mjs';
import { choiceDialog } from './_dialogs.mjs';
import { getSetting, setSetting } from './settings.mjs';
import { FLAG_SCOPE } from './constants.mjs';

export const PLACE_FLAG = 'weatherPlace';

/** Chronicle messages after which a place's weather may read differently. */
const WEATHER_SIGNALS = new Set(['calendar.date.advanced', 'calendar.weather.changed', 'calendar.structure.updated']);

/** The scenes linked to a place, as [scene, page id]. */
function linkedScenes() {
  const out = [];
  for (const s of game.scenes ?? []) {
    const id = s.getFlag?.(FLAG_SCOPE, PLACE_FLAG);
    if (typeof id === 'string' && id) out.push([s, id]);
  }
  return out;
}

export class SceneWeather {
  constructor() {
    this._api = null;
    this._gm = new Map();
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

  /** Today's weather at a scene's place as the GM sees it, or null. */
  gmReading(sceneId) {
    return this._gm.get(sceneId) ?? null;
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
    if (game.users?.activeGM?.id !== game.user.id) return;
    if (JSON.stringify(players) === JSON.stringify(before)) return;
    try {
      await setSetting('sceneWeather', players);
    } catch (err) {
      console.debug('Chronicle: saving scene weather failed', err?.message);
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

/** The link dialog for one scene. */
async function openLinkDialog(scene, sceneWeather) {
  const t = (k, d) => game.i18n.format(`CHRONICLE.EdgeWeather.${k}`, d);
  const pages = pageChoices();
  if (!pages.length) { ui.notifications.info(t('NoPages')); return; }
  const current = scene.getFlag(FLAG_SCOPE, PLACE_FLAG) || '';
  const options = pages.map((p) => `<option value="${escapeHtml(p.id)}"${p.id === current ? ' selected' : ''}>${escapeHtml(p.name)}${p.folder ? ` (${escapeHtml(p.folder)})` : ''}</option>`).join('');
  const content = `<p>${escapeHtml(t('Intro'))}</p><div class="form-group"><label for="cs-weather-place">${escapeHtml(t('Place'))}</label>`
    + `<select id="cs-weather-place" name="place">${options}</select></div>`;
  const buttons = [{ action: 'link', label: t('Link'), icon: 'fa-solid fa-cloud-rain', default: true }];
  if (current) buttons.push({ action: 'unlink', label: t('Unlink'), icon: 'fa-solid fa-ban' });
  const res = await choiceDialog({
    title: t('Title', { scene: scene.name }),
    content,
    buttons,
    read: (root) => root?.querySelector?.('select[name="place"]')?.value || '',
  });
  if (!res) return;
  if (res.action === 'unlink') {
    await scene.unsetFlag(FLAG_SCOPE, PLACE_FLAG);
    ui.notifications.info(t('Unlinked', { scene: scene.name }));
  } else if (res.value) {
    await scene.setFlag(FLAG_SCOPE, PLACE_FLAG, res.value);
    const place = pages.find((p) => p.id === res.value)?.name || '';
    ui.notifications.info(t('Linked', { scene: scene.name, place }));
  }
  sceneWeather?.schedule(0);
}

/** The scene directory's "Chronicle weather" entry, GM only. v12 and v13+ name the hook differently. */
function addMenu(sceneWeather) {
  return (_app, options) => {
    if (!Array.isArray(options)) return;
    options.push({
      name: 'CHRONICLE.EdgeWeather.Menu',
      icon: '<i class="fa-solid fa-cloud-sun-rain"></i>',
      condition: () => game.user?.isGM,
      callback: (li) => {
        const el = li?.[0] ?? li;
        const id = el?.dataset?.entryId ?? el?.dataset?.documentId;
        const scene = id ? game.scenes.get(id) : null;
        if (scene) openLinkDialog(scene, sceneWeather).catch((err) => console.error('Chronicle: weather link failed', err));
      },
    });
  };
}

/** Wire the GM's link menu and re-read when a link changes. Call once at ready. */
export function registerSceneWeather(sceneWeather) {
  const menu = addMenu(sceneWeather);
  Hooks.on('getSceneDirectoryEntryContext', menu);
  Hooks.on('getSceneContextOptions', menu);
  Hooks.on('updateScene', (_scene, change) => {
    const flags = change?.flags?.[FLAG_SCOPE];
    if (game.user?.isGM && flags && (PLACE_FLAG in flags || `-=${PLACE_FLAG}` in flags)) sceneWeather.schedule(300);
  });
}
