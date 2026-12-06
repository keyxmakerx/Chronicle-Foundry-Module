#!/usr/bin/env node
/**
 * A monster dropped on an NPC's sheet gives the NPC its stat block and
 * leaves the NPC itself alone.
 *
 * Run: `node --test tools/test-npc-stat-block.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STAT_BLOCK_FROM_FLAG, STAT_BLOCK_ITEM_FLAG,
  claimsDrop, dropVerdict, statBlockItems, statBlockSystem, statBlockTokenSize,
} from '../scripts/_npc-stat-block.mjs';
import { applyStatBlock, isStatBlockDrop, takeStatBlock } from '../scripts/npc-stat-block.mjs';

const SCOPE = 'chronicle-sync';

// The shape of Draw Steel's NPC system data these rules read.
const brawler = {
  stamina: { value: null, max: 40, temporary: 0 },
  characteristics: { might: { value: 2 }, agility: { value: 0 } },
  combat: { size: { value: 1, letter: 'M' }, stability: 1, turns: 1 },
  movement: { value: 5, types: ['walk'] },
  damage: { immunities: { fire: 2 }, weaknesses: {} },
  ev: 6,
  monster: { freeStrike: 4, keywords: ['human', 'humanoid'], level: 1, role: 'brute', organization: 'platoon' },
  negotiation: { interest: 5, patience: 5, motivations: [], pitfalls: [], impression: 1 },
  source: { book: 'Monsters', license: 'Draw Steel Creator License' },
  biography: { value: '<p>A brawler.</p>', director: '', languages: ['caelian'] },
};
const gannet = {
  stamina: { value: 3, max: 0, temporary: 2 },
  characteristics: { might: { value: 0 }, agility: { value: 0 } },
  damage: { immunities: { cold: 3 }, weaknesses: { holy: 1 } },
  ev: 4,
  monster: { freeStrike: 0, keywords: [], level: 1, role: '', organization: '' },
  negotiation: { interest: 3, patience: 4, motivations: ['greed'], pitfalls: ['power'], impression: 2 },
  source: { book: '', license: '' },
  biography: { value: '<p>Iron veteran.</p>', director: '<p>Trained Faren.</p>', languages: [] },
};

test('claimsDrop', () => {
  const yes = { isGM: true, npcType: 'npc', targetType: 'npc', dataType: 'Actor', sourceType: 'npc' };
  const cases = [
    ['the Director drops a monster on an NPC', yes, true],
    ['a player', { ...yes, isGM: false }, false],
    ['a system with no NPC type', { ...yes, npcType: null }, false],
    ['a hero sheet', { ...yes, targetType: 'hero' }, false],
    ['an item', { ...yes, dataType: 'Item', sourceType: null }, false],
    ['a hero dropped: left to the sheet and other modules', { ...yes, sourceType: 'hero' }, false],
    ['an actor whose type cannot be read at once', { ...yes, sourceType: null }, false],
    ['nothing', undefined, false],
  ];
  for (const [name, input, want] of cases) assert.equal(claimsDrop(input), want, name);
});

test('dropVerdict', () => {
  const source = { type: 'npc', uuid: 'Compendium.m.Actor.b', hasStatBlock: true };
  const target = { uuid: 'Actor.g', creaturePage: false, hasStatBlock: false };
  const cases = [
    ['an NPC with nothing to fight with', { source, target }, 'apply'],
    ['an NPC that already fights', { source, target: { ...target, hasStatBlock: true } }, 'ask'],
    ['a hero dropped', { source: { ...source, type: 'hero' }, target }, 'notMonster'],
    ['a drop that did not resolve', { source: null, target }, 'notMonster'],
    ['dropped on itself', { source: { ...source, uuid: 'Actor.g' }, target }, 'self'],
    ['a creature page\'s actor', { source, target: { ...target, creaturePage: true } }, 'creaturePage'],
    ['a monster with no numbers', { source: { ...source, hasStatBlock: false }, target }, 'empty'],
  ];
  for (const [name, input, want] of cases) assert.equal(dropVerdict({ npcType: 'npc', ...input }), want, name);
});

test('statBlockSystem takes how the monster fights and keeps who the NPC is', () => {
  const out = statBlockSystem(brawler, gannet);
  assert.deepEqual(out.stamina, { value: 40, max: 40, temporary: 0 }, 'Stamina starts full');
  assert.deepEqual(out.characteristics, brawler.characteristics);
  assert.deepEqual(out.damage, brawler.damage, 'the NPC\'s old immunities and weaknesses are gone');
  assert.deepEqual(out.monster, brawler.monster);
  assert.equal(out.ev, 6);
  assert.deepEqual(out.combat, brawler.combat, 'a field the NPC never had comes too');
  assert.deepEqual(out.negotiation, gannet.negotiation, 'the negotiation stays the NPC\'s');
  assert.deepEqual(out.source, gannet.source, 'the NPC is not attributed to the monster\'s book');
  assert.equal(out.biography.value, '<p>Iron veteran.</p>');
  assert.equal(out.biography.director, '<p>Trained Faren.</p>');
  assert.deepEqual(out.biography.languages, ['caelian'], 'an NPC with no languages takes the monster\'s');
  assert.equal(brawler.stamina.value, null, 'the monster is not changed');
});

test('statBlockSystem edge cases', () => {
  const spoken = statBlockSystem(brawler, { ...gannet, biography: { ...gannet.biography, languages: ['khoursirian'] } });
  assert.deepEqual(spoken.biography.languages, ['khoursirian'], 'the NPC\'s own languages win');
  const bare = statBlockSystem(brawler, {});
  assert.equal('negotiation' in bare, false, 'a missing key falls to the system\'s default, not the monster\'s');
  assert.equal('source' in bare, false);
  assert.deepEqual(bare.biography, { languages: ['caelian'] });
  assert.deepEqual(statBlockSystem(undefined, undefined), { biography: {} });
});

test('statBlockItems', () => {
  let n = 0;
  const newId = () => `new${++n}`;
  const sourceItems = [
    { _id: 'a1', name: 'Haymaker', type: 'ability', folder: 'f1', flags: { 'draw-steel': { x: 1 } } },
    { _id: 'a2', name: 'Shoot the Hostage', type: 'feature' },
    { _id: 'a3', name: 'Grab', type: 'ability' },
    { name: 'No id', type: 'feature' },
    null,
  ];
  const targetItems = [
    { id: 'a1', type: 'ability', fromStatBlock: false },
    { id: 'tr', type: 'feature', fromStatBlock: false },
    { id: 'a3', type: 'treasure', fromStatBlock: false },
    { id: 'old', type: 'treasure', fromStatBlock: true },
  ];
  const plan = statBlockItems({ sourceItems, targetItems, scope: SCOPE, newId });
  assert.deepEqual(plan.removeIds, ['a1', 'tr', 'old'], 'every ability and feature goes, and what an earlier drop brought');
  assert.deepEqual(plan.add.map((i) => i._id), ['a1', 'a2', 'new1', 'new2'], 'an id is kept unless a staying item has it');
  assert.equal(plan.add.every((i) => i.flags[SCOPE][STAT_BLOCK_ITEM_FLAG] === true), true);
  assert.deepEqual(plan.add[0].flags['draw-steel'], { x: 1 }, 'other flags stay');
  assert.equal('folder' in plan.add[0], false);
  assert.equal(sourceItems[0].flags[SCOPE], undefined, 'the monster\'s items are not changed');
  assert.deepEqual(statBlockItems({ scope: SCOPE, newId }), { removeIds: [], add: [] });
});

test('statBlockTokenSize', () => {
  assert.deepEqual(statBlockTokenSize({ width: 2, height: 2, name: 'Ogre' }), { width: 2, height: 2 });
  assert.equal(statBlockTokenSize({ width: 0, height: 1 }), null);
  assert.equal(statBlockTokenSize(undefined), null);
});

// ---- The drop itself, against stand-in actors -----------------------------

class Item {
  constructor(data) { this.data = data; this.id = data._id; this.type = data.type; this.name = data.name; }
  getFlag(scope, key) { return this.data.flags?.[scope]?.[key]; }
}

class Actor {
  constructor({ uuid, name, type = 'npc', system, items = [], flags = {}, prototypeToken = {}, isToken = false }) {
    Object.assign(this, { uuid, name, type, flags, prototypeToken, isToken });
    this.system = { ...system, toObject: () => JSON.parse(JSON.stringify(system)) };
    this.items = { contents: items.map((d) => new Item(d)) };
    this.calls = [];
  }
  get itemTypes() {
    const of = (type) => this.items.contents.filter((i) => i.type === type);
    return { ability: of('ability'), feature: of('feature') };
  }
  getFlag(scope, key) { return this.flags?.[scope]?.[key]; }
  toObject() {
    return {
      name: this.name,
      system: this.system.toObject(),
      items: this.items.contents.map((i) => JSON.parse(JSON.stringify(i.data))),
      prototypeToken: { ...this.prototypeToken },
    };
  }
  async update(change, options) { this.calls.push(['update', change, options]); }
  async deleteEmbeddedDocuments(type, ids, options) {
    this.calls.push(['delete', ids, options]);
    this.items.contents = this.items.contents.filter((i) => !ids.includes(i.id));
  }
  async createEmbeddedDocuments(type, list, options) {
    this.calls.push(['create', list, options]);
    this.items.contents.push(...list.map((d) => new Item(d)));
  }
}

function world({ isGM = true, actors = {}, confirm = true } = {}) {
  const notices = [];
  globalThis.game = {
    user: { isGM },
    system: { id: 'draw-steel' },
    documentTypes: { Actor: ['hero', 'npc'] },
    i18n: { localize: (k) => k, format: (k, d) => `${k} ${JSON.stringify(d)}` },
  };
  globalThis.ui = { notifications: {
    info: (m) => notices.push(['info', m]), warn: (m) => notices.push(['warn', m]), error: (m) => notices.push(['error', m]),
  } };
  globalThis.fromUuid = async (uuid) => actors[uuid] ?? null;
  globalThis.fromUuidSync = (uuid) => (actors[uuid] ? { type: actors[uuid].type } : null);
  let n = 0;
  globalThis.foundry = {
    utils: { randomID: () => `rnd${++n}` },
    applications: { api: { DialogV2: { confirm: async () => confirm } } },
  };
  return notices;
}

const brawlerActor = () => new Actor({
  uuid: 'Compendium.monsters.Actor.brawler',
  name: 'Human Brawler',
  system: brawler,
  items: [{ _id: 'a1', name: 'Haymaker', type: 'ability' }, { _id: 'f1', name: 'Shoot the Hostage', type: 'feature' }],
  prototypeToken: { width: 1, height: 1, name: 'Human Brawler', texture: { src: 'brawler.webp' } },
});
const gannetActor = (over = {}) => new Actor({
  uuid: 'Actor.gannet', name: 'Gannet Holl', system: gannet, flags: { [SCOPE]: { entityId: 'page-1' } }, ...over,
});

test('isStatBlockDrop reads this world and the dragged actor', () => {
  const actors = { 'Compendium.m.Actor.b': { type: 'npc' }, 'Actor.hero': { type: 'hero' } };
  const monster = { type: 'Actor', uuid: 'Compendium.m.Actor.b' };
  world({ actors });
  assert.equal(isStatBlockDrop({ type: 'npc' }, monster), true);
  assert.equal(isStatBlockDrop({ type: 'hero' }, monster), false);
  assert.equal(isStatBlockDrop({ type: 'npc' }, { type: 'Actor', uuid: 'Actor.hero' }), false, 'a hero is not claimed');
  assert.equal(isStatBlockDrop({ type: 'npc' }, { type: 'Actor', uuid: 'Actor.gone' }), false, 'nor an actor that is not found');
  assert.equal(isStatBlockDrop({ type: 'npc' }, { type: 'Actor' }), false);
  assert.equal(isStatBlockDrop({ type: 'npc' }, { type: 'Item', uuid: 'Compendium.m.Actor.b' }), false);
  globalThis.fromUuidSync = () => { throw new Error('not indexed'); };
  assert.equal(isStatBlockDrop({ type: 'npc' }, monster), false, 'a lookup that throws claims nothing');
  world({ isGM: false, actors });
  assert.equal(isStatBlockDrop({ type: 'npc' }, monster), false);
  world({ actors });
  globalThis.game.system.id = 'dnd5e';
  assert.equal(isStatBlockDrop({ type: 'npc' }, monster), false, 'only where NPCs are their own type');
});

test('a monster dropped on an NPC with no stat block is copied without a question', async () => {
  const source = brawlerActor();
  // The Director's own NPC, made in Foundry: no Chronicle page to tell.
  const target = gannetActor({ flags: {} });
  const notices = world({ actors: { [source.uuid]: source }, confirm: false });
  await takeStatBlock(target, { type: 'Actor', uuid: source.uuid });

  assert.deepEqual(target.calls.map((c) => c[0]), ['update', 'create']);
  const [, change, options] = target.calls[0];
  assert.equal(change['==system'].stamina.max, 40);
  assert.deepEqual(change['==system'].negotiation, gannet.negotiation);
  assert.deepEqual(change[`flags.${SCOPE}.==${STAT_BLOCK_FROM_FLAG}`], { uuid: source.uuid, name: 'Human Brawler' });
  assert.equal(change['prototypeToken.width'], 1);
  assert.equal('name' in change, false, 'the name is never written');
  assert.equal(Object.keys(change).some((k) => k.includes('texture') || k === 'img'), false, 'nor the pictures');
  assert.equal(options.chronicleSync, true, 'not sent to Chronicle');
  assert.equal(options.chronicleSyncApply, true);
  assert.equal(options.diff, false);
  const [, added, createOptions] = target.calls[1];
  assert.deepEqual(added.map((i) => i.name), ['Haymaker', 'Shoot the Hostage']);
  assert.equal(createOptions.keepId, true);
  assert.deepEqual(notices.map((x) => x[0]), ['info']);
});

test('an NPC that already fights is replaced whole, and only on a yes', async () => {
  const source = brawlerActor();
  const fighting = () => gannetActor({
    system: { ...gannet, stamina: { value: 10, max: 10, temporary: 0 } },
    items: [
      { _id: 'own', name: 'Yard Trick', type: 'ability' },
      { _id: 'gob', name: 'Goblin Stab', type: 'ability', _stats: { compendiumSource: 'Compendium.m.Item.gob' } },
      { _id: 'old', name: 'Old Strike', type: 'ability', flags: { [SCOPE]: { [STAT_BLOCK_ITEM_FLAG]: true } } },
      { _id: 'key', name: 'Yard Key', type: 'treasure' },
    ],
  });

  let target = fighting();
  let notices = world({ actors: { [source.uuid]: source }, confirm: false });
  await takeStatBlock(target, { type: 'Actor', uuid: source.uuid });
  assert.deepEqual(target.calls, [], 'a No changes nothing');
  assert.deepEqual(notices, []);

  target = fighting();
  notices = world({ actors: { [source.uuid]: source }, confirm: true });
  await takeStatBlock(target, { type: 'Actor', uuid: source.uuid });
  assert.deepEqual(target.calls.map((c) => c[0]), ['update', 'delete', 'create'], 'the numbers are written first');
  assert.deepEqual(target.calls[1][1], ['own', 'gob', 'old']);
  assert.deepEqual(target.items.contents.map((i) => i.name).sort(), ['Haymaker', 'Shoot the Hostage', 'Yard Key'],
    'one stat block: no ability of the old one is left, and what is not a stat block stays');
});

test('an NPC with only a feature is asked about too', async () => {
  const source = brawlerActor();
  const target = gannetActor({ items: [{ _id: 'tr', name: 'Broken Nose', type: 'feature' }] });
  world({ actors: { [source.uuid]: source }, confirm: false });
  await takeStatBlock(target, { type: 'Actor', uuid: source.uuid });
  assert.deepEqual(target.calls, []);
});

test('the same monster dropped again leaves one copy of each ability, ids kept', async () => {
  const source = brawlerActor();
  const target = gannetActor();
  world({ actors: { [source.uuid]: source } });
  await takeStatBlock(target, { type: 'Actor', uuid: source.uuid });
  await takeStatBlock(target, { type: 'Actor', uuid: source.uuid });
  assert.deepEqual(target.items.contents.map((i) => i.id).sort(), ['a1', 'f1']);
});

test('a token\'s own actor dropped on by its base actor is not doubled', async () => {
  const base = brawlerActor();
  const token = new Actor({
    uuid: 'Scene.s.Token.t.Actor.brawler', name: 'Gannet Holl', system: brawler, isToken: true,
    items: base.toObject().items,
  });
  world({ actors: { [base.uuid]: base } });
  await takeStatBlock(token, { type: 'Actor', uuid: base.uuid });
  assert.deepEqual(token.items.contents.map((i) => i.id).sort(), ['a1', 'f1']);
});

test('drops that are refused say why and change nothing', async () => {
  const source = brawlerActor();
  const hero = new Actor({ uuid: 'Actor.hero', name: 'Vell', type: 'hero', system: {} });
  const empty = new Actor({ uuid: 'Actor.empty', name: 'Nobody', system: gannet });
  const actors = { [source.uuid]: source, [hero.uuid]: hero, [empty.uuid]: empty };
  const cases = [
    ['a hero that reached the copy', gannetActor(), hero.uuid, 'NotMonster'],
    ['a drop that does not resolve', gannetActor(), 'Actor.gone', 'NotMonster'],
    ['a monster with no numbers', gannetActor(), empty.uuid, 'Empty'],
    ['a creature page\'s actor', gannetActor({ flags: { [SCOPE]: { creatureEntityId: 'page-2' } } }), source.uuid, 'CreaturePage'],
  ];
  for (const [name, target, uuid, key] of cases) {
    const notices = world({ actors });
    await takeStatBlock(target, { type: 'Actor', uuid });
    assert.deepEqual(target.calls, [], name);
    assert.equal(notices.length, 1, name);
    assert.equal(notices[0][0], 'warn', name);
    assert.match(notices[0][1], new RegExp(`StatBlock\\.${key}`), name);
  }
  const self = gannetActor();
  const notices = world({ actors: { [self.uuid]: self } });
  await takeStatBlock(self, { type: 'Actor', uuid: self.uuid });
  assert.deepEqual([self.calls, notices], [[], []], 'dropped on itself: nothing, quietly');
});

test('a refused write of the numbers leaves the NPC\'s abilities alone', async () => {
  const source = brawlerActor();
  const target = gannetActor({ items: [{ _id: 'own', name: 'Yard Trick', type: 'ability' }] });
  target.update = async () => { throw new Error('no'); };
  const notices = world({ actors: { [source.uuid]: source } });
  const error = console.error;
  console.error = () => {};
  try {
    await takeStatBlock(target, { type: 'Actor', uuid: source.uuid });
  } finally {
    console.error = error;
  }
  assert.deepEqual(notices.map((x) => x[0]), ['error'], 'one notice, never a throw');
  assert.deepEqual(target.calls, [], 'nothing was removed or added');
  assert.deepEqual(target.items.contents.map((i) => i.name), ['Yard Trick']);
});

test('a token\'s own actor takes the stat block but no prototype token size', async () => {
  const source = brawlerActor();
  const target = gannetActor({ isToken: true });
  world();
  await applyStatBlock(target, source);
  assert.equal('prototypeToken.width' in target.calls[0][1], false);
});

test('Foundry 14 replaces the system data through its own operator', async () => {
  const source = brawlerActor();
  const target = gannetActor();
  world();
  globalThis._replace = (v) => ({ replaced: v });
  try {
    await applyStatBlock(target, source);
  } finally {
    delete globalThis._replace;
  }
  const change = target.calls[0][1];
  assert.equal('==system' in change, false);
  assert.equal(change.system.replaced.stamina.max, 40);
});
