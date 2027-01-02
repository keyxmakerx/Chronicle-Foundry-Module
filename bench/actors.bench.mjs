#!/usr/bin/env node
/**
 * Character sync, both sides real (the game-system field mapping is the
 * bench adapter in world.mjs). Same end-of-scenario checks as journals, plus
 * no duplicate actors and no character turned into a journal.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openWorld, closeWorld, settle, recordRequests, waitFor, traffic, benchAdapter, benchHeroConfig } from './world.mjs';
import { FLAG, writes, scenario } from './scenario.mjs';
import { CHRONICLE_URL } from './chronicle.mjs';

const ON = { syncCharacters: true };
const MODULES = { modules: ['journals', 'actors'] };
const actorFor = (world, id) => world.game.actors.find((a) => a.getFlag(FLAG, 'entityId') === id);

/** The sheet keys these scenarios write, on either side. */
const CHARACTER_FIELDS = [
  { key: 'hp', type: 'number' },
  { key: 'ancestry', type: 'text' },
  { key: 'kit', type: 'text' },
  { key: 'subclass', type: 'text' },
  { key: 'skills_json', type: 'text' },
  { key: 'languages_json', type: 'text' },
  { key: 'perks_json', type: 'text' },
  { key: 'ancestry_choices_json', type: 'text' },
  { key: 'titles_json', type: 'text' },
  { key: 'weapons_json', type: 'text' },
  { key: 'abilities_json', type: 'text' },
];

/** A character made in Chronicle by someone else. */
async function chronicleCharacter(seed, name, hp) {
  const types = await seed.chronicle.entityTypes();
  const type = types.find((t) => t.slug === 'character' || /character/i.test(t.name));
  assert.ok(type, 'campaign has a character type');
  await seed.declareFields(type.id, CHARACTER_FIELDS);
  const e = await seed.chronicle.post('/entities', { name, entity_type_id: type.id, is_private: false });
  if (hp !== undefined) await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { hp } });
  return e;
}

test('a character made in Chronicle while Foundry is open becomes one actor, not a journal', () => scenario('chr-character-live', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const e = await chronicleCharacter(seed, 'Mira Vale', 9);
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await settle();
  assert.equal(world.game.actors.filter((a) => a.name === 'Mira Vale').length, 1);
  assert.equal(world.game.journal.filter((j) => j.name === 'Mira Vale').length, 0);
}, { settings: ON }));

test('characters changed while Foundry was closed update on open from the feed, and a second open writes nothing', () => scenario('chr-character-offline', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const a = await chronicleCharacter(seed, 'Orin', 10);
  const b = await chronicleCharacter(seed, 'Tess', 8);
  const c = await chronicleCharacter(seed, 'Untouched', 5);
  await waitFor(() => actorFor(world, a.id) && actorFor(world, b.id) && actorFor(world, c.id), 10000, 'actors created');
  await settle();
  await closeWorld(world);

  await seed.chronicle.put(`/entities/${a.id}/fields`, { fields_data: { hp: 3 } });
  await seed.chronicle.put(`/entities/${b.id}`, { name: 'Tess the Bold' });

  const before = world.log.writes.length;
  const reqs = await recordRequests(async () => { await openWorld(world, MODULES); });
  const gets = reqs.filter((r) => r.method === 'GET').map((r) => r.url);
  assert.deepEqual(gets.filter((u) => u.startsWith('/entities?')), [], 'did not list every character');
  assert.equal(actorFor(world, a.id).system.hp, 3);
  assert.equal(actorFor(world, b.id).name, 'Tess the Bold');
  // Its data must not be written. A flag-only refresh of the recorded
  // version is allowed.
  const cId = actorFor(world, c.id).id;
  const dataWrites = world.log.writes.slice(before)
    .filter((w) => w.id === cId && Object.keys(w.change || {}).some((k) => k !== 'flags' && k !== '_id'));
  assert.deepEqual(dataWrites.map((w) => `${w.op} ${JSON.stringify(w.change)}`), [], 'untouched actor data not written');
  await closeWorld(world);

  const before2 = world.log.writes.length;
  const again = await recordRequests(async () => { await openWorld(world, MODULES); });
  assert.deepEqual(world.log.writes.slice(before2).filter((w) => w.type === 'Actor').map((w) => `${w.op} ${JSON.stringify(w.change || {})}`), [], 'second open wrote no actor');
  assert.deepEqual(writes(again).map((r) => `${r.method} ${r.url}`), [], 'second open wrote nothing in Chronicle');
}, { settings: ON }));

test('a character made in Chronicle while Foundry was closed gets its actor on open, and a second open makes no other', () => scenario('chr-character-made-offline', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  await closeWorld(world);
  const e = await chronicleCharacter(seed, 'Late Arrival', 11);

  await openWorld(world, MODULES);
  const actor = actorFor(world, e.id);
  assert.ok(actor, 'actor made on open');
  assert.equal(actor.system.hp, 11, 'with the character\'s fields');
  assert.equal(world.game.journal.filter((j) => j.name === 'Late Arrival').length, 0, 'not a journal');
  await closeWorld(world);

  const before = world.log.writes.length;
  const again = await recordRequests(async () => { await openWorld(world, MODULES); });
  assert.equal(world.game.actors.filter((a) => a.name === 'Late Arrival').length, 1, 'still one actor');
  assert.deepEqual(world.log.writes.slice(before).filter((w) => w.type === 'Actor' && w.op === 'create').map((w) => w.change?.name), [], 'second open made no actor');
  assert.deepEqual(writes(again).map((r) => `${r.method} ${r.url}`), [], 'second open wrote nothing in Chronicle');
}, { settings: ON }));

test('a character made while Foundry was closed is brought in on a full rescan too', () => scenario('chr-character-made-offline-full', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  await closeWorld(world);
  const e = await chronicleCharacter(seed, 'Rescan Arrival', 6);
  // No saved cursor: the connect lists every character instead of reading the feed.
  await world.game.settings.set('chronicle-sync', 'changeFeedCursor', null);
  await openWorld(world, MODULES);
  assert.ok(actorFor(world, e.id), 'actor made on open');
  assert.equal(world.game.actors.filter((a) => a.name === 'Rescan Arrival').length, 1);
}, { settings: ON }));

test('an actor the GM deletes here, keeping its character in Chronicle, is not made again on open', () => scenario('fvtt-character-delete-kept', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const e = await chronicleCharacter(seed, 'Benched', 5);
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await settle();
  world.answerConfirm = false;
  await actorFor(world, e.id).delete();
  await settle();
  assert.ok(await seed.chronicle.get(`/entities/${e.id}`), 'character kept in Chronicle');
  await closeWorld(world);
  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { hp: 2 } });

  await openWorld(world, MODULES);
  assert.equal(world.game.actors.filter((a) => a.name === 'Benched').length, 0, 'not made again');
}, { settings: ON }));

test('a character deleted in Chronicle while Foundry was closed unlinks its actor and keeps it', () => scenario('chr-character-delete', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const e = await chronicleCharacter(seed, 'Gone Hero', 4);
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await settle();
  await closeWorld(world);
  await seed.chronicle.del(`/entities/${e.id}`);
  await openWorld(world, MODULES);
  const kept = world.game.actors.filter((a) => a.name === 'Gone Hero');
  assert.equal(kept.length, 1, 'actor kept');
  assert.ok(!kept[0].getFlag(FLAG, 'entityId'), 'actor unlinked');
}, { settings: ON }));

test('a Foundry HP edit reaches Chronicle once and is not re-applied on reopen', () => scenario('fvtt-character-edit', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const e = await chronicleCharacter(seed, 'Brann', 20);
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await settle();
  const actor = actorFor(world, e.id);
  const reqs = await recordRequests(async () => {
    await actor.update({ 'system.hp': 12 });
    await settle();
  });
  assert.equal((await seed.chronicle.get(`/entities/${e.id}`)).fields_data?.hp, 12);
  assert.equal(writes(reqs).filter((r) => r.url === `/entities/${e.id}/fields`).length, 1, 'one fields push');
  await closeWorld(world);

  const before = world.log.writes.length;
  await openWorld(world, MODULES);
  assert.deepEqual(world.log.writes.slice(before).filter((w) => w.id === actor.id).map((w) => `${w.op} ${JSON.stringify(w.change || {})}`), [], 'own push not re-applied');
  assert.equal(actor.system.hp, 12);
}, { settings: ON }));

test('with live sync off, a sheet edit and a Chronicle edit to one character both wait for Sync now', () => scenario('hold-character', async ({ seed, world }) => {
  const sm = await openWorld(world, MODULES);
  const e = await chronicleCharacter(seed, 'Odalys', 20);
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await settle();
  const actor = actorFor(world, e.id);
  await world.game.settings.set('chronicle-sync', 'autoSync', false);

  const reqs = await recordRequests(async () => {
    await actor.update({ 'system.hp': 9 });
    await seed.chronicle.put(`/entities/${e.id}`, { name: 'Odalys the Bold' });
    await settle();
  });
  assert.deepEqual(writes(reqs).map((r) => `${r.method} ${r.url}`), [], 'nothing was sent while waiting');
  assert.equal((await seed.chronicle.get(`/entities/${e.id}`)).fields_data?.hp, 20);
  assert.equal(actor.name, 'Odalys', 'Chronicle\'s edit waits');
  assert.equal(sm.heldCounts().foundry, 1);

  const result = await sm.syncNow();
  await settle();
  assert.equal(result.sent, 1);
  assert.equal(result.failed, 0);
  const page = await seed.chronicle.get(`/entities/${e.id}`);
  assert.equal(page.fields_data?.hp, 9, 'the sheet edit arrived');
  assert.equal(page.name, 'Odalys the Bold', 'and did not undo Chronicle\'s edit');
  assert.equal(actor.name, 'Odalys the Bold', 'Chronicle\'s edit arrived');
  assert.equal(actor.system.hp, 9);
  assert.equal(sm.heldCounts().foundry, 0);
}, { settings: ON }));

test('a player\'s HP edit on the character they claimed reaches Chronicle and survives the next Chronicle change; on a character they have not claimed it is not sent', () => scenario('fvtt-player-edit', async ({ seed, world }) => {
  await seed.enableClaiming();
  await openWorld(world, MODULES);
  const members = await seed.chronicle.get('/members');
  const member = (Array.isArray(members) ? members : members.data).find((m) => m.display_name === seed.displayName);
  const memberId = String(member.user_id ?? member.id);
  await world.game.settings.set('chronicle-sync', 'userMappings', JSON.stringify({ [memberId]: 'benchPlayer00001' }));

  const mine = await chronicleCharacter(seed, 'Sela', 20);
  const other = await chronicleCharacter(seed, 'Not Sela', 20);
  await waitFor(() => actorFor(world, mine.id) && actorFor(world, other.id), 10000, 'actors created');
  await seed.assignOwner(mine.id, memberId);
  await settle();

  const actor = actorFor(world, mine.id);
  await world.asPlayer(() => actor.update({ 'system.hp': 7 }));
  await settle();
  assert.equal((await seed.chronicle.get(`/entities/${mine.id}`)).fields_data?.hp, 7, 'the player\'s edit is in Chronicle');
  await seed.chronicle.put(`/entities/${mine.id}/fields`, { fields_data: { ancestry: 'Elf' } });
  await settle();
  assert.equal(actor.system.hp, 7, 'the edit survives the next Chronicle change');

  const reqs = await recordRequests(async () => {
    await world.asPlayer(() => actorFor(world, other.id).update({ 'system.hp': 3 }));
    await settle();
  });
  assert.deepEqual(writes(reqs).map((r) => `${r.method} ${r.url}`), [], 'nothing is written for a character the player has not claimed');
  assert.equal((await seed.chronicle.get(`/entities/${other.id}`)).fields_data?.hp, 20);
}, { settings: ON }));

