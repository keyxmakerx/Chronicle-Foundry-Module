#!/usr/bin/env node
/**
 * An NPC made for a Chronicle character page takes its stat block from that
 * page: its own numbers, or the monster the page says it fights as (kept in
 * the page's DM-only system state). The page taking the choice back takes
 * away only what the page gave, a stat block made in Foundry is replaced
 * only on the Director's yes, and a monster dropped on the sheet is saved on
 * the page.
 *
 * Run: `node --test tools/test-npc-fights-as.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FIGHTS_AS_KEY, STAT_BLOCK_FROM_FLAG, STAT_BLOCK_ITEM_FLAG,
  fightsAsFromDrop, hasOwnStatBlock, npcStatBlockPlan, pageMade, readFightsAs, statBlockRef, statFingerprint, systemFromPaths,
} from '../scripts/_npc-stat-block.mjs';
import { followNpcPage, refollowBorrowers, takeStatBlock } from '../scripts/npc-stat-block.mjs';

const SCOPE = 'chronicle-sync';
const FROM = `flags.${SCOPE}.${STAT_BLOCK_FROM_FLAG}`;
const FROM_WHOLE = `flags.${SCOPE}.==${STAT_BLOCK_FROM_FLAG}`;

const DEFS = {
  system_id: 'drawsteel',
  foundry_pull_fields: ['stamina_current'],
  fields: [
    { key: 'level', foundry_path: 'system.monster.level', foundry_format: 'integer' },
    { key: 'organization', foundry_path: 'system.monster.organization' },
    { key: 'role', foundry_path: 'system.monster.role' },
    { key: 'stamina', foundry_path: 'system.stamina.max', foundry_format: 'integer' },
    { key: 'stamina_current', foundry_path: 'system.stamina.value', foundry_format: 'integer' },
    { key: 'faction' },
  ],
};

// ---- The rules ------------------------------------------------------------

test('readFightsAs keeps only a choice this module can follow', () => {
  const book = { from: 'book', id: 'human-brawler', name: ' Human Brawler ', stats: { level: 1 } };
  assert.deepEqual(readFightsAs(JSON.stringify(book)), { from: 'book', id: 'human-brawler', name: 'Human Brawler', stats: { level: 1 } });
  assert.deepEqual(readFightsAs({ from: 'page', id: 'e1', name: 'Goblin Boss' }), { from: 'page', id: 'e1', name: 'Goblin Boss' });
  assert.deepEqual(readFightsAs({ from: 'foundry', name: 'Ogre' }), { from: 'foundry', name: 'Ogre', pack: '' });
  assert.deepEqual(readFightsAs({ from: 'foundry', name: 'Ogre', pack: 'Monsters', stats: { x: 1 } }),
    { from: 'foundry', name: 'Ogre', pack: 'Monsters' }, 'only a book choice carries numbers');
  for (const bad of [null, '', '{', '[]', 42, { from: 'web', name: 'x' }, { from: 'book', name: 'x' },
    { from: 'page', name: 'x' }, { from: 'foundry', name: '  ' }, JSON.stringify({ from: 'book', id: 'x' })]) {
    assert.equal(readFightsAs(bad), null, JSON.stringify(bad));
  }
  assert.equal(readFightsAs({ from: 'foundry', name: 'x'.repeat(500) }).name.length, 200);
});

test('a page has its own stat block when it has a level and an organization', () => {
  assert.equal(hasOwnStatBlock({ level: 3, organization: 'elite' }), true);
  assert.equal(hasOwnStatBlock({ level: '0', organization: 'minion' }), true);
  assert.equal(hasOwnStatBlock({ level: 3 }), false);
  assert.equal(hasOwnStatBlock({ level: '', organization: 'elite' }), false);
  assert.equal(hasOwnStatBlock({ level: 'three', organization: 'elite' }), false);
  assert.equal(hasOwnStatBlock(null), false);
});

test('the plan: own numbers win, then the monster named, and only what the page gave is taken away', () => {
  const fa = { from: 'foundry', name: 'Ogre' };
  assert.equal(npcStatBlockPlan({ fields: { level: 1, organization: 'solo' }, choice: fa }).kind, 'own');
  assert.deepEqual(npcStatBlockPlan({ fields: {}, choice: fa }), { kind: 'foundry', fightsAs: { from: 'foundry', name: 'Ogre', pack: '' } });
  assert.equal(npcStatBlockPlan({ fields: {}, choice: {}, applied: { ref: 'foundry::Ogre' } }).kind, 'clear');
  assert.equal(npcStatBlockPlan({ fields: {}, choice: null, applied: { ref: 'own:1' } }).kind, 'clear');
  assert.equal(npcStatBlockPlan({ fields: {}, choice: {}, applied: { uuid: 'Actor.x', name: 'Ogre' } }).kind, 'none', 'a drop the page never knew of stays');
  assert.equal(npcStatBlockPlan({ fields: {}, choice: {}, applied: null }).kind, 'none');
  assert.equal(npcStatBlockPlan({ fields: {}, choice: { from: 'web', name: 'x' }, applied: { ref: 'own:1' } }).kind, 'none',
    'a choice this version cannot read changes nothing, rather than taking the stat block away');
  assert.equal(pageMade({ ref: 'mine' }), false);
});

test('the fingerprint counts only what reaches the sheet', () => {
  const a = statFingerprint({ level: 2, stamina: 60, stamina_current: 60, faction: 'Guild' }, DEFS);
  assert.equal(statFingerprint({ level: 2, stamina: 60, stamina_current: 12, faction: 'Guild' }, DEFS), a, 'damage taken');
  assert.equal(statFingerprint({ level: 2, stamina: 60, stamina_current: 60, faction: 'Crown' }, DEFS), a, 'a field Foundry never gets');
  assert.notEqual(statFingerprint({ level: 2, stamina: 70, stamina_current: 60, faction: 'Guild' }, DEFS), a);
  assert.notEqual(statFingerprint({ level: 2, stamina: 60, abilities_json: '[{}]' }, DEFS), a);
});

test('refs name what was given, so the same page state gives the same ref', () => {
  assert.equal(statBlockRef({ kind: 'own', version: 'abc' }), 'own:abc');
  assert.equal(statBlockRef({ kind: 'book', fightsAs: { id: 'human-brawler' }, version: 'v' }), 'book:human-brawler:v');
  assert.equal(statBlockRef({ kind: 'page', fightsAs: { id: 'e1' }, version: '2026-12-01' }), 'page:e1@2026-12-01');
  assert.equal(statBlockRef({ kind: 'foundry', fightsAs: { name: 'Ogre', pack: 'Monsters' } }), 'foundry:Monsters:Ogre');
  assert.equal(statBlockRef({ kind: 'page', fightsAs: {} }), null);
});

test('a drop saves a creature page as the page, anything else as the Foundry monster', () => {
  assert.deepEqual(fightsAsFromDrop({ name: 'Goblin Boss', creaturePageId: 'e9', packLabel: 'Monsters', level: 2 }),
    { from: 'page', id: 'e9', name: 'Goblin Boss', level: 2 });
  assert.deepEqual(fightsAsFromDrop({ name: 'Ogre', packLabel: 'Monsters', level: '3', organization: 'elite', role: 'brute', ev: 12 }),
    { from: 'foundry', name: 'Ogre', pack: 'Monsters', level: 3, organization: 'elite', role: 'brute', ev: 12 });
  assert.deepEqual(fightsAsFromDrop({ name: 'Ogre', level: '', ev: 'x' }), { from: 'foundry', name: 'Ogre', pack: '' });
});

test('systemFromPaths lays system paths over a blank NPC and ignores anything else', () => {
  const blank = { stamina: { value: 0, max: 0 }, monster: { level: 1, keywords: [] } };
  const out = systemFromPaths(blank, {
    'system.stamina.max': 40,
    'system.monster.keywords': new Set(['human']),
    'system.combat.stability': 1,
    'prototypeToken.texture.src': 'x.webp',
    'system.__proto__.bad': 1,
    'system.a..b': 1,
  });
  assert.deepEqual(out, { stamina: { value: 0, max: 40 }, monster: { level: 1, keywords: ['human'] }, combat: { stability: 1 } });
  assert.equal({}.bad, undefined);
  assert.deepEqual(blank.stamina.max, 0, 'the blank is not changed');
});

// ---- Following the page, against stand-in actors --------------------------

class Item {
  constructor(data) { this.data = data; this.id = data._id; this.type = data.type; this.name = data.name; }
  getFlag(scope, key) { return this.data.flags?.[scope]?.[key]; }
}

const set = (obj, path, value) => {
  const parts = path.split('.');
  let at = obj;
  for (const p of parts.slice(0, -1)) at = (at[p] ??= {});
  at[parts.at(-1)] = value;
};

class Actor {
  constructor({ id, uuid, name, type = 'npc', system = {}, items = [], flags = {}, prototypeToken = {}, pack = null }) {
    Object.assign(this, { id: id ?? name, uuid: uuid ?? `Actor.${name}`, name, type, flags, prototypeToken, pack });
    this._system = system;
    this.items = { contents: items.map((d) => new Item(d)) };
    this.calls = [];
  }
  get system() { const s = this._system; return { ...s, toObject: () => JSON.parse(JSON.stringify(s)) }; }
  get itemTypes() {
    const of = (type) => this.items.contents.filter((i) => i.type === type);
    return { ability: of('ability'), feature: of('feature') };
  }
  getFlag(scope, key) { return this.flags?.[scope]?.[key]; }
  toObject() {
    return { name: this.name, system: this.system.toObject(), items: this.items.contents.map((i) => JSON.parse(JSON.stringify(i.data))), prototypeToken: { ...this.prototypeToken } };
  }
  async update(change, options) {
    this.calls.push(['update', change, options]);
    for (const [k, v] of Object.entries(change)) {
      if (k === '==system') this._system = v;
      else if (k.includes('.-=')) { const [path, key] = k.split('.-='); const at = path.split('.').reduce((o, p) => o?.[p], this); if (at) delete at[key]; }
      else if (k.startsWith('flags.')) set(this, k.replace('.==', '.'), v);
    }
  }
  async deleteEmbeddedDocuments(type, ids, options) {
    this.calls.push(['delete', ids, options]);
    this.items.contents = this.items.contents.filter((i) => !ids.includes(i.id));
  }
  async createEmbeddedDocuments(type, list, options) {
    this.calls.push(['create', list, options]);
    this.items.contents.push(...list.map((d) => new Item(d)));
  }
}

const BLANK = { stamina: { value: 0, max: 0, temporary: 0 }, monster: { level: 1, organization: '', role: '', keywords: [] }, negotiation: { interest: 5 }, biography: { value: '' } };

const brawler = () => new Actor({
  name: 'Human Brawler', uuid: 'Actor.brawler', id: 'brawler',
  system: { ...BLANK, stamina: { value: 40, max: 40, temporary: 0 }, monster: { level: 1, organization: 'platoon', role: 'brute', keywords: ['human'] }, ev: 6 },
  items: [{ _id: 'a1', name: 'Haymaker', type: 'ability' }],
  prototypeToken: { width: 1, height: 1 },
});
const gannet = (flags = {}, items = []) => new Actor({
  name: 'Gannet Holl', id: 'gannet', uuid: 'Actor.gannet',
  system: { ...BLANK, negotiation: { interest: 3, patience: 4 }, biography: { value: '<p>Iron veteran.</p>' } },
  flags: { [SCOPE]: { entityId: 'npc-1', ...flags } },
  items,
});

const deps = { loadDefs: async () => DEFS };

function world({ actors = [], packs = [], gm = true } = {}) {
  const notices = [];
  const me = { id: 'gm1', isGM: gm };
  globalThis.game = {
    user: me,
    users: { activeGM: gm ? me : { id: 'other' } },
    system: { id: 'draw-steel' },
    documentTypes: { Actor: ['hero', 'npc'] },
    actors: { contents: actors },
    packs: Object.assign(packs, { get: (id) => packs.find((p) => p.collection === id) }),
    i18n: { localize: (k) => k, format: (k, d) => `${k} ${JSON.stringify(d)}` },
  };
  globalThis.ui = { notifications: { info: (m) => notices.push(['info', m]), warn: (m) => notices.push(['warn', m]), error: (m) => notices.push(['error', m]) } };
  globalThis.CONFIG = { Actor: { documentClass: class { constructor({ type }) { this.system = { toObject: () => JSON.parse(JSON.stringify(type === 'npc' ? BLANK : {})) }; } } } };
  let n = 0;
  globalThis.foundry = {
    utils: { randomID: () => `rnd${++n}`, getProperty: (o, p) => p.split('.').reduce((x, k) => x?.[k], o) },
    applications: { api: { DialogV2: { confirm: async () => true } } },
  };
  globalThis.fromUuid = async (uuid) => actors.find((a) => a.uuid === uuid) ?? null;
  globalThis.fromUuidSync = (uuid) => actors.find((a) => a.uuid === uuid) ?? null;
  return notices;
}

/**
 * A Chronicle stand-in: pages by id, each page's fights-as choice (the gm
 * half of its system state) by `choice:<id>`, and the PUTs it took.
 */
