/**
 * The hit on a token: when Draw Steel applies damage, the target holds a
 * bright flash for a beat, rocks back away from the attacker and settles,
 * and a critical sends a gold ring out from it. A heal plays a soft green
 * glow that rises off the token instead. Draw Steel's own floating number
 * plays as always; this only adds the effect around it.
 *
 * It runs on every client from the update Draw Steel already sends, writes
 * nothing, and follows Draw Steel's own rule for who sees the number: only
 * tokens this person can see, never a secret token. Strength comes from the
 * chat roll (rollResult), never from Stamina. Tokens with Foundry's dynamic
 * ring flash the ring too, through Foundry's own TokenRing.flashColor.
 */

import { currentMotion } from './motion.mjs';
import { isCriticalRoll } from './crit-rule.mjs';
import { FLAG_SCOPE } from './constants.mjs';
import { inPracticeFight } from './_fight-practice.mjs';
import { damageFromSquadUpdate, damageFromUpdate, healFromSquadUpdate, healFromUpdate, healPlan, hitColour, hitPlan, hitStrength, rockVector, rollResult, HEAL_COLOUR } from './_hit-feel.mjs';

/** How long the flash fades, the rock settles and the critical ring spreads. */
const FLASH_FADE_MS = 260;
const ROCK_OUT_MS = 70;
const ROCK_BACK_MS = 240;
const RING_MS = 700;
const HEAL_IN_MS = 180;
const HEAL_RISE_MS = 750;
const HEAL_CALM_MS = 500;

/** Wire the hooks; call once on init. */
export function registerHitFeel() {
  Hooks.on('updateActor', (actor, changed, options) => {
    if (damageFromUpdate(changed, options)) safely(() => hitActor(actor, options?.ds?.origin));
    else if (healFromUpdate(changed, options)) safely(() => healActor(actor));
  });
  Hooks.on('updateCombatantGroup', (group, _changed, options) => {
    const hit = damageFromSquadUpdate(options);
    if (!hit && !healFromSquadUpdate(options)) return;
    safely(() => {
      for (const minion of group.system?.minions ?? []) {
        const actor = minion.actor ?? minion;
        if (hit) hitActor(actor, options?.ds?.origin);
        else healActor(actor);
      }
    });
  });
}

function safely(fn) {
  try {
    const result = fn();
    if (result?.catch) result.catch((err) => console.warn('Chronicle Sync | hit effect not played', err));
  } catch (err) {
    console.warn('Chronicle Sync | hit effect not played', err);
  }
}

/** Players are shown nothing of a practice fight. */
function hiddenPractice(actor) {
  return !game.user?.isGM && inPracticeFight(actor, game.combats ?? [], FLAG_SCOPE);
}

function hitActor(actor, origin) {
  if (hiddenPractice(actor)) return;
  const plan = hitPlan(currentMotion());
  if (!plan || !globalThis.canvas?.ready || !actor?.getActiveTokens) return;
  const message = origin?.messageId ? game.messages?.get(origin.messageId) : null;
  const strength = hitStrength(rollResult(message, origin, actor, isCriticalRoll));
  const attacker = origin?.tokenUuid ? globalThis.fromUuidSync?.(origin.tokenUuid)?.object : null;
  for (const token of actor.getActiveTokens()) {
    // The same tokens Draw Steel floats its number over.
    if (!token.visible || token.document?.isSecret) continue;
    playHit(token, strength, plan, attacker?.visible ? attacker.center : null);
  }
}

/**
 * A spell landing on a token: the token rocks back from the caster the way
 * a middling hit rocks it, at Full motion only. The damage, when it is
 * applied, plays its own hit as always.
 * @param {object} token  a placed token this person can see
 * @param {{x: number, y: number}|null} fromCentre  the caster's centre
 */
export function spellImpact(token, fromCentre) {
  const plan = hitPlan(currentMotion());
  if (!plan?.rock || !globalThis.canvas?.ready || !token?.center) return;
  const { push } = hitStrength(null);
  return rock(token, rockVector(fromCentre, token.center, push * (canvas.dimensions?.size ?? 100) / 100));
}

