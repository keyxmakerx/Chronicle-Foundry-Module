/**
 * Pure builder for the Chronicle group in Foundry's scene controls.
 *
 * GMs get Chronicle Sync, the DM Screen and Table tools; players get the
 * players' screen, and the Satchel, the Calendar and the Dice mat are for every
 * user once the world is connected to Chronicle. The GM tools must never reach
 * a player: tools/test-scene-controls.mjs pins that.
 */

/**
 * Add the Chronicle group to `controls` (a v12 array or a v13+ keyed
 * object). Does nothing when the user gets no tools.
 *
 * @param {Array|object} controls - getSceneControlButtons' argument
 * @param {object} opts
 * @param {boolean} opts.isGM
 * @param {boolean} opts.notebook - the world is connected to Chronicle
 * @param {boolean} [opts.link] - a player not yet linked to a Chronicle member
 * @param {{dashboard: Function, dmScreen: Function, satchel: Function, tableTools?: Function, screen?: Function, calendar?: Function, diceMat?: Function, widgets?: Function, link?: Function}} opts.run
 * @param {{dashboard: string, dmScreen: string, satchel: string, tableTools?: string, screen?: string, calendar?: string, diceMat?: string, widgets?: string, link?: string}} opts.titles - localized
 */
export function addChronicleControls(controls, { isGM, notebook, link = false, run, titles }) {
  const tools = [];
  if (isGM) {
    tools.push({
      name: 'dashboard',
      title: titles.dashboard,
      icon: 'fa-solid fa-rotate',
      button: true,
      run: run.dashboard,
    }, {
      // Chronicle's own DM Screen page (chronicle-screen.mjs).
      name: 'dm-screen',
      title: titles.dmScreen,
      icon: 'fa-solid fa-dice-d20',
      button: true,
      run: run.dmScreen,
    });
    if (run.tableTools) {
      // The Foundry-only tools Chronicle's screen can't hold, because they act
      // on this world's scenes and tokens; their window's die rolls out of here.
      tools.push({
        name: 'table-tools',
        title: titles.tableTools,
        icon: 'fa-solid fa-chess-rook',
        button: true,
        run: run.tableTools,
      });
    }
  }
  if (notebook) {
    if (!isGM && run.screen) {
      tools.push({
        name: 'screen',
        title: titles.screen,
        icon: 'fa-solid fa-dice-d20',
        button: true,
        run: run.screen,
      });
    }
    tools.push({
      name: 'satchel',
      title: titles.satchel,
      icon: 'fa-solid fa-briefcase',
      button: true,
      run: run.satchel,
    });
    if (run.calendar) {
      tools.push({
        name: 'calendar',
        title: titles.calendar,
        icon: 'fa-solid fa-calendar-days',
        button: true,
        run: run.calendar,
      });
    }
    if (run.diceMat) {
      tools.push({
        name: 'dice-mat',
        title: titles.diceMat,
        icon: 'fa-solid fa-dice',
        button: true,
        run: run.diceMat,
      });
    }
    if (run.widgets) {
      // The widgets drawer: each person puts the calendar, ribbon and jot tab
      // on the scene, or away, for themselves.
      tools.push({
        name: 'widgets',
        title: titles.widgets,
        icon: 'fa-solid fa-table-cells-large',
        button: true,
        run: run.widgets,
      });
    }
    if (link && !isGM && run.link) {
      tools.push({
        name: 'link',
        title: titles.link,
        icon: 'fa-solid fa-link',
        button: true,
        run: run.link,
      });
    }
  }
  if (!tools.length) return;

  const icon = isGM ? 'fa-solid fa-rotate' : 'fa-solid fa-briefcase';
  // v13: controls and tools are keyed objects with onChange callback.
  // v12: controls and tools are arrays with onClick callback.
  if (Array.isArray(controls)) {
    controls.push({
      name: 'chronicle-sync',
      title: 'Chronicle Sync',
      icon,
      layer: 'controls',
      visible: true,
      tools: tools.map(({ run: fn, ...tool }) => ({ ...tool, onClick: fn })),
    });
  } else {
    // v13+ requires an activeTool, and the active tool is drawn pressed and
    // never fires on a press of its own button: "a toggle or button cannot be
    // an active tool" (foundryvtt/foundryvtt#12904). A hidden selectable
    // placeholder holds that slot, so every real button works and Foundry's
    // group-switch and re-render calls land on a tool that does nothing.
    controls['chronicle-sync'] = {
      name: 'chronicle-sync',
      title: 'Chronicle Sync',
      icon,
      visible: true,
      activeTool: IDLE_TOOL,
      tools: {
        [IDLE_TOOL]: { name: IDLE_TOOL, title: 'Chronicle Sync', icon, order: -1, visible: true, onChange: () => {} },
        ...Object.fromEntries(tools.map(({ run: fn, ...tool }, i) => [tool.name, { ...tool, order: i, onChange: pressedOnly(fn) }])),
      },
    };
  }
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