function chronicle(pages, { failPut = false } = {}) {
  const puts = [];
  const notFound = () => { const err = new Error('not found'); err.status = 404; return err; };
  return {
    puts,
    async get(path) {
      const state = /^\/entities\/([^/]+)\/system-state\/drawsteel\/fights_as$/.exec(path);
      if (state) {
        // Chronicle answers a key never saved with empty halves; NOT_FOUND stands for a 404.
        const saved = pages[`choice:${state[1]}`] ?? {};
        if (saved === NOT_FOUND) throw notFound();
        return { gm: JSON.parse(JSON.stringify(saved)), public: {} };
      }
      const m = /^\/entities\/([^/]+)(\/foundry-match)?$/.exec(path);
      if (m?.[2]) return { match: pages[`match:${m[1]}`] ?? null };
      if (m && pages[m[1]]) return JSON.parse(JSON.stringify(pages[m[1]]));
      throw notFound();
    },
    async put(path, body) {
      if (failPut) throw new Error('down');
      puts.push([path, body]);
      const id = /^\/entities\/([^/]+)\/system-state\/drawsteel\/fights_as$/.exec(path)[1];
      pages[`choice:${id}`] = body.gm;
    },
  };
}

const NOT_FOUND = Symbol('404');

/** Gannet's page with this choice saved. */
const withChoice = (choice, more = {}) => ({ 'choice:npc-1': choice, ...more });

