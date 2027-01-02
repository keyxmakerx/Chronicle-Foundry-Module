#!/usr/bin/env node
/**
 * A hero whose Foundry sheet has no class yet never replaces what its
 * Chronicle page holds with the blanks that come of that, while real zeros
 * and things cleared on purpose still go through. Adding the class sends the
 * real numbers.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { settings } from './_journal-test-env.mjs';

const { ActorSync } = await import('../scripts/actor-sync.mjs');
const { createGenericAdapter } = await import('../scripts/adapters/generic-adapter.mjs');

const num = (key, path, extra = {}) => ({ key, type: 'number', foundry_path: path, ...extra });
const list = (key, type, extra = {}) => ({ key, type: 'string', foundry_collection: 'items', foundry_item_type: [type], ...extra });
/** Draw Steel's mapping, trimmed. */
const DRAW_STEEL = [
  list('class', 'class', { foundry_item_single: true }),
  list('level', 'class', { type: 'number', foundry_item_single: true, foundry_item_fields: { level: 'system.level' } }),
  num('stamina_max', 'system.stamina.max'),
  num('stamina_current', 'system.stamina.value'),
  num('winded', 'system.stamina.winded'),
  num('recoveries', 'system.recoveries.value'),
  num('recoveries_max', 'system.recoveries.max'),
  num('speed', 'system.movement.value', { foundry_writable: false }),
  num('stability', 'system.combat.stability', { foundry_writable: false }),
  num('age', 'system.biography.age'),
  { key: 'skills_json', type: 'string', foundry_path: 'system.skills.value', foundry_format: 'set' },
  { key: 'conditions_json', type: 'string', foundry_path: 'statuses', foundry_writable: false },
  list('treasures_json', 'treasure', { foundry_item_fields: { name: 'name' } }),
  list('ancestry_choices_json', 'ancestryTrait', { foundry_item_fields: { name: 'name', points: 'system.points' }, foundry_format: 'names', foundry_writable: true }),
];
const merge = (a, b) => { for (const [k, v] of Object.entries(b)) { if (v && typeof v === 'object' && !Array.isArray(v)) merge(a[k] ??= {}, v); else a[k] = v; } };
const nested = (path, value) => path.split('.').reduceRight((v, k) => ({ [k]: v }), value);

/** A Draw Steel hero: maximums come from the class and kit and are never stored. */
function hero({ items = [], stamina = 21, recoveries = 8, flags = {}, showsUnsaved = false } = {}) {
  const unsaved = showsUnsaved ? { max: 0 } : {};
  const actor = {
    id: 'a1', documentName: 'Actor', name: 'Tarak', type: 'hero', folder: { id: 'f' }, ownership: {}, statuses: new Set(),
    flags: { entityId: 'ent-1', ...flags },
    _source: { system: {
      stamina: { value: stamina, ...unsaved }, recoveries: { value: recoveries, ...unsaved }, combat: { stability: 0 },
      movement: { value: 5 }, biography: { age: null }, skills: { value: [] },
    } },
    items: { contents: items },
    get system() {
      const cls = this.items.contents.find((i) => i.type === 'class');
      const kit = this.items.contents.find((i) => i.type === 'kit');
      const s = structuredClone(this._source.system);
      s.stamina.max = (kit ? 3 : 0) + (cls ? 21 + (cls.system.level - 1) * 9 : 0);
      s.stamina.winded = Math.floor(s.stamina.max / 2);
      s.recoveries.max = cls ? 8 : 0;
      if (showsUnsaved) s.schema = { getField: (p) => ({ persisted: !/\.max$/.test(p) }) };
      return s;
    },
    getFlag(_s, k) { return this.flags[k]; },
    async setFlag(_s, k, v) { this.flags[k] = v; },
    async update(d) {
      for (const [k, v] of Object.entries(d)) {
        const flag = k.match(/^flags\.chronicle-sync\.(-=)?(.+)$/);
        if (flag) { if (flag[1]) delete this.flags[flag[2]]; else this.flags[flag[2]] = v; } else merge(this._source, nested(k, v));
      }
    },
    async createEmbeddedDocuments() { throw new Error('the system refused it'); },
  };
  return actor;
}

