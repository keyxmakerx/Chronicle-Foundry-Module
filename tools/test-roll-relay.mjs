#!/usr/bin/env node
/**
 * Shared rolls (scripts/_roll-relay.mjs): what an incoming Chronicle roll
 * becomes in chat, who may read it, and what a Foundry chat roll sends to
 * Chronicle. Also pins the wiring that the pure rules cannot see.
 *
 * Run: node --test tools/test-roll-relay.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  SeenRolls, bentChange, buildChatData, buildRollData, characterIdOf, flavorFor, powerTierOf, hasRollMessage, heroSpeaker,
  isRouteMissing, judgeIncoming, modeOf, postBodies,
} from '../scripts/_roll-relay.mjs';

import { tierOf } from '../scripts/_fight-record.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(resolve(ROOT, p), 'utf8');

const payload = (over = {}) => ({
  id: 'r1', origin: 'chronicle', source: 'table', rollerId: 'cu1', rollerName: 'Mara',
  label: 'Brutal Slam', formula: '2d10+2', dice: [{ sides: 10, value: 7 }, { sides: 10, value: 9 }],
  modifier: 2, total: 20, outcome: 'Tier 3', mode: 'public', ...over,
});
const GMS = ['gm1', 'gm2'];

test('a label or outcome a player typed shows as text in Foundry chat, never as markup', () => {
  const data = buildChatData(payload({ label: '<img src=x onerror="alert(1)">', outcome: '<script>x</script>' }), { gmIds: GMS });
  assert.ok(!/[<>"]/.test(data.flavor), data.flavor);
  assert.equal(data.flavor, '&lt;img src=x onerror=&quot;alert(1)&quot;&gt; (&lt;script&gt;x&lt;/script&gt;)');
  assert.equal(flavorFor({ label: 'Fire & Ice' }), 'Fire &amp; Ice');
});

test('chat data keeps the dice, modifier, total, speaker, flavor and flag', () => {
  const data = buildChatData(payload(), { gmIds: GMS });
  const [roll] = data.rolls;
  assert.equal(roll.total, 20);
  assert.equal(roll.evaluated, true);
  assert.equal(roll.formula, '2d10 + 2');
  assert.deepEqual(roll.terms[0].results.map((r) => r.result), [7, 9]);
  assert.equal(roll.terms[0].faces, 10);
  assert.deepEqual(roll.terms.slice(1).map((t) => t.operator ?? t.number), ['+', 2]);
  assert.equal(data.speaker.alias, 'Mara');
  assert.equal(data.flavor, 'Brutal Slam (Tier 3)');
  assert.deepEqual(data.flags['chronicle-sync'].roll, {
    id: 'r1', origin: 'chronicle',
    throw: { look: { set: '', colour: '', succ: '', fail: '' }, crits: ['', ''] },
  });
  assert.equal(data.whisper, undefined);
  assert.equal(data.blind, undefined);
});

const bent = (over) => payload({ label: 'Might, edge', total: 21, modifier: 4, dice: [{ sides: 10, value: 8 }, { sides: 10, value: 9 }], bent: 'Second <wind>: rerolled a 7, got 8', ...over });

test("a fate card's bend changes the roll's own message, once, and says what it did", () => {
  const message = { id: 'm1', ...buildChatData(payload(), { gmIds: GMS }) };
  const change = bentChange(bent(), message);
  assert.equal(change.content, '21');
  assert.equal(change.flavor, 'Might, edge (Tier 3)<br>Second &lt;wind&gt;: rerolled a 7, got 8');
  assert.equal(change.rolls[0].total, 21);
  assert.deepEqual(change.rolls[0].terms[0].results.map((r) => r.result), [8, 9]);
  for (const k of ['whisper', 'blind', 'speaker', 'author']) assert.ok(!(k in change), k);
  const after = { flags: { 'chronicle-sync': { roll: { id: 'r1', origin: 'chronicle', ...change['flags.chronicle-sync.roll'] } } } };
  assert.equal(bentChange(bent(), after), null, 'the same bend sent twice changes nothing');
  assert.equal(bentChange(payload(), message), null, 'a roll no card bent changes nothing');
  assert.equal(bentChange(bent(), null), null);
  assert.equal(bentChange(bent({ id: 'other' }), message), null);
  assert.equal(bentChange(bent(), { flags: { 'chronicle-sync': { roll: { id: 'r1', origin: 'foundry' } } } }), null);
});

test('a bent roll with no message yet is posted with its note, and only then', () => {
  const data = buildChatData(bent(), { gmIds: GMS });
  assert.equal(data.flags['chronicle-sync'].roll.bent, bent().bent);
  assert.ok(data.flavor.includes('Second &lt;wind&gt;'));
  assert.ok(!('bent' in buildChatData(payload(), { gmIds: GMS }).flags['chronicle-sync'].roll));
});

test('mixed dice make separate terms; a negative modifier subtracts', () => {
  const r = buildRollData(payload({
    dice: [{ sides: 20, value: 14 }, { sides: 6, value: 3 }, { sides: 6, value: 4 }], modifier: -1, total: 20,
  }));
  assert.equal(r.formula, '1d20 + 2d6 - 1');
  assert.equal(r.terms.filter((t) => t.class === 'Die').length, 2);
});

test('dice carry no per-die appearance; the throw look rides in the message flag instead', () => {
  const data = buildChatData(payload({
    dice: [{ sides: 20, value: 14 }, { sides: 6, value: 3 }], modifier: 0, total: 17,
  }), { gmIds: GMS });
  for (const t of data.rolls[0].terms) assert.deepEqual(t.options, {});
});

test('modes: gm whispers to GMs and the linked roller, blind to GMs only', () => {
  const gm = buildChatData(payload({ mode: 'gm' }), { gmIds: GMS, rollerFoundryId: 'p1' });
  assert.deepEqual(gm.whisper.sort(), ['gm1', 'gm2', 'p1']);
  assert.notEqual(gm.blind, true);
  assert.deepEqual(buildChatData(payload({ mode: 'gm' }), { gmIds: GMS }).whisper, GMS);
  const blind = buildChatData(payload({ mode: 'blind' }), { gmIds: GMS, rollerFoundryId: 'p1' });
  assert.deepEqual(blind.whisper, GMS);
  assert.equal(blind.blind, true);
});

test('a missing roller name falls back; a gm or blind roll is never public', () => {
  assert.equal(buildChatData(payload({ rollerName: '' }), { fallbackAlias: 'Someone' }).speaker.alias, 'Someone');
  for (const mode of ['gm', 'blind']) {
    assert.ok(buildChatData(payload({ mode }), { gmIds: GMS }).whisper.length);
  }
});

test('a roll from a hero sheet names its hero; anything else names none', () => {
  assert.equal(characterIdOf(payload({ characterId: 'hero-1' })), 'hero-1');
  assert.equal(characterIdOf(payload({ characterId: '  hero-1 ' })), 'hero-1');
  for (const characterId of [undefined, '', '   ', 42, null, {}, 'x'.repeat(65)]) {
    assert.equal(characterIdOf(payload({ characterId })), null, String(characterId));
  }
});

test('a hero roll speaks as the linked actor, on its token when Foundry picks one', () => {
  const actor = { id: 'a1', name: 'Saatraaol' };
  assert.deepEqual(
    heroSpeaker({ scene: 's1', actor: 'a1', token: 't1', alias: 'Saatraaol' }, actor),
    { scene: 's1', actor: 'a1', token: 't1', alias: 'Saatraaol' },
  );
  // No token on the scene: Foundry's speaker has the actor alone.
  assert.deepEqual(heroSpeaker({ scene: null, actor: 'a1', token: null, alias: '' }, actor),
    { scene: null, actor: 'a1', token: null, alias: 'Saatraaol' });
  // A speaker for some other actor is not trusted; the hero's actor speaks alone.
  assert.deepEqual(heroSpeaker({ scene: 's1', actor: 'a2', token: 't9', alias: 'Other' }, actor),
    { scene: null, actor: 'a1', token: null, alias: 'Saatraaol' });
  assert.deepEqual(heroSpeaker(null, actor), { scene: null, actor: 'a1', token: null, alias: 'Saatraaol' });
  assert.equal(heroSpeaker({ actor: 'a1' }, null), null);
  assert.equal(heroSpeaker(null, { id: 'a1', name: '' }), null);
});

test('chat data uses the hero speaker when there is one and the roller name otherwise', () => {
  const speaker = { scene: null, actor: 'a1', token: null, alias: 'Saatraaol' };
  const hero = buildChatData(payload({ characterId: 'hero-1' }), { gmIds: GMS, speaker });
  assert.deepEqual(hero.speaker, speaker);
  assert.equal(hero.flavor, 'Brutal Slam (Tier 3)');
  assert.deepEqual(buildChatData(payload({ characterId: 'hero-1' }), { gmIds: GMS }).speaker, { alias: 'Mara' });
  // A gm roll made as a hero is still only whispered.
  const gm = buildChatData(payload({ mode: 'gm', characterId: 'hero-1' }), { gmIds: GMS, rollerFoundryId: 'p1', speaker });
  assert.deepEqual(gm.whisper.sort(), ['gm1', 'gm2', 'p1']);
});

test('hidden, self, foundry-origin and diceless rolls are not posted', () => {
  assert.equal(judgeIncoming(payload()).ok, true);
  assert.equal(judgeIncoming(payload({ hidden: true })).reason, 'hidden');
  assert.equal(judgeIncoming(payload({ mode: 'self' })).reason, 'mode');
  assert.equal(judgeIncoming(payload({ origin: 'foundry' })).reason, 'foreign-origin');
  assert.equal(judgeIncoming(payload({ dice: [] })).reason, 'dice');
  assert.equal(judgeIncoming(payload({ dice: [{ sides: 6, value: 7 }] })).reason, 'dice');
  assert.equal(judgeIncoming(payload({ total: 1.5 })).reason, 'total');
  assert.equal(judgeIncoming(null).ok, false);
});

test('a roll id is accepted once, memory is bounded, and a flagged message counts', () => {
  const seen = new SeenRolls(2);
  assert.equal(seen.add('a'), true);
  assert.equal(seen.add('a'), false);
  seen.add('b'); seen.add('c');
  assert.equal(seen.has('a'), false);
  const msgs = [{ flags: {} }, { flags: { 'chronicle-sync': { roll: { id: 'r1' } } } }];
  assert.equal(hasRollMessage(msgs, 'r1'), true);
  assert.equal(hasRollMessage(msgs, 'r2'), false);
});

const die = (faces, results) => ({ faces, results });
const msg = (over = {}) => ({
  id: 'm1', author: { id: 'u1' }, speaker: { alias: 'Kara' }, flavor: '<b>Attack</b>', whisper: [], blind: false,
  rolls: [{ formula: '1d20 + 3', total: 17, dice: [die(20, [{ result: 14, active: true }])] }], ...over,
});
const ctx = { isGM: (id) => id.startsWith('gm'), foundryUserId: 'u1', userName: 'Kara Player' };

test('a public Foundry roll becomes one body', () => {
  assert.deepEqual(postBodies(msg(), ctx), [{
    originId: 'm1', foundryUserId: 'u1', rollerName: 'Kara', label: 'Attack', formula: '1d20 + 3',
    dice: [{ sides: 20, value: 14 }], total: 17, mode: 'public',
  }]);
});

test('a roll says what it was for: its ability or test name, then any flavour', () => {
  const ability = { ...msg().rolls[0], options: { type: 'ability', ability: 'Item.a' } };
  const names = { ...ctx, abilityNameOf: (u) => (u === 'Item.a' ? 'Hacking Throw' : undefined) };
  const label = (over, c = names) => postBodies(msg(over), c)[0].label;
  assert.equal(label({ flavor: '', rolls: [ability] }), 'Hacking Throw');
  assert.equal(label({ flavor: 'Spent 5 Wrath', rolls: [ability] }), 'Hacking Throw, Spent 5 Wrath');
  assert.equal(label({ flavor: 'Hacking Throw', rolls: [ability] }), 'Hacking Throw');
  const part = { type: 'abilityUse', abilityUuid: 'Item.a' };
  assert.equal(label({ flavor: '', system: { parts: [part] } }), 'Hacking Throw', 'named by the card');
  assert.equal(label({ flavor: '', rolls: [{ ...msg().rolls[0], formula: '2d10[Presence Test] + 2' }] }), 'Presence Test');
  assert.equal(label({ flavor: '', rolls: [{ ...msg().rolls[0], formula: '2d10 + 1 + 2[Bonus]' }] }), '');
  assert.equal(label({ flavor: '', rolls: [ability] }, { ...ctx, abilityNameOf: () => { throw new Error('gone'); } }), '');
});

test('a power roll sends its tier as the outcome, any other roll none', () => {
  const power = { formula: '2d10 + 2', total: 14, dice: [die(10, [{ result: 5, active: true }, { result: 7, active: true }])] };
  assert.equal(postBodies(msg({ rolls: [power] }), { ...ctx, tierFor: tierOf })[0].outcome, 'Tier 2');
  assert.equal('outcome' in postBodies(msg(), { ...ctx, tierFor: tierOf })[0], false);
  assert.equal('outcome' in postBodies(msg({ rolls: [power] }), ctx)[0], false);
});

test('a hero rolls under one name, whatever its token is called', () => {
  assert.equal(postBodies(msg(), { ...ctx, heroName: 'Kara of Vell' })[0].rollerName, 'Kara of Vell');
  assert.equal(postBodies(msg(), { ...ctx, heroName: '' })[0].rollerName, 'Kara');
});

test('several rolls suffix the origin id after the first', () => {
  const r = msg().rolls[0];
  const ids = postBodies(msg({ rolls: [r, r, r] }), ctx).map((b) => b.originId);
  assert.deepEqual(ids, ['m1', 'm1:1', 'm1:2']);
});

test('discarded, rerolled and inactive dice are left out', () => {
  const roll = {
    formula: '2d20kh1', total: 15,
    dice: [die(20, [{ result: 15, active: true }, { result: 4, active: false, discarded: true }, { result: 2, active: false, rerolled: true }])],
  };
  assert.deepEqual(postBodies(msg({ rolls: [roll] }), ctx)[0].dice, [{ sides: 20, value: 15 }]);
});

test('modes from the message; self and non-GM whispers stay in Foundry', () => {
  assert.equal(postBodies(msg({ blind: true, whisper: ['gm1'] }), ctx)[0].mode, 'blind');
  assert.equal(postBodies(msg({ whisper: ['gm1', 'u1'] }), ctx)[0].mode, 'gm');
  assert.equal(modeOf(msg({ whisper: ['u1'] }), ctx.isGM), null);
  assert.deepEqual(postBodies(msg({ whisper: ['u1'] }), ctx), []);
  assert.deepEqual(postBodies(msg({ whisper: ['u2'] }), ctx), []);
});

test('chronicle-flagged, roll-less and unsendable messages send nothing', () => {
  const flagged = msg({ flags: { 'chronicle-sync': { roll: { id: 'r1', origin: 'chronicle' } } } });
  assert.deepEqual(postBodies(flagged, ctx), []);
  assert.deepEqual(postBodies(msg({ rolls: [] }), ctx), []);
  const fate = { formula: '4dF', total: 1, dice: [die(3, [{ result: -1, active: true }])] };
  assert.deepEqual(postBodies(msg({ rolls: [fate] }), ctx), []);
  const flat = { formula: '5', total: 5, dice: [] };
  assert.deepEqual(postBodies(msg({ rolls: [flat] }), ctx), []);
  const many = { formula: '101d6', total: 300, dice: [die(6, Array.from({ length: 101 }, () => ({ result: 3, active: true })))] };
  assert.deepEqual(postBodies(msg({ rolls: [many] }), ctx), []);
});

test('only a 404 stops sending for the session', () => {
  assert.equal(isRouteMissing({ status: 404 }), true);
  assert.equal(isRouteMissing({ status: 400 }), false);
  assert.equal(isRouteMissing(new Error('network')), false);
});

test('wiring: roll. is allowed, the relay is registered, and gated to the active GM', () => {
  assert.match(read('scripts/api-client.mjs'), /'roll\.',/);
  assert.match(read('scripts/module.mjs'), /registerModule\(rollRelay\)/);
  const src = read('scripts/roll-relay.mjs');
  assert.match(src, /activeGM\?\.isSelf/);
  assert.doesNotMatch(src, /_syncing/);
  assert.match(src, /ChatMessage\.create\(data, syncOptions\(\)\)/);
  // The hero's actor is found by the link flag and spoken through Foundry's own speaker.
  assert.match(src, /findLinked\(game\.actors, id, FLAG_SCOPE\)/);
  assert.match(src, /ChatMessage\.getSpeaker\(\{ actor \}\)/);
  assert.match(src, /speaker: this\._heroSpeaker\(payload\)/);
  assert.doesNotMatch(src, /appearance/);
  assert.doesNotMatch(src, /dice-so-nice/);
  assert.match(src, /options\?\.chronicleSync\) return/);
  assert.match(src, /_routeMissing/);
  assert.ok(JSON.parse(read('lang/en.json')).CHRONICLE.Rolls.FallbackName);
});

test("a Draw Steel power roll's tier is named in the chat line", () => {
  const roll = (label, a, b, total) => ({ label, total, dice: [{ sides: 10, value: a }, { sides: 10, value: b }] });
  assert.equal(powerTierOf(roll('Might, edge', 8, 4, 16)), 2);
  assert.equal(powerTierOf(roll('Power roll', 3, 4, 9)), 1);
  assert.equal(powerTierOf(roll('Agility', 9, 8, 17)), 3);
  assert.equal(powerTierOf(roll('Reason, double edge', 5, 5, 12)), 3);
  assert.equal(powerTierOf(roll('Presence, double bane', 4, 4, 9)), 1);
  assert.equal(powerTierOf(roll('Intuition, double bane', 10, 9, 18)), 3, 'a natural 19 is always tier 3');
  assert.equal(powerTierOf(roll('Fireball', 8, 4, 16)), null, 'other labels are not power rolls');
  assert.equal(powerTierOf({ label: 'Might', total: 16, dice: [{ sides: 20, value: 16 }] }), null);
  assert.equal(flavorFor(roll('Might, edge', 8, 4, 16), { powerRolls: true }), 'Might, edge (Tier 2)');
  assert.equal(flavorFor(roll('Might, edge', 8, 4, 16)), 'Might, edge', 'only in a Draw Steel world');
  assert.equal(flavorFor({ ...roll('Might', 8, 4, 16), outcome: 'Done' }, { powerRolls: true }), 'Might (Done)', "Chronicle's own outcome wins");
});

test('a roll made during a practice fight never reaches Chronicle', () => {
  assert.deepEqual(postBodies(msg({ whisper: ['gm1'], flags: { 'chronicle-sync': { practice: true } } }), ctx), []);
});
