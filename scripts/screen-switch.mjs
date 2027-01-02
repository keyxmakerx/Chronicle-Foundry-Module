/**
 * Chronicle Sync - the switch between the new screen and the one before it
 *
 * The new screen is each person's own choice (`screenOn`, in this browser).
 * While it is off this file is all there is of it: one hook, and nothing
 * loaded, drawn, asked or listened to. When a part of the new screen throws,
 * the old one comes back by itself and says so once.
 */

import { FLAG_SCOPE } from './constants.mjs';
import { getSetting, setSetting } from './settings.mjs';

const t = (key) => game.i18n.localize(`CHRONICLE.Table.Screen.${key}`);

/** What the players' hand button goes by: a Director whose screen can show a raised hand. */
export const SCREEN_FLAG = 'screen';

let getApi = () => null;
/** @type {{run: object, stop: () => void}|null} */
let live = null;
/** Counts the presses of the switch, so a slow start never outlives a change of mind. */
let turn = 0;
/** Whether this person pressed the switch just now, rather than opening Foundry with it on. */
let pressed = false;
let load = () => import('./screen-run.mjs');

const wanted = () => !!getSetting('screenOn');

/** Say on this Director's own user whether they have the new screen, only when that changed. */
function tellPlayers(on) {
  if (!game.user.isGM || !!game.user.getFlag?.(FLAG_SCOPE, SCREEN_FLAG) === on) return;
  game.user.setFlag(FLAG_SCOPE, SCREEN_FLAG, on).catch(() => {});
}

function stop() {
  const was = live;
  live = null;
  was?.stop();
}

/** Go back to the old screen because the new one failed. */
async function broke(err, what = '') {
  console.error('Chronicle Sync | the new screen stopped', what, err);
  turn += 1;
  stop();
  await setSetting('screenOn', false);
  ui.notifications?.warn(t('Switch.Broke'));
}

async function follow() {
  const mine = ++turn;
  tellPlayers(wanted());
  if (!wanted()) { stop(); return; }
  if (live) return;
  try {
    const run = await load();
    if (mine !== turn) return;
    let failed = false;
    const end = run.startScreen(getApi, (err, what) => {
      if (failed) return;
      failed = true;
      // Out of whatever was being drawn first.
      setTimeout(() => { if (live?.stop === end) broke(err, what); });
    });
    live = { run, stop: end };
    // Folded away when they last left it, it still shows itself when asked for by name.
    if (pressed) run.showScreen();
    pressed = false;
  } catch (err) {
    if (mine === turn) await broke(err, 'at the start');
  }
}

/** Try the new screen, or go back to the old one. */
export function switchScreen(on) {
  pressed = !!on;
  return setSetting('screenOn', !!on);
}

/** The screen's button and key: show the new screen or fold it away. False while it is off. */
export function toggleNewScreen() {
  if (!live) return false;
  live.run.toggleScreen();
  return true;
}

/** Every client calls this at ready. `loader` stands in for the new screen in tests. */
export function registerScreenSwitch(apiGetter, loader = load) {
  getApi = apiGetter;
  load = loader;
  Hooks.on('chronicleScreenChanged', follow);
  return follow();
}