test('a player\'s Victories added in Foundry reach Chronicle and ring the Director\'s bell; a respite banked in Chronicle comes back to the actor; the GM\'s own fix rings nothing', () => scenario('fvtt-player-progression', async ({ seed, world }) => {
  await seed.enableClaiming();
  const player = await seed.addPlayer();
  await openWorld(world, MODULES);
  await world.game.settings.set('chronicle-sync', 'userMappings', JSON.stringify({ [player.userId]: 'benchPlayer00001' }));

  // Victories and XP as a system declares them for play: the hero's player
  // changes them, and a change rings the Directors' bell.
  const types = await seed.chronicle.entityTypes();
  const type = types.find((t) => t.slug === 'character' || /character/i.test(t.name));
  const play = { edit: 'owner', kind: 'counter', min: 0, step: 1, bell: true };
  await seed.declareFields(type.id, [
    { key: 'victories', label: 'Victories', type: 'number', play },
    { key: 'xp', label: 'XP', type: 'number', play },
  ]);
  const hero = await chronicleCharacter(seed, 'Sela', 20);
  await seed.chronicle.put(`/entities/${hero.id}/fields`, { fields_data: { victories: 2, xp: 4 } });
  await waitFor(() => actorFor(world, hero.id)?.system?.hero?.xp === 4, 10000, 'actor created with its progression');
  await seed.assignOwner(hero.id, player.userId);
  await settle();
  const actor = actorFor(world, hero.id);
  const bells = async () => (await seed.ownerNotifications()).filter((n) => n.link?.endsWith(`/entities/${hero.id}`));

  await world.asPlayer(() => actor.update({ 'system.hero.victories': 3 }));
  await settle();
  assert.equal((await seed.chronicle.get(`/entities/${hero.id}`)).fields_data?.victories, 3, 'the player\'s victory is in Chronicle');
  const rung = await bells();
  assert.equal(rung.length, 1, 'one bell for the hero');
  assert.match(rung[0].message, new RegExp(`${player.displayName} changed Sela`), 'the bell names the player and the hero');
  assert.match(rung[0].detail || '', /Victories: 2 → 3/, 'the bell says what changed');

  // A respite banked on the sheet: Victories become XP in one save.
  const reqs = await recordRequests(async () => {
    await seed.chronicle.put(`/entities/${hero.id}/fields`, { fields_data: { victories: 0, xp: 7 } });
    await settle();
  });
  assert.equal(actor.system.hero.victories, 0, 'the bank reaches the actor');
  assert.equal(actor.system.hero.xp, 7);
  assert.deepEqual(writes(reqs).filter((r) => r.url.startsWith(`/entities/${hero.id}`)).map((r) => `${r.method} ${r.url}`), [], 'nothing is pushed back');

  // The GM correcting a number in Foundry stores it and rings nothing new.
  await actor.update({ 'system.hero.xp': 8 });
  await settle();
  assert.equal((await seed.chronicle.get(`/entities/${hero.id}`)).fields_data?.xp, 8, 'the GM\'s fix is in Chronicle');
  const after = await bells();
  assert.equal(after.length, 1, 'still one bell');
  assert.doesNotMatch(after[0].detail || '', /XP/, 'the GM\'s own fix is not in the bell');
}, { settings: ON }));

test('a Chronicle ancestry pick swaps the actor\'s ancestry item from a compendium, and a custom kit becomes a plain item, with nothing pushed back', () => scenario('chr-identity-items', async ({ seed, world }) => {
  const modules = { modules: ['journals', 'actors', 'items'] };
  // An installed system compendium holding Dwarf; "Homebrew Kit" is nowhere.
  const dwarf = { name: 'Dwarf', type: 'ancestry', toObject: () => ({ _id: 'packDwarf', name: 'Dwarf', type: 'ancestry', system: { size: 'medium' } }) };
  world.game.packs = [{
    collection: 'bench.ancestries', documentName: 'Item', metadata: { packageType: 'system' },
    getIndex: async () => [{ _id: 'packDwarf', name: 'Dwarf', type: 'ancestry' }],
    getDocument: async () => dwarf,
  }];
  await openWorld(world, modules);
  const e = await chronicleCharacter(seed, 'Hild', 10);
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await settle();
  const actor = actorFor(world, e.id);
  await actor.createEmbeddedDocuments('Item', [{ name: 'Human', type: 'ancestry' }, { name: 'Censor', type: 'class' }], { chronicleSyncApply: true });
  await settle();

  const before = world.log.writes.length;
  const reqs = await recordRequests(async () => {
    await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { ancestry: 'dwarf', kit: 'Homebrew Kit' } });
    await waitFor(() => actor.items.find((i) => i.type === 'kit'), 10000, 'kit item made');
    await settle();
  });

  const ancestry = actor.items.filter((i) => i.type === 'ancestry');
  assert.deepEqual(ancestry.map((i) => i.name), ['Dwarf'], 'old ancestry replaced by the compendium one');
  assert.equal(ancestry[0].system.size, 'medium', 'it is the compendium item\'s data');
  assert.equal(actor.items.filter((i) => i.type === 'class').length, 1, 'class untouched');
  const kit = actor.items.find((i) => i.type === 'kit');
  assert.equal(kit.name, 'Homebrew Kit');
  assert.equal(kit.getFlag(FLAG, 'chronicleMade'), true);
  assert.deepEqual(
    writes(reqs).filter((r) => !/^\/(sync|entities\/[^/]+\/fields)/.test(r.url)).map((r) => `${r.method} ${r.url}`),
    [], 'nothing pushed back for the item changes',
  );
  assert.equal((await seed.chronicle.get(`/entities/${e.id}`)).fields_data?.ancestry, 'dwarf', 'Chronicle value untouched');
  const itemWrites = world.log.writes.slice(before).filter((w) => w.type === 'Item');
  assert.deepEqual(itemWrites.map((w) => w.op).sort(), ['create', 'create', 'delete']);

  // The same pick arriving again changes nothing.
  const again = world.log.writes.length;
  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { ancestry: 'Dwarf' } });
  await settle();
  assert.deepEqual(world.log.writes.slice(again).filter((w) => w.type === 'Item'), [], 'no item churn on a repeat');
  await closeWorld(world);
}, { settings: ON }));

test('an origin item added, swapped or removed on the sheet in Foundry reaches Chronicle with no other edit', () => scenario('fdy-identity-item-push', async ({ seed, world }) => {
  await openWorld(world, { modules: ['journals', 'actors', 'items'] });
  const e = await chronicleCharacter(seed, 'Orla', 10);
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await settle();
  const actor = actorFor(world, e.id);
  const ancestry = async () => (await seed.chronicle.get(`/entities/${e.id}`)).fields_data?.ancestry;

  // The GM drags an ancestry onto the sheet: no actor field changes.
  await actor.createEmbeddedDocuments('Item', [{ name: 'Dwarf', type: 'ancestry' }]);
  await settle();
  assert.equal(await ancestry(), 'Dwarf', 'ancestry pushed');

  // Swapped for another: the old one goes, the new one arrives.
  const old = actor.items.find((i) => i.type === 'ancestry');
  await actor.deleteEmbeddedDocuments('Item', [old.id]);
  await actor.createEmbeddedDocuments('Item', [{ name: 'Orc', type: 'ancestry' }]);
  await settle();
  assert.equal(await ancestry(), 'Orc', 'swap pushed');

  // Removed with nothing in its place: Chronicle drops the pick too.
  await actor.deleteEmbeddedDocuments('Item', [actor.items.find((i) => i.type === 'ancestry').id]);
  await settle();
  assert.equal((await ancestry()) ?? '', '', 'removal pushed');
  assert.equal(actor.items.filter((i) => i.type === 'ancestry').length, 0, 'the clear does not come back as an item');
  await closeWorld(world);
}, { settings: ON }));

test('a conduit\'s two domains added on the sheet in Foundry both reach Chronicle, over a lone domain Chronicle held', () => scenario('fdy-two-domains-push', async ({ seed, world }) => {
  await openWorld(world, { modules: ['journals', 'actors', 'items'] });
  const e = await chronicleCharacter(seed, 'Tyne', 18);
  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { subclass: 'Love' } });
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await settle();
  const actor = actorFor(world, e.id);
  const subclass = async () => (await seed.chronicle.get(`/entities/${e.id}`)).fields_data?.subclass;

  await actor.createEmbeddedDocuments('Item', [{ name: 'Life', type: 'subclass' }]);
  await actor.createEmbeddedDocuments('Item', [{ name: 'Love', type: 'subclass' }]);
  await settle();
  assert.equal(await subclass(), 'Life, Love', 'both domains pushed');
  await closeWorld(world);
}, { settings: ON }));

// Two tiny, different real PNGs: Chronicle checks the bytes and gives
// identical bytes one media id.
const PNGS = [
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGM4IScHRAwQCgAfJgQRoo8irwAAAABJRU5ErkJggg==',
].map((b) => Buffer.from(b, 'base64'));

test('a portrait and token chosen for a hero in Foundry become the Chronicle page\'s picture and token, and do not come back as copies', () => scenario('fdy-hero-pictures-push', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const e = await chronicleCharacter(seed, 'Tyne', 18);
  // A hero category's token picture field, as the Draw Steel package declares it.
  await seed.declareFields(e.entity_type_id, [{ key: 'token_image', label: 'Token picture', type: 'string' }]);
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await settle();
  const actor = actorFor(world, e.id);
  const portrait = 'worlds/bench-world/heroes/tyne.png';
  const token = 'worlds/bench-world/heroes/tyne-token.png';
  for (const [i, path] of [portrait, token].entries()) {
    const blob = new Blob([PNGS[i]], { type: 'image/png' });
    world.files.set(path, { size: blob.size, type: blob.type, blob });
  }
  // Another site's picture is never fetched.
  await actor.update({ img: 'https://example.com/tyne.png' });
  await settle();
  assert.equal((await seed.chronicle.get(`/entities/${e.id}`)).image_path ?? '', '', 'an outside picture is not sent');

  await actor.update({ img: portrait, prototypeToken: { texture: { src: token } } });
  await settle();
  const page = await seed.chronicle.get(`/entities/${e.id}`);
  assert.match(page.image_path ?? '', /\S/, 'the portrait became the page picture');
  assert.match(page.fields_data?.token_image ?? '', /\S/, 'the token became the page token');
  assert.notEqual(page.image_path, page.fields_data.token_image, 'two different pictures');
  assert.equal(actor.img, portrait, 'the portrait file stays');
  assert.equal(actor.prototypeToken.texture.src, token, 'the token file stays');
  assert.ok(![...world.files.keys()].some((p) => p.includes(page.image_path)), 'Chronicle\'s copy is not brought back');

  // Sent once: a later edit sends no picture again.
  const sent = await recordRequests(async () => {
    await actor.update({ system: { hp: 12 } });
    await settle();
  });
  assert.ok(!sent.some((r) => r.url.endsWith('/media') || r.url.endsWith('/image')), 'no picture resent');

  // Both ways: a picture chosen in Chronicle afterwards replaces the one sent.
  await seed.chronicle.put(`/entities/${e.id}/image`, { image_path: page.fields_data.token_image });
  await waitFor(() => actor.img !== portrait, 10000, 'Chronicle\'s new portrait applied');
  assert.match(actor.img, new RegExp(page.fields_data.token_image), 'the portrait is Chronicle\'s copy');
  await closeWorld(world);
}, { settings: ON }));

