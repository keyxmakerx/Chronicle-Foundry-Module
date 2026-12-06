#!/usr/bin/env node
/**
 * "Finish your hero": which class Chronicle picked, when the sheet still
 * needs it, and who is offered the card. No Foundry needed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { classPick, pickToFinish, pickChanged, offersCard, subclassPicks, subclassesToFinish, subclassPickChanged, keepPendingSubclasses, pendingSubclassesToKeep, readClassPickFlag, readClassChangeFlag, readSubclassPickFlag } from '../scripts/_finish-hero.mjs';

const DS = [
  { key: 'class', type: 'string', foundry_collection: 'items', foundry_item_type: ['class'], foundry_item_single: true },
  { key: 'level', type: 'number', foundry_collection: 'items', foundry_item_type: ['class'], foundry_item_single: true, foundry_item_fields: { level: 'system.level' } },
];

test('the class field is the one mapped to the class item, else "class"', () => {
  assert.deepEqual(classPick(DS, { class: ' Fury ', level: 3 }), { name: 'Fury', level: 3 });
  assert.deepEqual(classPick([], { class: 'Wizard', level: '2' }), { name: 'Wizard', level: 2 });
  const renamed = [{ ...DS[0], key: 'hero_class' }];
  assert.deepEqual(classPick(renamed, { hero_class: 'Censor', class: 'ignored' }), { name: 'Censor', level: 1 });
});

test('no class, a blank one or a bad level', () => {
  assert.equal(classPick(DS, {}), null);
  assert.equal(classPick(DS, { class: '  ' }), null);
  assert.equal(classPick(DS, { class: 4 }), null);
  assert.equal(classPick(DS, null), null);
  assert.equal(classPick(DS, { class: 'Fury', level: 0 }).level, 1);
  assert.equal(classPick(DS, { class: 'Fury', level: 'x' }).level, 1);
});

test('only a sheet with no class item needs finishing', () => {
  const pick = { name: 'Fury', level: 1 };
  assert.deepEqual(pickToFinish([{ type: 'ancestry' }], pick), pick);
  assert.equal(pickToFinish([{ type: 'class', name: 'Tactician' }], pick), null, 'any class item counts: the sheet is built');
  assert.equal(pickToFinish([], null), null);
});

test('the flag is written only when it changes', () => {
  assert.equal(pickChanged(null, undefined), false);
  assert.equal(pickChanged(null, { name: 'Fury', level: 1 }), true);
  assert.equal(pickChanged({ name: 'Fury', level: 1 }, { name: 'Fury', level: 1 }), false);
  assert.equal(pickChanged({ name: 'Fury', level: 1 }, { name: 'Fury', level: 2 }), true);
  assert.equal(pickChanged({ name: 'Fury', level: 1 }, null), true);
});

test('the card is for the owning player, once a session, never the GM', () => {
  const pick = { name: 'Fury', level: 1 };
  assert.equal(offersCard({ isGM: false, isOwner: true, pick, shown: false }), true);
  assert.equal(offersCard({ isGM: true, isOwner: true, pick, shown: false }), false);
  assert.equal(offersCard({ isGM: false, isOwner: false, pick, shown: false }), false);
  assert.equal(offersCard({ isGM: false, isOwner: true, pick, shown: true }), false);
  assert.equal(offersCard({ isGM: false, isOwner: true, pick: null, shown: false }), false);
});

const SUB = [{ key: 'subclass', type: 'string', foundry_collection: 'items', foundry_item_type: ['subclass'], foundry_item_single: true, foundry_item_join: true }];

test('subclass picks: a conduit\'s two domains from the joined field', () => {
  assert.deepEqual(subclassPicks(SUB, { subclass: 'Life, War' }), ['Life', 'War']);
  assert.deepEqual(subclassPicks(SUB, { subclass: '  ' }), []);
  assert.deepEqual(subclassPicks([], { subclass: 'Life' }), [], 'no field maps the subclass item');
  assert.deepEqual(subclassPicks(SUB, null), []);
});

test('subclasses to finish: the names the sheet lacks, once it has its class', () => {
  const items = [{ type: 'class', name: 'Conduit' }, { type: 'subclass', name: 'Life' }];
  assert.deepEqual(subclassesToFinish(items, ['Life', 'War']), ['War']);
  assert.equal(subclassesToFinish(items, ['life']), null, 'held, whatever the case');
  assert.equal(subclassesToFinish([{ type: 'subclass', name: 'Life' }], ['Life', 'War']), null, 'no class item yet: the class comes first');
  assert.equal(subclassesToFinish(items, []), null);
  assert.equal(subclassPickChanged(null, undefined), false);
  assert.equal(subclassPickChanged(['War'], ['War']), false);
  assert.equal(subclassPickChanged(['War'], null), true);
  assert.equal(subclassPickChanged(['War'], ['Fate']), true);
});

import { classItemLevel, classChangeToFinish, classChangeChanged } from '../scripts/_finish-hero.mjs';

const fury = (level) => ({ type: 'class', name: 'Fury', system: { level } });

test('the sheet class level is read from the mapped path, else levels, else level', () => {
  assert.equal(classItemLevel(fury(3), DS), 3);
  assert.equal(classItemLevel({ type: 'class', name: 'Wizard', system: { levels: 5 } }, []), 5);
  assert.equal(classItemLevel({ type: 'class', name: 'Wizard', system: {} }, []), null);
  assert.equal(classItemLevel(null, DS), null);
});

test('a class or level Chronicle changed on a built hero is noted, not applied', () => {
  const seen = { name: 'Fury', level: 2 };
  const raised = classChangeToFinish({ items: [fury(2)], fieldDefs: DS, pick: { name: 'Fury', level: 3 }, seen, current: null });
  assert.deepEqual(raised, { name: 'Fury', level: 3, fromName: 'Fury', fromLevel: 2 });
  const swapped = classChangeToFinish({ items: [fury(2)], fieldDefs: DS, pick: { name: 'Censor', level: 2 }, seen, current: null });
  assert.deepEqual(swapped, { name: 'Censor', level: 2, fromName: 'Fury', fromLevel: 2 });
});

test('nothing to note when the sheet already matches, or there is no class item or pick', () => {
  const seen = { name: 'Fury', level: 2 };
  assert.equal(classChangeToFinish({ items: [fury(2)], fieldDefs: DS, pick: { name: 'fury', level: 2 }, seen, current: null }), null, 'name case does not matter');
  assert.equal(classChangeToFinish({ items: [], fieldDefs: DS, pick: { name: 'Fury', level: 3 }, seen, current: null }), null, 'the class comes first: that is the Finish card');
  assert.equal(classChangeToFinish({ items: [fury(2)], fieldDefs: DS, pick: null, seen, current: null }), null);
});

test('a difference Chronicle did not cause is Foundry\'s own change and is left to the push', () => {
  const seen = { name: 'Fury', level: 2 };
  assert.equal(classChangeToFinish({ items: [fury(3)], fieldDefs: DS, pick: { name: 'Fury', level: 2 }, seen, current: null }), null, 'level-up in Foundry, Chronicle not yet updated');
  assert.equal(classChangeToFinish({ items: [fury(2)], fieldDefs: DS, pick: { name: 'Fury', level: 3 }, seen: null, current: null }), null, 'never recorded: do not guess');
});

test('a note stays until the sheet matches or Chronicle names something else', () => {
  const want = { name: 'Fury', level: 3, fromName: 'Fury', fromLevel: 2 };
  const seen = { name: 'Fury', level: 3 };
  assert.deepEqual(classChangeToFinish({ items: [fury(2)], fieldDefs: DS, pick: { name: 'Fury', level: 3 }, seen, current: want }), want, 'second pull, same ask');
  assert.equal(classChangeToFinish({ items: [fury(3)], fieldDefs: DS, pick: { name: 'Fury', level: 3 }, seen, current: want }), null, 'done in Foundry');
  const again = classChangeToFinish({ items: [fury(2)], fieldDefs: DS, pick: { name: 'Fury', level: 4 }, seen, current: want });
  assert.equal(again.level, 4, 'Chronicle moved on');
  assert.equal(classChangeToFinish({ items: [fury(4)], fieldDefs: DS, pick: { name: 'Fury', level: 3 }, seen, current: want }), null, 'Foundry went its own way');
});

test('the note flag is written only when it changes', () => {
  const a = { name: 'Fury', level: 3, fromName: 'Fury', fromLevel: 2 };
  assert.equal(classChangeChanged(null, undefined), false);
  assert.equal(classChangeChanged(null, a), true);
  assert.equal(classChangeChanged(a, { ...a }), false);
  assert.equal(classChangeChanged(a, { ...a, level: 4 }), true);
  assert.equal(classChangeChanged(a, null), true);
});

test('a second Foundry level-up before the echo, and a multiclass sheet, offer nothing', () => {
  const seen = { name: 'Fury', level: 2 };
  assert.equal(classChangeToFinish({ items: [fury(4)], fieldDefs: DS, pick: { name: 'Fury', level: 3 }, seen, current: null }), null);
  assert.equal(classChangeToFinish({ items: [fury(2), { type: 'class', name: 'Rogue', system: { level: 1 } }], fieldDefs: DS, pick: { name: 'Fury', level: 3 }, seen, current: null }), null);
});

const JOINED = [{ key: 'subclass', type: 'string', foundry_collection: 'items', foundry_item_type: ['subclass'], foundry_item_single: true, foundry_item_join: true }];
const halfBuilt = [{ type: 'class', name: 'Conduit' }, { type: 'subclass', name: 'Life' }];

test('a push from a sheet holding one of two picked domains keeps the other', () => {
  const out = keepPendingSubclasses({ fields: { subclass: 'Life', stamina_current: 9 }, fieldDefs: JOINED, items: halfBuilt, pending: ['War'], chronicle: ['Life', 'War'] });
  assert.deepEqual(out, { subclass: 'Life, War', stamina_current: 9 });
});

test('only a name Chronicle\'s page holds goes back; the rest of the flag is a player\'s to write', () => {
  const fields = { subclass: 'Life' };
  const p = { fields, fieldDefs: JOINED, items: halfBuilt };
  assert.deepEqual(keepPendingSubclasses({ ...p, pending: ['War', 'Forged'], chronicle: ['Life', 'War'] }), { subclass: 'Life, War' });
  assert.equal(keepPendingSubclasses({ ...p, pending: ['Forged'], chronicle: ['Life', 'War'] }), fields);
  assert.equal(keepPendingSubclasses({ ...p, pending: ['War'], chronicle: null }), fields, 'no page read: nothing kept');
  assert.equal(keepPendingSubclasses({ ...p, pending: ['War'], chronicle: ['Life'] }), fields, 'Chronicle dropped it since');
  assert.deepEqual(keepPendingSubclasses({ ...p, pending: ['war'], chronicle: ['Life', 'War'] }), { subclass: 'Life, war' }, 'case is ignored');
});

test('a written subclass flag yields only plain names, and never throws', () => {
  assert.deepEqual(readSubclassPickFlag(['War', '  Sun ', '', '   ', 7, null, {}, ['x'], 'A, B']), ['War', 'Sun']);
  assert.equal(readSubclassPickFlag('War'), null);
  assert.equal(readSubclassPickFlag({ 0: 'War', length: 1 }), null);
  assert.equal(readSubclassPickFlag([7, {}]), null);
  assert.equal(readSubclassPickFlag(null), null);
  const p = { fields: { subclass: 'Life' }, fieldDefs: JOINED, items: halfBuilt, chronicle: ['Life', 'War', 'A', 'B'] };
  assert.deepEqual(keepPendingSubclasses({ ...p, pending: [{ toLowerCase: 1 }, 7, 'A, B', 'War'] }), { subclass: 'Life, War' });
  assert.equal(keepPendingSubclasses({ ...p, pending: 'War' }), p.fields);
  assert.deepEqual(pendingSubclassesToKeep({ ...p, pending: ['War', 'Life'] }), ['War']);
  assert.equal(pendingSubclassesToKeep({ ...p, pending: ['Life'] }), null);
});

test('a domain the sheet now holds, or a deleted one, is not added back', () => {
  const both = [...halfBuilt, { type: 'subclass', name: 'War' }];
  const fields = { subclass: 'Life, War' };
  assert.equal(keepPendingSubclasses({ fields, fieldDefs: JOINED, items: both, pending: ['War'], chronicle: ['Life', 'War'] }), fields, 'flag not yet cleared');
  const narrowed = { subclass: 'Life' };
  assert.equal(keepPendingSubclasses({ fields: narrowed, fieldDefs: JOINED, items: halfBuilt, pending: ['War'], chronicle: ['Life', 'War'], deleted: true }), narrowed);
});

test('nothing to keep: no flag, no subclass in the push, no class or no subclass field', () => {
  const fields = { subclass: 'Life' };
  assert.equal(keepPendingSubclasses({ fields, fieldDefs: JOINED, items: halfBuilt, pending: null }), fields);
  assert.deepEqual(keepPendingSubclasses({ fields: { stamina_current: 3 }, fieldDefs: JOINED, items: halfBuilt, pending: ['War'] }), { stamina_current: 3 });
  assert.equal(keepPendingSubclasses({ fields, fieldDefs: JOINED, items: [{ type: 'subclass', name: 'Life' }], pending: ['War'] }), fields);
  assert.equal(keepPendingSubclasses({ fields, fieldDefs: [], items: halfBuilt, pending: ['War'] }), fields);
  assert.equal(keepPendingSubclasses({ fields: null, fieldDefs: JOINED, items: halfBuilt, pending: ['War'] }), null);
});

import { withoutPendingClassChange } from '../scripts/_finish-hero.mjs';

test('while Chronicle\'s class or level change waits, the sheet\'s old class and level are not sent back', () => {
  const change = { name: 'Fury', level: 3, fromName: 'Fury', fromLevel: 2 };
  const fields = { class: 'Fury', level: 2, stamina: 30 };
  const items = [fury(2)];
  assert.deepEqual(withoutPendingClassChange({ fields, fieldDefs: DS, change, items }), { stamina: 30 });
  assert.deepEqual(withoutPendingClassChange({ fields, fieldDefs: DS, change: null, items }), fields, 'nothing waits: sent as usual');
  assert.equal(withoutPendingClassChange({ fields: null, fieldDefs: DS, change, items }), null);
  const renamed = [{ ...DS[0], key: 'hero_class' }];
  assert.deepEqual(withoutPendingClassChange({ fields: { hero_class: 'Fury', level: 2, hp: 1 }, fieldDefs: renamed, change, items }), { hp: 1 }, 'the mapped class key');
  assert.deepEqual(fields, { class: 'Fury', level: 2, stamina: 30 }, 'the input is not changed');
});

test('a class change flag that is not a name and a whole level holds nothing back', () => {
  const fields = { class: 'Fury', level: 2, stamina: 30 };
  const items = [fury(2)];
  for (const change of [
    { name: 'Fury', level: '3', fromName: 'Fury', fromLevel: 2 },
    { name: { toString: () => 'Fury' }, level: 3, fromName: 'Fury', fromLevel: 2 },
    { name: 'Fury', level: 3.5, fromName: 'Fury', fromLevel: 2 },
    'Fury',
  ]) {
    assert.deepEqual(withoutPendingClassChange({ fields, fieldDefs: DS, change, items }), fields, JSON.stringify(change));
  }
});

test('a note the sheet has met or moved past never holds back a push', () => {
  const change = { name: 'Fury', level: 3, fromName: 'Fury', fromLevel: 2 };
  const fields = { class: 'Fury', level: 6 };
  assert.deepEqual(withoutPendingClassChange({ fields, fieldDefs: DS, change, items: [fury(3)] }), fields, 'the sheet met the ask');
  assert.deepEqual(withoutPendingClassChange({ fields, fieldDefs: DS, change, items: [fury(6)] }), fields, 'the sheet moved on its own');
  assert.deepEqual(withoutPendingClassChange({ fields, fieldDefs: DS, change, items: [] }), fields, 'no class item');
});

test('a class flag is read as a name and a whole-number level only', () => {
  assert.deepEqual(readClassPickFlag({ name: 'Fury', level: 3, extra: '<b>' }), { name: 'Fury', level: 3 });
  for (const bad of [null, 'Fury', { name: 'Fury' }, { name: '', level: 2 }, { name: 4, level: 2 },
    { name: 'Fury', level: '2' }, { name: 'Fury', level: '1<img src=x onerror=alert(1)>' }, { name: 'Fury', level: 2.5 },
    { name: 'Fury', level: 0 }, { name: 'Fury', level: 101 }]) {
    assert.equal(readClassPickFlag(bad), null, JSON.stringify(bad));
    assert.equal(readClassChangeFlag(bad), null, JSON.stringify(bad));
  }
  assert.deepEqual(readClassChangeFlag({ name: 'Wizard', level: 4, fromName: 'Fury', fromLevel: 3 }),
    { name: 'Wizard', level: 4, fromName: 'Fury', fromLevel: 3 });
  assert.deepEqual(readClassChangeFlag({ name: 'Wizard', level: 4, fromName: { x: 1 }, fromLevel: '<i>' }),
    { name: 'Wizard', level: 4, fromName: '', fromLevel: null }, 'a bad from part is dropped, not carried');
});

test('the sheet line offers "Finish in Foundry" to every owner, the GM included', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../scripts/finish-hero.mjs', import.meta.url), 'utf8');
  const line = src.slice(src.indexOf('function onRenderSheet'), src.indexOf('function subclassLine'));
  assert.ok(line.includes("t('Finish')"), 'the line has the button');
  assert.ok(!/isGM/.test(line), 'the button is not held back from the GM');
});

test('drawing the line takes away only its own old line, never the level-up hold bar beside it', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../scripts/finish-hero.mjs', import.meta.url), 'utf8');
  assert.match(src, /querySelector\(`\.\$\{LINE_CLASS\}:not\(\.chronicle-hold-bar\)`\)\?\.remove\(\)/);
  const hold = readFileSync(new URL('../scripts/level-up-hold.mjs', import.meta.url), 'utf8');
  assert.match(hold, /className = `\$\{LINE\} chronicle-finish-hero`/, 'the hold bar still borrows the class this guards against');
});
