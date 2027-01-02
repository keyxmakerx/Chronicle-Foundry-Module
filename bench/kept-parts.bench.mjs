#!/usr/bin/env node
/**
 * A page's layout can show a block only to the Director's team. Foundry hands
 * every saved document and world file to every player, so these scenarios read
 * the world the way a player's browser gets it: all of it, whoever owns what.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { CHRONICLE_URL } from './chronicle.mjs';
import { openWorld, closeWorld, settle, waitFor } from './world.mjs';
import { FLAG, scenario, byEntity } from './scenario.mjs';
import { blankPicture } from '../scripts/_blank-picture.mjs';
import { memberBoardPath } from '../scripts/_trackers-relay.mjs';
import { playerBoard } from '../scripts/_tracker-view.mjs';

const ACTORS = { modules: ['journals', 'actors', 'items'] };
const PNGS = [
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGM4IScHRAwQCgAfJgQRoo8irwAAAABJRU5ErkJggg==',
].map((b) => Buffer.from(b, 'base64'));
const PARTS = { picture: 'image', words: 'entry', fields: 'attributes', notes: 'entity_notes' };

async function uploadPicture(seed, bytes) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'image/png' }), 'p.png');
  const res = await fetch(`${CHRONICLE_URL}/api/v1/campaigns/${seed.campaignId}/media`, {
    method: 'POST', headers: { authorization: `Bearer ${seed.moduleKey}` }, body: form,
  });
  assert.equal(res.status, 201);
  return (await res.json()).id;
}

/** Every saved document, as it reaches every player's browser. */
const sent = (world) => JSON.stringify([...world.game.journal.contents, ...world.game.actors.contents].map((d) => d.toObject()));
/** World files that still show this picture, rather than the blank that takes a withdrawn one's place. */
async function filesHolding(world, id) {
  const blank = Buffer.from(blankPicture('png').bytes);
  const out = [];
  for (const [path, f] of world.files) {
    if (path.includes(id) && !blank.equals(Buffer.from(await f.blob.arrayBuffer()))) out.push(path);
  }
  return out;
}
const layout = (seed, typeId, kept) => seed.setLayout(typeId, ['title', ...Object.entries(PARTS).map(([part, type]) => ({ type, kept: kept.includes(part) }))]);
const told = (world, text) => [...world.log.notifications.info, ...world.log.notifications.warn].filter((n) => String(n).includes(text));
const resync = async (world) => {
  await world.syncManager._modules.find((m) => m.constructor.name === 'JournalSync').resyncAll({ verbose: false });
  await settle();
};

async function fullPage(seed) {
  const type = (await seed.chronicle.entityTypes())[0];
  const pic = await uploadPicture(seed, PNGS[0]);
  await seed.declareFields(type.id, [{ key: 'motto', label: 'Motto', type: 'text' }]);
  const e = await seed.chronicle.post('/entities', { name: 'Vale', entity_type_id: type.id, is_private: false, fields_data: { motto: 'FIELDWORD' } });
  await seed.chronicle.put(`/entities/${e.id}`, { entry: '<p>TEXTWORD</p>', player_notes: '<p>NOTEWORD</p>' });
  await seed.chronicle.put(`/entities/${e.id}/image`, { image_path: pic });
  return { type, pic, id: e.id, marks: { picture: pic, words: 'TEXTWORD', fields: 'FIELDWORD', notes: 'NOTEWORD' } };
}

for (const part of Object.keys(PARTS)) {
  test(`${part} kept by the layout never reaches players, and comes back when shown`, () => scenario(`kept-${part}`, async ({ seed, world }) => {
    const p = await fullPage(seed);
    const check = (kept, when) => {
      const all = sent(world);
      for (const [name, mark] of Object.entries(p.marks)) assert.equal(all.includes(mark), !kept.includes(name), `${when}: ${name}`);
    };
    await layout(seed, p.type.id, [part]);
    await openWorld(world);
    await resync(world);
    check([part], 'made while kept');
    if (part === 'picture') assert.deepEqual([...world.files.keys()].filter((f) => f.includes(p.pic)), [], 'never copied');

    await layout(seed, p.type.id, []);
    await waitFor(() => sent(world).includes(p.marks[part]), 15000, `${part} to come back`);
    await settle();
    check([], 'shown again');
    assert.equal((await filesHolding(world, p.pic)).length, 1, 'shown again: the picture file');

    await layout(seed, p.type.id, [part]);
    await waitFor(() => !sent(world).includes(p.marks[part]), 15000, `${part} to be taken out`);
    await settle();
    check([part], 'kept while Foundry is open');
    assert.equal((await filesHolding(world, p.pic)).length, part === 'picture' ? 0 : 1, 'the picture file');
    assert.equal(told(world, 'CHRONICLE.Kept.TakenOut').length, 1, 'the GM is told once');
    const full = await seed.chronicle.get(`/entities/${p.id}`);
    assert.match(full.entry_html, /TEXTWORD/);
    assert.match(full.player_notes_html, /NOTEWORD/);

    // The same, with the change made while Foundry was closed.
    await closeWorld(world);
    await layout(seed, p.type.id, []);
    await openWorld(world);
    await settle();
    check([], 'shown while Foundry was closed');
    await closeWorld(world);
    await layout(seed, p.type.id, [part]);
    await openWorld(world);
    await settle();
    check([part], 'kept while Foundry was closed');
  }));
}

