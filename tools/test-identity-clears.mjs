#!/usr/bin/env node
/**
 * A pick cleared in Chronicle whose item stays on the actor: the clear is
 * noted, and the field stays out of pushes until the item changes in
 * Foundry, so the cleared pick never comes back. No Foundry needed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import './_journal-test-env.mjs';
import { planIdentityClears, heldClearedKeys, withoutClearedPicks, releaseSentClears, withheldKeys } from '../scripts/_identity-clears.mjs';
import { createGenericAdapter } from '../scripts/adapters/generic-adapter.mjs';

const { ActorSync } = await import('../scripts/actor-sync.mjs');

const single = (key, type, extra = {}) => ({ key, type: 'string', foundry_collection: 'items', foundry_item_type: [type], foundry_item_single: true, ...extra });
const DEFS = [
  single('class', 'class'),
  single('ancestry', 'ancestry'),
  single('career', 'career'),
  single('kit', 'kit', { foundry_item_join: true }),
  { key: 'hp', type: 'number', foundry_path: 'system.hp' },
];
const soldier = { id: 'c1', name: 'Soldier', type: 'career' };
const artisan = { id: 'c2', name: 'Artisan', type: 'career' };
const NOTE = { pick: 'Soldier', items: [{ id: 'c1', name: 'Soldier' }] };
const RELEASED = { pick: 'Soldier', items: [] };
const base = { fieldDefs: DEFS, applied: { career: 'Soldier' }, items: [soldier], cleared: null };

test('an empty pick for a field whose item Chronicle had named and the actor still holds is noted, with the pick it cleared', () => {
  assert.deepEqual(planIdentityClears({ ...base, fieldsData: { career: '' } }), { set: { career: NOTE }, remove: [] });
  assert.deepEqual(planIdentityClears({ ...base, fieldsData: { career: null } }).set, { career: NOTE });
});

test('a missing key is a clear: a Chronicle patch with null deletes the key, and the GM\'s copy holds every key', () => {
  assert.deepEqual(planIdentityClears({ ...base, fieldsData: { hp: 3 } }), { set: { career: NOTE }, remove: [] });
  assert.deepEqual(planIdentityClears({ ...base, fieldsData: {} }).set, { career: NOTE });
});

test('a missing key says nothing when the copy has no field map, or the field is one Chronicle could withhold', () => {
  for (const fieldsData of [null, undefined, 'x']) {
    assert.deepEqual(planIdentityClears({ ...base, fieldsData }), { set: {}, remove: [] }, String(fieldsData));
  }
  assert.deepEqual(planIdentityClears({ ...base, fieldsData: {}, withheld: new Set(['career']) }), { set: {}, remove: [] });
  // Withheld or not, an explicit empty value is Chronicle's own word.
  assert.deepEqual(planIdentityClears({ ...base, fieldsData: { career: '' }, withheld: new Set(['career']) }).set, { career: NOTE });
});

test('the keys Chronicle could withhold: GM-only and owner-only fields, on the system or added to the page, and fields the page hides', () => {
  const defs = [...DEFS, single('culture', 'culture', { owner_only: true })];
  const entity = { field_overrides: {
    added: [{ key: 'secret', gm_only: true }, { key: 'mine', owner_only: true }, { key: 'plain' }],
    hidden: ['career'],
  } };
  assert.deepEqual([...withheldKeys(defs, entity)].sort(), ['career', 'culture', 'mine', 'secret']);
  assert.deepEqual([...withheldKeys(DEFS, {})], []);
  assert.deepEqual([...withheldKeys(null, null)], []);
});

test('a pick Chronicle never named is not a clear (a field mapped later, a hero never pulled)', () => {
  for (const applied of [null, {}, { career: '' }]) {
    for (const fieldsData of [{ career: '' }, {}]) {
      assert.deepEqual(planIdentityClears({ ...base, fieldsData, applied }), { set: {}, remove: [] });
    }
  }
});

test('a clear with no item left is still noted, released, so a later item is a new pick', () => {
  assert.deepEqual(planIdentityClears({ ...base, fieldsData: { career: '' }, items: [] }).set, { career: RELEASED });
});

test('a pick Chronicle names again drops the note', () => {
  for (const cleared of [{ career: NOTE }, { career: RELEASED }]) {
    assert.deepEqual(planIdentityClears({ ...base, fieldsData: { career: 'Soldier' }, cleared }), { set: {}, remove: ['career'] });
  }
});

test('an unchanged note is not rewritten', () => {
  assert.deepEqual(planIdentityClears({ ...base, fieldsData: { career: '' }, cleared: { career: NOTE } }), { set: {}, remove: [] });
  assert.deepEqual(planIdentityClears({ ...base, fieldsData: {}, cleared: { career: NOTE } }), { set: {}, remove: [] });
});

test('the hold never moves to a new item: once the items moved off it, the next empty pick releases it, and later ones leave it released', () => {
  // The GM swapped in Artisan and that push failed: Chronicle still has "".
  const swapped = { ...base, items: [artisan] };
  assert.deepEqual(planIdentityClears({ ...swapped, fieldsData: { career: '' }, cleared: { career: NOTE } }), { set: { career: RELEASED }, remove: [] });
  assert.deepEqual(planIdentityClears({ ...swapped, fieldsData: { career: '' }, cleared: { career: RELEASED } }), { set: {}, remove: [] });
  assert.deepEqual(planIdentityClears({ ...swapped, fieldsData: {}, cleared: { career: RELEASED } }), { set: {}, remove: [] });
  assert.deepEqual([...heldClearedKeys({ fieldDefs: DEFS, items: [artisan], cleared: { career: RELEASED } })], []);
});

test('a later clear of a different pick is a new clear', () => {
  const plan = planIdentityClears({ ...base, applied: { career: 'Artisan' }, items: [artisan], fieldsData: { career: '' }, cleared: { career: RELEASED } });
  assert.deepEqual(plan.set, { career: { pick: 'Artisan', items: [{ id: 'c2', name: 'Artisan' }] } });
});

test('a field whose item type has a Foundry change waiting to push is noted only while its items still name the cleared pick', () => {
  const busyTypes = new Set(['career']);
  // An edit to the item's own text is waiting: its items still say Soldier.
  assert.deepEqual(planIdentityClears({ ...base, fieldsData: { career: '' }, busyTypes }).set, { career: NOTE });
  assert.deepEqual(planIdentityClears({ ...base, fieldsData: { career: '' }, busyTypes, items: [{ ...soldier, name: 'soldier ' }] }).set,
    { career: { pick: 'Soldier', items: [{ id: 'c1', name: 'soldier ' }] } }, 'names compare loosely');
  // A swap or a removal is waiting: that is a new pick, left for the push.
  // The clear is still noted, released, so if that push fails a later empty
  // copy does not hold the new item.
  assert.deepEqual(planIdentityClears({ ...base, fieldsData: { career: '' }, busyTypes, items: [artisan] }), { set: { career: RELEASED }, remove: [] });
  assert.deepEqual(planIdentityClears({ ...base, fieldsData: { career: '' }, busyTypes, items: [] }), { set: { career: RELEASED }, remove: [] });
  assert.deepEqual(planIdentityClears({ ...base, fieldsData: { career: '' }, items: [artisan], cleared: { career: RELEASED } }), { set: {}, remove: [] },
    'the swap\'s push failed: the next empty copy holds nothing');
  // A noted field is left alone while busy: the incoming copy predates the change.
  assert.deepEqual(planIdentityClears({ ...base, fieldsData: { career: '' }, busyTypes, items: [artisan], cleared: { career: NOTE } }), { set: {}, remove: [] });
  // A joined field compares every name.
  const kits = [{ id: 'k1', name: 'Panther', type: 'kit' }, { id: 'k2', name: 'Mountain', type: 'kit' }];
  const kitBusy = { fieldDefs: DEFS, applied: { kit: 'Mountain, Panther' }, items: kits, cleared: null, busyTypes: new Set(['kit']) };
  assert.ok(planIdentityClears({ ...kitBusy, fieldsData: { kit: '' } }).set.kit);
  assert.deepEqual(planIdentityClears({ ...kitBusy, fieldsData: { kit: '' }, items: kits.slice(0, 1) }).set, { kit: { pick: 'Mountain, Panther', items: [] } });
});

test('class stays Foundry-led and is never noted', () => {
  const plan = planIdentityClears({
    fieldDefs: DEFS, fieldsData: { class: '' }, applied: { class: 'Censor' }, items: [{ id: 'k', name: 'Censor', type: 'class' }], cleared: null,
  });
  assert.deepEqual(plan, { set: {}, remove: [] });
});

test('a joined field notes every item of its type', () => {
  const kits = [{ id: 'k1', name: 'Mountain', type: 'kit' }, { id: 'k2', name: 'Panther', type: 'kit' }];
  const plan = planIdentityClears({ fieldDefs: DEFS, fieldsData: { kit: ' ' }, applied: { kit: 'Mountain, Panther' }, items: kits, cleared: null });
  assert.deepEqual(plan.set, { kit: { pick: 'Mountain, Panther', items: [{ id: 'k1', name: 'Mountain' }, { id: 'k2', name: 'Panther' }] } });
});

test('the noted item, unchanged, holds its field; edited elsewhere it still holds', () => {
  assert.deepEqual([...heldClearedKeys({ fieldDefs: DEFS, items: [{ ...soldier, system: { notes: 'x' } }], cleared: { career: NOTE } })], ['career']);
});

test('a swap, a rename, a second item or a removal releases the field', () => {
  const held = (items) => [...heldClearedKeys({ fieldDefs: DEFS, items, cleared: { career: NOTE } })];
  assert.deepEqual(held([artisan]), [], 'swapped');
  assert.deepEqual(held([{ id: 'c1', name: 'Veteran', type: 'career' }]), [], 'renamed');
  assert.deepEqual(held([soldier, artisan]), [], 'another added');
  assert.deepEqual(held([]), [], 'removed');
});

test('a push leaves out only the held field, and passes nothing else through changed', () => {
  const fields = { career: 'Soldier', ancestry: 'Dwarf', hp: 7 };
  assert.deepEqual(withoutClearedPicks({ fields, fieldDefs: DEFS, items: [soldier], cleared: { career: NOTE } }), { ancestry: 'Dwarf', hp: 7 });
  assert.equal(withoutClearedPicks({ fields: null, fieldDefs: DEFS, items: [soldier], cleared: { career: NOTE } }), null);
  assert.equal(withoutClearedPicks({ fields, fieldDefs: DEFS, items: [soldier], cleared: null }), fields);
});

test('a push that sent a held field releases its note but keeps the cleared pick, unless Chronicle held the key back', () => {
  const cleared = { career: NOTE, ancestry: { pick: 'Dwarf', items: [{ id: 'a1', name: 'Dwarf' }] } };
  assert.deepEqual(releaseSentClears({ cleared, fields: { career: 'Artisan', hp: 2 } }), { career: RELEASED });
  assert.deepEqual(releaseSentClears({ cleared, fields: { career: 'Artisan' }, heldBack: ['career'] }), {});
  assert.deepEqual(releaseSentClears({ cleared: { career: RELEASED }, fields: { career: 'Artisan' } }), {}, 'already released');
  assert.deepEqual(releaseSentClears({ cleared: null, fields: { career: 'x' } }), {});
  assert.deepEqual(releaseSentClears({ cleared, fields: null }), {});
});

// ---- The wiring in ActorSync, against a stand-in actor ----

const HERO_DEFS = { fields: [
  { key: 'hp', foundry_path: 'system.attributes.hp.value', type: 'number' },
  { key: 'complication', type: 'string', foundry_collection: 'items', foundry_item_type: ['complication'], foundry_item_single: true },
] };

/** Foundry's flag update, as far as these writes go: dotted paths, `-=` and ForcedDeletion removals. */
function applyUpdate(flags, data) {
  for (const [k, v] of Object.entries(data || {})) {
    if (!k.startsWith('flags.chronicle-sync.')) continue;
    const parts = k.slice('flags.chronicle-sync.'.length).split('.');
    let last = parts.pop();
    let at = flags;
    for (const p of parts) at = (at[p] ??= {});
    const removal = last.startsWith('-=') || v?.constructor?.name === 'ForcedDeletion';
    if (last.startsWith('-=')) last = last.slice(2);
    if (removal) delete at[last]; else at[last] = structuredClone(v);
  }
}

