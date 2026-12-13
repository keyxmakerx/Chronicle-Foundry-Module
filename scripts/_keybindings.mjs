/**
 * Keyboard shortcuts for Chronicle's windows. They ship with no keys bound:
 * each person picks their own under Configure Controls, so the module never
 * takes a key another module or the user already relies on.
 */

import { shouldOpenQuickRoll } from './_tracker-ribbon.mjs';

/**
 * The shortcuts, in the order Configure Controls lists them. `gm` ones are
 * restricted to GMs; `connected` ones do nothing until the world is
 * connected to Chronicle.
 */
export const SHORTCUTS = [
  { action: 'openDashboard', gm: true, connected: false },
  { action: 'openDMScreen', gm: true, connected: true },
  { action: 'openSatchel', gm: false, connected: true },
  { action: 'openCalendar', gm: false, connected: true },
  { action: 'toggleHoverArt', gm: false, connected: false },
  { action: 'toggleTrackerRibbon', gm: false, connected: false },
  { action: 'toggleEdgeWeather', gm: false, connected: false },
];

/**
 * @param {object} keybindings - game.keybindings
 * @param {string} namespace - the module id
 * @param {object} p
 * @param {Record<string, Function>} p.run - one opener per action
 * @param {() => boolean} p.connected - whether the world reaches Chronicle now
 */
export function registerShortcuts(keybindings, namespace, { run, connected }) {
  for (const { action, gm, connected: needsChronicle } of SHORTCUTS) {
    const label = action.charAt(0).toUpperCase() + action.slice(1);
    keybindings.register(namespace, action, {
      // Keys, not text: translations load after init, and Configure Controls
      // localizes them when it draws.
      name: `CHRONICLE.Keybindings.${label}.Name`,
      hint: `CHRONICLE.Keybindings.${label}.Hint`,
      editable: [],
      restricted: gm,
      onDown: () => {
        if (needsChronicle && !connected()) return false;
        run[action]?.();
        return true;
      },
    });
  }
}

/**
 * "/" opens the ribbon's quick roll. It is the one key Chronicle binds by
 * default, so it guards itself: Foundry already holds keybindings back while
 * a text field has focus, and this checks again, so a "/" typed into chat or
 * a sheet is never taken. It does nothing unless `open` says the ribbon is
 * shown, and then lets the key through.
 * @param {object} keybindings - game.keybindings
 * @param {string} namespace - the module id
 * @param {object} p
 * @param {() => {shown: boolean, gm: boolean, open: boolean}} p.state - what the ribbon is doing
 * @param {() => boolean} p.open - opens quick roll
 * @param {() => object|null} [p.focused] - the element that has focus
 */
export function registerQuickRollKey(keybindings, namespace, { state, open, focused = () => globalThis.document?.activeElement ?? null }) {
  keybindings.register(namespace, 'quickRoll', {
    name: 'CHRONICLE.Keybindings.QuickRoll.Name',
    hint: 'CHRONICLE.Keybindings.QuickRoll.Hint',
    editable: [{ key: 'Slash', modifiers: [] }],
    restricted: true,
    onDown: () => {
      // The decision is the same whatever key the person rebinds this to.
      if (!shouldOpenQuickRoll({ key: '/' }, { ...state(), target: focused() })) return false;
      return open() === true;
    },
  });
}
