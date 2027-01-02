/**
 * Chronicle Sync - what starts the one screen, and what stands in for it
 *
 * Everyone has the one screen, the Director and every player. Nobody chooses
 * it: the old `screenOn` setting stays registered so nothing stored is lost,
 * but is never read. When the screen can't start or a part of it throws, the
 * older pieces (the strips, the framed page in the Chronicle tab, Table tools
 * and the dice button) take over without a word until the page is loaded
 * again, so a game is never left with nothing. Those pieces ask `screenLive`
 * whether they are wanted.
 */

import { FLAG_SCOPE } from './constants.mjs';

/** What the players' hand button goes by: a Director whose screen can show a raised hand. */
export const SCREEN_FLAG = 'screen';

/** Fired when the older pieces have to take over. */
export const SCREEN_HOOK = 'chronicleScreenChanged';

let getApi = () => null;
/** @type {{run: object, stop: () => void}|null} */
let live = null;
/** Whether the screen failed since this page was loaded. Kept nowhere, so a reload tries it again. */
let failed = false;

/**
 * Whether the one screen is this person's screen. True while it still loads,
 * so the older pieces never flash up before it.
 */
export const screenLive = () => !failed;

/** Say on this Director's own user whether they have the screen, only when that changed. */
function tellPlayers(on) {
  if (!game.user.isGM || !!game.user.getFlag?.(FLAG_SCOPE, SCREEN_FLAG) === on) return;
  game.user.setFlag(FLAG_SCOPE, SCREEN_FLAG, on).catch(() => {});
}

/** Let the older pieces take over, for as long as this page stays loaded. */
function broke(err, what = '') {
  if (failed) return;
  // Before the screen stops: what it hands back asks whether it is still wanted.
  failed = true;
  console.error('Chronicle Sync | the screen stopped, so the older pieces are back until the next reload', what, err);
  const was = live;
  live = null;
  was?.stop();
  tellPlayers(false);
  for (const h of [SCREEN_HOOK, 'chronicleTurnRibbonChanged', 'chronicleTrackerRibbonChanged']) Hooks.callAll(h);
}

/** The screen's button and key: show it or fold it away. False while it is not there. */
export function toggleNewScreen() {
  if (!live) return false;
  live.run.toggleScreen();
  return true;
}

/** Every client calls this at ready. `load` stands in for the screen's own files in tests. */
export async function registerScreenSwitch(apiGetter, load = () => import('./screen-run.mjs')) {
  getApi = apiGetter;
  try {
    const run = await load();
    // Out of whatever was being drawn first.
    const stop = run.startScreen(getApi, (err, what) => { setTimeout(() => broke(err, what)); });
    live = { run, stop };
    tellPlayers(true);
  } catch (err) {
    broke(err, 'at the start');
  }
}
