/**
 * Chronicle Sync - the one screen, started and stopped as a whole
 *
 * screen-switch.mjs loads this file once Foundry is ready, so nothing the
 * module starts with waits for it, and an error in it stays here.
 */

import { makeLife } from './_screen-life.mjs';
import { isDrawSteel } from './montage.mjs';
import { registerHands } from './screen-hands.mjs';
import { registerPlayerScreen } from './screen-player.mjs';
import { registerScreen } from './screen-shell.mjs';
import { registerWorkedOut } from './worked-out-relay.mjs';

export { showScreen, toggleScreen } from './screen-shell.mjs';

/**
 * @param {() => import('./api-client.mjs').ChronicleAPI|null} getApi
 * @param {(err: Error, what: string) => void} broke - called once when a part of the screen throws
 * @returns {() => void} stops all of it
 */
export function startScreen(getApi, broke) {
  const life = makeLife();
  try {
    if (isDrawSteel()) registerPlayerScreen(life);
    registerWorkedOut(getApi, life);
    registerHands(life, getApi);
    registerScreen(getApi, { life, broke });
  } catch (err) {
    life.end();
    throw err;
  }
  return life.end;
}