test('a class picked in Chronicle is noted on the actor for its player and never embedded, and the note goes once a class is on the sheet', () => scenario('chr-class-pick', async ({ seed, world }) => {
  await openWorld(world, { modules: ['journals', 'actors', 'items'] });
  const e = await chronicleCharacter(seed, 'Tyne', 10);
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await settle();
  const actor = actorFor(world, e.id);

  const reqs = await recordRequests(async () => {
    await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { class: 'Fury', level: 2 } });
    await waitFor(() => actor.getFlag(FLAG, 'classPick'), 10000, 'class pick noted');
    await settle();
  });
  assert.deepEqual(actor.getFlag(FLAG, 'classPick'), { name: 'Fury', level: 2 });
  assert.equal(actor.items.filter((i) => i.type === 'class').length, 0, 'sync never embeds the class');
  assert.deepEqual(
    writes(reqs).filter((r) => !/^\/(sync|entities\/[^/]+\/fields)/.test(r.url)).map((r) => `${r.method} ${r.url}`),
    [], 'nothing pushed back for the note',
  );

  // The player finishes the hero; the next Chronicle change clears the note.
  await actor.createEmbeddedDocuments('Item', [{ name: 'Fury', type: 'class' }], { chronicleSyncApply: true });
  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { hp: 6 } });
  await waitFor(() => actor.system.hp === 6, 10000, 'hp applied');
  await settle();
  assert.ok(!actor.getFlag(FLAG, 'classPick'), 'nothing left to finish');

  // A second domain picked in Chronicle is noted the same way, never embedded.
  await actor.createEmbeddedDocuments('Item', [{ name: 'Life', type: 'subclass' }], { chronicleSyncApply: true });
  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { subclass: 'Life, War' } });
  await waitFor(() => actor.getFlag(FLAG, 'subclassPick'), 10000, 'subclass pick noted');
  assert.deepEqual(actor.getFlag(FLAG, 'subclassPick'), ['War']);
  assert.equal(actor.items.filter((i) => i.type === 'subclass').length, 1, 'sync never embeds the subclass');
  await actor.createEmbeddedDocuments('Item', [{ name: 'War', type: 'subclass' }], { chronicleSyncApply: true });
  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { hp: 7 } });
  await waitFor(() => actor.system.hp === 7, 10000, 'hp applied');
  await settle();
  assert.ok(!actor.getFlag(FLAG, 'subclassPick'), 'both domains on the sheet');
  await closeWorld(world);
}, { settings: ON }));

test('a level raised in Chronicle on a built hero is noted for its player and never written to the class item, and the note goes once the sheet matches', () => scenario('chr-class-change', async ({ seed, world }) => {
  await openWorld(world, { modules: ['journals', 'actors', 'items'] });
  const e = await chronicleCharacter(seed, 'Orla', 10);
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await settle();
  const actor = actorFor(world, e.id);

  // A built hero: the class item is there and Chronicle agrees with it.
  await actor.createEmbeddedDocuments('Item', [{ name: 'Fury', type: 'class', system: { level: 2, levels: 2 } }], { chronicleSyncApply: true });
  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { class: 'Fury', level: 2 } });
  await waitFor(() => actor.getFlag(FLAG, 'classSeen'), 10000, 'class recorded');
  await settle();
  assert.ok(!actor.getFlag(FLAG, 'classChange'), 'nothing to change while Chronicle and the sheet agree');

  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { level: 3 } });
  await waitFor(() => actor.getFlag(FLAG, 'classChange'), 10000, 'level change noted');
  assert.deepEqual(actor.getFlag(FLAG, 'classChange'), { name: 'Fury', level: 3, fromName: 'Fury', fromLevel: 2 });
  const item = actor.items.find((i) => i.type === 'class');
  assert.equal(item.system.levels, 2, 'sync never writes the class item');

  // The player levels up in Foundry; the next Chronicle change clears the note.
  await item.update({ system: { level: 3, levels: 3 } }, { chronicleSyncApply: true });
  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { hp: 8 } });
  await waitFor(() => actor.system.hp === 8, 10000, 'hp applied');
  await settle();
  assert.ok(!actor.getFlag(FLAG, 'classChange'), 'the sheet matches');
  await closeWorld(world);
}, { settings: ON }));

test('a kit the GM swaps in Foundry survives a later Chronicle edit to another field', () => scenario('chr-identity-gm-swap', async ({ seed, world }) => {
  const modules = { modules: ['journals', 'actors', 'items'] };
  await openWorld(world, modules);
  const e = await chronicleCharacter(seed, 'Brann', 10);
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { kit: 'Old Kit' } });
  const actor = actorFor(world, e.id);
  await waitFor(() => actor.items.find((i) => i.type === 'kit'), 10000, 'kit item made');
  await settle();

  // The GM swaps the kit by hand: the item hooks push nothing for it.
  const old = actor.items.find((i) => i.type === 'kit');
  await actor.createEmbeddedDocuments('Item', [{ name: 'New Kit', type: 'kit' }]);
  await actor.deleteEmbeddedDocuments('Item', [old.id]);
  await settle();

  // Someone edits another field in Chronicle; its copy still says Old Kit.
  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { hp: 6 } });
  await waitFor(() => actor.system.hp === 6, 10000, 'hp applied');
  await settle();
  assert.deepEqual(actor.items.filter((i) => i.type === 'kit').map((i) => i.name), ['New Kit'], 'the GM\'s kit stays');

  // A new pick made in Chronicle still replaces it.
  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { kit: 'Chosen Kit' } });
  await waitFor(() => actor.items.some((i) => i.name === 'Chosen Kit'), 10000, 'Chronicle\'s new pick applied');
  await settle();
  assert.deepEqual(actor.items.filter((i) => i.type === 'kit').map((i) => i.name), ['Chosen Kit']);
  await closeWorld(world);
}, { settings: ON }));

test('a kit cleared in Chronicle keeps its item here and stays cleared through later Foundry edits and a re-push, until the GM swaps it', () => scenario('chr-identity-clear-holds', async ({ seed, world }) => {
  await openWorld(world, { modules: ['journals', 'actors', 'items'] });
  const e = await chronicleCharacter(seed, 'Wren', 10);
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { kit: 'Old Kit' } });
  const actor = actorFor(world, e.id);
  await waitFor(() => actor.items.find((i) => i.type === 'kit'), 10000, 'kit item made');
  await settle();
  const fieldsData = async () => (await seed.chronicle.get(`/entities/${e.id}`)).fields_data ?? {};
  const kit = async () => (await fieldsData()).kit ?? '';

  // Cleared in Chronicle the way its own editors do it: a null in the patch
  // deletes the key, so the copy arrives without one. The item stays, since
  // sync never deletes unasked.
  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { kit: null } });
  await settle();
  assert.equal('kit' in (await fieldsData()), false, 'Chronicle holds no kit at all');
  assert.deepEqual(actor.items.filter((i) => i.type === 'kit').map((i) => i.name), ['Old Kit'], 'the item stays');

  // An unrelated sheet edit, then an edit to the kit item itself.
  await actor.update({ 'system.hp': 7 });
  await settle();
  const item = actor.items.find((i) => i.type === 'kit');
  await item.update({ 'system.description': 'Worn straps' });
  await settle();
  assert.equal((await fieldsData()).hp, 7, 'the edit itself reached Chronicle');
  assert.equal(await kit(), '', 'the kit was not sent back');

  // A full re-push ("Push to Chronicle") holds it too.
  const actorSync = world.syncManager._modules.find((m) => m.constructor.name === 'ActorSync');
  const repushed = await recordRequests(async () => { await actorSync.repushActor(actor.id); await settle(); });
  const sent = repushed.filter((r) => r.method === 'PUT' && r.url.endsWith('/fields')).map((r) => JSON.parse(r.body).fields_data);
  assert.ok(sent.length && sent.every((f) => !('kit' in f)), 'the re-push sent the sheet without the kit');
  assert.equal(await kit(), '', 'the re-push did not send it');

  // The GM swaps in a kit while Chronicle can't be reached, so that push
  // fails. A Chronicle edit to another field then brings the empty kit again:
  // the hold must not move onto the new kit.
  traffic.offline = true;
  await actor.createEmbeddedDocuments('Item', [{ name: 'Panther Kit', type: 'kit' }]);
  await actor.deleteEmbeddedDocuments('Item', [item.id]);
  await waitFor(() => !actorSync._pendingChanges.has(actor.id) && !actorSync._pushingChanges.has(actor.id), 15000, 'the swap push to fail');
  traffic.offline = false;
  assert.equal(await kit(), '', 'the failed swap did not reach Chronicle');
  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { hp: 9 } });
  await waitFor(() => actor.system.hp === 9, 10000, 'the Chronicle edit pulled');
  await settle();
  assert.deepEqual(actor.getFlag(FLAG, 'identityCleared')?.kit?.items, [], 'the hold released, not moved onto Panther Kit');

  // The next push carries the GM's pick.
  await actorSync.repushActor(actor.id);
  await settle();
  assert.equal(await kit(), 'Panther Kit', 'the swap was pushed');
  await waitFor(() => !actor.getFlag(FLAG, 'identityCleared')?.kit, 10000, 'the note dropped once Chronicle names a pick');
  await closeWorld(world);
}, { settings: ON }));

test('a character claimed in Chronicle gives the mapped Foundry player Owner on the actor, unclaiming changes nothing, and nothing is sent back', () => scenario('chr-claim-owner', async ({ seed, world }) => {
  // The campaign's only member is the GM who made it; the mapping table
  // points that member at a separate Foundry player (the GM user already
  // carries the same name, so auto-match would pick the GM).
  await seed.enableClaiming();
  world.game.users.set('benchPlayer00001', { id: 'benchPlayer00001', name: 'Bench Player', isGM: false, role: 1, flags: {} });
  await openWorld(world, MODULES);
  const members = await seed.chronicle.get('/members');
  const list = Array.isArray(members) ? members : members.data;
  const member = list.find((m) => m.display_name === seed.displayName);
  assert.ok(member, 'the campaign creator is a member');
  const memberId = String(member.user_id ?? member.id);
  await world.game.settings.set('chronicle-sync', 'userMappings', JSON.stringify({ [memberId]: 'benchPlayer00001' }));

  const e = await chronicleCharacter(seed, 'Claimed One', 7);
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await settle();
  const actor = actorFor(world, e.id);
  assert.equal(actor.ownership.benchPlayer00001, undefined, 'unclaimed: no player owns it');

  const reqs = await recordRequests(async () => {
    await seed.assignOwner(e.id, memberId);
    await waitFor(() => actor.ownership.benchPlayer00001 === 3, 10000, 'claimant became Owner');
    await settle();
  });
  assert.deepEqual(writes(reqs).map((r) => `${r.method} ${r.url}`), [], 'the ownership change was not sent back to Chronicle');

  await seed.assignOwner(e.id, null);
  await settle();
  assert.equal(actor.ownership.benchPlayer00001, 3, 'unclaim leaves Foundry ownership alone');
}, { settings: ON }));

