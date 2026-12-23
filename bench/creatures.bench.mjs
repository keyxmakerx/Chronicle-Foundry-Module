#!/usr/bin/env node
/**
 * Creature sync, both sides real (the system's creature fields are the
 * bench stand-in in world.mjs). Every creature page comes into Foundry on
 * its own, unless the GM chose "only when used" (a fight places it or the DM
 * presses "Add to Foundry") or stopped the page by deleting its actor.
 * Chronicle owns the stat
 * block; Foundry owns only the pull fields, and sends them back only for a
 * page that allows it, which no bench page can (no system is enabled), or
 * for a player's companion, which sends back unless the director said no.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openWorld, closeWorld, settle, recordRequests, waitFor } from './world.mjs';
import { FLAG, writes, scenario } from './scenario.mjs';

const ON = { syncCreatures: true };
const ONLY_USED = { syncCreatures: true, creatureBringIn: 'used' };
const MODULES = { modules: ['creatures'] };
const actorFor = (world, id) => world.game.actors.find((a) => a.getFlag(FLAG, 'creatureEntityId') === id);
const creatureSyncOf = (world) => world.syncManager._modules.find((m) => m.constructor.name === 'CreatureSync');

/** A page in Foundry: "Add to Foundry", then wait for its actor. */
async function added(seed, world, e) {
  await seed.addToFoundry(e.id);
  await waitFor(() => actorFor(world, e.id), 10000, `actor for ${e.name}`);
}

/** The sheet keys these scenarios write. */
const CREATURE_FIELDS = [
  { key: 'challenge_rating', type: 'text' },
  { key: 'hp', type: 'number' },
  { key: 'abilities_json', type: 'textarea' },
];

/** A creature page made in Chronicle by someone else. */
async function chronicleCreature(seed, name, fields) {
  const types = await seed.chronicle.entityTypes();
  const type = types.find((t) => t.slug === 'creature');
  assert.ok(type, 'campaign has a creature type');
  await seed.declareFields(type.id, CREATURE_FIELDS);
  const e = await seed.chronicle.post('/entities', { name, entity_type_id: type.id, is_private: false });
  if (fields) await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: fields });
  return e;
}

test('a new creature page comes in on its own, marked new and announced; one NPC actor in the creatures folder follows its edits', () => scenario('chr-creature-live', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const e = await chronicleCreature(seed, 'Skrix Webrider', { challenge_rating: '4', hp: 90 });
  await waitFor(() => actorFor(world, e.id)?.system?.cr === '4', 10000, 'actor created');
  await settle();
  assert.equal(actorFor(world, e.id).getFlag(FLAG, 'creatureNew'), true, 'marked new until a GM opens it');
  assert.ok(world.log.notifications.info.some((m) => m.includes('CHRONICLE.Creatures.BroughtInOne')), 'the GM is told it came in');
  await seed.addToFoundry(e.id);
  await settle();
  const actors = world.game.actors.filter((a) => a.name === 'Skrix Webrider');
  assert.equal(actors.length, 1);
  assert.equal(actors[0].type, 'npc');
  assert.equal(actors[0].getFlag(FLAG, 'npcEntityId'), e.id, 'NPC tools see the link');
  assert.equal(actors[0].folder?.name, 'CHRONICLE.Creatures.Folder');
  assert.equal(actors[0].system.hp, 90, 'a new actor starts from the page');

  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { challenge_rating: '5', hp: 90 } });
  await seed.chronicle.put(`/entities/${e.id}`, { name: 'Skrix the Bold' });
  await waitFor(() => actorFor(world, e.id)?.name === 'Skrix the Bold' && actorFor(world, e.id)?.system?.cr === '5', 10000, 'edits applied');
  assert.equal(actorFor(world, e.id).system.hp, 90, 'an untouched current Stamina is not rewritten');
}, { settings: ON }));