const page = (fields) => ({ id: 'npc-1', name: 'Gannet Holl', fields_data: fields, updated_at: 't1' });

const BRAWLER = { from: 'foundry', name: 'Human Brawler' };

test('a page naming a Foundry monster gives its stat block, once', async () => {
  const source = brawler();
  const target = gannet();
  world({ actors: [source, target] });
  const api = chronicle(withChoice({ from: 'foundry', name: 'human brawler' }));
  await followNpcPage(target, page({}), api, deps);
  assert.deepEqual(target.calls.map((c) => c[0]), ['update', 'create']);
  const change = target.calls[0][1];
  assert.equal(change['==system'].stamina.max, 40);
  assert.deepEqual(change['==system'].negotiation, { interest: 3, patience: 4 }, 'the NPC keeps who it is');
  assert.deepEqual(change[FROM_WHOLE], { uuid: 'Actor.brawler', name: 'Human Brawler', ref: 'foundry::human brawler' });
  assert.equal(change.name, undefined);

  target.calls = [];
  await followNpcPage(target, page({}), api, deps);
  assert.deepEqual(target.calls, [], 'the same page again writes nothing');
});

test('only the active GM follows, and only an NPC', async () => {
  const target = gannet();
  world({ actors: [brawler(), target], gm: false });
  await followNpcPage(target, page({}), chronicle(withChoice(BRAWLER)), deps);
  assert.deepEqual(target.calls, []);
  const hero = new Actor({ name: 'Vell', type: 'hero', flags: { [SCOPE]: { entityId: 'npc-1' } } });
  world({ actors: [brawler(), hero] });
  await followNpcPage(hero, page({}), chronicle(withChoice(BRAWLER)), deps);
  assert.deepEqual(hero.calls, []);
});

