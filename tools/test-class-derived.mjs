#!/usr/bin/env node
/**
 * A number the sheet works out from a hero's class (5e maximum HP) is never
 * overridden by sync, follows a level-up to Chronicle, and a hero made in
 * Chronicle shows Chronicle's number only until a class arrives.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { settings } from './_journal-test-env.mjs';
import { STAND_IN_FLAG } from '../scripts/_class-derived.mjs';

const { ActorSync } = await import('../scripts/actor-sync.mjs');
const { createGenericAdapter } = await import('../scripts/adapters/generic-adapter.mjs');

const PATH = 'system.attributes.hp.max';
const FIELDS = { fields: [
  { key: 'level', foundry_path: 'system.details.level', foundry_writable: false, type: 'number' },
  { key: 'hp_max', foundry_path: PATH, type: 'number' },
  { key: 'hp_current', foundry_path: 'system.attributes.hp.value', type: 'number' },
] };
const nested = (path, value) => path.split('.').reduceRight((v, k) => ({ [k]: v }), value);
const merge = (a, b) => { for (const [k, v] of Object.entries(b)) { if (v && typeof v === 'object' && !Array.isArray(v)) merge(a[k] ??= {}, v); else a[k] = v; } };

/** An actor whose maximum is ten a level unless one is stored, as dnd5e prepares it. */
function hero({ level = 0, stored = null, flags = {} } = {}) {
  const actor = {
    id: 'a1', documentName: 'Actor', name: 'Hero', type: 'character', folder: { id: 'f' }, ownership: {}, written: [],
    flags: { entityId: 'ent-1', ...flags },
    _source: { system: { details: {}, attributes: { hp: { max: stored, value: 5 } } } },
    items: { contents: level ? [{ type: 'class', system: { levels: level } }] : [] },
    get system() {
      const levels = this.items.contents.reduce((n, i) => n + i.system.levels, 0);
      const hp = this._source.system.attributes.hp;
      return { details: { level: levels }, attributes: { hp: { value: hp.value, max: hp.max ?? levels * 10 } } };
    },
    getFlag(_s, k) { return this.flags[k]; },
    async setFlag(_s, k, v) { this.flags[k] = v; },
    async update(d) {
      this.written.push(d);
      for (const [k, v] of Object.entries(d)) {
        const flag = k.match(/^flags\.chronicle-sync\.(-=)?(.+)$/);
        if (flag) { if (flag[1]) delete this.flags[flag[2]]; else this.flags[flag[2]] = v; } else merge(this._source, nested(k, v));
      }
    },
  };
  return actor;
}

async function sync() {
  settings.syncCharacters = true;
  const s = new ActorSync();
  s._adapter = await createGenericAdapter({ get: async () => FIELDS }, 'dnd5e');
  s._characterTypeId = 1;
  s.sent = [];
  s._api = {
    get: async () => ({ id: 'ent-1', fields_data: {}, updated_at: 'V2' }),
    put: async (path, body) => { s.sent.push(body.fields_data); return {}; },
  };
  s._syncManager = { getVendorCheck: () => ({ reported: true }) };
  return s;
}
const page = (fields) => ({ id: 'ent-1', name: 'Hero', is_private: false, fields_data: fields });
const max = (a) => a._source.system.attributes.hp.max;

test('Chronicle\'s maximum never overrides one the sheet works out from the class', async () => {
  const [s, a] = [await sync(), hero({ level: 3 })];
  await s._updateActorFromEntity(a, page({ hp_max: 12, hp_current: 4 }));
  assert.equal(max(a), null);
  assert.equal(a._source.system.attributes.hp.value, 4, 'the rest still arrives');
});

test('a maximum the GM typed still follows Chronicle', async () => {
  const [s, a] = [await sync(), hero({ level: 3, stored: 40 })];
  await s._updateActorFromEntity(a, page({ hp_max: 44 }));
  assert.equal(max(a), 44);
});

test('a level-up sends the new maximum and level once', async () => {
  const [s, a] = [await sync(), hero({ level: 3 })];
  await s._updateActorFromEntity(a, page({ hp_max: 30, level: 3 }));
  a.items.contents[0].system.levels = 4;
  s._pendingChanges.set('a1', { chronicleItems: { class: 'changed' } });
  await s._pushActorUpdate(a, 'ent-1');
  assert.deepEqual(s.sent, [{ hp_max: 40, level: 4 }]);
  s._pendingChanges.set('a1', { system: { attributes: { hp: { value: 5 } } } });
  await s._pushActorUpdate(a, 'ent-1');
  assert.deepEqual(s.sent[1], { hp_current: 5 }, 'not sent again');
});

test('a hero with no class shows Chronicle\'s maximum until a class arrives, and a typed one stays', async () => {
  const [s, a] = [await sync(), hero()];
  await s._updateActorFromEntity(a, page({ hp_max: 9 }));
  assert.equal(max(a), 9);
  await s._updateActorFromEntity(a, page({ hp_max: 11 }));
  assert.equal(max(a), 11);
  a.items.contents.push({ type: 'class', system: { levels: 2 } });
  await s._releaseStandIns(a);
  assert.equal(max(a), null);
  assert.equal(a.system.attributes.hp.max, 20);
  assert.equal(a.flags[STAND_IN_FLAG], undefined);

  const typed = hero({ level: 1, stored: 50, flags: { [STAND_IN_FLAG]: [[PATH, 11]] } });
  await s._releaseStandIns(typed);
  assert.equal(max(typed), 50);
});