test('a hero older than the last sync, claimed later by a linked player with no hero here, gets its actor, owned by them and set as their character', () => scenario('chr-claim-brings-hero', async ({ seed, world }) => {
  await seed.enableClaiming();
  // Made before the world ever connected: the first connect imports nothing,
  // so this page has no actor, as a GM's unimported hero would.
  const e = await chronicleCharacter(seed, 'Waiting Hero', 9);
  const player = {
    id: 'benchNewPlayer01', name: 'New Player', isGM: false, role: 1, flags: {}, character: null,
    async update(change) { Object.assign(player, change); },
  };
  world.game.users.set(player.id, player);
  await openWorld(world, MODULES);
  assert.ok(!actorFor(world, e.id), 'not brought in on connect while unclaimed');

  const members = await seed.chronicle.get('/members');
  const member = (Array.isArray(members) ? members : members.data).find((m) => m.display_name === seed.displayName);
  const memberId = String(member.user_id ?? member.id);
  await world.game.settings.set('chronicle-sync', 'userMappings', JSON.stringify({ [memberId]: player.id }));
  await settle();

  const reqs = await recordRequests(async () => {
    await seed.assignOwner(e.id, memberId);
    await waitFor(() => actorFor(world, e.id)?.ownership?.[player.id] === 3, 10000, 'the claimed hero arrived, owned by its player');
    await settle();
  });
  const actor = actorFor(world, e.id);
  assert.equal(actor.system.hp, 9, 'with the character\'s fields');
  assert.equal(player.character, actor.id, 'it is the player\'s character');
  assert.deepEqual(writes(reqs).filter((r) => !/\/sync\/(mappings|players)/.test(r.url)).map((r) => `${r.method} ${r.url}`), [], 'nothing else written to Chronicle');
  assert.equal(world.game.actors.filter((a) => a.name === 'Waiting Hero').length, 1, 'one actor');
}, { settings: ON }));

test('a Foundry player added after connect, named like the claimant, is linked and owns the claimed actor without the GM', () => scenario('fvtt-player-added-later', async ({ seed, world }) => {
  await seed.enableClaiming();
  // The GM's Foundry name differs, so the campaign's one member starts unlinked.
  world.game.user.name = 'Bench Game Master';
  await openWorld(world, MODULES);
  const members = await seed.chronicle.get('/members');
  const member = (Array.isArray(members) ? members : members.data).find((x) => x.display_name === seed.displayName);
  const memberId = String(member.user_id ?? member.id);
  const e = await chronicleCharacter(seed, 'Claimed Later', 7);
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await seed.assignOwner(e.id, memberId);
  await settle();
  const actor = actorFor(world, e.id);

  // Same name with other spacing and case, as people type it in Foundry.
  const loose = seed.displayName.replace(/\s+/g, '_').toUpperCase();
  const player = { id: 'benchLatePlayer01', name: loose, isGM: false, role: 1, flags: {} };
  world.game.users.set(player.id, player);
  world.Hooks.callAll('createUser', player, {}, world.game.user.id);
  await waitFor(() => actor.ownership[player.id] === 3, 10000, 'the new player owns the claimed actor');
  const saved = JSON.parse(world.game.settings.get('chronicle-sync', 'userMappings'));
  assert.equal(saved[memberId], player.id, 'the link is saved');
}, { settings: ON }));

test('a Chronicle edit to one field updates the actor once, marked as applied, with nothing pushed back; a repeat writes nothing', () => scenario('chr-field-apply', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const e = await chronicleCharacter(seed, 'Dara', 20);
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await settle();
  const actor = actorFor(world, e.id);

  const before = world.log.writes.length;
  const reqs = await recordRequests(async () => {
    await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { hp: 11 } });
    await waitFor(() => actor.system.hp === 11, 10000, 'hp applied');
    await settle();
  });
  const dataWrites = world.log.writes.slice(before)
    .filter((w) => w.id === actor.id && w.change?.system);
  assert.equal(dataWrites.length, 1, 'one actor data write');
  assert.deepEqual(dataWrites[0].change.system, { hp: 11 });
  assert.equal(dataWrites[0].options?.chronicleSyncApply, true, 'marked as an apply');
  // Only the module's own requests are recorded, so any fields PUT would be a push-back.
  assert.equal(writes(reqs).filter((r) => /\/fields$/.test(r.url) && r.method === 'PUT').length, 0, 'no push-back');

  const again = world.log.writes.length;
  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { hp: 11 } });
  await settle();
  assert.deepEqual(world.log.writes.slice(again).filter((w) => w.id === actor.id && w.change?.system), [], 'same value writes nothing');
  await closeWorld(world);
}, { settings: ON }));

test('a GM-only value an older sync left on a hero is cleared on open and on the next Chronicle change; other text there stays and the GM is told once', () => scenario('chr-gm-field-clear', async ({ seed, world }) => {
  const SECRET = 'The mayor runs the cult';
  const OWN = 'Typed by the GM in Foundry';
  const OLD = { chronicleSync: true, chronicleSyncApply: true };
  // What Chronicle now sends for a GM-only field: no mapping, only the path
  // an older sync wrote it to (tools/test-gm-field-clear.mjs pins the adapter).
  benchAdapter.gmClearFields = [{ key: 'gm_notes', label: 'GM Notes', gm_only: true, foundry_clear_path: 'system.director' }];
  try {
    await openWorld(world, MODULES);
    const a = await chronicleCharacter(seed, 'Kell', 10);
    const b = await chronicleCharacter(seed, 'Rhea', 10);
    const types = await seed.chronicle.entityTypes();
    const type = types.find((t) => t.slug === 'character' || /character/i.test(t.name));
    await seed.declareFields(type.id, [{ key: 'gm_notes', type: 'text', gm_only: true }]);
    for (const e of [a, b]) await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { hp: 10, gm_notes: SECRET } });
    await waitFor(() => actorFor(world, a.id) && actorFor(world, b.id), 10000, 'actors created');
    await settle();
    const kell = actorFor(world, a.id);
    const rhea = actorFor(world, b.id);
    assert.equal(kell.system.director, undefined, 'the GM-only value is never written');
    await closeWorld(world);

    await kell.update({ 'system.director': SECRET }, OLD);
    await rhea.update({ 'system.director': OWN }, OLD);
    const warned = () => world.log.notifications.warn.filter((m) => m.includes('GmFieldTextLeft'));
    const reqs = await recordRequests(async () => { await openWorld(world, MODULES); });
    assert.equal(kell.system.director, '', 'the copy of Chronicle\'s text is cleared');
    assert.equal(rhea.system.director, OWN, 'the GM\'s own text stays');
    assert.equal(warned().length, 1);
    assert.ok(warned()[0].includes('Rhea') && !warned()[0].includes('Kell'), warned()[0]);
    assert.ok(!warned()[0].includes(OWN), 'the notice never repeats the text');
    assert.deepEqual(writes(reqs).map((r) => `${r.method} ${r.url}`), [], 'nothing is sent to Chronicle');
    await closeWorld(world);

    await openWorld(world, MODULES);
    assert.equal(warned().length, 1, 'the GM is told about the same text once');
    assert.equal(rhea.system.director, OWN);

    await kell.update({ 'system.director': SECRET }, OLD);
    await seed.chronicle.put(`/entities/${a.id}/fields`, { fields_data: { hp: 7, gm_notes: SECRET } });
    await waitFor(() => kell.system.hp === 7, 10000, 'hp applied');
    await settle();
    assert.equal(kell.system.director, '', 'a live apply clears it too');
    await closeWorld(world);
  } finally {
    delete benchAdapter.gmClearFields;
  }
}, { settings: ON }));

/** The running ActorSync, for scenarios that drive it at an exact moment. */
const actorSyncOf = (world) => world.syncManager._modules.find((m) => m.constructor.name === 'ActorSync');

test('a GM edit or new actor made while a Chronicle change is being applied still reaches Chronicle', () => scenario('fvtt-edit-during-apply', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const a = await chronicleCharacter(seed, 'Applied One', 10);
  const b = await chronicleCharacter(seed, 'Edited One', 10);
  await waitFor(() => actorFor(world, a.id) && actorFor(world, b.id), 10000, 'actors created');
  await settle();
  const other = actorFor(world, b.id);

  // The GM acts at the moment sync writes Chronicle's change to another actor.
  let made = null;
  const hook = Hooks.on('updateActor', (actor, change, options) => {
    if (made || !options?.chronicleSyncApply || actor.getFlag(FLAG, 'entityId') !== a.id || !change.system) return;
    made = Actor.create({ name: 'Made Mid-Sync', type: 'character', system: { hp: 6 } });
    other.update({ 'system.hp': 4 });
  });
  try {
    await seed.chronicle.put(`/entities/${a.id}/fields`, { fields_data: { hp: 3 } });
    await waitFor(() => made, 10000, 'the apply to run');
    await settle();
  } finally {
    Hooks.off('updateActor', hook);
  }
  const actor = await made;
  const entities = await seed.chronicle.allEntities();
  const page = entities.find((e) => e.name === 'Made Mid-Sync');
  assert.ok(page, 'the new actor got its Chronicle page');
  assert.equal(actor.getFlag(FLAG, 'entityId'), page.id, 'and is linked to it');
  assert.equal((await seed.chronicle.get(`/entities/${b.id}`)).fields_data?.hp, 4, 'the edit to the other actor was pushed');
  assert.equal(actorFor(world, a.id).system.hp, 3);
}, { settings: ON }));

test('two Chronicle changes applied at once push neither one back', () => scenario('chr-overlapping-applies', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const a = await chronicleCharacter(seed, 'Quick One', 10);
  const b = await chronicleCharacter(seed, 'Slow One', 10);
  await waitFor(() => actorFor(world, a.id) && actorFor(world, b.id), 10000, 'actors created');
  await settle();
  const sync = actorSyncOf(world);
  // Chronicle's copies. B is newly GM-only, so its apply hides the actor's
  // token, a write that must not come back as a Foundry edit; B's new kit
  // makes its apply read the campaign's entries first, so it is still
  // writing when A's quick apply finishes.
  await seed.chronicle.put(`/entities/${a.id}/fields`, { fields_data: { hp: 7 } });
  await seed.chronicle.post(`/entities/${b.id}/reveal`, { is_private: true });
  await seed.chronicle.put(`/entities/${b.id}/fields`, { fields_data: { hp: 2, kit: 'Spare Kit' } });
  await settle();
  const ea = await seed.chronicle.get(`/entities/${a.id}`);
  const eb = await seed.chronicle.get(`/entities/${b.id}`);
  // Put back what the live events applied, so both applies have work to do.
  // The recorded kit pick goes too, so the kit counts as Chronicle's new one.
  const undo = {
    'system.hp': 10, 'prototypeToken.hidden': false,
    'flags.chronicle-sync.chronicleUpdatedAt': null, 'flags.chronicle-sync.identityApplied': null,
  };
  await actorFor(world, a.id).update(undo, { chronicleSyncApply: true });
  await actorFor(world, b.id).update(undo, { chronicleSyncApply: true });
  const kits = actorFor(world, b.id).items.filter((i) => i.type === 'kit').map((i) => i.id);
  await actorFor(world, b.id).deleteEmbeddedDocuments('Item', kits, { chronicleSyncApply: true });
  sync._entryCache?.clear();

  const reqs = await recordRequests(async () => {
    await Promise.all([sync._onCharacterUpdated(eb), sync._onCharacterUpdated(ea)]);
    await settle();
  });
  assert.ok(reqs.some((r) => r.url.startsWith('/system-entries')), 'the slow apply read the entries');
  assert.deepEqual(writes(reqs).filter((r) => r.url.startsWith('/entities')).map((r) => `${r.method} ${r.url}`), [], 'nothing pushed back');
  assert.equal(actorFor(world, b.id).prototypeToken.hidden, true);
  assert.equal(actorFor(world, b.id).system.hp, 2);
  assert.equal(actorFor(world, a.id).system.hp, 7);
  assert.equal((await seed.chronicle.get(`/entities/${b.id}`)).is_private, true, 'Chronicle still GM-only');
}, { settings: ON }));