test('a page that stops naming one takes away what it gave, and leaves a drop it never knew of', async () => {
  const given = gannet({ [STAT_BLOCK_FROM_FLAG]: { uuid: 'Actor.brawler', name: 'Human Brawler', ref: 'foundry::Human Brawler' } }, [
    { _id: 'a1', name: 'Haymaker', type: 'ability', flags: { [SCOPE]: { [STAT_BLOCK_ITEM_FLAG]: true } } },
    { _id: 'a2', name: 'Shield Bash', type: 'ability' },
    { _id: 'k', name: 'Yard Key', type: 'treasure' },
  ]);
  world({ actors: [given] });
  await followNpcPage(given, page({}), chronicle(withChoice({})), deps);
  assert.deepEqual(given.calls.map((c) => c[0]), ['update', 'delete']);
  const change = given.calls[0][1];
  assert.equal(change['==system'].stamina.max, 0, "Draw Steel's blank numbers");
  assert.deepEqual(change['==system'].negotiation, { interest: 3, patience: 4 });
  assert.equal(`flags.${SCOPE}.-=${STAT_BLOCK_FROM_FLAG}` in change, true, 'the borrowed name goes');
  assert.deepEqual(given.items.contents.map((i) => i.name), ['Shield Bash', 'Yard Key'], 'an ability the Director added stays');

  // The page never had a choice saved at all.
  const dropped = gannet({ [STAT_BLOCK_FROM_FLAG]: { uuid: 'Actor.brawler', name: 'Human Brawler' } });
  world({ actors: [dropped] });
  await followNpcPage(dropped, page({}), chronicle({}), deps);
  assert.deepEqual(dropped.calls, []);
});