test('"only when used" keeps a new page out until "Add to Foundry"', () => scenario('chr-creature-only-used', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const e = await chronicleCreature(seed, 'Dust Imp', { challenge_rating: '1', hp: 10 });
  await settle();
  assert.ok(!actorFor(world, e.id), 'an unused page makes no actor');
  await closeWorld(world);
  await openWorld(world, MODULES);
  assert.ok(!actorFor(world, e.id), 'nor does a reopen');
  await added(seed, world, e);
  assert.equal(actorFor(world, e.id).getFlag(FLAG, 'creatureNew'), undefined, 'a page the DM sent is not marked new');
}, { settings: ONLY_USED }));

test('pages written while Foundry was closed come in on open with one notice; a reopen writes nothing', () => scenario('chr-creature-bring-in', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  await closeWorld(world);
  const a = await chronicleCreature(seed, 'Sand Hound', { challenge_rating: '1' });
  const b = await chronicleCreature(seed, 'Salt Crab', { challenge_rating: '2' });
  const notes = world.log.notifications.info.length;
  await openWorld(world, MODULES);
  assert.ok(actorFor(world, a.id) && actorFor(world, b.id), 'both came in');
  assert.equal(actorFor(world, a.id).folder?.name, 'CHRONICLE.Creatures.Folder');
  assert.deepEqual(world.log.notifications.info.slice(notes).filter((m) => m.startsWith('CHRONICLE.Creatures.BroughtIn')), ['CHRONICLE.Creatures.BroughtIn {"n":2}'], 'one notice for the batch');
  await closeWorld(world);
  const before = world.log.writes.length;
  await openWorld(world, MODULES);
  assert.deepEqual(world.log.writes.slice(before).filter((w) => w.type === 'Actor').map((w) => w.op), [], 'reopen made nothing');
}, { settings: ON }));

test('deleting a creature asks: stopped stays out until used, kept comes back on open; the page stays in Chronicle', () => scenario('fvtt-creature-delete', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const stop = await chronicleCreature(seed, 'Glass Adder', { challenge_rating: '1' });
  const keep = await chronicleCreature(seed, 'Carrion Kite', { challenge_rating: '1' });
  await waitFor(() => actorFor(world, stop.id) && actorFor(world, keep.id), 10000, 'both came in');
  await settle();
  // Deletes close together are asked about together, so each waits out the batch.
  const batch = () => new Promise((r) => setTimeout(r, 500));
  world.answerChoice = { action: 'stop' };
  await actorFor(world, stop.id).delete();
  await batch();
  await settle();
  world.answerChoice = { action: 'keep' };
  await actorFor(world, keep.id).delete();
  await batch();
  await settle();
  delete world.answerChoice;
  assert.ok((await seed.chronicle.get(`/entities/${stop.id}`))?.id, 'the page is not deleted');

  await seed.chronicle.put(`/entities/${stop.id}/fields`, { fields_data: { challenge_rating: '2' } });
  await settle();
  assert.ok(!actorFor(world, stop.id), 'an edit does not bring a stopped page back');
  await closeWorld(world);
  await openWorld(world, MODULES);
  assert.ok(!actorFor(world, stop.id), 'nor does a reopen');
  assert.ok(actorFor(world, keep.id), 'the kept one came back');

  await added(seed, world, stop);
  assert.ok(!JSON.parse(world.game.settings.get('chronicle-sync', 'syncExclusions')).excludedEntities.includes(stop.id), '"Add to Foundry" takes it off the stop list');
}, { settings: ON }));

test('switching Sync Creatures on mid-session starts it without a reload and brings the pages in', () => scenario('fvtt-creature-switch-on', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const e = await chronicleCreature(seed, 'Dry-country Stalker', { challenge_rating: '2' });
  await settle();
  assert.ok(!actorFor(world, e.id), 'off: no actor');
  await world.game.settings.set('chronicle-sync', 'syncCreatures', true);
  await world.syncManager.startCreatureSync();
  await settle();
  assert.ok(actorFor(world, e.id), 'on: the page came in');
}, { settings: { syncCreatures: false } }));