function healActor(actor) {
  if (hiddenPractice(actor)) return;
  const plan = healPlan(currentMotion());
  if (!plan || !globalThis.canvas?.ready || !actor?.getActiveTokens) return;
  for (const token of actor.getActiveTokens()) {
    if (!token.visible || token.document?.isSecret) continue;
    ringFlash(token, HEAL_COLOUR, { flash: 'soft' });
    safely(() => healGlow(token.center, Math.max(token.w, token.h) / 2, plan));
  }
}

/**
 * One token's hit. Each part is drawn on its own and cleans up after
 * itself, so a part Foundry can't draw is simply missing.
 */
function playHit(token, strength, plan, fromCentre) {
  const colour = hitColour(strength);
  ringFlash(token, colour, plan);
  const centre = token.center;
  const radius = Math.max(token.w, token.h) / 2;
  safely(() => flashDisc(centre, radius, plan, strength.holdMs));
  if (plan.rock) {
    globalThis.setTimeout(() => safely(() => rock(token, rockVector(fromCentre, centre, strength.push * (canvas.dimensions?.size ?? 100) / 100))), strength.holdMs);
  }
  if (plan.ring && strength.critical) {
    globalThis.setTimeout(() => safely(() => spreadRing(centre, radius, colour)), strength.holdMs);
  }
}

/** Foundry's own ring flash, for tokens that use a dynamic ring. */
function ringFlash(token, colour, plan) {
  const ring = token.ring;
  if (!ring || !token.document?.ring?.enabled || typeof ring.flashColor !== 'function') return;
  const Ring = ring.constructor;
  const easing = plan.flash === 'soft' ? Ring.easePingPong : Ring.easeTwoPeaks;
  safely(() => ring.flashColor(Color.from(colour), { duration: plan.flash === 'soft' ? 1000 : 500, easing }));
}

function graphics() {
  const G = globalThis.PIXI?.Graphics;
  return G ? new G() : null;
}

/** A filled or outlined circle, on either drawing API PIXI offers. */
function circle(g, r, { fill, line, width = 3, alpha = 1 }) {
  const c = Color.from(fill ?? line).valueOf();
  // PIXI 8 still has the old calls as deprecated shims, so try its own first.
  if (typeof g.circle === 'function') {
    g.circle(0, 0, r);
    if (fill) g.fill({ color: c, alpha });
    else g.stroke({ color: c, width, alpha });
  } else {
    if (fill) g.beginFill(c, alpha).drawCircle(0, 0, r).endFill();
    else g.lineStyle(width, c, alpha).drawCircle(0, 0, r);
  }
}

/** A white flash over the token: held for the hit's beat, then faded. Calm is a faint, short glow. */
async function flashDisc(centre, radius, plan, holdMs) {
  const layer = canvas.interface;
  const g = layer ? graphics() : null;
  if (!g) return;
  const soft = plan.flash === 'soft';
  try {
    circle(g, radius * 0.92, { fill: '#ffffff', alpha: soft ? 0.25 : 0.75 });
    g.position.set(centre.x, centre.y);
    if (globalThis.PIXI?.BLEND_MODES?.ADD !== undefined) g.blendMode = PIXI.BLEND_MODES.ADD;
    layer.addChild(g);
    if (!soft) await wait(holdMs);
    await CanvasAnimation.animate([{ parent: g, attribute: 'alpha', to: 0 }], { duration: soft ? 400 : FLASH_FADE_MS });
  } finally {
    g.destroy();
  }
}

/**
 * A heal: a green glow swells over the token, then lifts off it and fades,
 * with a few motes rising further. Calm holds the glow in place and fades it.
 */
