#!/usr/bin/env node
/**
 * The fight record (scripts/_fight-record.mjs): what a record holds, how it is
 * capped and shaped for `PUT /fights/:fightKey`, and when it is sent. Also pins
 * the wiring the pure rules cannot see.
 *
 * Run: node --test tools/test-fight-record.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  FightRecord, FightSender, MAX_COMBATANTS, MAX_EVENTS, cleanCombatant, cleanEvent, outcomeOf, plain, sideFor,
  staminaChange, tierFromTotal, tierOf, trimDrafts, validFightKey,
} from '../scripts/_fight-record.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(resolve(ROOT, p), 'utf8');

const hero = { key: 'h1', name: 'Mara', side: 'heroes', hidden: false, pageId: 'p1', down: false };
const orc = { key: 'o1', name: 'Orc', side: 'enemies', hidden: true, pageId: '', down: false };
const made = () => {
  const rec = new FightRecord({ id: 'abc123', name: 'Ambush', scene: 'Road', startedAt: '2026-01-01T00:00:00.000Z' });
  rec.setCombatants([hero, orc]);
  return rec;
};

test('a fight key is the Combat id: letters and digits, 1 to 40', () => {
  assert.ok(validFightKey('aB3dEf'));
  assert.ok(validFightKey('a'.repeat(40)));
  assert.ok(!validFightKey('a'.repeat(41)));
  assert.ok(!validFightKey(''));
  assert.ok(!validFightKey('a-b'));
  assert.ok(!validFightKey(null));
});

test('sides: heroes, then hostile and unknown enemies, friendly or neutral NPCs others', () => {
  assert.equal(sideFor({ type: 'hero' }), 'heroes');
  assert.equal(sideFor({ type: 'npc', playerOwned: true }), 'heroes');
  assert.equal(sideFor({ type: 'npc', disposition: -1 }), 'enemies');
  assert.equal(sideFor({ type: 'npc', disposition: -2 }), 'enemies');
  assert.equal(sideFor({ type: 'npc' }), 'enemies');
  assert.equal(sideFor({ type: 'npc', disposition: 0 }), 'others');
  assert.equal(sideFor({ type: 'npc', disposition: 1 }), 'others');
});

test('plain text drops tags and is clipped', () => {
  assert.equal(plain('<b>Hit</b>   hard <i>now</i>', 100), 'Hit hard now');
  assert.equal(plain('x'.repeat(300), 120).length, 120);
  assert.equal(plain(null, 10), '');
});

test('a combatant needs a key; its side falls back to enemies and its name is clipped', () => {
  assert.equal(cleanCombatant({ name: 'x' }), null);
  const c = cleanCombatant({ key: 'k', name: 'n'.repeat(150), side: 'weird', hidden: 1 });
  assert.equal(c.side, 'enemies');
  assert.equal(c.name.length, 100);
  assert.equal(c.hidden, true);
  assert.equal(c.down, false);
});

test('an event of an unknown kind is refused; numbers are whole or null', () => {
  assert.equal(cleanEvent({ kind: 'explosion' }), null);
  const e = cleanEvent({ kind: 'damage', round: 2, amount: 7.9, left: NaN, tier: 5, total: '12', label: '<b>Ouch</b>' });
  assert.deepEqual(e, {
    round: 2, turn: '', kind: 'damage', who: '', target: '', label: 'Ouch', amount: 7, left: null, tier: null, total: null,
  });
});

test('tier: the roll\'s own 1 to 3, else the total (11, 16), a natural 19 or 20 always 3', () => {
  assert.equal(tierFromTotal(11), 1);
  assert.equal(tierFromTotal(12), 2);
  assert.equal(tierFromTotal(16), 2);
  assert.equal(tierFromTotal(17), 3);
  assert.equal(tierFromTotal(null), null);
  const dice = (a, b) => [{ faces: 10, results: [{ result: a }, { result: b }] }];
  assert.equal(tierOf({ tier: 2, total: 30, dice: dice(9, 9) }), 2);
  assert.equal(tierOf({ tier: 9, total: 8, dice: dice(4, 4) }), 1);
  assert.equal(tierOf({ total: 14, dice: dice(6, 6) }), 2);
  assert.equal(tierOf({ total: 10, dice: dice(10, 9) }), 3);
  assert.equal(tierOf({ total: 10, dice: [{ faces: 20, results: [{ result: 10 }] }] }), null);
  assert.equal(tierOf({ total: 10, dice: [] }), null);
});

test('a Stamina change is damage or healing by its size, with what is left', () => {
  assert.deepEqual(staminaChange(20, 12), { kind: 'damage', amount: 8, left: 12 });
  assert.deepEqual(staminaChange(5, 9), { kind: 'heal', amount: 4, left: 9 });
  assert.deepEqual(staminaChange(5, -3), { kind: 'damage', amount: 8, left: -3 });
  assert.equal(staminaChange(5, 5), null);
  assert.equal(staminaChange(undefined, 5), null);
  assert.equal(staminaChange(null, 5), null);
});

test('the outcome says the heroes won only when there are enemies and each is down', () => {
  assert.equal(outcomeOf([{ side: 'heroes', down: false }, { side: 'enemies', down: true }, { side: 'enemies', down: true }]), 'The heroes won');
  assert.equal(outcomeOf([{ side: 'enemies', down: true }, { side: 'enemies', down: false }]), '');
  assert.equal(outcomeOf([{ side: 'heroes', down: false }]), '');
  assert.equal(outcomeOf([{ side: 'others', down: true }]), '');
});

test('events take the round and the turn the record is at', () => {
  const rec = made();
  rec.setTurn(1, 'h1');
  rec.add({ kind: 'ability', who: 'h1', target: 'o1', label: 'Slam', total: 15, tier: 2 });
  rec.setTurn(2, '');
  rec.add({ kind: 'note', label: 'later' });
  assert.deepEqual(rec.events.map((e) => [e.round, e.turn]), [[1, 'h1'], [2, '']]);
});

test('a combatant going down is told once, however many things say so', () => {
  const rec = made();
  assert.equal(rec.setDown('o1', true), true);
  assert.equal(rec.setDown('o1', true), false);
  assert.equal(rec.setDown('o1', false), true);
  assert.equal(rec.setDown('nobody', true), false);
});

test('a refreshed roster keeps who went down and takes the new hidden state', () => {
  const rec = made();
  rec.setDown('o1', true);
  rec.setCombatants([hero, { ...orc, hidden: false, down: false }]);
  assert.equal(rec.combatant('o1').down, true);
  assert.equal(rec.combatant('o1').hidden, false);
});

test('a combatant that left the table stays with its last state, after the current ones', () => {
  const rec = made();
  rec.setDown('o1', true);
  rec.setCombatants([hero]);
  assert.deepEqual(rec.combatants.map((c) => c.key), ['h1', 'o1']);
  assert.equal(rec.combatant('o1').down, true);
  assert.equal(rec.combatant('o1').hidden, true);
  rec.setCombatants(Array.from({ length: 200 }, (_, i) => ({ key: `c${i}`, name: 'x' })));
  assert.equal(rec.combatants.length, MAX_COMBATANTS);
  assert.ok(!rec.combatant('h1') && !rec.combatant('o1'));
});

test('every combatant in a body carries an explicit boolean hidden', () => {
  const rec = FightRecord.from({ id: 'abc', combatants: [{ key: 'a', name: 'A' }, { key: 'b', hidden: 1 }, { key: 'c', hidden: 'no' }] });
  assert.ok(rec.body().combatants.every((c) => typeof c.hidden === 'boolean'));
  rec.setCombatants([{ key: 'd' }]);
  assert.ok(rec.body().combatants.every((c) => typeof c.hidden === 'boolean'));
});

test('a finished record that was never delivered comes back; a running or endless one does not', () => {
  const rec = made();
  rec.add({ kind: 'note', label: 'x' });
  rec.end('2026-01-01T01:00:00.000Z');
  const back = FightRecord.fromEnded(JSON.parse(JSON.stringify(rec)));
  assert.equal(back.status, 'ended');
  assert.equal(back.endedAt, '2026-01-01T01:00:00.000Z');
  assert.deepEqual(back.body(), rec.body());
  assert.equal(FightRecord.fromEnded(made().toJSON()), null);
  assert.equal(FightRecord.fromEnded({ ...rec.toJSON(), endedAt: '' }), null);
  assert.equal(FightRecord.from(rec.toJSON()), null);
});

test('drafts keep every running record and only the newest five finished ones', () => {
  const drafts = { run1: { status: 'running' }, run2: { status: 'running' } };
  for (let i = 0; i < 8; i += 1) drafts[`end${i}`] = { status: 'ended', endedAt: `2026-01-0${i + 1}T00:00:00Z` };
  const kept = Object.keys(trimDrafts(drafts)).sort();
  assert.deepEqual(kept, ['end3', 'end4', 'end5', 'end6', 'end7', 'run1', 'run2']);
});

test('at most 200 combatants are kept', () => {
  const rec = made();
  rec.setCombatants(Array.from({ length: 250 }, (_, i) => ({ key: `c${i}`, name: 'x' })));
  assert.equal(rec.combatants.length, MAX_COMBATANTS);
});

test('events stop one short of the cap and the body ends with one note saying the rest was cut', () => {
  const rec = made();
  for (let i = 0; i < MAX_EVENTS + 50; i += 1) rec.add({ kind: 'damage', who: 'h1', amount: 1, left: 1, label: `hit ${i}` });
  assert.equal(rec.events.length, MAX_EVENTS - 1);
  const body = rec.body();
  assert.equal(body.events.length, MAX_EVENTS);
  const last = body.events[body.events.length - 1];
  assert.equal(last.kind, 'note');
  assert.match(last.label, /cut/);
  assert.equal(body.events.filter((e) => e.kind === 'note').length, 1);
});

test('a running body carries no end time or outcome; an ended one does, and takes no more events', () => {
  const rec = made();
  rec.setTurn(1, '');
  const running = rec.body();
  assert.equal(running.status, 'running');
  assert.equal('endedAt' in running, false);
  assert.equal('outcome' in running, false);
  assert.equal(running.name, 'Ambush');
  assert.equal(running.scene, 'Road');
  assert.equal('encounterId' in running, false);
  rec.setDown('o1', true);
  rec.end('2026-01-01T01:00:00.000Z');
  assert.equal(rec.add({ kind: 'note', label: 'late' }), false);
  const done = rec.body();
  assert.equal(done.status, 'ended');
  assert.equal(done.endedAt, '2026-01-01T01:00:00.000Z');
  assert.equal(done.outcome, 'The heroes won');
  assert.equal(done.round, 1);
});

test('the body names the planned encounter when there was one and always has a name', () => {
  const rec = new FightRecord({ id: 'z', encounterId: 'enc-1' });
  const body = rec.body();
  assert.equal(body.encounterId, 'enc-1');
  assert.equal(body.name, 'A fight');
});

test('a saved record comes back as it was; an ended or keyless one does not', () => {
  const rec = made();
  rec.setTurn(1, 'h1');
  rec.add({ kind: 'turn', who: 'h1', label: 'Mara\'s turn' });
  const back = FightRecord.from(JSON.parse(JSON.stringify(rec)));
  assert.deepEqual(back.body(), rec.body());
  assert.equal(back.turn, 'h1');
  assert.equal(FightRecord.from({ ...rec.toJSON(), status: 'ended' }), null);
  assert.equal(FightRecord.from({ ...rec.toJSON(), id: 'a-b' }), null);
  assert.equal(FightRecord.from(null), null);
});

const sender = (over = {}) => {
  const sent = [];
  const errors = [];
  const s = new FightSender({
    put: async (b) => { sent.push(b); },
    onError: (e, final) => errors.push([e.message, final]),
    retryMs: 0,
    sleep: async () => {},
    ...over,
  });
  return { s, sent, errors };
};

test('a send puts the record\'s body; a closed record tries a second time after one failure', async () => {
  const rec = made();
  let calls = 0;
  const { s, errors } = sender({ put: async () => { calls += 1; if (calls === 1) throw new Error('boom'); } });
  rec.end();
  assert.equal(await s.send(rec), true);
  assert.equal(calls, 2);
  assert.deepEqual(errors, [['boom', true]]);
});

test('a running record that fails stays dirty and is not retried by itself', async () => {
  const rec = made();
  let calls = 0;
  const { s, errors } = sender({ put: async () => { calls += 1; throw Object.assign(new Error('503'), { status: 503 }); } });
  assert.equal(await s.send(rec), false);
  assert.equal(calls, 1);
  assert.equal(s.dirty, true);
  assert.equal(errors.length, 1);
});

test('a closed record that fails twice is let go with two reports', async () => {
  const rec = made();
  rec.end();
  const { s, errors } = sender({ put: async () => { throw new Error('down'); } });
  assert.equal(await s.send(rec), false);
  assert.equal(errors.length, 2);
});

test('a 404 stops sending for good and says so once', async () => {
  const rec = made();
  let missing = 0;
  let calls = 0;
  const { s } = sender({ put: async () => { calls += 1; throw Object.assign(new Error('nf'), { status: 404 }); }, onMissing: () => { missing += 1; } });
  assert.equal(await s.send(rec), false);
  assert.equal(await s.send(rec), false);
  assert.equal(calls, 1);
  assert.equal(missing, 1);
  assert.equal(s.stopped, true);
});

test('one send is in flight at a time; a send asked for meanwhile goes out after with the newest body', async () => {
  const rec = made();
  const seen = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  let first = true;
  const { s } = sender({
    put: async (b) => {
      seen.push(b.events.length);
      if (first) { first = false; await gate; }
    },
  });
  const a = s.send(rec);
  rec.add({ kind: 'note', label: 'one' });
  const b = s.send(rec);
  release();
  assert.equal(await a, true);
  assert.equal(await b, true);
  assert.deepEqual(seen, [0, 1]);
});

test('a send asked for just as one settles is still made', async () => {
  const rec = made();
  const seen = [];
  const { s } = sender({ put: async (b) => { seen.push(b.events.length); } });
  const a = s.send(rec);
  let b;
  // Runs on the microtask queue right behind the send finishing.
  a.then(() => {});
  await Promise.resolve();
  rec.add({ kind: 'note', label: 'late' });
  b = s.send(rec);
  assert.equal(await a, true);
  assert.equal(await b, true);
  assert.equal(seen[seen.length - 1], 1);
  rec.add({ kind: 'note', label: 'later' });
  assert.equal(await s.send(rec), true);
  assert.equal(seen[seen.length - 1], 2);
});

test('nothing is sent while the connection is down', async () => {
  const rec = made();
  let calls = 0;
  const { s, errors } = sender({ put: async () => { calls += 1; }, ready: () => false });
  assert.equal(await s.send(rec), false);
  assert.equal(calls, 0);
  assert.equal(errors.length, 1);
});

test('wiring: sent to the fights route, practice and the off switch skip, hooks and settings exist', () => {
  const src = read('scripts/fight-record.mjs');
  assert.match(src, /api\.put\(`\/fights\/\$\{encodeURIComponent\(combat\.id\)\}`/);
  assert.match(src, /isPractice\(combat, FLAG_SCOPE\)/);
  assert.match(src, /game\.settings\.get\(MODULE_ID, 'fightRecords'\)/);
  assert.match(src, /game\.users\?\.activeGM\?\.isSelf/);
  assert.match(src, /on\('updateToken'/);
  assert.match(src, /if \(!uuid\) return;/);
  assert.match(src, /_entries\.get\(game\.combats\?\.active\?\.id\);/);
  assert.match(src, /who: hits\[0\]\.id/);
  assert.match(src, /this\._refresh\(entry, combat\);\n    entry\.sender\.send/);
  assert.match(src, /message\?\.blind \|\| message\?\.whisper\?\.length/);
  for (const hook of ['updateCombat', 'deleteCombat', 'createChatMessage', 'updateActor', 'createActiveEffect', 'deleteActiveEffect', 'updateSetting']) {
    assert.ok(src.includes(`'${hook}'`), hook);
  }
  assert.match(read('scripts/module.mjs'), /registerModule\(fightRecorder\)/);
  const settings = read('scripts/settings.mjs');
  assert.match(settings, /register\(MODULE_ID, 'fightRecords'[\s\S]*?scope: 'world'[\s\S]*?default: true/);
  assert.match(settings, /register\(MODULE_ID, 'fightRecordDrafts'[\s\S]*?scope: 'client'/);
  const lang = JSON.parse(read('lang/en.json')).CHRONICLE;
  assert.ok(lang.SettingsWindow.FightRecords.Name && lang.SettingsWindow.FightRecords.Hint);
  assert.ok(lang.FightRecord.AFight && lang.FightRecord.ARoll);
});
