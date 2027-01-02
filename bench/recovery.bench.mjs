#!/usr/bin/env node
/**
 * Changes made while Chronicle cannot be reached, and pages that go and come
 * back: nothing made in Foundry is lost, and nothing is doubled.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openWorld, closeWorld, settle, waitFor, recordRequests, traffic } from './world.mjs';
import { FLAG, byEntity, chroniclePage, scenario, pageText } from './scenario.mjs';

const ON = { syncCharacters: true };
const M = { modules: ['journals', 'actors', 'items'] };
const actorFor = (world, id) => world.game.actors.find((a) => a.getFlag(FLAG, 'entityId') === id);
const textPage = (j) => j.pages.contents.find((p) => p.type === 'text');

async function resync(world) {
  await world.syncManager._modules.find((m) => m.constructor.name === 'JournalSync').resyncAll({ verbose: false });
  await settle();
}

/** Chronicle goes away; the answer brings it back and waits for the reconnect to finish. */
async function drop(world) {
  const api = world.syncManager.api;
  const connect = api._doConnect.bind(api);
  let hold = true;
  api._doConnect = () => {
    if (!hold) connect();
    else if (api._shouldConnect) setTimeout(() => api._doConnect(), 100);
  };
  api._ws.close();
  await waitFor(() => api._ws === null || api._ws.readyState !== 1, 5000, 'socket to drop');
  traffic.offline = true;
  return async () => {
    traffic.offline = false;
    hold = false;
    await waitFor(() => api._ws?.readyState === 1, 30000, 'reconnect');
    await waitFor(() => world.syncManager.heldChanges().length === 0, 20000, 'kept changes to go');
    await settle();
  };
}

async function restore(seed, id) {
  const r = await seed.web.post(`/campaigns/${seed.campaignId}/trash/${id}/restore`, {});
  assert.ok(r.status < 400, `restored from the trash (HTTP ${r.status})`);
}

test('hiding a journal while Chronicle is down survives a later edit, and both arrive', () => scenario('down-hide', async ({ seed, world }) => {
  const e = await chroniclePage(seed, 'Plans');
  await openWorld(world);
  await resync(world);
  const j = byEntity(world, e.id);
  const back = await drop(world);
  await j.update({ ownership: { default: 0 } });
  await waitFor(() => world.syncManager.heldFor(`journal:${j.id}`), 10000, 'kept');
  await textPage(j).update({ 'text.content': '<p>later words</p>' });
  await new Promise((r) => setTimeout(r, 3500));
  await back();
  const c = await seed.chronicle.get(`/entities/${e.id}`);
  assert.equal(c.is_private, true, 'hidden'); assert.match(c.entry_html, /later words/);
  assert.equal(j.ownership.default, 0); assert.equal(world.syncManager.heldChanges().length, 0);
}));

test('a page deleted and restored in Chronicle goes back to its journal', () => scenario('page-restored', async ({ seed, world }) => {
  const e = await chroniclePage(seed, 'Risen', '<p>one</p>');
  await openWorld(world);
  await resync(world);
  const j = byEntity(world, e.id);
  await seed.chronicle.del(`/entities/${e.id}`);
  await settle();
  assert.equal(byEntity(world, e.id), null);
  await restore(seed, e.id);
  await settle();
  assert.equal(byEntity(world, e.id)?.id, j.id); assert.equal(world.game.journal.contents.length, 1);
  assert.match(pageText(j), /one/);
}));

test('an edit that could not be sent survives a reload of Foundry', () => scenario('down-reload', async ({ seed, world }) => {
  const e = await chroniclePage(seed, 'Reloaded', '<p>old</p>');
  await openWorld(world);
  await resync(world);
  const j = byEntity(world, e.id);
  await drop(world);
  await textPage(j).update({ 'text.content': '<p>new words</p>' });
  await waitFor(() => world.syncManager.api.getRetryQueueSize() === 1, 10000, 'q');
  await closeWorld(world); traffic.offline = false;
  await openWorld(world);
  const c = (await seed.chronicle.get(`/entities/${e.id}`)).entry_html;
  assert.match(c, /new words/);
}));

