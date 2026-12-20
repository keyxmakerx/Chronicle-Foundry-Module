#!/usr/bin/env node
/**
 * The hit on a token: the damage is the Stamina Draw Steel's floating number
 * reports (a blow to exactly 0 still counts as a hit), strength comes only from a chat roll this person can see (never from
 * Stamina), the motion level decides what plays, and only tokens Draw Steel
 * would float its number over get the hit.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { damageFromSquadUpdate, damageFromUpdate, healFromSquadUpdate, healFromUpdate, healPlan, hitColour, hitPlan, hitStrength, rockVector, rollResult, HEAL_COLOUR, HIT_COLOURS } from '../scripts/_hit-feel.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('the damage is the number Draw Steel floats: Stamina and temporary Stamina lost', () => {
  const opts = (value, temporary = 0) => ({ ds: { previousStamina: { value, temporary } } });
  assert.equal(damageFromUpdate({ system: { stamina: { value: 17 } } }, opts(30)), 13);
  assert.equal(damageFromUpdate({ system: { stamina: { temporary: 0 } } }, opts(30, 5)), 5);
  assert.equal(damageFromUpdate({ system: { stamina: { value: 25, temporary: 0 } } }, opts(30, 4)), 9);
  assert.equal(damageFromUpdate({ system: { stamina: { value: 35 } } }, opts(30)), 0, 'healing is no hit');
  assert.equal(damageFromUpdate({ system: { stamina: { value: 17 } } }, {}), 0, 'an update Draw Steel did not mark');
  assert.equal(damageFromUpdate({ name: 'x' }, opts(30)), 0);
  assert.equal(damageFromSquadUpdate({ ds: { staminaDiff: 8 } }), 8);
  assert.equal(damageFromSquadUpdate({ ds: { staminaDiff: -3 } }), 0);
  assert.equal(damageFromSquadUpdate(undefined), 0);
});

/**
 * A chat message in Draw Steel 1.3's shape: rolls live in `system.parts`,
 * one targetResult part per target, and the damage origin names the part.
 */
function dsMessage({ parts, whisperedAway = false, tierFor } = {}) {
  const list = parts.map(({ id, visible = !whisperedAway, ...rest }) => ({ id, isContentVisible: visible, ...rest }));
  return {
    isContentVisible: !whisperedAway,
    rolls: [{ product: 1 }],
    system: {
      parts: { get: (id) => list.find((p) => p.id === id), find: (fn) => list.find(fn) },
      tierFor: tierFor ?? (() => null),
    },
  };
}
// A power roll as Draw Steel makes it: `isCritical` is its own flag (any natural 19 or 20), which the module must not trust.
const powerRoll = (product, isCritical = false, ability = 'Item.main') => ({
  product, isCritical, options: { type: 'ability', ability, criticalThreshold: 19 },
  dice: [{ results: [{ result: isCritical ? 10 : 4, active: true }, { result: isCritical ? 9 : 3, active: true }] }],
});
const judge = (roll) => roll.isCritical === true;
const damageRoll = () => ({ total: 9 });

test('strength is the tier of the part that dealt the damage, read from Draw Steel\'s chat message', () => {
  const msg = dsMessage({ parts: [
    { id: 'a', type: 'targetResult', tier: 1, targetUuid: 'Actor.x', rolls: [powerRoll(1), damageRoll()] },
    { id: 'b', type: 'targetResult', tier: 3, targetUuid: 'Actor.y', rolls: [powerRoll(3, true), damageRoll()] },
  ] });
  assert.deepEqual(rollResult(msg, { partId: 'a' }), { tier: 1, critical: false }, 'each target gets its own tier');
  assert.deepEqual(rollResult(msg, { partId: 'b' }, undefined, judge), { tier: 3, critical: true }, 'a critical on that target\'s power roll');
  assert.deepEqual(rollResult(msg, { partId: 'b' }), { tier: 3, critical: false }, 'Draw Steel\'s own isCritical is not trusted without the judge');
  assert.deepEqual(rollResult(msg, { partId: 'b' }, undefined, () => false), { tier: 3, critical: false }, 'a roll the judge refuses (a maneuver\'s natural 20)');
  assert.equal(rollResult({ rolls: [{ product: 3, isCritical: true }] }, { partId: 'a' }), null, 'message.rolls alone is not where Draw Steel keeps them');
  const noPart = dsMessage({ parts: [{ id: 'c', type: 'abilityResult', tier: 2, rolls: [] }], tierFor: (a) => (a?.uuid === 'Actor.x' ? 2 : null) });
  assert.deepEqual(rollResult(noPart, {}, { uuid: 'Actor.x' }), { tier: 2, critical: false }, 'no part named: Draw Steel\'s own tierFor');
  assert.equal(rollResult(null, { partId: 'a' }), null);
});