test('a choice that cannot be read (a 404) leaves a page-given stat block alone', async () => {
  const given = gannet({ [STAT_BLOCK_FROM_FLAG]: { uuid: 'Actor.brawler', name: 'Human Brawler', ref: 'foundry::Human Brawler' } });
  world({ actors: [given] });
  await followNpcPage(given, page({}), chronicle(withChoice(NOT_FOUND)), deps);
  assert.deepEqual(given.calls, []);
});

test('a choice this version cannot read leaves the sheet as it is', async () => {
  const given = gannet({ [STAT_BLOCK_FROM_FLAG]: { uuid: 'Actor.brawler', name: 'Human Brawler', ref: 'foundry::Human Brawler' } });
  world({ actors: [given] });
  await followNpcPage(given, page({}), chronicle(withChoice({ from: 'somewhere-new', name: 'Ogre' })), deps);
  assert.deepEqual(given.calls, []);
});

test("the page's own numbers become the stat block, abilities included, and win over a monster named", async () => {
  const target = gannet();
  world({ actors: [brawler(), target] });
  const abilities = [{ name: 'Iron Grip', type: 'main action', distance: 'Melee 1', target: 'One creature' }];
  const fields = {
    level: 2, organization: 'elite', role: 'defender', stamina: 60, stamina_current: 12, faction: 'Guild',
    abilities_json: JSON.stringify(abilities),
  };
  const api = chronicle(withChoice(BRAWLER));
  await followNpcPage(target, page(fields), api, deps);
  const change = target.calls[0][1];
  const sys = change['==system'];
  assert.deepEqual([sys.monster.level, sys.monster.organization, sys.monster.role], [2, 'elite', 'defender']);
  assert.deepEqual([sys.stamina.max, sys.stamina.value], [60, 60], 'Stamina starts full; the current value is not the stat block');
  assert.equal(change[FROM_WHOLE].name, 'Gannet Holl');
  assert.match(change[FROM_WHOLE].ref, /^own:/);
  const created = target.calls.find((c) => c[0] === 'create')[1];
  assert.deepEqual(created.map((i) => i.name), ['Iron Grip']);
  assert.equal(created[0].flags[SCOPE][STAT_BLOCK_ITEM_FLAG], true);

  target.calls = [];
  await followNpcPage(target, page({ ...fields, stamina_current: 3, faction: 'Crown' }), api, deps);
  assert.deepEqual(target.calls, [], 'damage taken or a new faction is not a new stat block');
  await followNpcPage(target, page({ ...fields, stamina: 70 }), api, deps);
  assert.equal(target.calls[0][1]['==system'].stamina.max, 70);
});