test('a page the GM adds to a journal set to From Chronicle outlives a Chronicle edit', () => scenario('gm-page-kept', async ({ seed, world }) => {
  const e = await chroniclePage(seed, 'Tavern', '<p>v1</p>');
  await openWorld(world);
  await resync(world);
  const j = byEntity(world, e.id);
  await j.createEmbeddedDocuments('JournalEntryPage', [{ name: 'My prep', type: 'text', text: { content: '<p>secret prep</p>' }, sort: 5e5 }]);
  await settle();
  await seed.chronicle.put(`/entities/${e.id}`, { entry: '<p>v2</p>' });
  await settle();
  assert.ok(j.pages.contents.some((p) => /secret prep/.test(p.text?.content)));
}, { settings: { syncDirections: JSON.stringify({ journals: 'pull', maps: 'both', calendar: 'both', characters: 'both', shops: 'both' }) } }));

test('a hero edit made while Chronicle is down is sent on reconnect and not undone', () => scenario('down-hero', async ({ seed, world }) => {
  await openWorld(world, M);
  const t = (await seed.chronicle.entityTypes()).find((x) => /character/i.test(x.slug));
  await seed.declareFields(t.id, [{ key: 'hp', type: 'number' }, { key: 'ancestry', type: 'text' }]);
  const h = await seed.chronicle.post('/entities', { name: 'Hero', entity_type_id: t.id, is_private: false, fields_data: { hp: 20 } });
  await waitFor(() => actorFor(world, h.id));
  await settle();
  const a = actorFor(world, h.id);
  const back = await drop(world);
  await a.update({ 'system.hp': 7 });
  await waitFor(() => world.syncManager.heldFor(`actor:${a.id}`), 10000, 'the failed push to be kept');
  await back();
  assert.equal((await seed.chronicle.get(`/entities/${h.id}`)).fields_data?.hp, 7, 'sent on reconnect');
  await seed.chronicle.put(`/entities/${h.id}/fields`, { fields_data: { ancestry: 'Elf' } });
  await settle();
  assert.equal(a.system.hp, 7);
}, { settings: ON }));

test('a character deleted and restored in Chronicle goes back to its actor', () => scenario('hero-restored', async ({ seed, world }) => {
  await openWorld(world, M);
  const t = (await seed.chronicle.entityTypes()).find((x) => /character/i.test(x.slug));
  const h = await seed.chronicle.post('/entities', { name: 'Hero', entity_type_id: t.id, is_private: false });
  await waitFor(() => actorFor(world, h.id));
  await settle();
  await seed.chronicle.del(`/entities/${h.id}`);
  await settle();
  await restore(seed, h.id);
  await waitFor(() => actorFor(world, h.id), 10000, 'the link to come back');
  await settle();
  assert.equal(world.game.actors.contents.length, 1);
}, { settings: ON }));

test('a page restored in Chronicle while Foundry is closed goes back to its journal on open', () => scenario('page-restored-closed', async ({ seed, world }) => {
  const e = await chroniclePage(seed, 'Returned', '<p>one</p>');
  await openWorld(world);
  await resync(world);
  const j = byEntity(world, e.id);
  await seed.chronicle.del(`/entities/${e.id}`);
  await settle();
  await closeWorld(world);
  await restore(seed, e.id);
  await openWorld(world);
  assert.equal(byEntity(world, e.id)?.id, j.id);
  assert.equal(world.game.journal.contents.length, 1);
}));

test('a page added while Chronicle is down outlives a conflict Chronicle wins', () => scenario('down-conflict', async ({ seed, world }) => {
  const e = await chroniclePage(seed, 'Contested', '<p>old</p>');
  await openWorld(world);
  await resync(world);
  const j = byEntity(world, e.id);
  const back = await drop(world);
  await j.createEmbeddedDocuments('JournalEntryPage', [{ name: 'Added', type: 'text', text: { content: '<p>added words</p>' }, sort: 5e5 }]);
  await waitFor(() => world.syncManager.heldFor(`journal:${j.id}`), 10000, 'the failed push to be kept');
  await new Promise((r) => setTimeout(r, 1100));
  await seed.chronicle.put(`/entities/${e.id}`, { entry: '<p>theirs</p>' });
  await back();
  assert.match(pageText(j), /theirs/);
  assert.match(pageText(j), /added words/);
}, { settings: { conflictResolution: 'chronicle' } }));