test('a campaign\'s own "creature" category is used when the system names another preset', () => scenario('chr-creature-own-category', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const cs = creatureSyncOf(world);
  const load = cs._loadDefs.bind(cs);
  cs._loadDefs = async (api) => ({ ...(await load(api)), preset_slug: 'drawsteel-creature' });
  await cs.init(world.syncManager.api);
  assert.ok(cs.canMakeActors, 'creature sync runs');
  const e = await chronicleCreature(seed, 'Dry-country Stalker', { challenge_rating: '1' });
  await waitFor(() => actorFor(world, e.id), 10000, 'the page came in');
}, { settings: ON }));

test('a Foundry Stamina change stays in Foundry while the page does not allow sending back', () => scenario('fvtt-creature-edit', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const e = await chronicleCreature(seed, 'Goblin Sniper', { challenge_rating: '1', hp: 15 });
  await added(seed, world, e);
  await settle();
  const actor = actorFor(world, e.id);
  const reqs = await recordRequests(async () => {
    await actor.update({ 'system.hp': 4, 'system.cr': '9' });
    await settle();
  });
  assert.deepEqual(writes(reqs).map((r) => `${r.method} ${r.url}`), [], 'nothing sent back');
  assert.equal((await seed.chronicle.get(`/entities/${e.id}`)).fields_data?.hp, 15);
}, { settings: ON }));

test("a player's companion sends its Foundry Stamina back to its page, with no setting needed", () => scenario('fvtt-companion-edit', async ({ seed, world }) => {
  await seed.enableClaiming();
  world.game.users.set('benchPlayer00001', { id: 'benchPlayer00001', name: 'Bench Player', isGM: false, role: 1, flags: {} });
  await openWorld(world, MODULES);
  const list = await seed.chronicle.get('/members');
  const member = (Array.isArray(list) ? list : list.data).find((m) => m.display_name === seed.displayName);
  const memberId = String(member.user_id ?? member.id);
  await world.game.settings.set('chronicle-sync', 'userMappings', JSON.stringify({ [memberId]: 'benchPlayer00001' }));

  const types = await seed.chronicle.entityTypes();
  const heroType = types.find((t) => t.slug === 'character' || /character/i.test(t.name));
  const hero = await seed.chronicle.post('/entities', { name: 'Sela', entity_type_id: heroType.id, is_private: false });
  await seed.assignOwner(hero.id, memberId);
  const e = await chronicleCreature(seed, 'Ash the Wolf', { challenge_rating: '1', hp: 20 });
  await seed.tieCompanion(e.id, hero.id);
  await added(seed, world, e);
  const actor = actorFor(world, e.id);
  await waitFor(() => actor.ownership.benchPlayer00001 === 3, 10000, 'the player owns the companion');
  await settle();

  const reqs = await recordRequests(async () => {
    await actor.update({ 'system.hp': 12, 'system.cr': '9' });
    await settle();
  });
  const sent = writes(reqs).filter((r) => r.method === 'PUT' && r.url.endsWith(`/entities/${e.id}/fields`));
  assert.equal(sent.length, 1, 'one send-back');
  assert.deepEqual(JSON.parse(sent[0].body).fields_data, { hp: 12 }, 'only the pull field goes; the stat block stays Chronicle\'s');
  const page = await seed.chronicle.get(`/entities/${e.id}`);
  assert.equal(page.fields_data?.hp, 12);
  assert.equal(page.fields_data?.challenge_rating, '1');
}, { settings: ON }));