test("a book monster comes from Draw Steel's own compendium, else from the numbers the page keeps", async () => {
  const choice = { from: 'book', id: 'human-brawler', name: 'Human Brawler', stats: { level: 1, organization: 'platoon', stamina: 40 } };
  const fromPack = new Actor({ name: 'Human Brawler', uuid: 'Compendium.draw-steel.monsters.Actor.hb', system: { ...BLANK, stamina: { value: 41, max: 41 } } });
  const pack = (collection, label, docs) => ({
    collection, documentName: 'Actor', metadata: { label },
    getIndex: async () => docs.map((d) => ({ _id: d.id, name: d.name, type: d.type })),
    getDocument: async (id) => docs.find((d) => d.id === id),
  });
  // A world compendium's homebrew of the same name is not the book's.
  const homebrew = new Actor({ name: 'Human Brawler', id: 'hb2', system: { ...BLANK, stamina: { value: 99, max: 99 } } });

  let target = gannet();
  world({ actors: [target], packs: [pack('world.mine', 'Mine', [homebrew]), pack('draw-steel.monsters', 'Monsters', [fromPack])] });
  await followNpcPage(target, page({}), chronicle(withChoice(choice)), deps);
  assert.equal(target.calls[0][1]['==system'].stamina.max, 41);
  assert.match(target.calls[0][1][FROM_WHOLE].ref, /^book:human-brawler:/);

  target = gannet();
  world({ actors: [target], packs: [pack('world.mine', 'Mine', [homebrew])] });
  await followNpcPage(target, page({}), chronicle(withChoice(choice)), deps);
  assert.equal(target.calls[0][1]['==system'].stamina.max, 40, "the book's numbers the page keeps");
  assert.equal(target.calls[0][1][FROM_WHOLE].name, 'Human Brawler');
});