async function wired(items, flags) {
  const sync = new ActorSync();
  sync._adapter = await createGenericAdapter({ get: async () => HERO_DEFS }, 'drawsteel');
  const puts = [];
  let fail = false;
  sync._api = {
    get: async () => ({ id: 'ent-1', updated_at: 'V1', fields_data: {} }),
    put: async (p, body) => {
      if (fail) throw Object.assign(new Error('offline'), { status: 503 });
      puts.push(body.fields_data);
      return p.endsWith('/fields') ? { status: 'ok' } : { updated_at: 'V2' };
    },
    post: async () => ({}),
  };
  const f = { entityId: 'ent-1', chronicleUpdatedAt: 'V1', ...flags };
  const actor = {
    id: 'a1', name: 'Hero', type: 'character', documentName: 'Actor', items: { contents: items }, flags: f, folder: { id: 'x' },
    system: { attributes: { hp: { value: 12 } } },
    getFlag: (_s, k) => f[k],
    setFlag: async (_s, k, v) => { f[k] = v; },
    unsetFlag: async (_s, k) => { delete f[k]; },
    update: async (d) => { applyUpdate(f, d); },
  };
  const itemPush = async (fn) => {
    fn();
    sync._actorPushDebouncer.flush('a1');
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
  };
  return { sync, actor, flags: f, puts, itemPush, setFail: (v) => { fail = v; } };
}

