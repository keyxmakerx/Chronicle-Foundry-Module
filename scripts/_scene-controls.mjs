/**
 * Pure builder for Chronicle's groups in Foundry's scene controls.
 *
 * A GM gets two groups: Chronicle Sync, which only keeps the connection (the
 * dashboard's sections), and Director, which holds what a game is run with
 * (the DM Screen, Table tools and the on-table tools). A player gets one
 * Chronicle group with their own screen and the on-table tools. The GM groups
 * must never reach a player: tools/test-scene-controls.mjs pins that.
 */

/** Group keys, so other code and the stylesheet can find them. */
export const SYNC_GROUP = 'chronicle-sync';
export const DIRECTOR_GROUP = 'chronicle-director';
export const PLAYER_GROUP = 'chronicle';

/** Planned fights, the camp fire, the night's end, Table tools, the dice and the rule search are panels of the one screen. */
const ON_SCREEN = ['encounters', 'respite', 'night', 'tableTools', 'diceMat', 'findRule'];

const tool = (name, title, icon, fn) => ({ name, title, icon, button: true, run: fn });

/**
 * Add Chronicle's groups to `controls` (a v12 array or a v13+ keyed object).
 * A group with no tools is left out.
 *
 * @param {Array|object} controls - getSceneControlButtons' argument
 * @param {object} opts
 * @param {boolean} opts.isGM
 * @param {boolean} opts.notebook - the world is connected to Chronicle
 * @param {boolean} [opts.link] - a player not yet linked to a Chronicle member
 * @param {boolean} [opts.oneScreen] - the one screen runs, so what its panels do has no button of its own
 * @param {{dashboard: Function, syncNow?: Function, problems?: Function, settings?: Function, dmScreen: Function, encounters?: Function, montage?: Function, respite?: Function, night?: Function, storm?: Function, wagon?: Function, satchel: Function, tableTools?: Function, screen?: Function, calendar?: Function, diceMat?: Function, shops?: Function, findRule?: Function, widgets?: Function, link?: Function}} opts.run
 * @param {{dashboard: string, syncNow?: string, problems?: string, settings?: string, dmScreen: string, encounters?: string, montage?: string, respite?: string, night?: string, storm?: string, wagon?: string, satchel: string, tableTools?: string, screen?: string, calendar?: string, diceMat?: string, shops?: string, findRule?: string, widgets?: string, link?: string, syncGroup?: string, directorGroup?: string, playerGroup?: string}} opts.titles - localized
 */