test('creatures changed or removed while Foundry was closed catch up on open; actors are kept, and a second open writes nothing', () => scenario('chr-creature-offline', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const a = await chronicleCreature(seed, 'Ogre', { challenge_rating: '2' });
  const b = await chronicleCreature(seed, 'Gone Wolf', { challenge_rating: '1' });
  await added(seed, world, a);
  await added(seed, world, b);
  await settle();
  await closeWorld(world);

  await seed.chronicle.put(`/entities/${a.id}/fields`, { fields_data: { challenge_rating: '3' } });
  await seed.chronicle.del(`/entities/${b.id}`);
  await openWorld(world, MODULES);
  assert.equal(actorFor(world, a.id).system.cr, '3');
  const kept = world.game.actors.filter((x) => x.name === 'Gone Wolf');
  assert.equal(kept.length, 1, 'actor kept');
  assert.ok(!kept[0].getFlag(FLAG, 'creatureEntityId'), 'actor unlinked');
  await closeWorld(world);

  const before = world.log.writes.length;
  const again = await recordRequests(async () => { await openWorld(world, MODULES); });
  assert.deepEqual(world.log.writes.slice(before).filter((w) => w.type === 'Actor').map((w) => `${w.op} ${JSON.stringify(w.change || {})}`), [], 'second open wrote no actor');
  assert.deepEqual(writes(again).map((r) => `${r.method} ${r.url}`), [], 'second open wrote nothing in Chronicle');
}, { settings: ON }));

const BITE = { name: 'Bite', type: 'signature', keywords: ['Melee', 'Strike'], distance: 'Melee 1', target: 'One creature', power_roll: '2d10 + 2', tier1: '3 damage', tier2: '5 damage', tier3: '7 damage; M < 2 {@condition bleeding} ({@duration save-ends|save ends})' };
const GAZE = { name: 'Gaze', type: 'action', keywords: ['Magic'], distance: '3 burst', target: 'Each enemy in the area', power_roll: '2d10 + 2', tier1: 'I < 0 dazed (save ends)', tier2: 'I < 1 dazed (save ends)', tier3: 'I < 2 dazed (save ends)' };
const ROAR = { name: 'Roar', type: 'maneuver', distance: 'Self', target: 'Self', effect: 'Each enemy within 2 is frightened.' };
const abilities = (actor) => actor.items.filter((i) => i.type === 'ability');

test('under Draw Steel a creature\'s abilities become ability items; the GM\'s own ability stays and a reopen writes nothing', () => scenario('chr-creature-abilities', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const e = await chronicleCreature(seed, 'Cave Drake', { challenge_rating: '3', abilities_json: JSON.stringify([BITE, GAZE]) });
  await seed.addToFoundry(e.id);
  await waitFor(() => actorFor(world, e.id) && abilities(actorFor(world, e.id)).length === 2, 10000, 'abilities made');
  await settle();
  const actor = actorFor(world, e.id);
  const bite = abilities(actor).find((i) => i.name === 'Bite');
  assert.equal(bite.system.distance.type, 'melee');
  assert.equal(bite.system.power.roll.formula, '2');
  assert.deepEqual(Object.values(bite.system.power.effects).map((x) => x.type), ['damage', 'applied']);
  const gazeId = abilities(actor).find((i) => i.name === 'Gaze').id;

  // The GM adds their own Roar; Chronicle then adds a Roar and changes Bite.
  await actor.createEmbeddedDocuments('Item', [{ name: 'Roar', type: 'ability', system: {} }]);
  await settle();
  const reqs = await recordRequests(async () => {
    await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { challenge_rating: '3', abilities_json: JSON.stringify([{ ...BITE, tier1: '4 damage' }, GAZE, ROAR]) } });
    await waitFor(() => abilities(actorFor(world, e.id)).find((i) => i.name === 'Bite')?.system.power.effects && Object.values(abilities(actorFor(world, e.id)).find((i) => i.name === 'Bite').system.power.effects)[0].damage.tier1.value === '4', 10000, 'Bite rebuilt');
    await settle();
  });
  const names = abilities(actorFor(world, e.id)).map((i) => i.name).sort();
  assert.deepEqual(names, ['Bite', 'Gaze', 'Roar'], 'no second Roar beside the GM\'s');
  assert.ok(!abilities(actorFor(world, e.id)).find((i) => i.name === 'Roar').getFlag(FLAG, 'creatureAbility'), 'the GM\'s Roar is untouched');
  assert.equal(abilities(actorFor(world, e.id)).find((i) => i.name === 'Gaze').id, gazeId, 'an unchanged ability is not rebuilt');
  assert.deepEqual(writes(reqs).map((r) => `${r.method} ${r.url}`).filter((w) => !w.includes(`/entities/${e.id}/fields`)), [], 'nothing sent to Chronicle');
  await closeWorld(world);

  // A live fields edit's broadcast carries the page's previous updated_at, so
  // the reopen may still refresh the actor's version flag; it must not touch
  // the abilities.
  const before = world.log.writes.length;
  await openWorld(world, MODULES);
  const again = world.log.writes.slice(before).filter((w) => w.type === 'Item'
    || (w.type === 'Actor' && JSON.stringify(w.change?.flags ?? {}) !== JSON.stringify({ [FLAG]: { creatureUpdatedAt: w.change?.flags?.[FLAG]?.creatureUpdatedAt } })));
  assert.deepEqual(again.map((w) => `${w.op} ${w.type} ${JSON.stringify(w.change || {})}`), [], 'reopen left the abilities alone');
}, { settings: ON, systemId: 'draw-steel' }));

