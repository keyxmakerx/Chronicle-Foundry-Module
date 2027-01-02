#!/usr/bin/env node
/**
 * Reading an ability's play from the world: what each person may be told. A
 * player's play never holds, counts or hints at a creature they can't see, a
 * foe's numbers, or another hero's chance; the Director's holds it all.
 *
 * Run: `node --test tools/test-ability-play-read.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readPlay } from '../scripts/ability-play.mjs';
import { aimPlan } from '../scripts/_aim.mjs';

globalThis.CONST = { TOKEN_DISPOSITIONS: { SECRET: -2, HOSTILE: -1, NEUTRAL: 0, FRIENDLY: 1 } };

const actor = (uuid, over = {}) => ({
  uuid, type: 'npc', statuses: new Set(over.statuses ?? []),
  system: { statuses: over.sources ?? {}, characteristics: { agility: { value: over.agility ?? 0 } }, coreResource: over.core ?? null },
  ...(over.type ? { type: over.type } : {}),
});
const token = (id, a, over = {}) => ({
  id, actor: a, visible: true, controlled: false, isOwner: false, canFlank: true, canBeFlanked: true,
  beside: [], noLine: [],
  isAdjacentTo(t) { return this.beside.includes(t.id) || (t.beside ?? []).includes(this.id); },
  hasLineOfEffect(t) { return !this.noLine.includes(t.id); },
  onOppositeSideOrCorner: () => true,
  ...over,
  document: { disposition: -1, hidden: false, elevation: 0, depth: 1, ...(over.document ?? {}) },
});
const ability = (a, over = {}) => ({
  actor: a,
  system: {
    type: 'main', rangeMode: 'ranged', keywords: new Set(['strike', 'ranged']), resource: 0, restricted: false,
    distance: { type: 'ranged', primary: 10 }, target: { type: 'enemy', value: 1 },
    power: { roll: { enabled: true, reactive: false, characteristics: new Set(['might']) } },
    validTarget: () => true, ...over,
  },
});
const figures = { bonus: 2, edges: 0, banes: 0, crit: 19 };
const hero = (over) => token('me', actor('me', { type: 'hero', ...over }), { isOwner: true, document: { disposition: 1 } });

/** A hero shooting an ogre, with a stalker the players can't see beside them. */
function ambush() {
  const me = hero();
  const ogre = token('ogre', actor('ogre'));
  const stalker = token('stalker', actor('stalker'), { visible: false, beside: ['me'], document: { hidden: true } });
  const tokens = [me, ogre, stalker];
  // Draw Steel's own count knows of the stalker.
  const item = ability(me.actor, { getTargetModifiers: () => ({ edges: 0, banes: 1 }) });
  me.controlled = true;
  return { item, me, tokens, looks: new Map([[ogre, 'pick']]), ogre };
}

test('a hidden creature’s bane is in the Director’s count and nowhere in a player’s', () => {
  const { item, me, tokens, looks } = ambush();
  const dm = readPlay(item, { gm: true, caster: me, looks, tokens, figures }).targets[0].roll;
  assert.equal(dm.banes, 1);
  assert.deepEqual(dm.reasons.map((r) => r.k), ['FoeBeside']);
  const mine = readPlay(item, { gm: false, caster: me, looks, tokens, figures });
  const roll = mine.targets[0].roll;
  assert.equal(roll.banes, 0);
  assert.deepEqual(roll.reasons, []);
  assert.deepEqual(roll.more, { edges: 0, banes: 0 }, 'an unexplained count would give it away');
  assert.ok(!JSON.stringify(mine).includes('stalker'));
});

test('an unseen creature is never listed or counted, even when it is handed over', () => {
  const { item, me, tokens } = ambush();
  const play = readPlay(item, { gm: false, caster: me, looks: new Map([[tokens[2], 'pick']]), tokens, figures });
  assert.deepEqual(play.targets, []);
  assert.equal(play.bar.why, 'NobodyHere');
});

test('an effect on a foe that no reason names is the Director’s to read', () => {
  const me = hero();
  me.controlled = true;
  const ogre = token('ogre', actor('ogre'));
  const item = ability(me.actor, { getTargetModifiers: () => ({ edges: 2, banes: 0 }) });
  const env = { caster: me, looks: new Map([[ogre, 'pick']]), tokens: [me, ogre], figures };
  assert.deepEqual(readPlay(item, { ...env, gm: true }).targets[0].roll.more, { edges: 2, banes: 0 });
  assert.deepEqual(readPlay(item, { ...env, gm: false }).targets[0].roll.more, { edges: 0, banes: 0 });
});