test('a Chronicle copy that arrives while a Foundry HP push is on its way does not undo the edit', () => scenario('chr-copy-during-push', async ({ seed, world }) => {
  await openWorld(world, MODULES);
  const e = await chronicleCharacter(seed, 'Kell', 20);
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await settle();
  const actor = actorFor(world, e.id);
  const sync = actorSyncOf(world);
  // Chronicle's copy from before the edit: what a live event built before
  // the push landed carries.
  const before = await seed.chronicle.get(`/entities/${e.id}`);

  let applied = null;
  traffic.onSend = (req) => {
    if (applied || req.method !== 'PUT' || req.url !== `/entities/${e.id}/fields`) return;
    applied = { done: sync._onCharacterUpdated({ ...before }) };
  };
  try {
    await actor.update({ 'system.hp': 12 });
    await waitFor(() => applied, 10000, 'the push to leave');
    await applied.done;
    // Before Chronicle's own echo of the push could put it right again.
    assert.equal(actor.system.hp, 12, 'the copy did not roll the edit back');
    await settle();
  } finally {
    traffic.onSend = null;
  }
  assert.equal(actor.system.hp, 12, 'the Foundry edit is kept');
  assert.equal((await seed.chronicle.get(`/entities/${e.id}`)).fields_data?.hp, 12, 'and is in Chronicle');
}, { settings: ON }));

const layerEffects = (actor) => actor.effects.filter((fx) => fx.getFlag(FLAG, 'layer'));

test('a layer put on in Chronicle becomes one effect on the actor, a layered field is not pushed back, and taking it off removes only that effect', () => scenario('chr-layer-effect', async ({ seed, world }) => {
  await seed.enableTransformations();
  await openWorld(world, MODULES);
  const e = await chronicleCharacter(seed, 'Mirela', 20);
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await settle();
  const actor = actorFor(world, e.id);
  await actor.createEmbeddedDocuments('ActiveEffect', [{ name: 'Bless', changes: [] }]);

  let layer;
  const reqs = await recordRequests(async () => {
    layer = await seed.putOnLayer(e.id, { name: 'Withered', source: '', note: '', changes: [
      { field: 'hp', op: 'add', value: -5 },
      { field: 'features_json', op: 'append', value: { name: 'Tough But Withered' }, label: 'Tough But Withered' },
    ] });
    await waitFor(() => layerEffects(actor).length === 1, 10000, 'layer effect made');
    await settle();
  });
  const fx = layerEffects(actor)[0];
  assert.equal(fx.name, 'Withered');
  assert.deepEqual(fx.changes, [{ key: 'system.hp', mode: 2, value: '-5' }]);
  assert.match(fx.description, /Adds Tough But Withered/);
  assert.deepEqual(writes(reqs).map((r) => `${r.method} ${r.url}`), [], 'nothing sent back');
  assert.equal(actor.system.hp, 20, "the actor's own HP is untouched");

  // A Foundry edit to a layered field stays in Foundry while the layer is on.
  const edit = await recordRequests(async () => {
    await actor.update({ 'system.hp': 14 });
    await settle();
  });
  assert.equal(writes(edit).filter((r) => r.url === `/entities/${e.id}/fields`).length, 0, 'layered field not pushed');
  assert.equal((await seed.chronicle.get(`/entities/${e.id}`)).fields_data?.hp, 20);

  await seed.takeOffLayer(layer.id);
  await waitFor(() => layerEffects(actor).length === 0, 10000, 'layer effect removed');
  await settle();
  assert.deepEqual(actor.effects.map((x) => x.name), ['Bless'], "the GM's own effect stays");
  await closeWorld(world);
}, { settings: ON }));

test('a layer put on while Foundry was closed arrives on open from the feed, and a second open writes nothing', () => scenario('chr-layer-offline', async ({ seed, world }) => {
  await seed.enableTransformations();
  await openWorld(world, MODULES);
  const e = await chronicleCharacter(seed, 'Oskar', 20);
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await settle();
  const actor = actorFor(world, e.id);
  await closeWorld(world);

  await seed.putOnLayer(e.id, { name: 'Vampire Scion', source: 'drawsteel:vampire-scion', note: '', changes: [
    { field: 'hp', op: 'set', value: 30 },
  ] });
  await openWorld(world, MODULES);
  await waitFor(() => layerEffects(actor).length === 1, 10000, 'layer effect made on open');
  await settle();
  assert.deepEqual(layerEffects(actor)[0].changes, [{ key: 'system.hp', mode: 5, value: '30' }]);
  await closeWorld(world);

  const before = world.log.writes.length;
  await openWorld(world, MODULES);
  await settle();
  assert.deepEqual(world.log.writes.slice(before).filter((w) => w.type === 'ActiveEffect'), [], 'an unchanged layer writes nothing');
  await closeWorld(world);
}, { settings: ON }));

// Under Draw Steel an NPC's character page becomes the system's NPC actor
// type (the bench hero type is the adapter's `character`).
const DRAW_STEEL = { settings: ON, systemId: 'draw-steel' };

/** The world's actor types: Draw Steel's NPC type exists unless left out. */
function actorTypes(world, types = ['character', 'npc']) {
  world.game.documentTypes = { Actor: types };
}

/** A character page made in Chronicle with its fields already filled in. */
async function characterWith(seed, name, fields, extra = {}) {
  const types = await seed.chronicle.entityTypes();
  const type = types.find((t) => t.slug === 'character' || /character/i.test(t.name));
  await seed.declareFields(type.id, CHARACTER_FIELDS);
  return seed.chronicle.post('/entities', { name, entity_type_id: type.id, is_private: false, fields_data: fields, ...extra });
}

/** Counts the GM's yes/no questions while `world` is open. */
function countQuestions(world) {
  const api = world.globals.foundry.applications.api;
  const original = api.DialogV2.confirm;
  const seen = { asked: 0, restore: () => { api.DialogV2.confirm = original; } };
  api.DialogV2.confirm = async (...args) => { seen.asked++; return original(...args); };
  return seen;
}

/** The world as it was before sync told heroes and NPCs apart: an NPC page's actor made as a hero. */
async function legacyNpcHero(seed, world) {
  actorTypes(world, ['character']);
  await openWorld(world, MODULES);
  const npc = await characterWith(seed, 'Orsen Vey', { hp: 0 }, { is_private: true });
  const hero = await characterWith(seed, 'Saatraaol', { hp: 20, kit: 'Homebrew Kit' });
  await waitFor(() => actorFor(world, npc.id) && actorFor(world, hero.id), 10000, 'actors created');
  await settle();
  const orsen = actorFor(world, npc.id);
  assert.equal(orsen.type, 'character', 'made as a hero');
  await orsen.createEmbeddedDocuments('Item', [{ name: 'Human', type: 'ancestry' }, { name: 'Knife', type: 'treasure' }], { chronicleSyncApply: true });
  await orsen.update({ 'system.biography': { value: '<p>Owes the guild.</p>' } }, { chronicleSyncApply: true });
  await closeWorld(world);
  actorTypes(world);
  return { npc, hero, orsen };
}

test('under Draw Steel an NPC page becomes an NPC actor sharing only its name and visibility, a hero page stays a hero, and a GM\'s own NPC is never sent', () => scenario('chr-npc-page', async ({ seed, world }) => {
  actorTypes(world);
  await openWorld(world, MODULES);
  const npc = await characterWith(seed, 'Factor Brenn', { hp: 9 }, { is_private: true });
  const hero = await characterWith(seed, 'Tyne', { hp: 18, kit: 'Homebrew Kit' });
  await waitFor(() => actorFor(world, npc.id) && actorFor(world, hero.id), 10000, 'actors created');
  await settle();
  const brenn = actorFor(world, npc.id);
  assert.equal(brenn.type, 'npc', 'NPC page: NPC actor');
  assert.equal(brenn.system.hp, undefined, 'no hero fields on it');
  assert.equal(brenn.prototypeToken.hidden, true, 'a private page starts hidden');
  assert.equal(actorFor(world, hero.id).type, 'character', 'hero page: hero actor');
  assert.equal(actorFor(world, hero.id).system.hp, 18);

  const edits = await recordRequests(async () => {
    await brenn.update({ 'system.hp': 4 });
    await brenn.update({ name: 'Factor Brenn the Elder' });
    await settle();
  });
  assert.deepEqual(writes(edits).filter((r) => r.url === `/entities/${npc.id}/fields`).map((r) => r.method), [], 'NPC stats not sent as hero fields');
  const page = await seed.chronicle.get(`/entities/${npc.id}`);
  assert.equal(page.name, 'Factor Brenn the Elder', 'a rename is sent');
  assert.equal(page.fields_data?.hp, 9, 'Chronicle fields untouched');

  await seed.chronicle.put(`/entities/${npc.id}/fields`, { fields_data: { hp: 2 } });
  await seed.chronicle.put(`/entities/${npc.id}`, { name: 'Factor Brenn' });
  await waitFor(() => brenn.name === 'Factor Brenn', 10000, 'Chronicle rename applied');
  await settle();
  assert.equal(brenn.system.hp, 4, 'Chronicle fields not applied to an NPC');

  const made = await recordRequests(async () => {
    await Actor.create({ name: 'Goblin Sniper', type: 'npc' });
    await settle();
  });
  assert.deepEqual(writes(made).filter((r) => r.url.startsWith('/entities')).map((r) => `${r.method} ${r.url}`), [], 'a GM\'s own NPC makes no page');
}, DRAW_STEEL));

test('an NPC page\'s Stance sets its token\'s friend or foe both ways; a page with none starts Neutral, never Hostile', () => scenario('chr-npc-stance', async ({ seed, world }) => {
  actorTypes(world);
  const types = await seed.chronicle.entityTypes();
  const type = types.find((t) => t.slug === 'character' || /character/i.test(t.name));
  await seed.declareFields(type.id, [{ key: 'stance', type: 'select', options: ['Ally', 'Neutral', 'Foe', 'Hidden'] }]);
  await openWorld(world, MODULES);
  const ally = await characterWith(seed, 'Hessa Ord', { stance: 'Ally' });
  const plain = await characterWith(seed, 'Gannet Holl', {});
  await waitFor(() => actorFor(world, ally.id) && actorFor(world, plain.id), 10000, 'actors created');
  await settle();
  const hessa = actorFor(world, ally.id);
  assert.equal(hessa.prototypeToken.disposition, 1, 'Ally: Friendly');
  assert.equal(actorFor(world, plain.id).prototypeToken.disposition, 0, 'no stance: Neutral');
  assert.equal(actorFor(world, plain.id).prototypeToken.displayName, 30, 'name shown on hover');

  await seed.chronicle.put(`/entities/${ally.id}/fields`, { fields_data: { stance: 'Foe' } });
  await waitFor(() => hessa.prototypeToken.disposition === -1, 10000, 'Chronicle stance applied');
  assert.equal(hessa.prototypeToken.displayName, 0, 'an enemy shows players no name');
  await settle();

  const sent = await recordRequests(async () => {
    await hessa.update({ 'prototypeToken.disposition': 0 });
    await settle();
  });
  const page = await seed.chronicle.get(`/entities/${ally.id}`);
  assert.equal(page.fields_data?.stance, 'Neutral', 'a GM\'s token change reaches the page, in its own wording');
  assert.equal(writes(sent).filter((r) => r.url === `/entities/${ally.id}/fields`).length, 1, 'sent once');
  await settle();
  assert.equal(hessa.prototypeToken.disposition, 0, 'the echo from Chronicle changes nothing back');
}, DRAW_STEEL));