test('under another system no ability items are made', () => scenario('chr-creature-abilities-other-system', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const e = await chronicleCreature(seed, 'Plain Drake', { challenge_rating: '3', abilities_json: JSON.stringify([BITE]) });
  await seed.addToFoundry(e.id);
  await waitFor(() => actorFor(world, e.id)?.system?.cr === '3', 10000, 'actor created');
  await settle();
  assert.equal(abilities(actorFor(world, e.id)).length, 0);
}, { settings: ON }));

test('under "only when used", "Add to Foundry" pressed while the world was closed makes the actor on open; an actor the GM then deletes stays deleted until used again', () => scenario('chr-creature-add-offline', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  await settle();
  await closeWorld(world);

  const e = await chronicleCreature(seed, 'Night Hag', { challenge_rating: '7' });
  const quiet = await chronicleCreature(seed, 'Unused Imp', { challenge_rating: '1' });
  await seed.addToFoundry(e.id);
  await openWorld(world, MODULES);
  await waitFor(() => actorFor(world, e.id)?.system?.cr === '7', 10000, 'actor made on open');
  assert.ok(!actorFor(world, quiet.id), 'a page made while closed and not used makes no actor');

  await actorFor(world, e.id).delete();
  await settle();
  await closeWorld(world);
  await openWorld(world, MODULES);
  await settle();
  assert.ok(!actorFor(world, e.id), 'a deleted actor does not come back on open');

  // A fight places it: the actor is made again.
  const placed = await creatureSyncOf(world).ensureActor(e.id);
  assert.equal(placed?.getFlag(FLAG, 'creatureEntityId'), e.id, 'a fight makes it again');
}, { settings: ONLY_USED }));

/** An actor a player owns, not linked to any page. */
const petOf = (name) => Actor.create({ name, type: 'npc', system: { hp: 5 }, ownership: { default: 0, benchPlayer00001: 3 } });
const point = (world, actor, id) => world.asPlayer(() => actor.update({ [`flags.${FLAG}.creatureEntityId`]: id }));
/** The page's fields as sent by this Foundry, none when the list is empty. */
const sentTo = (reqs, id) => writes(reqs).filter((r) => r.url.startsWith(`/entities/${id}`)).map((r) => `${r.method} ${r.url}`);