test('a roll this person can\'t see gives nothing away', () => {
  const parts = [{ id: 'a', type: 'targetResult', tier: 3, rolls: [powerRoll(3, true)] }];
  assert.equal(rollResult(dsMessage({ parts, whisperedAway: true }), { partId: 'a' }), null, 'a whispered or blind roll');
  assert.equal(rollResult(dsMessage({ parts: [{ ...parts[0], visible: false }] }), { partId: 'a' }), null, 'the part itself hidden');
  assert.equal(rollResult(dsMessage({ parts: [{ ...parts[0], visible: false }], tierFor: () => 3 }), {}), null, 'and no fallback around it');
  assert.deepEqual(hitStrength(null), { tier: null, critical: false, holdMs: 80, push: 6 }, 'unknown plays as a middling hit');
  assert.equal(hitColour(hitStrength(null)), HIT_COLOURS.none);
  const t1 = hitStrength({ tier: 1, critical: false });
  const t3 = hitStrength({ tier: 3, critical: false });
  assert.ok(t1.holdMs < t3.holdMs && t1.push < t3.push, 'a better result hits harder');
  const crit = hitStrength({ tier: 3, critical: true });
  assert.equal(hitColour(crit), HIT_COLOURS.critical);
  assert.equal(hitColour(t1), HIT_COLOURS[1]);
});

test('the motion level decides what plays', () => {
  assert.deepEqual(hitPlan('full'), { flash: 'bright', rock: true, ring: true });
  assert.deepEqual(hitPlan('calm'), { flash: 'soft', rock: false, ring: false });
  assert.equal(hitPlan('off'), null);
});

test('the target rocks away from the attacker, or straight back', () => {
  const v = rockVector({ x: 0, y: 0 }, { x: 30, y: 40 }, 10);
  assert.ok(Math.abs(v.x - 6) < 1e-9 && Math.abs(v.y - 8) < 1e-9);
  assert.deepEqual(rockVector(null, { x: 5, y: 5 }, 10), { x: 0, y: -10 });
  assert.deepEqual(rockVector({ x: 5, y: 5 }, { x: 5, y: 5 }, 10), { x: 0, y: -10 });
});