const amnesia = (actor) => ({ id: 'i1', name: 'Amnesia', type: 'complication', parent: actor });

test('wiring: an edit to the held item pushes without the cleared pick; a swap pushes it and releases the note', async () => {
  const items = [];
  const { sync, actor, flags, puts, itemPush } = await wired(items, {
    identityCleared: { complication: { pick: 'Amnesia', items: [{ id: 'i1', name: 'Amnesia' }] } },
  });
  const comp = amnesia(actor);
  items.push(comp);
  await itemPush(() => sync._onUpdateItem(comp, { system: { description: 'x' } }, {}, 'gm'));
  assert.ok(!puts.some((f) => f && 'complication' in f), 'the cleared pick stayed out');

  const ring = { id: 'i2', name: 'Cursed Ring', type: 'complication', parent: actor };
  await itemPush(() => { items.splice(0, 1, ring); sync._onCreateItem(ring, {}, 'gm'); });
  assert.equal(puts.at(-1)?.complication, 'Cursed Ring');
  assert.deepEqual(flags.identityCleared.complication, { pick: 'Amnesia', items: [] }, 'released, the cleared pick kept');
});

test('wiring: a re-push leaves out the held pick and keeps the note', async () => {
  const items = [];
  const { sync, actor, flags, puts } = await wired(items, {
    identityCleared: { complication: { pick: 'Amnesia', items: [{ id: 'i1', name: 'Amnesia' }] } },
  });
  items.push(amnesia(actor));
  globalThis.game.actors = { get: (id) => (id === 'a1' ? actor : null), find: () => null, contents: [actor] };
  assert.equal(await sync.repushActor('a1'), true);
  assert.ok(puts.length && !('complication' in puts.at(-1)));
  assert.deepEqual(flags.identityCleared.complication.items, [{ id: 'i1', name: 'Amnesia' }]);
});