test('a hidden ally doesn’t show as flanking, and a seen one does', () => {
  const me = hero();
  const ogre = token('ogre', actor('ogre'), { beside: ['me', 'friend'] });
  const friend = token('friend', actor('friend'), { visible: false, document: { disposition: 1 } });
  const item = ability(me.actor, { rangeMode: 'melee', keywords: new Set(['strike', 'melee']) });
  const env = { gm: false, caster: me, looks: new Map([[ogre, 'pick']]), tokens: [me, ogre, friend], figures };
  assert.deepEqual(readPlay(item, env).targets[0].roll.reasons, []);
  friend.visible = true;
  assert.deepEqual(readPlay(item, env).targets[0].roll.reasons.map((r) => r.k), ['Flanking']);
});

test('a taunt or a grab by someone unseen stays out of a player’s play', () => {
  const from = { sources: new Set(['stalker']) };
  const me = hero({ statuses: ['taunted', 'grabbed'], sources: { taunted: from, grabbed: from } });
  const ogre = token('ogre', actor('ogre'));
  const stalker = token('stalker', actor('stalker'), { visible: false });
  const item = ability(me.actor);
  const env = { caster: me, looks: new Map([[ogre, 'pick']]), tokens: [me, ogre, stalker], figures };
  assert.deepEqual(readPlay(item, { ...env, gm: false }).targets[0].roll.reasons, []);
  assert.deepEqual(readPlay(item, { ...env, gm: true }).targets[0].roll.reasons.map((r) => r.k), ['GrabbedByOther', 'TauntedByOther']);
});

test('the Director’s count adds what Draw Steel skips for a token that isn’t controlled', () => {
  const me = hero();
  const ogre = token('ogre', actor('ogre'), { document: { elevation: -2 } });
  const item = ability(me.actor, { getTargetModifiers: () => ({ edges: 0, banes: 0 }) });
  const env = { gm: true, caster: me, looks: new Map([[ogre, 'pick']]), tokens: [me, ogre], figures };
  assert.equal(readPlay(item, env).targets[0].roll.edges, 1);
  me.controlled = true;
  item.system.getTargetModifiers = () => ({ edges: 1, banes: 0 });
  assert.equal(readPlay(item, env).targets[0].roll.edges, 1, 'and never twice');
});

test('a target’s test: all of it for the Director, only their own hero for a player', () => {
  const beast = token('beast', actor('beast', { core: null }));
  const mine = token('mine', actor('mine', { type: 'hero', agility: 2 }), { isOwner: true, document: { disposition: 1 } });
  const other = token('other', actor('other', { type: 'hero', agility: 5 }), { document: { disposition: 1 } });
  const item = ability(beast.actor, { distance: { type: 'burst', primary: 3 }, power: { roll: { enabled: false, reactive: true, characteristics: new Set(['agility']) } }, validTarget: (d) => d.disposition === 1 });
  const env = { caster: beast, looks: null, tokens: [beast, mine, other], figures: null };
  const dm = readPlay(item, { ...env, gm: true });
  assert.deepEqual(dm.test.rows.map((r) => r.id), ['mine', 'other']);
  assert.equal(dm.test.rows[1].roll.dice, '2d10 + 5');
  const p = readPlay(item, { ...env, gm: false });
  assert.deepEqual(p.test.rows.map((r) => r.id), ['mine']);
  assert.ok(!JSON.stringify(p).includes('+ 5'));
  assert.deepEqual(p.test.keys, ['agility']);
});

test('Malice is never told to a player; a hero’s own resource is', () => {
  const core = { name: 'Malice', target: { value: 1 }, path: 'value', minimum: 0 };
  const beast = token('beast', actor('beast', { core }));
  const item = ability(beast.actor, { resource: 3 });
  const env = { caster: beast, looks: null, tokens: [beast], figures };
  assert.equal(readPlay(item, { ...env, gm: true }).bar.why, 'CantPay');
  const p = readPlay(item, { ...env, gm: false });
  assert.equal(p.bar, null);
  assert.equal(p.checks.find((c) => c.k === 'cost').data.have, null);
  const a = actor('me', { type: 'hero' });
  a.system.coreResource = { name: 'Piety', target: a, path: 'system.piety', minimum: 0 };
  a.system.piety = 4;
  assert.equal(readPlay(ability(a, { resource: 5 }), { ...env, caster: null, gm: false }).checks.find((c) => c.k === 'cost').data.have, 4);
});

test('a wall between stops a pick, and a pick with no roll is measured too', () => {
  const me = hero();
  const ogre = token('ogre', actor('ogre'));
  me.noLine = ['ogre'];
  const play = readPlay(ability(me.actor), { gm: false, caster: me, looks: new Map([[ogre, 'pick']]), tokens: [me, ogre], figures });
  assert.deepEqual(play.targets, [{ id: 'ogre', look: 'blocked' }]);
  assert.equal(play.bar.why, 'NoLine');
  const heal = { power: { roll: { enabled: false } }, distance: { type: 'ranged', primary: 5 }, target: { type: 'ally', value: 1 } };
  assert.equal(aimPlan(heal), null);
  assert.equal(aimPlan(heal, { anyUse: true }).reach, 5);
});