test('a character hidden again after a failed reveal stays hidden', () => scenario('hide-after-failed-reveal', async ({ seed, world }) => {
  await openWorld(world, M);
  const t = (await seed.chronicle.entityTypes()).find((x) => /character/i.test(x.slug));
  const h = await seed.chronicle.post('/entities', { name: 'Lurker', entity_type_id: t.id, is_private: true });
  await waitFor(() => actorFor(world, h.id), 10000, 'actor');
  await settle();
  const a = actorFor(world, h.id);
  traffic.offline = true;
  await a.update({ 'prototypeToken.hidden': false });
  await waitFor(() => world.syncManager.heldFor(`actor:${a.id}`), 10000, 'the failed reveal to be kept');
  traffic.offline = false;
  await a.update({ 'prototypeToken.hidden': true });
  await settle();
  await world.syncManager._sendKept();
  await settle();
  assert.equal((await seed.chronicle.get(`/entities/${h.id}`)).is_private, true);
}, { settings: ON }));


test('a journal and a hero made while Chronicle is down are sent on reconnect, once each', () => scenario('down-create', async ({ seed, world }) => {
  await openWorld(world, M);
  const back = await drop(world);
  const j = await globalThis.JournalEntry.create({ name: 'New Lore', ownership: { default: 2 }, pages: [{ name: 'Text', type: 'text', text: { content: '<p>new lore</p>' } }] });
  const a = await globalThis.Actor.create({ name: 'New Hero', type: 'character' });
  await waitFor(() => world.syncManager.heldChanges().length === 2, 15000, 'both to be kept');
  await back();
  assert.ok(j.getFlag(FLAG, 'entityId')); assert.ok(a.getFlag(FLAG, 'entityId'));
  assert.match((await seed.chronicle.get(`/entities/${j.getFlag(FLAG, 'entityId')}`)).entry_html, /new lore/);
  const all = await seed.chronicle.allEntities();
  assert.equal(all.filter((e) => e.name === 'New Lore').length, 1);
  assert.equal(all.filter((e) => e.name === 'New Hero').length, 1);
}, { settings: ON }));

test('a create whose answer was lost finds its page again instead of making a second', () => scenario('create-answer-lost', async ({ seed, world }) => {
  await openWorld(world, M);
  const api = world.syncManager.api;
  const post = api.post.bind(api);
  let lose = 2;
  api.post = async (path, body) => {
    const made = await post(path, body);
    if (path === '/entities' && lose-- > 0) throw new TypeError('answer lost');
    return made;
  };
  const j = await globalThis.JournalEntry.create({ name: 'Lost Lore', ownership: { default: 2 }, pages: [{ name: 'Text', type: 'text', text: { content: '<p>lost lore</p>' } }] });
  const a = await globalThis.Actor.create({ name: 'Lost Hero', type: 'character' });
  await waitFor(() => world.syncManager.heldChanges().length === 2, 15000, 'both to be kept');
  await world.syncManager._sendKept();
  await settle();
  const all = await seed.chronicle.allEntities();
  for (const [name, doc] of [['Lost Lore', j], ['Lost Hero', a]]) {
    const pages = all.filter((e) => e.name === name);
    assert.equal(pages.length, 1, `${name}: one page`);
    assert.equal(doc.getFlag(FLAG, 'entityId'), pages[0].id);
  }
  assert.match((await seed.chronicle.get(`/entities/${j.getFlag(FLAG, 'entityId')}`)).entry_html, /lost lore/);
  assert.equal(world.game.actors.filter((x) => x.name === 'Lost Hero').length, 1);
}, { settings: ON }));