test('a creature page is read as it is now, and its Foundry monster plays when the page says so', async () => {
  const choice = { from: 'page', id: 'c1', name: 'Goblin Boss' };
  const creature = { id: 'c1', name: 'Goblin Boss', updated_at: 'u1', fields_data: { level: 2, organization: 'leader', stamina: 80, stamina_current: 80 } };
  let target = gannet();
  world({ actors: [target] });
  const pages = withChoice(choice, { c1: creature, 'npc-1': page({}) });
  await followNpcPage(target, page({}), chronicle(pages), deps);
  assert.equal(target.calls[0][1]['==system'].stamina.max, 80);
  assert.match(target.calls[0][1][FROM_WHOLE].ref, /^page:c1@/);

  // The creature took damage in a fight: not a new stat block for its borrowers.
  pages.c1 = { ...creature, updated_at: 'u2', fields_data: { ...creature.fields_data, stamina_current: 20 } };
  target.calls = [];
  await refollowBorrowers('c1', chronicle(pages), deps);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(target.calls, [], "a fight's damage does not heal the NPCs fighting as it");

  // Its stat block changed: they follow.
  pages.c1 = { ...creature, updated_at: 'u3', fields_data: { ...creature.fields_data, stamina: 90 } };
  await refollowBorrowers('c1', chronicle(pages), deps);
  await new Promise((r) => setTimeout(r, 0));
  for (let i = 0; i < 5 && !target.calls.length; i++) await new Promise((r) => setTimeout(r, 0));
  assert.equal(target.calls[0][1]['==system'].stamina.max, 90);

  const ogre = new Actor({ name: 'Ogre', system: { ...BLANK, stamina: { value: 100, max: 100 } } });
  target = gannet();
  world({ actors: [target, ogre] });
  await followNpcPage(target, page({}), chronicle(withChoice(choice, { c1: creature, 'match:c1': { state: 'matched', use: 'foundry', monster: { name: 'Ogre', pack: '' } } })), deps);
  assert.equal(target.calls[0][1]['==system'].stamina.max, 100);
  assert.equal(target.calls[0][1][FROM_WHOLE].ref, 'page:c1@foundry::Ogre');
});

test('a monster Foundry lacks is said once, and the sheet is left alone', async () => {
  const target = gannet();
  const notices = world({ actors: [target] });
  const api = chronicle(withChoice({ from: 'foundry', name: 'Nobody Here' }));
  await followNpcPage(target, page({}), api, deps);
  await followNpcPage(target, page({}), api, deps);
  assert.deepEqual(target.calls, []);
  assert.equal(notices.length, 1);
  assert.match(notices[0][1], /StatBlock\.Missing/);
});

test('a page relinked meanwhile is not followed', async () => {
  const target = gannet({ entityId: 'someone-else' });
  world({ actors: [brawler(), target] });
  await followNpcPage(target, page({}), chronicle(withChoice(BRAWLER)), deps);
  assert.deepEqual(target.calls, []);
});

test('a stat block made in Foundry is replaced only on a yes, and a no is remembered for that choice', async () => {
  const handMade = () => gannet({}, [{ _id: 'f1', name: 'Old Soldier', type: 'feature' }]);
  let asked = 0;
  let answer = 'no';
  // DialogV2.wait resolves to the pressed button's callback result, null when closed.
  const ask = () => {
    globalThis.foundry.applications.api.DialogV2.wait = async ({ buttons }) => {
      asked++;
      const b = buttons.find((x) => x.action === answer);
      return b ? b.callback(null, null, null) : null;
    };
  };
  let target = handMade();
  world({ actors: [brawler(), target] });
  ask();
  const api = chronicle(withChoice(BRAWLER));
  await followNpcPage(target, page({}), api, deps);
  await followNpcPage(target, page({}), api, deps);
  assert.equal(asked, 1, 'asked once');
  assert.deepEqual(target.items.contents.map((i) => i.name), ['Old Soldier']);
  assert.equal(target.getFlag(SCOPE, STAT_BLOCK_FROM_FLAG), undefined);

  // The page names another monster: asked again.
  const ogre = new Actor({ name: 'Ogre', system: { ...BLANK, stamina: { value: 100, max: 100 } } });
  globalThis.game.actors.contents.push(ogre);
  await followNpcPage(target, page({}), chronicle(withChoice({ from: 'foundry', name: 'Ogre' })), deps);
  assert.equal(asked, 2);

  // Closed without an answer: nothing changes, and the next change asks again.
  answer = 'closed';
  target = handMade();
  world({ actors: [brawler(), target] });
  ask();
  await followNpcPage(target, page({}), api, deps);
  await followNpcPage(target, page({}), api, deps);
  assert.equal(asked, 4);
  assert.deepEqual(target.items.contents.map((i) => i.name), ['Old Soldier']);

  answer = 'yes';
  await followNpcPage(target, page({}), api, deps);
  assert.equal(asked, 5);
  assert.deepEqual(target.items.contents.map((i) => i.name), ['Haymaker'], 'replaced whole, on a yes');
});

