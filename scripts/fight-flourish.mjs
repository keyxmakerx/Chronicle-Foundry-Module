/**
 * Chronicle Sync - a hero's "your turn" flourish
 *
 * When a hero's turn starts, everyone who can see their token sees a short
 * flourish around it: light, a banner, flame or shadow. A player picks their
 * hero's from the turn ribbon (kept on the actor); until then it comes from
 * the hero's class, so every hero has one. It is drawn over the map, never
 * written anywhere, and follows the person's motion setting: none at Off, a
 * plain ring at Calm.
 */

import { FLAG_SCOPE } from './constants.mjs';
import { currentMotion } from './motion.mjs';
import { fightTabOn } from './fight-tab.mjs';
import { isPractice } from './_fight-practice.mjs';

export const FLOURISHES = ['light', 'banner', 'flame', 'shadow'];
const FLAG = 'flourish';
const LIFE_MS = 1700;

/** Each class's flourish until the player picks one. */
const BY_CLASS = {
  conduit: 'light', talent: 'light', troubadour: 'light',
  tactician: 'banner', fury: 'banner',
  censor: 'flame', elementalist: 'flame',
  shadow: 'shadow', null: 'shadow',
};

/** The hero's flourish: their own pick, else their class's, else light. */
export function flourishFor(actor) {
  const own = actor?.getFlag?.(FLAG_SCOPE, FLAG);
  if (FLOURISHES.includes(own)) return own;
  const cls = actor?.system?.class;
  const key = String(cls?.system?._dsid ?? cls?.name ?? '').toLowerCase();
  return BY_CLASS[key] ?? 'light';
}

/** Save a player's pick on their hero. */
export async function setFlourish(actor, kind) {
  if (!actor?.isOwner || !FLOURISHES.includes(kind)) return;
  await actor.setFlag(FLAG_SCOPE, FLAG, kind);
}

const PARTS = { light: 6, banner: 3, flame: 7, shadow: 4 };

function play(token, kind) {
  const motion = currentMotion();
  if (motion === 'off' || !token) return;
  if (!game.user.isGM && (token.document.hidden || !token.visible)) return;
  let at;
  try {
    const p = canvas.stage.worldTransform.apply(token.center);
    const r = canvas.app.view.getBoundingClientRect();
    at = { x: r.left + p.x, y: r.top + p.y, scale: canvas.stage.scale.x };
  } catch {
    return;
  }
  const el = document.createElement('div');
  const calm = motion !== 'full';
  el.className = `cs-flo cs-flo-${calm ? 'calm' : kind}`;
  el.setAttribute('aria-hidden', 'true');
  el.style.left = `${at.x}px`;
  el.style.top = `${at.y}px`;
  // Sized to the token as drawn, so a zoomed-out map gets a smaller flourish.
  const size = Math.max(0.5, Math.min(2.5, (token.w / 100) * at.scale));
  el.style.setProperty('--cs-flo-size', String(size));
  el.innerHTML = calm ? '<b></b>' : `${'<i></i>'.repeat(PARTS[kind] ?? 0)}<b></b>`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), LIFE_MS);
}

/** Play the flourish for whoever's turn just started. Called at ready on every client. */
export function registerFlourish() {
  if (game.system?.id !== 'draw-steel') return;
  Hooks.on('updateCombat', (combat, change) => {
    if (!fightTabOn() || !('turn' in (change ?? {})) || combat.turn == null) return;
    const c = combat.combatant;
    const actor = c?.actor;
    if (actor?.type !== 'hero') return;
    if (canvas?.scene?.id !== c.sceneId) return;
    if (!game.user?.isGM && isPractice(combat, FLAG_SCOPE)) return;
    play(c.token?.object, flourishFor(actor));
  });
}