async function healGlow(centre, radius, plan) {
  const layer = canvas.interface;
  if (!layer || !globalThis.PIXI?.Graphics) return;
  const drawn = [];
  const add = (r, alpha) => {
    const g = graphics();
    drawn.push(g);
    circle(g, r, { fill: HEAL_COLOUR, alpha });
    g.position.set(centre.x, centre.y);
    if (globalThis.PIXI?.BLEND_MODES?.ADD !== undefined) g.blendMode = PIXI.BLEND_MODES.ADD;
    g.alpha = 0;
    layer.addChild(g);
    return g;
  };
  try {
    const glow = add(radius * 0.9, plan.rise ? 0.5 : 0.3);
    if (!plan.rise) {
      await CanvasAnimation.animate([{ parent: glow, attribute: 'alpha', to: 1 }], { duration: HEAL_CALM_MS / 2 });
      await CanvasAnimation.animate([{ parent: glow, attribute: 'alpha', to: 0 }], { duration: HEAL_CALM_MS / 2 });
      return;
    }
    const motes = [-0.45, -0.15, 0.2, 0.5].map((dx) => {
      const m = add(Math.max(2, radius * 0.07), 0.9);
      m.position.set(centre.x + dx * radius, centre.y + radius * 0.3);
      return m;
    });
    await CanvasAnimation.animate(
      [glow, ...motes].map((g) => ({ parent: g, attribute: 'alpha', to: 1 })),
      { duration: HEAL_IN_MS },
    );
    await CanvasAnimation.animate([
      { parent: glow.position, attribute: 'y', to: centre.y - radius * 0.35 },
      { parent: glow, attribute: 'alpha', to: 0 },
      ...motes.flatMap((m, i) => [
        { parent: m.position, attribute: 'y', to: centre.y - radius * (0.9 + i * 0.12) },
        { parent: m, attribute: 'alpha', to: 0 },
      ]),
    ], { duration: HEAL_RISE_MS, easing: CanvasAnimation.easeOutCircle });
  } finally {
    for (const g of drawn) g.destroy();
  }
}

/**
 * Where each rocking token's picture rests, and which hit is rocking it. A
 * second hit mid-rock keeps the first hit's resting place, so the picture
 * never drifts, and the older rock stops as soon as a newer one starts.
 */
const rocking = new Map();

/** Rock the token's picture away from the hit and let it settle back. */
async function rock(token, vector) {
  const mesh = token.mesh;
  const id = token.document?.id;
  if (!mesh?.position || !id) return;
  const name = `chronicle-hit-rock.${id}`;
  const held = rocking.get(id);
  const home = held?.home ?? { x: mesh.position.x, y: mesh.position.y };
  const mine = { home };
  rocking.set(id, mine);
  CanvasAnimation.terminateAnimation(name);
  const current = () => rocking.get(id) === mine;
  try {
    await CanvasAnimation.animate([
      { parent: mesh.position, attribute: 'x', to: home.x + vector.x },
      { parent: mesh.position, attribute: 'y', to: home.y + vector.y },
    ], { name, duration: ROCK_OUT_MS });
    if (!current()) return;
    await CanvasAnimation.animate([
      { parent: mesh.position, attribute: 'x', to: home.x },
      { parent: mesh.position, attribute: 'y', to: home.y },
    ], { name, duration: ROCK_BACK_MS, easing: CanvasAnimation.easeOutCircle });
  } finally {
    if (current()) {
      rocking.delete(id);
      // Foundry places the picture again from the token, so a move mid-hit wins.
      token.renderFlags?.set?.({ refreshPosition: true });
    }
  }
}

/** A gold ring spreading out from a critical hit. */
async function spreadRing(centre, radius, colour) {
  const layer = canvas.interface;
  const g = layer ? graphics() : null;
  if (!g) return;
  try {
    circle(g, radius, { line: colour, width: Math.max(3, radius / 12) });
    g.position.set(centre.x, centre.y);
    g.scale.set(0.85);
    layer.addChild(g);
    await CanvasAnimation.animate([
      { parent: g.scale, attribute: 'x', to: 1.7 },
      { parent: g.scale, attribute: 'y', to: 1.7 },
      { parent: g, attribute: 'alpha', to: 0 },
    ], { duration: RING_MS, easing: CanvasAnimation.easeOutCircle });
  } finally {
    g.destroy();
  }
}

const wait = (ms) => new Promise((resolve) => { globalThis.setTimeout(resolve, ms); });