async function sync(actor, fields = DRAW_STEEL) {
  settings.syncCharacters = true;
  const s = new ActorSync();
  s._adapter = await createGenericAdapter({ get: async () => ({ fields, foundry_actor_type: 'hero' }) }, 'drawsteel');
  s._characterTypeId = 1;
  s.sent = [];
  s._api = {
    get: async () => ({ id: 'ent-1', fields_data: {}, updated_at: 'V2' }),
    put: async (_path, body) => { if (body.fields_data) s.sent.push(body.fields_data); return {}; },
  };
  s._syncManager = { getVendorCheck: () => ({ reported: true }) };
  s._pushPictures = async () => false;
  game.actors = { get: () => actor, contents: [actor] };
  return s;
}
const full = async (actor, fields) => { const s = await sync(actor, fields); await s.repushActor('a1'); return s.sent[0]; };
const edit = async (s, actor, change) => { s._pendingChanges.set('a1', change); await s._pushActorUpdate(actor, 'ent-1'); return s.sent.at(-1); };

test('a full send from a hero with no class leaves out the numbers the class would give and the blanks', async () => {
  for (const showsUnsaved of [false, true]) {
    const sent = await full(hero({ showsUnsaved }));
    for (const key of ['stamina_max', 'winded', 'recoveries_max', 'stability', 'age', 'skills_json', 'treasures_json', 'class', 'level']) {
      assert.ok(!(key in sent), `${key} is not sent (${JSON.stringify(sent[key])})`);
    }
    assert.deepEqual([sent.stamina_current, sent.recoveries, sent.speed, sent.conditions_json], [21, 8, 5, '[]'], 'the rest goes');
  }
});

test('a kit alone does not pass its share off as the whole maximum', async () => {
  const sent = await full(hero({ items: [{ type: 'kit', name: 'Mountain' }] }));
  assert.ok(!('stamina_max' in sent) && !('winded' in sent));
});

test('a hero really at 0 Stamina with no Recoveries left sends both zeros, full send or edit', async () => {
  const a = hero({ stamina: 0, recoveries: 0 });
  const sent = await full(a);
  assert.deepEqual([sent.stamina_current, sent.recoveries], [0, 0]);
  const one = await edit(await sync(a), a, { system: { stamina: { value: 0 } } });
  assert.deepEqual(one, { stamina_current: 0, }, 'and an edit carries nothing else, the empty treasure list included');
});

test('what the user clears on a hero with no class is sent', async () => {
  const a = hero();
  const s = await sync(a);
  assert.deepEqual(await edit(s, a, { system: { biography: { age: null } } }), { age: null });
  assert.ok(!('skills_json' in (await full(hero()))));
  assert.deepEqual(await edit(s, a, { system: { skills: { value: [] } } }), { skills_json: '[]' });
  s._handleItemChange({ type: 'treasure', parent: a }, 'deleted', {}, 'gm');
  assert.equal((await edit(s, a, { system: { stamina: { value: 20 } } })).treasures_json, '[]', 'the last treasure was taken off');
  assert.ok(!('treasures_json' in await edit(s, a, { system: { stamina: { value: 19 } } })), 'said once');
});

test('adding the class sends the real maximums by itself, once', async () => {
  const a = hero();
  const s = await sync(a);
  a.items.contents.push({ type: 'class', name: 'Null', system: { level: 1 } });
  const sent = await edit(s, a, { chronicleItems: { class: 'changed' } });
  assert.deepEqual([sent.class, sent.level, sent.stamina_max, sent.winded, sent.recoveries_max], ['Null', 1, 21, 10, 8]);
  const next = await edit(s, a, { system: { stamina: { value: 15 } } });
  assert.ok(!('stamina_max' in next) && !('recoveries_max' in next));
  a.items.contents[0].system.level = 2;
  assert.equal((await edit(s, a, { chronicleItems: { class: 'changed' } })).stamina_max, 30, 'and so does a level-up');
});