test('the hit never reads Stamina, never writes, and goes only where Draw Steel shows its number', () => {
  const src = readFileSync(resolve(ROOT, 'scripts/hit-feel.mjs'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert.ok(!/stamina/i.test(src.replace(/damageFrom\w*/g, '')), 'no Stamina reads in the drawing code');
  assert.ok(!/\.update\(|\.create\(|\.delete\(|setFlag|socket/.test(src.replace(/rocking\.delete\(/g, '')), 'writes nothing, sends nothing');
  assert.ok(src.includes('!token.visible || token.document?.isSecret'), 'the same tokens as Draw Steel');
  assert.ok(src.includes('currentMotion()'), 'follows the motion level');
});

const CRIT_PARTS = [{ id: 'p', type: 'targetResult', tier: 3, rolls: [powerRoll(3, true), damageRoll()] }];
const CRIT = dsMessage({ parts: CRIT_PARTS });

let lastHooks = {};

test('a natural 20 on a maneuver is not a critical hit, and a main action\'s is', async () => {
  const maneuver = dsMessage({ parts: [{ id: 'p', type: 'targetResult', tier: 3, rolls: [powerRoll(3, true, 'Item.maneuver'), damageRoll()] }] });
  const [{ critical: onManeuver }, { critical: onMain }] = [
    await withJudge((j) => rollResult(maneuver, { partId: 'p' }, undefined, j)),
    await withJudge((j) => rollResult(CRIT, { partId: 'p' }, undefined, j)),
  ];
  assert.equal(onManeuver, false);
  assert.equal(onMain, true);
});

async function withJudge(fn) {
  globalThis.fromUuidSync = (u) => ({ 'Item.main': { system: { type: 'main', effect: {} }, parent: {} }, 'Item.maneuver': { system: { type: 'maneuver', effect: {} }, parent: {} } }[u]);
  const { isCriticalRoll } = await import('../scripts/crit-rule.mjs');
  return fn(isCriticalRoll);
}

/** Runs the hooks against a stand-in canvas and returns what was drawn. */
async function runHit({ motion = 'full', tokens, message, origin = { messageId: 'm1', partId: 'p', tokenUuid: 'T.a' }, squad = false, animate, again = false, pixi8 = false, heal = false }) {
  const hooks = {};
  const drawn = { flashes: 0, rings: 0, rocks: 0, ringFlashes: [] };
  globalThis.Hooks = { on: (n, fn) => { hooks[n] = fn; } };
  globalThis.document = { documentElement: { dataset: { csMotion: motion } } };
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.Color = { from: (c) => { (drawn.colours ??= []).push(c); return { valueOf: () => 0xffffff, css: c }; } };
  class G { constructor() { this.position = { set() {} }; this.scale = { set() {} }; this.alpha = 1; } beginFill() { return this; } drawCircle() { drawn.lastCircle = true; return this; } endFill() { return this; } lineStyle() { drawn.rings += 1; return this; } destroy() {} }
  class G8 extends G { circle() { return this; } fill() { drawn.fills = (drawn.fills ?? 0) + 1; return this; } stroke() { drawn.strokes = (drawn.strokes ?? 0) + 1; return this; } }
  globalThis.PIXI = { Graphics: pixi8 ? G8 : G, BLEND_MODES: { ADD: 1 } };
  globalThis.canvas = { ready: true, dimensions: { size: 100 }, interface: { addChild: () => { drawn.flashes += 1; } } };
  globalThis.CanvasAnimation = { animate: animate ?? (async (attrs) => { if (attrs.some((a) => a.attribute === 'x' && a.parent?.isMesh)) drawn.rocks += 1; }), terminateAnimation() {}, easeOutCircle: (t) => t };
  globalThis.setTimeout = (fn) => fn();
  globalThis.game = { messages: { get: () => message } };
  globalThis.fromUuidSync = (u) => (u === 'Item.main' ? { system: { type: 'main', effect: {} }, parent: {} }
    : u === 'Item.maneuver' ? { system: { type: 'maneuver', effect: {} }, parent: {} }
      : { object: { visible: true, center: { x: 0, y: 0 } } });
  if (again) Object.assign(hooks, lastHooks);
  else {
    const { registerHitFeel } = await import(`../scripts/hit-feel.mjs?${Math.random()}`);
    registerHitFeel();
    lastHooks = hooks;
  }
  const actor = { uuid: 'Actor.x', getActiveTokens: () => tokens };
  if (squad) hooks.updateCombatantGroup({ system: { minions: [{ actor }] } }, {}, { ds: { staminaDiff: heal ? -8 : 8, origin } });
  else hooks.updateActor(actor, { system: { stamina: { value: heal ? 30 : 17 } } }, { ds: { previousStamina: { value: heal ? 17 : 30, temporary: 0 }, origin } });
  await new Promise((r) => setImmediate(r));
  return drawn;
}

function token({ visible = true, secret = false, ring = false } = {}) {
  const drawn = [];
  return {
    visible, center: { x: 50, y: 50 }, w: 100, h: 100,
    document: { id: 't', isSecret: secret, ring: { enabled: ring } },
    mesh: { position: { x: 50, y: 50, isMesh: true } },
    ring: ring ? Object.assign(Object.create({ constructor: { easeTwoPeaks: 'two', easePingPong: 'soft' } }), { flashColor: (c, o) => { drawn.push(o); } }) : null,
    renderFlags: { set() {} },
    flashed: drawn,
  };
}

test('a critical you could see: flash, rock and the gold ring, and the dynamic ring flashes too', async () => {
  const t = token({ ring: true });
  const d = await runHit({ tokens: [t], message: CRIT });
  assert.equal(d.rings, 1, 'the critical ring');
  assert.equal(d.rocks, 2, 'the rock out and back');
  assert.ok(d.flashes >= 2, 'flash and ring drawn');
  assert.equal(t.flashed.length, 1);
  assert.equal(t.flashed[0].easing, 'two');
});

test('hidden or secret tokens get nothing, and a private roll plays no critical ring', async () => {
  const d = await runHit({ tokens: [token({ visible: false }), token({ secret: true })], message: CRIT });
  assert.equal(d.flashes, 0);
  const p = await runHit({ tokens: [token()], message: dsMessage({ parts: CRIT_PARTS, whisperedAway: true }) });
  assert.equal(p.rings, 0, 'the critical stays secret');
});

test('Calm plays only a soft flash, and Off plays nothing', async () => {
  const t = token({ ring: true });
  const calm = await runHit({ motion: 'calm', tokens: [t], message: CRIT });
  assert.equal(calm.rocks, 0);
  assert.equal(calm.rings, 0);
  assert.equal(t.flashed[0].easing, 'soft', 'Foundry\'s gentle ring easing');
  const off = await runHit({ motion: 'off', tokens: [token()], message: null });
  assert.equal(off.flashes, 0);
});

test('a minion squad hit plays on each minion\'s token', async () => {
  const d = await runHit({ squad: true, tokens: [token()], message: CRIT });
  assert.equal(d.rings, 1);
  assert.equal(d.rocks, 2);
});

test('a second hit mid-rock keeps the first resting place and stops the older rock', async () => {
  const t = token();
  const moves = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  let calls = 0;
  let started;
  const firstRock = new Promise((r) => { started = r; });
  const animate = async (attrs) => {
    const x = attrs.find((a) => a.attribute === 'x' && a.parent?.isMesh);
    if (!x) return;
    calls += 1;
    x.parent.x = x.to;
    moves.push(x.to);
    if (calls === 1) { started(); await gate; }
  };
  const first = runHit({ tokens: [t], message: CRIT, animate });
  // Wait until the first rock is really under way, however slow the import.
  await firstRock;
  await runHit({ tokens: [t], message: CRIT, animate, again: true });
  release();
  await first;
  await new Promise((r) => setImmediate(r));
  assert.equal(t.mesh.position.x, 50, 'back where it started, not where the first rock left it');
  assert.equal(moves.filter((x) => x === 50).length, 1, 'only the newer rock settles it');
});

test('on PIXI 8 the hit draws with its own calls, not the deprecated ones', async () => {
  const d = await runHit({ pixi8: true, tokens: [token()], message: CRIT });
  assert.equal(d.strokes, 1, 'the critical ring');
  assert.equal(d.fills, 1, 'the flash');
  assert.equal(d.rings, 0, 'no lineStyle');
});

test('a heal is the Stamina given back, and damage and heal never both play', () => {
  const opts = (value, temporary = 0) => ({ ds: { previousStamina: { value, temporary } } });
  assert.equal(healFromUpdate({ system: { stamina: { value: 30 } } }, opts(17)), 13);
  assert.equal(healFromUpdate({ system: { stamina: { temporary: 6 } } }, opts(20, 0)), 6, 'temporary Stamina gained');
  assert.equal(healFromUpdate({ system: { stamina: { value: 17 } } }, opts(30)), 0, 'damage is no heal');
  assert.equal(damageFromUpdate({ system: { stamina: { value: 30 } } }, opts(17)), 0);
  assert.equal(healFromUpdate({ system: { stamina: { value: 30 } } }, {}), 0);
  assert.equal(healFromSquadUpdate({ ds: { staminaDiff: -5 } }), 5);
  assert.equal(healFromSquadUpdate({ ds: { staminaDiff: 5 } }), 0);
  assert.deepEqual(healPlan('full'), { rise: true });
  assert.deepEqual(healPlan('calm'), { rise: false });
  assert.equal(healPlan('off'), null);
});

test('a heal glows green and rises, with no rock and no critical ring', async () => {
  const t = token({ ring: true });
  const d = await runHit({ heal: true, tokens: [t], message: CRIT });
  assert.equal(d.rocks, 0);
  assert.equal(d.rings, 0);
  assert.equal(d.flashes, 5, 'the glow and four motes');
  assert.ok(d.colours.every((c) => c === HEAL_COLOUR), 'all green');
  assert.equal(t.flashed[0].easing, 'soft', 'the ring flashes gently');
  const calm = await runHit({ heal: true, motion: 'calm', tokens: [token()], message: null });
  assert.equal(calm.flashes, 1, 'Calm: the glow alone');
  const off = await runHit({ heal: true, motion: 'off', tokens: [token()], message: null });
  assert.equal(off.flashes, 0);
  const hidden = await runHit({ heal: true, tokens: [token({ visible: false }), token({ secret: true })], message: null });
  assert.equal(hidden.flashes, 0, 'only tokens Draw Steel shows its number over');
  const squad = await runHit({ heal: true, squad: true, tokens: [token()], message: null });
  assert.equal(squad.flashes, 5, 'a squad heal plays on its minions');
});