// ---- The drop on a linked NPC ----------------------------------------------

const CHOICE_PATH = '/entities/npc-1/system-state/drawsteel/fights_as';

test('a monster dropped on a linked NPC is saved on the page, and the echo changes nothing', async () => {
  const source = brawler();
  const target = gannet();
  const notices = world({ actors: [source, target] });
  const pages = { 'npc-1': page({ faction: 'Guild' }) };
  const api = chronicle(pages);
  await takeStatBlock(target, { type: 'Actor', uuid: source.uuid }, () => api, deps);
  assert.deepEqual(api.puts, [[CHOICE_PATH, { gm: { from: 'foundry', name: 'Human Brawler', pack: '', level: 1, organization: 'platoon', role: 'brute', ev: 6 } }]],
    'only the choice, as DM-only page state; the page itself is not written');
  assert.equal(target.calls[0][1][FROM_WHOLE].ref, 'foundry::Human Brawler');
  assert.match(notices.at(-1)[1], /StatBlock\.DoneOnPage/);

  target.calls = [];
  await followNpcPage(target, pages['npc-1'], api, deps);
  assert.deepEqual(target.calls, [], "the page's echo finds it done");
});

test("a linked NPC whose page has its own stat block keeps it, without a question", async () => {
  const source = brawler();
  const target = gannet();
  const notices = world({ actors: [source, target] });
  const api = chronicle({ 'npc-1': page({ level: 1, organization: 'solo' }) });
  await takeStatBlock(target, { type: 'Actor', uuid: source.uuid }, () => api, deps);
  assert.deepEqual([target.calls, api.puts], [[], []]);
  assert.match(notices[0][1], /StatBlock\.OwnOnPage/);
});

test("when the page cannot be told, the stat block is copied here and is not the page's to take back", async () => {
  const source = brawler();
  // It wore a stat block the page gave before.
  const target = gannet({ [STAT_BLOCK_FROM_FLAG]: { uuid: null, name: 'Goblin Boss', ref: 'page:c1@x' } });
  const notices = world({ actors: [source, target] });
  const api = chronicle({ 'npc-1': page({}) }, { failPut: true });
  await takeStatBlock(target, { type: 'Actor', uuid: source.uuid }, () => api, deps);
  assert.deepEqual(target.getFlag(SCOPE, STAT_BLOCK_FROM_FLAG), { uuid: 'Actor.brawler', name: 'Human Brawler' }, 'no ref left over');
  assert.match(notices.at(-1)[1], /StatBlock\.DoneHereOnly/);
  target.calls = [];
  await followNpcPage(target, page({}), chronicle({ 'npc-1': page({}) }), deps);
  assert.deepEqual(target.calls, []);
});

test("a creature page's actor dropped on a linked NPC saves the page, then follows it", async () => {
  const goblin = new Actor({ name: 'Goblin Boss', uuid: 'Actor.gob', system: { ...BLANK, stamina: { value: 80, max: 80 } }, flags: { [SCOPE]: { creatureEntityId: 'c1' } } });
  const target = gannet();
  world({ actors: [goblin, target] });
  const pages = { 'npc-1': page({}), c1: { id: 'c1', name: 'Goblin Boss', updated_at: 'u1', fields_data: { level: 2, organization: 'leader', stamina: 80 } } };
  const api = chronicle(pages);
  await takeStatBlock(target, { type: 'Actor', uuid: goblin.uuid }, () => api, deps);
  assert.equal(api.puts[0][1].gm.from, 'page');
  assert.match(target.getFlag(SCOPE, STAT_BLOCK_FROM_FLAG).ref, /^page:c1@/);
  target.calls = [];
  await followNpcPage(target, pages['npc-1'], api, deps);
  assert.deepEqual(target.calls, [], "the page's echo finds it done");
});
