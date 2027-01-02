/**
 * Chronicle Sync - everything a player's own screen can show
 *
 * The one list the screen (screen-shell.mjs) draws from for a player. A panel
 * imports nothing from the screen: it is handed a context and an element.
 *
 * @typedef {object} PanelContext
 * @property {'bar'|'side'|'loose'|'full'} size
 * @property {User} user
 * @property {Actor|null} actor the player's hero
 * @property {Combat|null} combat the started fight on their scene
 * @property {(id: string) => void} open
 * @property {() => void} close
 * @property {(id: string) => void} redraw
 *
 * @typedef {object} Panel
 * @property {string} id
 * @property {'gm'|'player'|'both'} who
 * @property {string} name language key
 * @property {string} icon
 * @property {number} width
 * @property {boolean} [hang] shown by itself whenever `has` says so, never picked from a list
 * @property {boolean} [tall] needs a fixed height, as a whole page does
 * @property {'left'|'right'} [full]
 * @property {string[]} hooks Foundry hooks after which `has`, `chip` and `line` may differ
 * @property {(ctx: PanelContext) => boolean} has
 * @property {(ctx: PanelContext) => string} chip safe markup for the bar
 * @property {(ctx: PanelContext) => string} line plain text for the list
 * @property {(el: HTMLElement, ctx: PanelContext) => (() => void)} mount returns the tidy-up
 */

import { asksPanel, registerPlayerAskStrip } from './screen-player-asks.mjs';
import { dicePanel, mountPlayerFront, panels } from './screen-player-panels.mjs';
import { askRollPanel } from './roll-ask.mjs';
import { registerPlayerTurn, turnPanel } from './screen-player-turn.mjs';

/** @type {Panel[]} */
export const playerPanels = [turnPanel, asksPanel, ...panels];

export { askRollPanel, dicePanel, mountPlayerFront };

/** Wire the notes and offers behind the panels, for as long as the new screen is on. */
export function registerPlayerScreen(life) {
  registerPlayerTurn(life);
  registerPlayerAskStrip(life);
}