test('an NPC page\'s actor made as a hero is offered as an NPC once on open; yes switches it, keeping its link, notes and items an NPC can hold', () => scenario('fvtt-npc-legacy-switch', async ({ seed, world }) => {
  const { npc, hero, orsen } = await legacyNpcHero(seed, world);
  globalThis.CONFIG = { Item: { dataModels: { ancestry: { metadata: { invalidActorTypes: ['npc'] } } } } };
  world.answerConfirm = true;
  try {
    const questions = countQuestions(world);
    const reqs = await recordRequests(async () => {
      await openWorld(world, MODULES);
      await waitFor(() => orsen.type === 'npc', 10000, 'switched to an NPC');
      await settle();
    });
    assert.equal(questions.asked, 1, 'asked once');
    assert.equal(orsen.getFlag(FLAG, 'entityId'), npc.id, 'still linked');
    assert.deepEqual(orsen.items.map((i) => i.name), ['Knife'], 'hero-only item gone, the rest kept');
    assert.equal(orsen.system.biography?.value, '<p>Owes the guild.</p>', 'notes kept');
    assert.equal(orsen.system.hp, undefined, 'hero data gone');
    assert.equal(actorFor(world, hero.id).type, 'character', 'the hero is left alone');
    assert.deepEqual(writes(reqs).filter((r) => r.url.startsWith('/entities')).map((r) => `${r.method} ${r.url}`), [], 'nothing written in Chronicle');
    questions.restore();
    await closeWorld(world);

    const again = countQuestions(world);
    const later = await recordRequests(async () => {
      await openWorld(world, MODULES);
      await seed.chronicle.put(`/entities/${npc.id}`, { name: 'Orsen Vey of Saltreach' });
      await waitFor(() => orsen.name === 'Orsen Vey of Saltreach', 10000, 'rename applied');
      await settle();
    });
    assert.equal(again.asked, 0, 'not asked again');
    assert.equal(orsen.type, 'npc');
    assert.deepEqual(later.filter((r) => r.method === 'GET' && r.url.startsWith('/entities?')).map((r) => r.url), [], 'no character list');
    again.restore();
  } finally {
    delete globalThis.CONFIG;
  }
}, DRAW_STEEL));

test('a No to switching an NPC page\'s hero actor is remembered: it stays a hero and is not offered again', () => scenario('fvtt-npc-legacy-declined', async ({ seed, world }) => {
  const { npc, orsen } = await legacyNpcHero(seed, world);
  world.answerConfirm = false;
  const questions = countQuestions(world);
  await openWorld(world, MODULES);
  await waitFor(() => world.log.notifications.info.some((m) => m.includes('CHRONICLE.ActorType.Declined')), 10000, 'the No recorded');
  await settle();
  assert.equal(questions.asked, 1, 'asked once');
  assert.equal(orsen.type, 'character', 'left as a hero');
  questions.asked = 0;
  await seed.chronicle.put(`/entities/${npc.id}/fields`, { fields_data: { hp: 3 } });
  await waitFor(() => orsen.system.hp === 3, 10000, 'Chronicle edit applied');
  await settle();
  assert.equal(questions.asked, 0, 'not offered again');
  questions.restore();
}, DRAW_STEEL));

test('an NPC actor whose page becomes a hero in Chronicle is offered as a hero; yes switches it and applies the page', () => scenario('chr-npc-becomes-hero', async ({ seed, world }) => {
  actorTypes(world);
  world.answerConfirm = true;
  await openWorld(world, MODULES);
  const e = await characterWith(seed, 'Pell Ashcombe', { hp: 7 });
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await settle();
  const actor = actorFor(world, e.id);
  assert.equal(actor.type, 'npc');
  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { hp: 7, kit: 'Homebrew Kit' } });
  await waitFor(() => actor.type === 'character', 10000, 'switched to a hero');
  await waitFor(() => actor.system.hp === 7, 10000, 'page applied');
  await settle();
  assert.equal(actor.getFlag(FLAG, 'entityId'), e.id, 'still linked');
}, DRAW_STEEL));

/** A system compendium holding these items, found by name as Draw Steel's are. */
function heroPacks(world, docs) {
  world.game.packs = [{
    collection: 'bench.hero-options', documentName: 'Item', metadata: { packageType: 'system' },
    getIndex: async () => docs.map((d) => ({ _id: d._id, name: d.name, type: d.type, system: d.system })),
    getDocument: async (id) => {
      const d = docs.find((x) => x._id === id);
      return d && { name: d.name, type: d.type, toObject: () => JSON.parse(JSON.stringify(d)) };
    },
  }];
}
const fieldsOf = async (seed, id) => (await seed.chronicle.get(`/entities/${id}`)).fields_data ?? {};
const listOf = (raw) => JSON.parse(raw || '[]').map((x) => (typeof x === 'string' ? x : x.name));

test('skills, languages, perks and bought traits picked in Chronicle reach the hero, with nothing pushed back; a repeat changes nothing', () => scenario('chr-hero-lists', async ({ seed, world }) => {
  globalThis.CONFIG = benchHeroConfig;
  try {
    heroPacks(world, [
      { _id: 'pkArcane', name: 'Arcane Trick', type: 'perk', system: { perkType: 'lore' } },
      { _id: 'trWings', name: 'Wings', type: 'ancestryTrait', system: { points: 2 } },
    ]);
    await openWorld(world, { modules: ['journals', 'actors', 'items'] });
    const e = await chronicleCharacter(seed, 'Vessa', 10);
    await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
    await settle();
    const actor = actorFor(world, e.id);

    const before = world.log.writes.length;
    const reqs = await recordRequests(async () => {
      await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: {
        skills_json: '["lie","Handle Animals"]',
        languages_json: '["Caelian","High Kuric","Anvilic"]',
        perks_json: '["Arcane Trick","Homebrew Perk"]',
        ancestry_choices_json: '["Wings"]',
      } });
      await waitFor(() => actor.items.find((i) => i.type === 'ancestryTrait'), 10000, 'trait added');
      await settle();
    });

    assert.deepEqual(actor.system.skills?.value, ['lie', 'handleAnimals'], 'skills as the system\'s keys');
    assert.deepEqual(actor.system.biography?.languages, ['caelian', 'highKuric', 'Anvilic'], 'languages as keys, a homemade one as written');
    const perks = actor.items.filter((i) => i.type === 'perk');
    assert.deepEqual(perks.map((i) => i.name).sort(), ['Arcane Trick', 'Homebrew Perk']);
    const arcane = perks.find((i) => i.name === 'Arcane Trick');
    assert.equal(arcane.system.perkType, 'lore', 'the compendium\'s perk');
    assert.equal(arcane.getFlag(FLAG, 'listField'), 'perks_json');
    assert.equal(perks.find((i) => i.name === 'Homebrew Perk').getFlag(FLAG, 'chronicleMade'), true, 'one nowhere in Foundry is made');
    const wings = actor.items.find((i) => i.type === 'ancestryTrait');
    assert.equal(wings.name, 'Wings');
    assert.equal(wings.system.points, 2);
    assert.deepEqual(
      writes(reqs).filter((r) => !/^\/sync/.test(r.url)).map((r) => `${r.method} ${r.url}`),
      [], 'nothing pushed back',
    );
    const itemWrites = world.log.writes.slice(before).filter((w) => w.type === 'Item');
    assert.ok(itemWrites.length > 0 && itemWrites.every((w) => w.options.chronicleSyncApply), 'item writes marked as applied');
    const actorWrites = world.log.writes.slice(before).filter((w) => w.type === 'Actor' && (w.change.system));
    assert.ok(actorWrites.every((w) => w.options.chronicleSyncApply), 'set writes marked as applied');

    // The same lists arriving again change nothing.
    const again = world.log.writes.length;
    await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { hp: 11 } });
    await waitFor(() => actor.system.hp === 11, 10000, 'next change applied');
    await settle();
    assert.deepEqual(world.log.writes.slice(again).filter((w) => w.type === 'Item'), [], 'no item churn on a repeat');
    assert.deepEqual(world.log.writes.slice(again).filter((w) => w.type === 'Actor' && (w.change.system?.skills || w.change.system?.biography)), [], 'no set rewrite on a repeat');
  } finally {
    delete globalThis.CONFIG;
  }
}, { settings: ON }));

test('a weapon picked in Chronicle arrives equipped and of the right edition, and an inventory line of its name does not double it', () => scenario('chr-hero-weapons', async ({ seed, world }) => {
  globalThis.CONFIG = benchHeroConfig;
  try {
    heroPacks(world, [
      { _id: 'oldSword', name: 'Longsword', type: 'weapon', system: { edition: 'old', equipped: false, quantity: 1 } },
      { _id: 'newSword', name: 'Longsword', type: 'weapon', system: { edition: 'new', equipped: false, quantity: 1 } },
    ]);
    await openWorld(world, { modules: ['journals', 'actors', 'items'] });
    const e = await chronicleCharacter(seed, 'Ilse', 10);
    await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
    await settle();
    const actor = actorFor(world, e.id);
    const swords = () => actor.items.filter((i) => i.name === 'Longsword');

    const reqs = await recordRequests(async () => {
      await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { weapons_json: '["Longsword"]' } });
      await waitFor(() => swords().length, 10000, 'weapon added');
      await settle();
    });
    assert.equal(swords().length, 1);
    assert.equal(swords()[0].system.edition, 'new');
    assert.equal(swords()[0].system.equipped, true);
    assert.deepEqual(writes(reqs).filter((r) => !/^\/sync/.test(r.url)).map((r) => `${r.method} ${r.url}`), [], 'nothing pushed back');

    // The page of the same weapon joins the hero's inventory in Chronicle.
    const types = await seed.chronicle.entityTypes();
    const page = await seed.chronicle.post('/entities', { name: 'Longsword', entity_type_id: (types.find((t) => /item/i.test(t.slug)) ?? types[0]).id, is_private: false });
    const rel = await seed.chronicle.post(`/entities/${e.id}/relations`, {
      target_entity_id: page.id, relation_type: 'Has Item', reverse_relation_type: 'In Inventory Of', metadata: { quantity: 2 },
    });
    await waitFor(() => swords().some((i) => String(i.getFlag(FLAG, 'relationId')) === String(rel.id)), 10000, 'line linked');
    await settle();
    assert.equal(swords().length, 1, 'one weapon, not two');
    assert.equal(swords()[0].getFlag(FLAG, 'entityId'), page.id);
    assert.equal(swords()[0].system.quantity, 2);
    assert.equal(swords()[0].system.equipped, true);

    // The player puts it away in Foundry: a later pull leaves that alone.
    await swords()[0].update({ 'system.equipped': false });
    await settle();
    await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { hp: 7 } });
    await waitFor(() => actor.system.hp === 7, 10000, 'next change applied');
    await settle();
    assert.equal(swords().length, 1);
    assert.equal(swords()[0].system.equipped, false, 'sync does not equip it again');
  } finally {
    delete globalThis.CONFIG;
  }
}, { settings: ON }));