test('with a class, a full send says everything, zeros and empty lists included', async () => {
  const sent = await full(hero({ items: [{ type: 'class', name: 'Null', system: { level: 1 } }] }));
  assert.deepEqual([sent.stamina_max, sent.recoveries_max, sent.winded, sent.stability, sent.treasures_json, sent.skills_json], [21, 8, 10, 0, '[]', '[]']);
});

test('a 5e hero with no class sends no level 0 and no worked-out maximum of 0', async () => {
  const a = hero();
  a._source.system = { details: {}, attributes: { hp: { value: 0, max: null } } };
  Object.defineProperty(a, 'system', { get: () => ({ details: { level: 0 }, attributes: { hp: { value: 0, max: 0 } } }) });
  const sent = await full(a, [num('level', 'system.details.level', { foundry_writable: false }),
    num('hp_max', 'system.attributes.hp.max'), num('hp_current', 'system.attributes.hp.value')]);
  assert.deepEqual(sent, { hp_current: 0 });
});

test('bought traits the sheet could not take are not cleared on the page', async () => {
  const a = hero({ items: [{ type: 'class', name: 'Null', system: { level: 1 } }], flags: { listApplied: { ancestry_choices_json: [] } } });
  const s = await sync(a);
  Object.assign(game, { user: { ...game.user, id: 'gm', isGM: true }, journal: [], items: [], packs: [] });
  await s._applyListItems(a, { id: 'ent-1', fields_data: { ancestry_choices_json: '["Old Shell","Shell Guard"]' } });
  await s.repushActor('a1');
  assert.ok(!('ancestry_choices_json' in s.sent[0]), JSON.stringify(s.sent[0].ancestry_choices_json));
});

test('a list that recovers is sent again while another still fails', async () => {
  const fields = [...DRAW_STEEL, list('perks_json', 'perk', { foundry_item_fields: { name: 'name' }, foundry_writable: true })];
  const a = hero({ items: [{ type: 'class', name: 'Null', system: { level: 1 } }], flags: { listApplied: { ancestry_choices_json: [], perks_json: [] } } });
  const update = a.update;
  // Foundry merges an object flag into the stored one.
  a.update = async function (d) {
    return update.call(this, Object.fromEntries(Object.entries(d).map(([k, v]) => {
      const had = this.flags[k.replace('flags.chronicle-sync.', '')];
      return [k, v && typeof v === 'object' && !Array.isArray(v) && had ? { ...had, ...v } : v];
    })));
  };
  const s = await sync(a, fields);
  Object.assign(game, { user: { ...game.user, id: 'gm', isGM: true }, journal: [], items: [], packs: [] });
  await s._applyListItems(a, { id: 'ent-1', fields_data: { ancestry_choices_json: '["Old Shell"]', perks_json: '["Handy"]' } });
  a.items.contents.push({ type: 'perk', name: 'Handy', system: {} });
  await s._applyListItems(a, { id: 'ent-1', fields_data: { ancestry_choices_json: '["Old Shell"]', perks_json: '["Handy"]' } });
  await s.repushActor('a1');
  assert.ok('perks_json' in s.sent[0] && !('ancestry_choices_json' in s.sent[0]));
});

test('a hero matched to another page does not clear the traits that page has', async () => {
  const a = hero({ flags: { entityId: 'old', listApplied: { ancestry_choices_json: [] } } });
  const s = await sync(a);
  s._handleItemChange({ type: 'treasure', parent: a }, 'deleted', {}, 'gm');
  await s.matchActorToEntity('a1', 'ent-1');
  for (const key of ['ancestry_choices_json', 'treasures_json', 'skills_json']) assert.ok(!(key in s.sent[0]), key);
});