/** A linked hero, and a Chronicle item page to hand it. */
async function heroAndItem(seed, world) {
  const types = await seed.chronicle.entityTypes();
  const made = (name, slug) => seed.chronicle.post('/entities', { name, entity_type_id: types.find((t) => slug.test(t.slug)).id, is_private: false });
  const hero = await made('Bearer', /character/i);
  const lantern = await made('Lantern', /item/i);
  await waitFor(() => actorFor(world, hero.id));
  await settle();
  const actor = actorFor(world, hero.id);
  return {
    actor,
    give: () => actor.createEmbeddedDocuments('Item', [{ name: 'Lantern', type: 'equipment', system: { quantity: 2 }, flags: { [FLAG]: { entityId: lantern.id } } }]),
    lines: async () => (await seed.chronicle.get(`/entities/${hero.id}/relations`)).filter((r) => r.relationType === 'Has Item'),
  };
}

test('an item given while Chronicle is down reaches the hero\'s page on reconnect, once', () => scenario('down-item', async ({ seed, world }) => {
  await openWorld(world, M);
  const { actor, give, lines } = await heroAndItem(seed, world);
  const back = await drop(world);
  await give();
  const [item] = actor.items.contents;
  await waitFor(() => world.syncManager.heldFor(`item:${actor.id}:${item.id}`), 10000, 'the new item to be kept');
  await item.update({ 'system.quantity': 3 });
  await back();
  const [line, ...more] = await lines();
  assert.equal(more.length, 0, 'one line');
  assert.equal(line.metadata.quantity, 3, 'with the count it has now');
  assert.equal(item.getFlag(FLAG, 'relationId'), line.id);
  assert.equal(actor.items.contents.length, 1);
}, { settings: ON }));

test('a given item whose answer was lost takes up the line Chronicle made instead of adding a second', () => scenario('item-answer-lost', async ({ seed, world }) => {
  await openWorld(world, M);
  const { actor, give, lines } = await heroAndItem(seed, world);
  let lose = 1;
  traffic.loseAnswer = (r) => r.method === 'POST' && r.url.endsWith('/relations') && lose-- > 0;
  try {
    await give();
    await waitFor(() => world.syncManager.heldChanges().length === 1, 10000, 'the new item to be kept');
    await actor.items.contents[0].update({ 'system.quantity': 5 });
    await world.syncManager._sendKept();
    await settle();
  } finally {
    traffic.loseAnswer = null;
  }
  const made = await lines();
  assert.equal(made.length, 1, 'one line in Chronicle');
  assert.deepEqual(actor.items.contents.map((i) => i.getFlag(FLAG, 'relationId')), [made[0].id], 'one item, linked to it');
  assert.equal(made[0].metadata.quantity, 5, 'with the count it has now');
  assert.equal(actor.items.contents[0].system.quantity, 5);
  assert.equal(world.syncManager.heldChanges().length, 0);
}, { settings: ON }));