test('titles named in Chronicle become title items with a whole-number echelon, and nothing is pushed back', () => scenario('chr-hero-titles', async ({ seed, world }) => {
  globalThis.CONFIG = benchHeroConfig;
  try {
    heroPacks(world, []);
    await openWorld(world, { modules: ['journals', 'actors', 'items'] });
    const e = await chronicleCharacter(seed, 'Isolde', 10);
    await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
    await settle();
    const actor = actorFor(world, e.id);
    const reqs = await recordRequests(async () => {
      await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: {
        titles_json: JSON.stringify([{ name: 'Doorwarden', echelon: '2nd', description: 'Guards doors.', story: 'Won at the gate.' }, 'Plain Title']),
      } });
      await waitFor(() => actor.items.filter((i) => i.type === 'title').length === 2, 10000, 'titles added');
      await settle();
    });
    const door = actor.items.find((i) => i.name === 'Doorwarden');
    assert.equal(door.system.echelon, 2, 'text "2nd" is the number 2');
    assert.equal(door.system.story, 'Won at the gate.');
    assert.match(door.system.description.value, /Guards doors\./);
    assert.equal(door.getFlag(FLAG, 'listField'), 'titles_json');
    assert.equal(actor.items.find((i) => i.name === 'Plain Title').system.echelon, undefined, 'no echelon is guessed');
    assert.deepEqual(
      writes(reqs).filter((r) => !/^\/sync/.test(r.url)).map((r) => `${r.method} ${r.url}`),
      [], 'nothing pushed back',
    );
  } finally {
    delete globalThis.CONFIG;
  }
}, { settings: ON }));

test('abilities named in Chronicle become ability items, one a hero already has is not doubled, and nothing is pushed back', () => scenario('chr-hero-abilities', async ({ seed, world }) => {
  globalThis.CONFIG = benchHeroConfig;
  try {
    heroPacks(world, []);
    await openWorld(world, { modules: ['journals', 'actors', 'items'] });
    const e = await chronicleCharacter(seed, 'Maren', 10);
    await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
    await settle();
    const actor = actorFor(world, e.id);
    // An ability the hero already has (as a class or kit would grant it).
    await actor.createEmbeddedDocuments('Item', [{ name: 'Heroic Strike', type: 'ability', system: {} }], { chronicleSync: true, chronicleSyncApply: true });
    const reqs = await recordRequests(async () => {
      await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: {
        abilities_json: JSON.stringify([
          { name: 'heroic strike', type: 'main' },
          { name: 'Shadow Lunge', type: 'maneuver', category: 'heroic', cost: 3, keywords: ['Melee'], powerRollChars: ['agility'], effects: [{ description: 'You slip away.', before: false }] },
        ]),
      } });
      await waitFor(() => actor.items.find((i) => i.name === 'Shadow Lunge'), 10000, 'ability added');
      await settle();
    });
    const lunge = actor.items.find((i) => i.name === 'Shadow Lunge');
    assert.equal(lunge.system.type, 'maneuver');
    assert.equal(lunge.system.resource, 3);
    assert.deepEqual([...lunge.system.keywords], ['Melee']);
    assert.deepEqual([...lunge.system.power.roll.characteristics], ['agility']);
    assert.equal(lunge.getFlag(FLAG, 'listField'), 'abilities_json');
    assert.equal(actor.items.filter((i) => i.name.toLowerCase() === 'heroic strike').length, 1, 'not doubled');
    assert.deepEqual(
      writes(reqs).filter((r) => !/^\/sync/.test(r.url)).map((r) => `${r.method} ${r.url}`),
      [], 'nothing pushed back',
    );
    // Chronicle clears the list: the one sync added goes, the hero's own stays.
    await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { abilities_json: '[]' } });
    await waitFor(() => !actor.items.find((i) => i.name === 'Shadow Lunge'), 10000, 'sync\'s ability removed');
    await settle();
    assert.ok(actor.items.find((i) => i.name === 'Heroic Strike'), 'the hero\'s own ability stays');
  } finally {
    delete globalThis.CONFIG;
  }
}, { settings: ON }));

test('a perk or trait Chronicle drops takes away only what sync added; the GM\'s own perk stays and is not added back', () => scenario('chr-hero-lists-removed', async ({ seed, world }) => {
  globalThis.CONFIG = benchHeroConfig;
  try {
    heroPacks(world, []);
    await openWorld(world, { modules: ['journals', 'actors', 'items'] });
    const e = await chronicleCharacter(seed, 'Corwen', 10);
    await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
    await settle();
    const actor = actorFor(world, e.id);
    await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { perks_json: '["Homebrew Perk"]', ancestry_choices_json: '["Wings"]' } });
    await waitFor(() => actor.items.find((i) => i.type === 'ancestryTrait'), 10000, 'trait added');
    await settle();

    // The GM adds a perk of their own in Foundry: it reaches Chronicle.
    await actor.createEmbeddedDocuments('Item', [{ name: 'Lucky Dog', type: 'perk', system: {} }]);
    await settle();
    assert.deepEqual(listOf((await fieldsOf(seed, e.id)).perks_json).sort(), ['Homebrew Perk', 'Lucky Dog'], 'GM\'s perk pushed');

    // Chronicle drops every perk and the trait.
    await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { perks_json: '[]', ancestry_choices_json: '[]' } });
    await waitFor(() => !actor.items.find((i) => i.name === 'Homebrew Perk'), 10000, 'sync\'s perk removed');
    await settle();
    assert.deepEqual(actor.items.filter((i) => i.type === 'perk').map((i) => i.name), ['Lucky Dog'], 'the GM\'s own perk stays');
    assert.equal(actor.items.filter((i) => i.type === 'ancestryTrait').length, 0, 'sync\'s trait removed');
    const deletes = world.log.writes.filter((w) => w.type === 'Item' && w.op === 'delete');
    assert.ok(deletes.every((w) => w.options.chronicleSyncApply), 'removals marked as applied');

    // The GM removes a perk Chronicle still names: it leaves Chronicle and does not come back.
    await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { perks_json: '["Lucky Dog","Arcane Trick"]' } });
    await waitFor(() => actor.items.find((i) => i.name === 'Arcane Trick'), 10000, 'perk added');
    await settle();
    await actor.deleteEmbeddedDocuments('Item', [actor.items.find((i) => i.name === 'Arcane Trick').id]);
    await settle();
    assert.deepEqual(listOf((await fieldsOf(seed, e.id)).perks_json), ['Lucky Dog'], 'removal pushed');
    await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { hp: 12 } });
    await waitFor(() => actor.system.hp === 12, 10000, 'next change applied');
    await settle();
    assert.ok(!actor.items.find((i) => i.name === 'Arcane Trick'), 'not added back');
  } finally {
    delete globalThis.CONFIG;
  }
}, { settings: ON }));

test('skills, languages, perks and bought traits changed on the sheet in Foundry reach Chronicle; a signature trait is not a bought one', () => scenario('fdy-hero-lists-push', async ({ seed, world }) => {
  globalThis.CONFIG = benchHeroConfig;
  try {
    heroPacks(world, []);
    await openWorld(world, { modules: ['journals', 'actors', 'items'] });
    const e = await chronicleCharacter(seed, 'Ilse', 10);
    await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
    await settle();
    const actor = actorFor(world, e.id);

    await actor.update({ 'system.skills.value': ['sneak', 'lie'], 'system.biography.languages': ['variac'] });
    await settle();
    let f = await fieldsOf(seed, e.id);
    assert.deepEqual(JSON.parse(f.skills_json), ['sneak', 'lie'], 'skills pushed');
    assert.deepEqual(JSON.parse(f.languages_json), ['variac'], 'languages pushed');

    await actor.createEmbeddedDocuments('Item', [
      { name: 'Arcane Trick', type: 'perk', system: { perkType: 'lore' } },
      { name: 'Barbed Tail', type: 'ancestryTrait', system: { points: 1 } },
      { name: 'Silver Tongue', type: 'ancestryTrait', system: { points: null } },
    ]);
    await settle();
    f = await fieldsOf(seed, e.id);
    assert.deepEqual(listOf(f.perks_json), ['Arcane Trick'], 'perk pushed');
    assert.equal(f.ancestry_choices_json, '["Barbed Tail"]', 'only the bought trait, as names');

    // Nothing pushed comes back as a second item or a rewrite.
    const again = world.log.writes.length;
    await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { hp: 9 } });
    await waitFor(() => actor.system.hp === 9, 10000, 'next change applied');
    await settle();
    assert.deepEqual(world.log.writes.slice(again).filter((w) => w.type === 'Item'), [], 'no item churn');
    assert.equal(actor.items.filter((i) => i.type === 'perk').length, 1);
  } finally {
    delete globalThis.CONFIG;
  }
}, { settings: ON }));

test('a perk the GM removes from a hero linked before lists were written is not added back by the first pull; a new Chronicle pick still arrives', () => scenario('fdy-hero-lists-upgrade', async ({ seed, world }) => {
  globalThis.CONFIG = benchHeroConfig;
  try {
    heroPacks(world, []);
    await openWorld(world, { modules: ['journals', 'actors', 'items'] });
    const e = await chronicleCharacter(seed, 'Maren', 10);
    await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
    await settle();
    const actor = actorFor(world, e.id);
    await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { perks_json: '["Arcane Trick","Lucky Dog"]' } });
    await waitFor(() => actor.items.filter((i) => i.type === 'perk').length === 2, 10000, 'perks added');
    await settle();

    // As an older module left it: plain perk items and no record of an apply.
    const quiet = { chronicleSync: true, chronicleSyncApply: true };
    await actor.update({ [`flags.${FLAG}.-=listApplied`]: null }, quiet);
    for (const it of actor.items.filter((i) => i.type === 'perk')) await it.update({ [`flags.${FLAG}.-=listField`]: null }, quiet);
    await settle();
    assert.equal(actor.getFlag(FLAG, 'listApplied'), undefined);

    // The GM removes a perk before any pull: the list is not pushed yet.
    await actor.deleteEmbeddedDocuments('Item', [actor.items.find((i) => i.name === 'Arcane Trick').id]);
    await settle();
    assert.deepEqual(listOf((await fieldsOf(seed, e.id)).perks_json), ['Arcane Trick', 'Lucky Dog'], 'not pushed before an apply');
    assert.equal(actor.getFlag(FLAG, 'listSeeded')?.perks_json, true, 'record seeded from the perks before the removal');

    // The first pull still names it, with a new pick: only the new pick is added.
    await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { perks_json: '["Arcane Trick","Lucky Dog","Homebrew Perk"]' } });
    await waitFor(() => actor.items.find((i) => i.name === 'Homebrew Perk'), 10000, 'new pick added');
    await settle();
    assert.ok(!actor.items.find((i) => i.name === 'Arcane Trick'), 'the removed perk is not added back');
    assert.equal(actor.getFlag(FLAG, 'listSeeded'), undefined, 'a real apply clears the seed');

    // The next perk change pushes the list as Foundry has it.
    await actor.createEmbeddedDocuments('Item', [{ name: 'Polymath', type: 'perk', system: {} }]);
    await settle();
    assert.deepEqual(listOf((await fieldsOf(seed, e.id)).perks_json).sort(), ['Homebrew Perk', 'Lucky Dog', 'Polymath']);
  } finally {
    delete globalThis.CONFIG;
  }
}, { settings: ON }));

// One picture uploaded as campaign media through the Sync API, as the module does.
async function uploadPicture(seed, bytes, name) {
  const fd = new FormData();
  fd.append('file', new Blob([bytes], { type: 'image/png' }), name);
  const r = await fetch(`${CHRONICLE_URL}/api/v1/campaigns/${seed.campaignId}/media`, { method: 'POST', headers: { authorization: `Bearer ${seed.moduleKey}` }, body: fd });
  const body = await r.json();
  assert.ok(r.ok && body.id, `upload failed: HTTP ${r.status}`);
  return body.id;
}