test('only sync links a creature: a player\'s change is undone at once, nothing crosses, and the page still gets its own actor', () => scenario('creature-relink-live', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const e = await chronicleCreature(seed, 'Pale Warden', { challenge_rating: '9', hp: 80 });
  await settle();
  assert.ok(!actorFor(world, e.id), 'no actor yet');
  const pet = await petOf('Biscuit');

  const reqs = await recordRequests(async () => {
    await point(world, pet, e.id);
    await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { challenge_rating: '10', hp: 80 } });
    await settle();
    await pet.update({ 'system.hp': 1 });
    await settle();
  });
  assert.equal(pet.name, 'Biscuit');
  assert.equal(pet.system.cr, undefined, 'no stat block arrived');
  assert.deepEqual(sentTo(reqs, e.id), []);
  assert.equal(pet.getFlag(FLAG, 'creatureEntityId'), undefined, 'undone');
  assert.ok(world.log.notifications.warn.some((m) => m.includes('PlayerLinkUndone')), 'the GM is told');

  await seed.addToFoundry(e.id);
  await waitFor(() => actorFor(world, e.id), 10000, 'its own actor');
  await settle();
  assert.notEqual(actorFor(world, e.id).id, pet.id);
  assert.equal(actorFor(world, e.id).system.cr, '10');
  await closeWorld(world);
  await openWorld(world, MODULES);
  assert.equal(actorFor(world, e.id)?.system.cr, '10', 'the link a GM\'s sync made stands on the next open');
}, { settings: ONLY_USED }));

test('an actor a player makes with a creature link on it arrives unlinked', () => scenario('creature-relink-create', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const e = await chronicleCreature(seed, 'Moss Queen', { challenge_rating: '6' });
  await settle();
  // A player's client can send sync's own write options too.
  const made = await world.asPlayer(() => Actor.create(
    { name: 'Twig', type: 'npc', flags: { [FLAG]: { creatureEntityId: e.id } } }, { chronicleSync: true, chronicleSyncApply: true },
  ));
  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { challenge_rating: '7' } });
  await settle();
  assert.equal(made.system?.cr, undefined, 'no stat block arrived');
  assert.equal(made.getFlag(FLAG, 'creatureEntityId'), undefined, 'undone');
}, { settings: ONLY_USED }));

test('a creature link a player changes while no GM is online is undone on the next open; the ones sync made stand', () => scenario('creature-relink-offline', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const kept = await chronicleCreature(seed, 'Old Drake', { challenge_rating: '4' });
  const other = await chronicleCreature(seed, 'Far Lich', { challenge_rating: '20', hp: 300 });
  await added(seed, world, kept);
  const pet = await petOf('Crumb');
  await settle();
  await closeWorld(world);

  await point(world, pet, other.id);
  const reqs = await recordRequests(async () => { await openWorld(world, MODULES); await settle(); });
  assert.equal(pet.system.cr, undefined, 'no stat block arrived');
  assert.deepEqual(sentTo(reqs, other.id), []);
  assert.equal(pet.getFlag(FLAG, 'creatureEntityId'), undefined, 'undone');
  assert.ok(actorFor(world, kept.id), 'a link sync made stands');
}, { settings: ONLY_USED }));

test('the first open after an update keeps every creature link that is already there', () => scenario('creature-relink-first-open', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const a = await chronicleCreature(seed, 'Cave Bear', { challenge_rating: '2' });
  await added(seed, world, a);
  await settle();
  await closeWorld(world);
  // What a module from before creature links were recorded leaves behind.
  await world.game.settings.set('chronicle-sync', 'linkRecord', { v: 1, links: [] });
  await openWorld(world, MODULES);
  assert.ok(actorFor(world, a.id), 'kept on the first open');
  await closeWorld(world);
  await openWorld(world, MODULES);
  assert.ok(actorFor(world, a.id), 'and on the next');
  assert.ok(!world.log.notifications.warn.some((m) => m.includes('LinksUndoneOnConnect')), 'nothing was undone');
}, { settings: ON }));