test('wiring: a swap whose push failed is not held by the next empty pull, and the next push sends it', async () => {
  const items = [];
  const { sync, actor, flags, puts, itemPush, setFail } = await wired(items, {
    identityApplied: { complication: 'Amnesia' },
    identityCleared: { complication: { pick: 'Amnesia', items: [{ id: 'i1', name: 'Amnesia' }] } },
  });
  const ring = { id: 'i2', name: 'Cursed Ring', type: 'complication', parent: actor };
  items.push(ring);
  setFail(true);
  await itemPush(() => sync._onCreateItem(ring, {}, 'gm'));
  setFail(false);
  assert.ok(!puts.some((f) => f && 'complication' in f), 'nothing reached Chronicle');
  sync._pendingChanges.delete('a1');
  sync._pushingChanges.delete('a1');

  // Chronicle still says "" (or holds no key at all).
  await sync._noteIdentityClears(actor, { fields_data: {} }, items, flags.identityApplied);
  assert.deepEqual(flags.identityCleared.complication, { pick: 'Amnesia', items: [] });
  await sync._noteIdentityClears(actor, { fields_data: { complication: '' } }, items, flags.identityApplied);
  assert.deepEqual(flags.identityCleared.complication, { pick: 'Amnesia', items: [] }, 'not moved onto the new item');

  globalThis.game.actors = { get: (id) => (id === 'a1' ? actor : null), find: () => null, contents: [actor] };
  await sync.repushActor('a1');
  assert.equal(puts.at(-1).complication, 'Cursed Ring');
});