test('a companion\'s Stamina changed while Chronicle is down is sent after a reload, and nothing else with it', () => scenario('down-companion', async ({ seed, world }) => {
  await seed.enableClaiming();
  const all = { modules: ['journals', 'actors', 'items', 'creatures'] };
  await openWorld(world, all);
  const list = await seed.chronicle.get('/members');
  const member = (Array.isArray(list) ? list : list.data).find((m) => m.display_name === seed.displayName);
  const types = await seed.chronicle.entityTypes();
  const hero = await seed.chronicle.post('/entities', { name: 'Sela', entity_type_id: types.find((t) => /character/i.test(t.slug)).id, is_private: false });
  await seed.assignOwner(hero.id, String(member.user_id ?? member.id));
  const creature = types.find((t) => t.slug === 'creature');
  await seed.declareFields(creature.id, [{ key: 'challenge_rating', type: 'text' }, { key: 'hp', type: 'number' }]);
  const wolf = await seed.chronicle.post('/entities', { name: 'Ash', entity_type_id: creature.id, is_private: false });
  await seed.chronicle.put(`/entities/${wolf.id}/fields`, { fields_data: { hp: 20, challenge_rating: '1' } });
  await seed.tieCompanion(wolf.id, hero.id);
  await seed.addToFoundry(wolf.id);
  const find = () => world.game.actors.find((a) => a.getFlag(FLAG, 'creatureEntityId') === wolf.id);
  await waitFor(find, 10000, 'the companion');
  await settle();
  await drop(world);
  await find().update({ 'system.hp': 12 });
  await waitFor(() => world.syncManager.heldFor(`creature:${find().id}`), 10000, 'the Stamina to be kept');
  const creatures = world.syncManager._modules.find((m) => m.constructor.name === 'CreatureSync');
  await assert.rejects(creatures.sendHeld(world.syncManager.heldChanges()[0]), '"Sync now" is told it did not go');
  await closeWorld(world); traffic.offline = false;
  const reqs = await recordRequests(() => openWorld(world, all));
  const sent = reqs.filter((r) => r.method === 'PUT' && r.url.endsWith(`/entities/${wolf.id}/fields`));
  assert.deepEqual(sent.map((r) => JSON.parse(r.body).fields_data), [{ hp: 12 }]);
  assert.equal((await seed.chronicle.get(`/entities/${wolf.id}`)).fields_data.hp, 12);
  assert.equal(find().system.hp, 12);
  assert.equal(world.syncManager.heldChanges().length, 0);
}, { settings: { ...ON, syncCreatures: true } }));

test('a new actor no player can see starts hidden in Chronicle with its token still showing, and opens when shared', () => scenario('new-actor-hidden', async ({ seed, world }) => {
  await openWorld(world, M);
  const isPrivate = async (a) => (await seed.chronicle.get(`/entities/${a.getFlag(FLAG, 'entityId')}`)).is_private;
  const secret = await globalThis.Actor.create({ name: 'Secret Villain', type: 'character', ownership: { default: 0 } });
  const open = await globalThis.Actor.create({ name: 'Open Friend', type: 'character', ownership: { default: 2 } });
  await settle();
  assert.equal(await isPrivate(secret), true);
  assert.equal(await isPrivate(open), false);
  await seed.chronicle.put(`/entities/${secret.getFlag(FLAG, 'entityId')}`, { name: 'Secret Foe' });
  await waitFor(() => secret.name === 'Secret Foe', 10000, 'the rename');
  await settle();
  assert.notEqual(secret.prototypeToken?.hidden, true, 'a pull leaves the token showing');
  await secret.update({ ownership: { default: 2 } });
  await settle();
  assert.equal(await isPrivate(secret), false, 'opens once players can see it');
}, { settings: ON }));

test('a hero edit sends only what changed, so a Chronicle edit made at the same moment stays', () => scenario('hero-only-changed', async ({ seed, world }) => {
  await openWorld(world, M);
  const t = (await seed.chronicle.entityTypes()).find((x) => /character/i.test(x.slug));
  await seed.declareFields(t.id, [{ key: 'hp', type: 'number' }, { key: 'motto', type: 'text' }]);
  const h = await seed.chronicle.post('/entities', { name: 'Hero', entity_type_id: t.id, is_private: false, fields_data: { hp: 20, motto: 'old' } });
  await waitFor(() => actorFor(world, h.id));
  await waitFor(() => world.syncManager.getVendorCheck()?.reported, 10000, 'Chronicle to show it merges');
  await settle();
  const sent = [];
  traffic.onSend = (r) => { if (r.method === 'PUT' && /\/fields$/.test(r.url)) sent.push(JSON.parse(r.body).fields_data); };
  try {
    await actorFor(world, h.id).update({ 'system.hp': 7 });
    await settle();
  } finally { traffic.onSend = null; }
  assert.deepEqual(sent, [{ hp: 7 }]);
  const now = (await seed.chronicle.get(`/entities/${h.id}`)).fields_data;
  assert.equal(now.hp, 7); assert.equal(now.motto, 'old');
}, { settings: ON }));