test('a GM edit of a journal whose words are kept gives Chronicle its text back whole, and is refused when it would lose it', () => scenario('kept-edit', async ({ seed, world }) => {
  const type = (await seed.chronicle.entityTypes())[0];
  const pic = await uploadPicture(seed, PNGS[1]);
  const hidden = await seed.chronicle.post('/entities', { name: 'Hidden Cult', entity_type_id: type.id, is_private: true });
  const e = await seed.chronicle.post('/entities', { name: 'Duke', entity_type_id: type.id, is_private: false });
  await seed.chronicle.put(`/entities/${e.id}`, { entry: '<h2>His past</h2><p>KEPTLINE, <span data-secret="true">a vampire</span>.</p>'
    + `<figure class="ce-img ce-img--w40"><img src="/media/${pic}" alt="Crest"></figure>`
    + `<p>Serves <a href="/campaigns/${seed.campaignId}/entities/${hidden.id}" data-mention-id="${hidden.id}">@Hidden Cult</a>.</p>` });
  const whole = (await seed.chronicle.get(`/entities/${e.id}`)).entry_html;
  assert.ok(whole.includes('a vampire') && whole.includes(pic) && whole.includes(hidden.id), whole);
  await layout(seed, type.id, ['words']);
  await openWorld(world);
  await resync(world);
  const j = byEntity(world, e.id);
  const page = j.pages.contents.find((p) => p.type === 'text' && !p.getFlag(FLAG, 'isPlayerNotes'));
  const clean = () => { for (const w of ['KEPTLINE', 'vampire', 'His past', pic, 'data-mention-id']) assert.ok(!sent(world).includes(w), w); };
  clean();

  const kept = page.text.content;
  await page.update({ 'text.content': `${kept}<p>The GM's own line.</p>` });
  await settle();
  let now = (await seed.chronicle.get(`/entities/${e.id}`)).entry_html;
  assert.ok(now.startsWith(whole), `${now}\n\n${whole}`);
  assert.match(now, /The GM(’|'|&#39;)s own line/);
  assert.ok(!now.includes('<section'), now);
  clean();

  // Clearing the line that stands for the text never empties Chronicle's page.
  await j.pages.get(page.id).update({ 'text.content': '<p>Only this.</p>' });
  await settle();
  assert.equal((await seed.chronicle.get(`/entities/${e.id}`)).entry_html, now);
  assert.equal(told(world, 'CHRONICLE.Kept.TextGone').length, 1);
}));

test('a picture in kept words is blanked, but not while a page the GM made shows it', () => scenario('kept-text-picture', async ({ seed, world }) => {
  const type = (await seed.chronicle.entityTypes())[0];
  const ids = [await uploadPicture(seed, PNGS[0]), await uploadPicture(seed, PNGS[1])];
  const e = await seed.chronicle.post('/entities', { name: 'Duke', entity_type_id: type.id, is_private: false });
  await seed.chronicle.put(`/entities/${e.id}`, { entry: `<p>Arms.</p>${ids.map((id) => `<figure class="ce-img ce-img--w40"><img src="/media/${id}" alt="Crest"></figure>`).join('')}` });
  await layout(seed, type.id, []);
  await openWorld(world);
  await resync(world);
  for (const id of ids) assert.equal((await filesHolding(world, id)).length, 1, 'copied while shown');
  const path = [...world.files.keys()].find((f) => f.includes(ids[1]));
  await JournalEntry.create({ name: 'Handout', pages: [{ name: 'Handout', type: 'image', src: path }], flags: { [FLAG]: { syncExcluded: true } } });

  await layout(seed, type.id, ['words']);
  await waitFor(() => !sent(world).includes(ids[0]), 15000, 'the words to leave');
  await waitFor(() => told(world, 'CHRONICLE.Kept.CopyStays').length === 1, 15000, 'the GM to be told of the one that stays');
  assert.deepEqual(await filesHolding(world, ids[0]), []);
  assert.deepEqual(await filesHolding(world, ids[1]), [path], 'the GM\'s own page still shows its picture');
}));

test('a hero and a token whose picture is kept show the stock picture and the letter', () => scenario('kept-actor', async ({ seed, world }) => {
  const type = (await seed.chronicle.entityTypes()).find((t) => t.slug === 'character');
  const pic = await uploadPicture(seed, PNGS[0]);
  await seed.setLayout(type.id, ['title', 'entry', 'image']);
  await openWorld(world, ACTORS);
  const hero = await seed.chronicle.post('/entities', { name: 'Tyne', entity_type_id: type.id, is_private: false });
  const actor = () => world.game.actors.contents.find((a) => a.getFlag(FLAG, 'entityId') === hero.id);
  await waitFor(actor, 15000, 'the actor');
  await seed.chronicle.put(`/entities/${hero.id}/image`, { image_path: pic });
  await waitFor(() => actor()?.img.includes(pic), 15000, 'the picture on the actor');
  assert.equal((await filesHolding(world, pic)).length, 1);

  await seed.setLayout(type.id, ['title', 'entry', { type: 'image', kept: true }]);
  await waitFor(() => !sent(world).includes(pic), 15000, 'the picture to leave the actor');
  await settle();
  assert.equal(actor().img, 'icons/svg/mystery-man.svg');
  assert.deepEqual(await filesHolding(world, pic), []);

  await seed.setLayout(type.id, ['title', 'entry', 'image']);
  await waitFor(() => actor().img.includes(pic), 15000, 'the picture to come back');
  await settle();
  assert.equal((await filesHolding(world, pic)).length, 1, 'with its file filled in again');

  // A GM's own picture is theirs to show, whatever the layout says.
  await actor().update({ img: 'worlds/bench-world/mine.png', 'prototypeToken.texture.src': 'worlds/bench-world/mine.png' }, { chronicleSync: true });
  await seed.setLayout(type.id, ['title', 'entry', { type: 'image', kept: true }]);
  await waitFor(() => !sent(world).includes(pic), 15000, 'the copy to leave');
  await settle();
  assert.equal(actor().img, 'worlds/bench-world/mine.png');
  assert.deepEqual(await filesHolding(world, pic), []);
  await seed.setLayout(type.id, ['title', 'entry', 'image']);
  await waitFor(() => !actor().getFlag(FLAG, 'heroPictures').kept, 15000, 'the page to show its picture');
  assert.equal(actor().img, 'worlds/bench-world/mine.png', 'shown again, and the GM\'s file still stays');
}, { settings: { syncCharacters: true } }));

test('a monster whose picture is kept shows the generic token', () => scenario('kept-creature', async ({ seed, world }) => {
  const type = (await seed.chronicle.entityTypes()).find((t) => t.slug === 'creature');
  const pic = await uploadPicture(seed, PNGS[1]);
  await seed.setLayout(type.id, ['title', 'entry', { type: 'image', kept: true }]);
  await openWorld(world, { modules: ['journals', 'creatures'] });
  const e = await seed.chronicle.post('/entities', { name: 'Skrix', entity_type_id: type.id, is_private: false });
  const actor = () => world.game.actors.contents.find((a) => a.getFlag(FLAG, 'creatureEntityId') === e.id);
  await seed.chronicle.put(`/entities/${e.id}/image`, { image_path: pic });
  await seed.addToFoundry(e.id);
  await waitFor(actor, 15000, 'the actor');
  await settle();
  assert.ok(!sent(world).includes(pic) && actor().img, 'made while kept');
  assert.deepEqual([...world.files.keys()].filter((f) => f.includes(pic)), [], 'never copied');

  await seed.setLayout(type.id, ['title', 'entry', 'image']);
  await waitFor(() => actor().img.includes(pic), 15000, 'the picture to come in');
  await settle();
  assert.equal((await filesHolding(world, pic)).length, 1);

  await seed.setLayout(type.id, ['title', 'entry', { type: 'image', kept: true }]);
  await waitFor(() => !sent(world).includes(pic), 15000, 'the picture to leave');
  await settle();
  assert.deepEqual(await filesHolding(world, pic), []);
}, { settings: { syncCreatures: true } }));

test('a map token keeps its letter for players while the page keeps its picture', () => scenario('kept-map-token', async ({ seed, world }) => {
  const type = (await seed.chronicle.entityTypes()).find((t) => t.slug === 'character');
  const pic = await uploadPicture(seed, PNGS[0]);
  const hero = await seed.chronicle.post('/entities', { name: 'Tyne', entity_type_id: type.id, is_private: false });
  await seed.chronicle.put(`/entities/${hero.id}/image`, { image_path: pic });
  await seed.setLayout(type.id, ['title', 'entry', { type: 'image', kept: true }]);
  const map = await seed.createMap('Square');
  await seed.chronicle.post(`/maps/${map.id}/tokens`, { name: 'Tyne', entity_id: hero.id, image_path: pic, x: 10, y: 10, width: 1, height: 1 });
  const sm = await openWorld(world, { modules: ['journals', 'maps'] });
  await world.asPlayer(async () => {}, 'benchplayer00001');
  const page = () => world.game.journal.contents.flatMap((j) => j.pages.contents).find((p) => p.getFlag(FLAG, 'mapId') === map.id);
  const tokens = () => page()?.getFlag(FLAG, 'chronicleTokens') || [];
  await page().parent.update({ ownership: { default: 2 } });
  await sm._modules.find((m) => m.constructor.name === 'MapSync').onViewerOpen(map.id);
  await settle();
  assert.equal(tokens().length, 1);
  assert.ok(!sent(world).includes(pic) && !tokens()[0].picture_src, JSON.stringify(tokens()));

  await seed.setLayout(type.id, ['title', 'entry', 'image']);
  await waitFor(() => tokens()[0].picture_src?.includes(pic), 15000, 'the token picture');
  assert.equal(tokens()[0].image_path, undefined, 'players get the world copy, never Chronicle\'s path');

  await seed.setLayout(type.id, ['title', 'entry', { type: 'image', kept: true }]);
  await waitFor(() => !sent(world).includes(pic), 15000, 'the picture to leave the token');
  await settle();
  assert.deepEqual(await filesHolding(world, pic), []);
}, { settings: { syncMaps: true } }));

test('trackers and items the layout keeps stay off a player\'s tabs; a hero\'s own player keeps their items', () => scenario('kept-trackers', async ({ seed, world }) => {
  const types = await seed.chronicle.entityTypes();
  const ch = types.find((t) => t.slug === 'character');
  const item = types.find((t) => /item/.test(t.slug));
  const set = (kept) => seed.setLayout(ch.id, ['title', 'entry', { type: 'trackers', kept }, { type: 'character_items', kept }]);
  await set(true);
  const a = await seed.addPlayer('A');
  const b = await seed.addPlayer('B');
  await openWorld(world, ACTORS);
  const hero = await seed.chronicle.post('/entities', { name: 'Hero', entity_type_id: ch.id, is_private: false });
  await seed.assignOwner(hero.id, a.userId);
  const rope = await seed.chronicle.post('/entities', { name: 'Ropething', entity_type_id: item.id, is_private: false });
  await seed.chronicle.post(`/entities/${hero.id}/relations`, { target_entity_id: rope.id, relation_type: 'Has Item', reverse_relation_type: 'In Inventory Of', metadata: { quantity: 1 } });
  const kind = await (await seed.web.postJSON(`/campaigns/${seed.campaignId}/tracker-kinds`, { name: 'Clock', shape: 'count', min: 0, max: 5, steps: [], bands: [], visibility: 'everyone' })).json();
  const placed = await seed.web.postJSON(`/campaigns/${seed.campaignId}/trackers/page/${hero.id}`, { kindId: kind.id, name: 'Doomclock', visibility: 'everyone' });
  assert.ok(placed.status < 300, await placed.text());

  for (const kept of [true, false]) {
    await set(kept);
    for (const [who, p] of [['own', a], ['other', b]]) {
      const board = playerBoard(await seed.module.get(memberBoardPath(p.userId)));
      assert.equal(JSON.stringify(board).includes('Doomclock'), !kept, `${who} board, kept ${kept}`);
      const get = async (u) => (await p.web.get(`/campaigns/${seed.campaignId}${u}`)).text();
      assert.equal((await get(`/trackers/page/${hero.id}`)).includes('Doomclock'), !kept, `${who} address, kept ${kept}`);
      assert.equal((await get(`/entities/${hero.id}/relations`)).includes('Ropething'), !kept || who === 'own', `${who} items, kept ${kept}`);
    }
    const gm = await seed.module.get('/trackers/board');
    assert.equal(!!gm.data[0].trackers[0].layoutKeeps, kept, 'the GM is told why');
  }
  await settle();
}, { settings: { syncCharacters: true } }));