export function addChronicleControls(controls, { isGM, notebook, link = false, oneScreen = false, run: all, titles }) {
  const run = oneScreen ? Object.fromEntries(Object.entries(all).filter(([name]) => !ON_SCREEN.includes(name))) : all;
  // The on-table tools work only once the world is connected to Chronicle.
  // Order follows the signed layout: widgets drawer, calendar, dice mat, then
  // the shop street and the rule search.
  const table = [];
  if (notebook) {
    if (run.widgets) {
      // The widgets drawer: each person puts the calendar, ribbon, jot tab and
      // cards on the scene, or away, for themselves.
      table.push(tool('widgets', titles.widgets, 'fa-solid fa-table-cells-large', run.widgets));
    }
    if (run.calendar) table.push(tool('calendar', titles.calendar, 'fa-solid fa-calendar-days', run.calendar));
    if (run.diceMat) table.push(tool('dice-mat', titles.diceMat, 'fa-solid fa-dice', run.diceMat));
    if (run.shops) table.push(tool('shops', titles.shops, 'fa-solid fa-shop', run.shops));
    if (run.findRule) table.push(tool('find-rule', titles.findRule, 'fa-solid fa-magnifying-glass', run.findRule));
  }

  if (isGM) {
    const sync = [tool('dashboard', titles.dashboard, 'fa-solid fa-rotate', run.dashboard)];
    if (run.syncNow) sync.push(tool('sync-now', titles.syncNow, 'fa-solid fa-arrows-rotate', run.syncNow));
    if (run.problems) sync.push(tool('problems', titles.problems, 'fa-solid fa-triangle-exclamation', run.problems));
    if (run.settings) sync.push(tool('settings', titles.settings, 'fa-solid fa-gear', run.settings));
    addGroup(controls, SYNC_GROUP, titles.syncGroup ?? 'Chronicle Sync', 'fa-solid fa-rotate', sync);

    // Chronicle's own DM Screen page (chronicle-screen.mjs), the fight on it,
    // then the Foundry-only tools it can't hold, because they act on this
    // world's scenes and tokens.
    const director = [tool('dm-screen', titles.dmScreen, 'fa-solid fa-book-open', run.dmScreen)];
    if (notebook && run.encounters) director.push(tool('encounters', titles.encounters, 'fa-solid fa-khanda', run.encounters));
    // A Draw Steel montage on this scene, counted into its Chronicle test.
    if (notebook && run.montage) director.push(tool('montage', titles.montage, 'fa-solid fa-person-hiking', run.montage));
    // The camp fire, and the night's picture at the end and the next start.
    if (notebook && run.respite) director.push(tool('respite', titles.respite, 'fa-solid fa-campground', run.respite));
    if (notebook && run.night) director.push(tool('night', titles.night, 'fa-solid fa-moon', run.night));
    // Pin the day's funnel (tornado, waterspout, dust devil) to a spot on the map.
    if (notebook && run.storm) director.push(tool('storm', titles.storm, 'fa-solid fa-tornado', run.storm));
    if (run.tableTools) director.push(tool('table-tools', titles.tableTools, 'fa-solid fa-chess-rook', run.tableTools));
    // A plain wagon token, hitched to a mount by dragging it alongside.
    if (run.wagon) director.push(tool('wagon', titles.wagon, 'fa-solid fa-trailer', run.wagon));
    addGroup(controls, DIRECTOR_GROUP, titles.directorGroup ?? 'Director', 'fa-solid fa-dice-d20', [...director, ...table]);
    return;
  }

  const player = [];
  if (notebook && run.screen) player.push(tool('screen', titles.screen, 'fa-solid fa-book-open', run.screen));
  if (notebook) player.push(tool('satchel', titles.satchel, 'fa-solid fa-briefcase', run.satchel));
  player.push(...table);
  if (notebook && link && run.link) player.push(tool('link', titles.link, 'fa-solid fa-link', run.link));
  addGroup(controls, PLAYER_GROUP, titles.playerGroup ?? 'Chronicle', 'fa-solid fa-book-open', player);
}

/**
 * Add one group, in the shape this Foundry version expects.
 * @param {Array|object} controls
 * @param {string} name
 * @param {string} title
 * @param {string} icon
 * @param {Array<{name: string, title: string, icon: string, button: boolean, run: Function}>} tools
 */
function addGroup(controls, name, title, icon, tools) {
  if (!tools.length) return;
  // v13: controls and tools are keyed objects with onChange callback.
  // v12: controls and tools are arrays with onClick callback.
  if (Array.isArray(controls)) {
    controls.push({
      name,
      title,
      icon,
      layer: 'controls',
      visible: true,
      tools: tools.map(({ run: fn, ...t }) => ({ ...t, onClick: fn })),
    });
    return;
  }
  // v13+ requires an activeTool, and the active tool is drawn pressed and
  // never fires on a press of its own button: "a toggle or button cannot be
  // an active tool" (foundryvtt/foundryvtt#12904). A hidden selectable
  // placeholder holds that slot, so every real button works and Foundry's
  // group-switch and re-render calls land on a tool that does nothing.
  controls[name] = {
    name,
    title,
    icon,
    visible: true,
    activeTool: IDLE_TOOL,
    tools: {
      [IDLE_TOOL]: { name: IDLE_TOOL, title, icon, order: -1, visible: true, onChange: () => {} },
      ...Object.fromEntries(tools.map(({ run: fn, ...t }, i) => [t.name, { ...t, order: i, onChange: pressedOnly(fn) }])),
    },
  };
}

/**
 * The group's placeholder active tool. Kept visible so Foundry always finds
 * it; styles/chronicle-sync.css hides its button.
 */
export const IDLE_TOOL = 'chronicle-idle';

/**
 * Run a button tool on its press. Foundry calls a button's onChange with
 * `active` true when it is clicked; a deactivation call must not open it.
 * @param {Function} fn
 * @returns {Function}
 */
export function pressedOnly(fn) {
  return (_event, active) => (active === false ? undefined : fn());
}
