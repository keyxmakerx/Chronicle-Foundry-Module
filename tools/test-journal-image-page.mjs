#!/usr/bin/env node
/**
 * A page's picture is a bare Chronicle media id. The Image page shows the
 * world's own copy of it (the picture store), follows the picture when it
 * changes, and never holds a copy of a private page's picture.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeJournal } from './_journal-test-env.mjs';

const { JournalSync } = await import('../scripts/journal-sync.mjs');

const ID = '536cb006-1111-4222-8333-444455556666';
const ID2 = '99999999-aaaa-4bbb-8ccc-ddddeeeeffff';
const COPY = (id) => `worlds/w/chronicle-media/${id}.png`;

function harness() {
  const js = new JournalSync();
  const ensured = [];
  const retired = [];
  js._pictures = {
    ensure: async (ids) => {
      ensured.push(ids);
      return new Map(ids.map((i) => [i, COPY(i)]));
    },
    retire: async (path) => {
      retired.push(path);
      return path.split('/').pop().split('.')[0];
    },
  };
  js._holdsLink = () => true;
  return { js, ensured, retired };
}

function imagePage(src, over = {}) {
  const p = {
    id: 'p1', type: 'image', name: 'Image', sort: 0, src,
    flags: over.flags || {},
    getFlag: (_s, k) => p.flags[k],
    updates: [],
    update: async (d) => { p.updates.push(d); },
  };
  return p;
}

function journalWith(pages) {
  const j = makeJournal({ flags: { entityId: 'e1' }, pages });
  j.created = [];
  j.deleted = [];
  j.createEmbeddedDocuments = async (_t, docs) => { j.created.push(...docs); return docs; };
  j.deleteEmbeddedDocuments = async (_t, ids) => { j.deleted.push(...ids); };
  return j;
}

test('create: a bare media id becomes an Image page on the world copy', async () => {
  const { js, ensured } = harness();
  js._findJournal = () => null;
  js._pullHtml = async () => '<p>x</p>';
  js._getOrCreateEntityFolder = async () => null;
  js._buildOwnership = async () => undefined;
  js._followsVisibility = () => false;
  let data;
  globalThis.JournalEntry = { create: async (d) => { data = d; return null; } };
  await js._createJournalLocked({ id: 'e1', name: 'N', image_path: ID, entry_html: '<p>x</p>' });
  const img = data.pages.find((p) => p.type === 'image');
  assert.ok(img, 'an Image page is made');
  assert.equal(img.src, COPY(ID));
  assert.deepEqual(ensured, [[ID]]);
});

test('create: a private page makes no copy and no Image page', async () => {
  const { js, ensured } = harness();
  js._findJournal = () => null;
  js._pullHtml = async () => '<p>x</p>';
  js._getOrCreateEntityFolder = async () => null;
  js._followsVisibility = () => false;
  let data;
  globalThis.JournalEntry = { create: async (d) => { data = d; return null; } };
  await js._createJournalLocked({ id: 'e1', name: 'N', image_path: ID, is_private: true, entry_html: '<p>x</p>' });
  assert.equal(data.pages.find((p) => p.type === 'image'), undefined);
  assert.deepEqual(ensured, [], 'GM-only art is never copied into world files');
});

test('update: a changed picture rewrites the Image page', async () => {
  const { js } = harness();
  const page = imagePage(COPY(ID), { flags: { entityImage: true } });
  const j = journalWith([page]);
  await js._syncImagePage(j, { id: 'e1', image_path: ID2 });
  assert.deepEqual(page.updates, [{ src: COPY(ID2) }]);
});

test('update: an unchanged picture writes nothing', async () => {
  const { js } = harness();
  const page = imagePage(COPY(ID), { flags: { entityImage: true } });
  const j = journalWith([page]);
  await js._syncImagePage(j, { id: 'e1', image_path: ID });
  assert.deepEqual(page.updates, []);
  assert.deepEqual(j.created, []);
});

test('update: a picture added later makes the Image page first', async () => {
  const { js } = harness();
  const j = journalWith([]);
  await js._syncImagePage(j, { id: 'e1', image_path: ID });
  assert.equal(j.created.length, 1);
  assert.equal(j.created[0].type, 'image');
  assert.equal(j.created[0].src, COPY(ID));
  assert.equal(j.created[0].sort, 0);
});

test('update: a picture removed in Chronicle removes the Image page', async () => {
  const { js } = harness();
  const j = journalWith([imagePage(COPY(ID), { flags: { entityImage: true } })]);
  await js._syncImagePage(j, { id: 'e1', image_path: '' });
  assert.deepEqual(j.deleted, ['p1']);
});

test('update: a page made private loses its Image page and copies nothing', async () => {
  const { js, ensured } = harness();
  const j = journalWith([imagePage(COPY(ID), { flags: { entityImage: true } })]);
  await js._syncImagePage(j, { id: 'e1', image_path: ID2, is_private: true });
  assert.deepEqual(j.deleted, ['p1']);
  assert.deepEqual(ensured, []);
});

test('update: a failed copy keeps the page as it was', async () => {
  const { js } = harness();
  js._pictures.ensure = async () => new Map();
  const page = imagePage(COPY(ID), { flags: { entityImage: true } });
  const j = journalWith([page]);
  await js._syncImagePage(j, { id: 'e1', image_path: ID2 });
  assert.deepEqual(page.updates, []);
  assert.deepEqual(j.deleted, []);
});

test('_applyEntityUpdated syncs the Image page', async () => {
  const { js } = harness();
  const j = journalWith([]);
  let synced = null;
  js._isExcluded = () => false;
  js._findJournal = () => j;
  js._olderThanRecorded = () => false;
  js._followsVisibility = () => false;
  js._placeJournal = async () => {};
  js._pullHtml = async () => '';
  js._syncPagesToJournal = async () => {};
  js._syncPlayerNotesPage = async () => {};
  js._syncImagePage = async (jr, e) => { synced = e.id; };
  await js._applyEntityUpdated({ id: 'e1', name: 'N', image_path: ID });
  assert.equal(synced, 'e1');
});

test('a page in a DM-only category gets no copy and no Image page', async () => {
  const { js, ensured } = harness();
  const j = journalWith([]);
  await js._syncImagePage(j, { id: 'e1', image_path: ID, type_dm_only: true });
  assert.deepEqual(ensured, [], 'GM-only art is never copied into world files');
  assert.deepEqual(j.created, []);
});

test('a page whose category is DM-only by preset gets no copy', async () => {
  const { js, ensured } = harness();
  js._tree = { types: new Map([[7, { id: 7, preset_category: 'adventures' }]]) };
  const j = journalWith([]);
  await js._syncImagePage(j, { id: 'e1', image_path: ID, entity_type_id: 7 });
  assert.deepEqual(ensured, []);
  assert.deepEqual(j.created, []);
});

test('a page made DM-only loses its Image page', async () => {
  const { js, ensured } = harness();
  const j = journalWith([imagePage(COPY(ID), { flags: { entityImage: true } })]);
  await js._syncImagePage(j, { id: 'e1', image_path: ID, type_dm_only: true });
  assert.deepEqual(j.deleted, ['p1']);
  assert.deepEqual(ensured, []);
});

test('a page with custom visibility gets no copy and no Image page', async () => {
  const { js, ensured } = harness();
  const j = journalWith([]);
  await js._syncImagePage(j, { id: 'e1', image_path: ID, visibility: 'custom' });
  assert.deepEqual(ensured, []);
  assert.deepEqual(j.created, []);
});

test('a page made custom-visibility loses its Image page', async () => {
  const { js } = harness();
  const j = journalWith([imagePage(COPY(ID), { flags: { entityImage: true } })]);
  await js._syncImagePage(j, { id: 'e1', image_path: ID, visibility: 'custom' });
  assert.deepEqual(j.deleted, ['p1']);
});

test('an unflagged GM-made "Image" page is never deleted', async () => {
  const { js } = harness();
  const page = imagePage('mine.png');
  const j = journalWith([page]);
  await js._syncImagePage(j, { id: 'e1', image_path: '' });
  assert.deepEqual(j.deleted, []);
  const j2 = journalWith([page]);
  await js._syncImagePage(j2, { id: 'e1', image_path: ID, is_private: true });
  assert.deepEqual(j2.deleted, []);
});

test('a failed Image page write does not stop the text sync', async () => {
  const { js } = harness();
  const j = journalWith([]);
  let pagesSynced = false;
  js._isExcluded = () => false;
  js._findJournal = () => j;
  js._olderThanRecorded = () => false;
  js._followsVisibility = () => false;
  js._placeJournal = async () => {};
  js._pullHtml = async () => '';
  js._syncPagesToJournal = async () => { pagesSynced = true; };
  js._syncPlayerNotesPage = async () => {};
  js._syncImagePage = async () => { throw new Error('boom'); };
  await js._applyEntityUpdated({ id: 'e1', name: 'N', image_path: ID });
  assert.equal(pagesSynced, true);
});

const textPage = (html) => ({ id: 'tp', type: 'text', name: 'T', text: { content: html }, flags: {} });
const otherJournal = (pages) => ({ id: 'other', pages });
const withWorld = ({ journals = [], actors = [], items = [], scenes = [] } = {}) => {
  globalThis.game.journal = { contents: journals };
  globalThis.game.actors = { contents: actors };
  globalThis.game.items = { contents: items };
  globalThis.game.scenes = { contents: scenes };
};

test('a page made private retires its stored copy', async () => {
  const { js, retired } = harness();
  withWorld();
  const j = journalWith([imagePage(COPY(ID), { flags: { entityImage: true } })]);
  await js._syncImagePage(j, { id: 'e1', image_path: ID, is_private: true });
  assert.deepEqual(j.deleted, ['p1']);
  assert.deepEqual(retired, [COPY(ID)]);
});

test('a copy another page still shows is not retired', async () => {
  const { js, retired } = harness();
  const other = imagePage(COPY(ID), { flags: { entityImage: true } });
  withWorld({ journals: [otherJournal([other])] });
  const j = journalWith([imagePage(COPY(ID), { flags: { entityImage: true } })]);
  await js._syncImagePage(j, { id: 'e1', image_path: ID, is_private: true });
  assert.deepEqual(j.deleted, ['p1']);
  assert.deepEqual(retired, []);
});

test('a copy used as an inline picture, actor picture or token is not retired', async () => {
  for (const world of [
    { journals: [otherJournal([textPage(`<img src="${COPY(ID)}">`)])] },
    { actors: [{ img: COPY(ID), prototypeToken: { texture: { src: '' } } }] },
    { actors: [{ img: 'x.png', prototypeToken: { texture: { src: COPY(ID) } } }] },
    { items: [{ img: COPY(ID) }] },
    { scenes: [{ background: { src: COPY(ID) } }] },
  ]) {
    const { js, retired } = harness();
    withWorld(world);
    const j = journalWith([imagePage(COPY(ID), { flags: { entityImage: true } })]);
    await js._syncImagePage(j, { id: 'e1', image_path: ID, type_dm_only: true });
    assert.deepEqual(retired, [], JSON.stringify(world));
  }
});

test('a text page of the same journal that shows the copy keeps it', async () => {
  const { js, retired } = harness();
  const j = journalWith([imagePage(COPY(ID), { flags: { entityImage: true } }), textPage(`<img src="${COPY(ID)}">`)]);
  withWorld({ journals: [j] });
  await js._syncImagePage(j, { id: 'e1', image_path: ID, is_private: true });
  assert.deepEqual(retired, []);
});

test('a GM-made Image page is never retired or deleted', async () => {
  const { js, retired } = harness();
  withWorld();
  const j = journalWith([imagePage(COPY(ID))]);
  await js._syncImagePage(j, { id: 'e1', image_path: ID, is_private: true });
  assert.deepEqual(retired, []);
});

test('a failed retire does not stop the sync', async () => {
  const { js } = harness();
  withWorld();
  js._pictures.retire = async () => { throw new Error('upload failed'); };
  const j = journalWith([imagePage(COPY(ID), { flags: { entityImage: true } })]);
  await js._syncImagePage(j, { id: 'e1', image_path: ID, is_private: true });
  assert.deepEqual(j.deleted, ['p1']);
});

test('a failed copy keeps the page and retires nothing', async () => {
  const { js, retired } = harness();
  withWorld();
  js._pictures.ensure = async () => new Map();
  const j = journalWith([imagePage(COPY(ID), { flags: { entityImage: true } })]);
  await js._syncImagePage(j, { id: 'e1', image_path: ID2 });
  assert.deepEqual(retired, []);
});