test('a player\'s look for a state: the map token wears it while the layer is on, goes back when it comes off, and is never sent back as the hero\'s token', () => scenario('chr-token-state-look', async ({ seed, world }) => {
  await seed.enableTransformations();
  await seed.enableClaiming();
  const player = await seed.addPlayer();
  await openWorld(world, MODULES);
  const e = await chronicleCharacter(seed, 'Tyne', 20);
  await seed.declareFields(e.entity_type_id, [{ key: 'token_image', label: 'Token picture', type: 'string' }]);
  const everyday = await uploadPicture(seed, PNGS[0], 'tyne.png');
  const wolf = await uploadPicture(seed, PNGS[1], 'wolf.png');
  // Looks are made on Chronicle's Hero stage, which saves through the page's
  // own fields route; the Sync API takes only a category's declared fields.
  const put = await seed.web.putJSON(`/campaigns/${seed.campaignId}/entities/${e.id}/fields`, { fields_patch: {
    token_image: everyday,
    token_looks: [{ state: 'name:wolf form', name: 'Wolf', token_image: wolf }],
  } });
  assert.ok(put.status < 300, `the looks were not saved: HTTP ${put.status} ${(await put.text()).slice(0, 200)}`);
  await seed.assignOwner(e.id, player.userId);
  await waitFor(() => actorFor(world, e.id)?.prototypeToken?.texture?.src?.includes(everyday), 15000, 'the everyday token on the actor');
  await settle();
  const actor = actorFor(world, e.id);

  let layer;
  const reqs = await recordRequests(async () => {
    layer = await seed.putOnLayer(e.id, { name: 'Wolf Form', source: '', note: '', changes: [{ field: 'hp', op: 'add', value: 5 }] });
    await waitFor(() => actor.prototypeToken.texture.src.includes(wolf), 15000, 'the look on the token');
    await settle();
  });
  assert.deepEqual(writes(reqs).map((r) => `${r.method} ${r.url}`), [], 'the look is not sent back to Chronicle');
  assert.equal((await seed.chronicle.get(`/entities/${e.id}`)).fields_data?.token_image, everyday, 'the hero\'s token in Chronicle is unchanged');

  await seed.takeOffLayer(layer.id);
  await waitFor(() => actor.prototypeToken.texture.src.includes(everyday), 15000, 'the everyday token back');
  await settle();
  await closeWorld(world);
}, { settings: ON }));

// Fifth edition keeps a hero's maximum HP as null and works it out from the
// class, unless a number is typed in. Ten a level stands in for its sum.
const HP_FIELDS = { fields: [
  { key: 'level', type: 'number', foundry_path: 'system.details.level', foundry_writable: false },
  { key: 'hp_max', type: 'number', foundry_path: 'system.attributes.hp.max' },
  { key: 'hp_current', type: 'number', foundry_path: 'system.attributes.hp.value' },
] };
const FIFTH = { modules: ['journals', 'actors'], characterFields: HP_FIELDS };

function fifthEditionHeroes(world) {
  globalThis.CONFIG = { Actor: { dataModels: { character: { schema: {
    getField: (path) => (path === 'attributes.hp.max' ? { nullable: true, initial: null } : { nullable: false, initial: 0 }),
  } } } } };
  world.prepareActor = (actor) => {
    const levels = actor.items.contents.filter((i) => i.type === 'class').reduce((n, i) => n + i.system.levels, 0);
    const system = actor.system;
    (system.details ??= {}).level = levels;
    const hp = (system.attributes ??= {}).hp ??= {};
    hp.max ??= levels * 10;
  };
}

/** A fifth edition hero made in Chronicle with a maximum of 12, once its actor is here. */
async function fifthEditionHero(seed, world, name) {
  const types = await seed.chronicle.entityTypes();
  const type = types.find((t) => t.slug === 'character' || /character/i.test(t.name));
  await seed.declareFields(type.id, HP_FIELDS.fields.map(({ key, type: t }) => ({ key, type: t })));
  const e = await seed.chronicle.post('/entities', { name, entity_type_id: type.id, is_private: false, fields_data: { hp_max: 12, hp_current: 7 } });
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await settle();
  return { e, actor: actorFor(world, e.id), fields: async () => (await seed.chronicle.get(`/entities/${e.id}`)).fields_data };
}
const storedMax = (actor) => actor._source.system.attributes.hp.max;

test('a level-up in Foundry raises a hero\'s maximum HP on both sides, and later Chronicle edits, a reopen and a full sync leave it to the sheet', () => scenario('fdy-level-up-hp', async ({ seed, world }) => {
  fifthEditionHeroes(world);
  await openWorld(world, FIFTH);
  const { e, actor, fields } = await fifthEditionHero(seed, world, 'Tarrin');
  assert.equal(actor.system.attributes.hp.max, 12, 'with no class, Chronicle\'s number shows');

  await actor.createEmbeddedDocuments('Item', [{ name: 'Fighter', type: 'class', system: { levels: 1 } }]);
  await settle();
  assert.equal(storedMax(actor), null, 'the class takes over');
  assert.equal((await fields()).hp_max, 10);

  const reqs = await recordRequests(async () => {
    await actor.items.contents[0].update({ 'system.levels': 4 });
    await settle();
  });
  assert.deepEqual([(await fields()).hp_max, (await fields()).level], [40, 4]);
  assert.equal(writes(reqs).filter((r) => r.url === `/entities/${e.id}/fields`).length, 1, 'one fields push');

  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { hp_max: 33, hp_current: 9 } });
  await waitFor(() => actor.system.attributes.hp.value === 9, 10000, 'current HP applied');
  await settle();
  assert.deepEqual([storedMax(actor), actor.system.attributes.hp.max], [null, 40]);
  await closeWorld(world);

  await openWorld(world, FIFTH);
  await actor.items.contents[0].update({ 'system.levels': 5 });
  await settle();
  await world.syncManager._modules.find((m) => m.constructor.name === 'ActorSync').repushActor(actor.id);
  await settle();
  assert.deepEqual([storedMax(actor), actor.system.attributes.hp.max, (await fields()).hp_max], [null, 50, 50]);
}, { settings: ON }));

test('a maximum HP typed on the sheet is kept through a full sync, and emptying the box hands it back to the class on both sides', () => scenario('fdy-typed-max-hp', async ({ seed, world }) => {
  fifthEditionHeroes(world);
  await openWorld(world, FIFTH);
  const { actor, fields } = await fifthEditionHero(seed, world, 'Odra');
  await actor.createEmbeddedDocuments('Item', [{ name: 'Fighter', type: 'class', system: { levels: 4 } }]);
  await settle();
  await actor.update({ 'system.attributes.hp.max': 25 });
  await settle();
  await world.syncManager._modules.find((m) => m.constructor.name === 'ActorSync').repushActor(actor.id);
  await settle();
  assert.deepEqual([storedMax(actor), (await fields()).hp_max], [25, 25]);

  await actor.update({ 'system.attributes.hp.max': null });
  await settle();
  assert.deepEqual([storedMax(actor), actor.system.attributes.hp.max, (await fields()).hp_max], [null, 40, 40]);
}, { settings: ON }));

// Draw Steel works a hero's maximum Stamina, winded and maximum Recoveries out
// from the class item and stores none of them; with no class they read 0.
const DS_FIELDS = { foundry_actor_type: 'character', fields: [
  { key: 'class', type: 'string', foundry_collection: 'items', foundry_item_type: ['class'], foundry_item_single: true },
  { key: 'level', type: 'number', foundry_collection: 'items', foundry_item_type: ['class'], foundry_item_single: true, foundry_item_fields: { level: 'system.level' } },
  { key: 'stamina_max', type: 'number', foundry_path: 'system.stamina.max' },
  { key: 'stamina_current', type: 'number', foundry_path: 'system.stamina.value' },
  { key: 'winded', type: 'number', foundry_path: 'system.stamina.winded' },
  { key: 'recoveries', type: 'number', foundry_path: 'system.recoveries.value' },
  { key: 'recoveries_max', type: 'number', foundry_path: 'system.recoveries.max' },
] };
const CLASSLESS_DS = { modules: ['journals', 'actors'], characterFields: DS_FIELDS };

/** A hero finished in Chronicle whose new actor has no class item. */
async function classlessHero(seed, world, name) {
  world.prepareActor = (actor) => {
    const cls = actor.items.contents.find((i) => i.type === 'class');
    const system = actor.system;
    // The system keeps none of the three, whatever is written there.
    delete actor._source.system?.stamina?.max;
    delete actor._source.system?.stamina?.winded;
    delete actor._source.system?.recoveries?.max;
    const stamina = system.stamina ??= {};
    stamina.max = cls ? 21 + (cls.system.level - 1) * 9 : 0;
    stamina.winded = Math.floor(stamina.max / 2);
    (system.recoveries ??= {}).max = cls ? 8 : 0;
  };
  await openWorld(world, CLASSLESS_DS);
  const types = await seed.chronicle.entityTypes();
  const type = types.find((t) => t.slug === 'character' || /character/i.test(t.name));
  await seed.declareFields(type.id, DS_FIELDS.fields.map(({ key, type: t }) => ({ key, type: t === 'string' ? 'text' : t })));
  const e = await seed.chronicle.post('/entities', { name, entity_type_id: type.id, is_private: false,
    fields_data: { class: 'Null', stamina_max: 21, stamina_current: 21, winded: 10, recoveries: 8, recoveries_max: 8 } });
  await waitFor(() => actorFor(world, e.id), 10000, 'actor created');
  await settle();
  const actor = actorFor(world, e.id);
  const sync = world.syncManager._modules.find((m) => m.constructor.name === 'ActorSync');
  return { e, actor, sync, fields: async () => (await seed.chronicle.get(`/entities/${e.id}`)).fields_data };
}

test('a full send from a hero with no class keeps the maximums its page holds, and real zeros still arrive', () => scenario('fdy-classless-send', async ({ seed, world }) => {
  const { actor, sync, fields } = await classlessHero(seed, world, 'Tarak');
  assert.equal(actor.system.stamina.max, 0, 'the sheet shows 0 without its class');
  await sync.repushActor(actor.id);
  await settle();
  const kept = await fields();
  assert.deepEqual([kept.stamina_max, kept.winded, kept.recoveries_max, kept.class], [21, 10, 8, 'Null']);

  await actor.update({ 'system.stamina.value': 0, 'system.recoveries.value': 0 });
  await settle();
  await sync.repushActor(actor.id);
  await settle();
  const now = await fields();
  assert.deepEqual([now.stamina_current, now.recoveries, now.stamina_max, now.recoveries_max], [0, 0, 21, 8]);
}, { settings: ON }));

test('a class added to an unfinished hero sends the real maximums by itself, once, and a level-up follows', () => scenario('fdy-class-added-later', async ({ seed, world }) => {
  const { e, actor, fields } = await classlessHero(seed, world, 'Tarak');
  await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { stamina_max: 0, winded: 0, recoveries_max: 0 } });
  await settle();
  const reqs = await recordRequests(async () => {
    await actor.createEmbeddedDocuments('Item', [{ name: 'Null', type: 'class', system: { level: 1 } }]);
    await settle();
  });
  const now = await fields();
  assert.deepEqual([now.level, now.stamina_max, now.winded, now.recoveries_max], [1, 21, 10, 8]);
  assert.equal(writes(reqs).filter((r) => r.url === `/entities/${e.id}/fields`).length, 1, 'one fields push');
  await actor.items.contents[0].update({ 'system.level': 2 });
  await settle();
  assert.deepEqual([(await fields()).level, (await fields()).stamina_max], [2, 30]);
}, { settings: ON }));
