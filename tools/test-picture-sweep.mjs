#!/usr/bin/env node
/**
 * The connect-time sweep of picture copies that only pages players can't
 * open show (scripts/_picture-sweep.mjs, JournalSync.sweepHiddenPictures):
 * such a copy is pointed back at Chronicle on the hidden page and blanked;
 * a copy anything else names, or whose page sync can't classify, is kept;
 * a blanked copy is never reused in a later session.
 *
 * Run: node --test tools/test-picture-sweep.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeJournal, installJournals, notes } from './_journal-test-env.mjs';
import { sweepPlan } from '../scripts/_picture-sweep.mjs';
import { copyIdOf, uncopyPictures } from '../scripts/_inline-pictures.mjs';
import { PictureStore } from '../scripts/picture-store.mjs';

const { JournalSync } = await import('../scripts/journal-sync.mjs');

const A = '0b6a3f0e-8c1d-4f6a-9a51-2f3c4d5e6f70';
const B = '1c7b4f1f-9d2e-4a7b-8b62-3a4d5e6f7081';
const C = '2d8c5a2a-ae3f-4b8c-9c73-4b5e6f708192';
const COPY = (id, ext = 'png') => `worlds/w1/chronicle-media/${id}.${ext}`;
const img = (src) => `<figure class="ce-img"><img src="${src}" alt=""></figure>`;

test('copyIdOf reads only a uuid-named file in the picture folder', () => {
  assert.equal(copyIdOf(COPY(A)), A);
  assert.equal(copyIdOf(COPY(A.toUpperCase())), A);
  assert.equal(copyIdOf(`${COPY(A)}?v=2`), A);
  assert.equal(copyIdOf(`/media/${A}`), null);
  assert.equal(copyIdOf('worlds/w1/chronicle-media/x.png'), null);
  assert.equal(copyIdOf('worlds/w1/chronicle-media/%E0.png'), null, 'a bad escape is not a copy');
});

test('uncopyPictures points only the named copies back at Chronicle', () => {
  const html = `${img(COPY(A))}<p>t</p>${img(COPY(B))}${img('icons/x.png')}`;
  const out = uncopyPictures(html, [A]);
  assert.ok(out.includes(`src="/media/${A}"`), out);
  assert.ok(out.includes(`src="${COPY(B)}"`), 'another copy is untouched');
  assert.ok(out.includes('src="icons/x.png"'));
  assert.equal(uncopyPictures(html, []), html);
});

test('sweepPlan blanks a copy only hidden pages show', () => {
  const files = [COPY(A), COPY(B), COPY(C), 'worlds/w1/chronicle-media/notes.txt'];
  const sources = [
    { text: img(COPY(A)), state: 'hidden', ref: 'hiddenPage' },
    { text: img(COPY(B)), state: 'hidden', ref: 'hiddenPage2' },
    { text: img(COPY(B)), state: 'open' },
  ];
  assert.deepEqual(sweepPlan(files, sources), { sweep: [{ id: A, path: COPY(A), refs: ['hiddenPage'] }], unsure: false });
});

test('sweepPlan keeps a copy nothing names, and blanks every file of one id', () => {
  assert.deepEqual(sweepPlan([COPY(A)], []).sweep, [], 'unnamed: may be used where the scan cannot see');
  const plan = sweepPlan([COPY(A), COPY(A, 'webp')], [{ text: `/media/${A}`, state: 'hidden' }]);
  assert.deepEqual(plan.sweep.map((p) => p.path), [COPY(A), COPY(A, 'webp')]);
  assert.equal(sweepPlan([COPY(A)], [{ text: A.toUpperCase(), state: 'hidden' }]).sweep.length, 1, 'case-insensitive');
  assert.deepEqual(sweepPlan([COPY(A)], [{ text: A, state: 'yes' }]).sweep, [], 'anything not hidden or unknown keeps it');
  assert.deepEqual(sweepPlan([COPY(A)], [{ text: A, state: 'hidden' }], [A.toUpperCase()]).sweep, [], 'an id already blank is skipped');
});

test('sweepPlan keeps a copy a page of unknown visibility names, and asks to find out', () => {
  const unsure = sweepPlan([COPY(A)], [{ text: A, state: 'hidden' }, { text: A, state: 'unknown' }]);
  assert.deepEqual(unsure, { sweep: [], unsure: true });
  const settled = sweepPlan([COPY(A)], [{ text: A, state: 'open' }, { text: A, state: 'unknown' }]);
  assert.deepEqual(settled, { sweep: [], unsure: false }, 'an open page already keeps it; no need to look');
  assert.equal(sweepPlan([COPY(A)], [{ text: A, state: 'unknown' }], [A]).unsure, false, 'a blanked id needs nothing');
});

function picker(files) {
  const uploads = [];
  return {
    uploads,
    cls: () => ({
      browse: async () => ({ files }),
      upload: async (_src, dir, file) => { uploads.push(`${dir}/${file.name}`); return { path: `${dir}/${file.name}` }; },
      createDirectory: async () => {},
    }),
  };
}

test('a blank left by retire is copied again in a later session', async () => {
  let ids = [];
  const retired = { get: () => ids, set: async (next) => { ids = next; } };
  const p = picker([COPY(A)]);
  const first = new PictureStore({ api: {}, worldId: () => 'w1', picker: p.cls, retired });
  assert.equal(await first.retire(COPY(A)), A);
  assert.deepEqual(ids, [A], 'the blank is recorded');

  const fetched = [];
  const later = new PictureStore({
    api: { get: async (path) => { fetched.push(path); return { mime_type: 'image/png', url: '/f.png', file_size: 3 }; } },
    worldId: () => 'w1',
    picker: p.cls,
    retired,
    fetchFn: async () => ({ ok: true, blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }) }),
  });
  const realGet = globalThis.game.settings.get;
  globalThis.game.settings.get = (_m, k) => (k === 'apiUrl' ? 'https://chronicle.test' : undefined);
  let out;
  try { out = await later.ensure([A]); } finally { globalThis.game.settings.get = realGet; }
  assert.deepEqual(fetched, [`/media/${A}`], 'the blank was not reused');
  assert.equal(out.get(A), COPY(A));
  assert.deepEqual(ids, [], 'a fresh copy clears the mark');
});

test('listCopies reads the folder fresh and treats a missing folder as empty', async () => {
  const p = picker([COPY(A)]);
  const store = new PictureStore({ api: {}, worldId: () => 'w1', picker: p.cls });
  assert.deepEqual(await store.listCopies(), [COPY(A)]);
  const missing = new PictureStore({ api: {}, worldId: () => 'w1', picker: () => ({ browse: async () => { throw new Error('ENOENT: no such directory'); } }) });
  assert.deepEqual(await missing.listCopies(), []);
  const broken = new PictureStore({ api: {}, worldId: () => 'w1', picker: () => ({ browse: async () => { throw new Error('permission denied'); } }) });
  await assert.rejects(() => broken.listCopies(), /permission/);
});

const PLAYER = { id: 'p1', isGM: false };
const GM = { id: 'gm', isGM: true };

function textPage(id, html, flags = {}, seenBy = []) {
  const p = {
    id, type: 'text', name: id, src: null, text: { content: html }, flags,
    getFlag: (_s, k) => p.flags[k],
    testUserPermission: (user) => user.isGM || seenBy.includes(user.id),
    toObject: () => ({ name: p.name, src: p.src, text: { ...p.text }, flags: p.flags }),
    updates: [],
    update: async (d, o) => {
      p.updates.push({ d, o });
      if (d['text.content'] !== undefined) p.text.content = d['text.content'];
      if (d.src !== undefined) p.src = d.src;
    },
  };
  return p;
}

function imagePage(id, src) {
  const p = textPage(id, '');
  p.type = 'image';
  p.text = {};
  p.src = src;
  return p;
}

function harness({ files, journals, access = {}, walk = null, actors = [], scenes = [], messages = [] }) {
  installJournals(journals);
  globalThis.game.actors = { contents: actors };
  globalThis.game.scenes = { contents: scenes };
  globalThis.game.messages = { contents: messages };
  globalThis.game.users = { get: () => null, contents: [GM, PLAYER] };
  globalThis.game.user = { id: 'gm', isGM: true };
  const js = new JournalSync();
  const retired = [];
  js._pictures = {
    listCopies: async () => files,
    retire: async (path) => { retired.push(path); return copyIdOf(path); },
    retiredIds: () => retired.map(copyIdOf),
  };
  for (const [eid, a] of Object.entries(access)) js._tree.access.set(eid, a);
  const walked = [];
  js._api = {
    get: async (path) => {
      walked.push(path);
      if (walk instanceof Error) throw walk;
      return { data: walk || [], total: (walk || []).length };
    },
  };
  return { js, retired, walked };
}

test('sweep: a copy only a hidden page shows is pointed back and blanked', async () => {
  const hidden = textPage('h1', `<p>secret</p>${img(COPY(A))}`);
  const pic = imagePage('h2', COPY(A));
  const j = makeJournal({ id: 'j1', flags: { entityId: 'e1' }, pages: [hidden, pic], ownership: { default: 0 } });
  const { js, retired } = harness({ files: [COPY(A)], journals: [j], access: { e1: 'hidden' } });
  const out = await js.sweepHiddenPictures();
  assert.deepEqual(retired, [COPY(A)]);
  assert.deepEqual(out, { blanked: [COPY(A)], failed: [] });
  assert.ok(hidden.text.content.includes(`src="/media/${A}"`), hidden.text.content);
  assert.equal(pic.src, `/media/${A}`);
  assert.ok(hidden.updates[0].o, 'written with sync options, so it is not pushed');

  // Safe to run again: the page still names the id, but its copy is recorded as blank.
  notes.info.length = 0;
  await js.sweepHiddenPictures();
  assert.deepEqual(retired, [COPY(A)], 'a second run blanks nothing');
  assert.deepEqual(notes.info, [], 'and says nothing');
});

test('sweep: a page hidden after its picture was copied gives up the copy', async () => {
  // The pull after the page turned private already wrote the Chronicle path;
  // the copy from when it was open is still in the folder.
  const page = textPage('h1', img(`/media/${A}`));
  const j = makeJournal({ id: 'j1', flags: { entityId: 'e1' }, pages: [page], ownership: { default: 0 } });
  const { js, retired } = harness({ files: [COPY(A)], journals: [j], access: { e1: 'hidden' } });
  await js.sweepHiddenPictures();
  assert.deepEqual(retired, [COPY(A)]);
  assert.equal(page.updates.length, 0, 'nothing on the page to rewrite');
});

test('sweep: a copy an open page, an actor, a player notes page or flags name is kept', async () => {
  const D = '3e9d6b3b-bf40-4c9d-8d84-5c6f708192a3';
  const hidden = textPage('h1', `${img(COPY(A))}${img(COPY(B))}${img(COPY(C))}${img(COPY(D))}`);
  const notesPage = textPage('n1', img(COPY(C)), { isPlayerNotes: true });
  const closed = makeJournal({ id: 'j1', flags: { entityId: 'e1', shopArt: COPY(D) }, pages: [hidden, notesPage], ownership: { default: 0 } });
  const open = makeJournal({ id: 'j2', flags: { entityId: 'e2' }, pages: [textPage('o1', img(COPY(A)))], ownership: { default: 2 } });
  const actor = { toObject: () => ({ img: COPY(B), prototypeToken: { texture: { src: COPY(B) } } }) };
  const { js, retired } = harness({
    files: [COPY(A), COPY(B), COPY(C), COPY(D)],
    journals: [closed, open],
    access: { e1: 'hidden', e2: 'open' },
    actors: [actor],
  });
  await js.sweepHiddenPictures();
  assert.deepEqual(retired, []);
  assert.equal(hidden.updates.length, 0, 'the hidden page is left as it is');
});

test('sweep: a page whose visibility is unknown is read once, and kept when the read fails', async () => {
  const page = textPage('h1', img(COPY(A)));
  const j = makeJournal({ id: 'j1', flags: { entityId: 'e9' }, pages: [page], ownership: { default: 0 } });

  const failing = harness({ files: [COPY(A)], journals: [j], walk: new Error('offline') });
  await failing.js.sweepHiddenPictures();
  assert.equal(failing.walked.length, 1, 'one walk of the page list');
  assert.deepEqual(failing.retired, [], 'unknown visibility keeps the copy');

  const known = harness({ files: [COPY(A)], journals: [j], walk: [{ id: 'e9', name: 'Lair', is_private: true }] });
  await known.js.sweepHiddenPictures();
  assert.deepEqual(known.retired, [COPY(A)], 'a page the walk shows as private is swept');
});

test('sweep: a copy that cannot be blanked is listed for the GM to delete', async () => {
  notes.warn.length = 0;
  const page = textPage('h1', img(COPY(A, 'webm')));
  const j = makeJournal({ id: 'j1', flags: { entityId: 'e1' }, pages: [page], ownership: { default: 0 } });
  const { js } = harness({ files: [COPY(A, 'webm')], journals: [j], access: { e1: 'hidden' } });
  js._pictures.retire = async () => null;
  const out = await js.sweepHiddenPictures();
  assert.deepEqual(out.failed, [COPY(A, 'webm')]);
  assert.ok(notes.warn.some((m) => m.includes(COPY(A, 'webm'))), notes.warn.join('\n'));
});

test('sweep: a page shared with one player in Foundry keeps its copy', async () => {
  // Custom visibility with a grant, dmOnlyHidden off, or ownership the GM set by
  // hand: Chronicle says closed, but a player can open the journal here.
  const page = textPage('h1', img(COPY(A)), {}, ['p1']);
  const j = makeJournal({ id: 'j1', flags: { entityId: 'e1' }, pages: [page], ownership: { default: 0, p1: 2 } });
  for (const access of ['hidden', 'custom']) {
    const { js, retired } = harness({ files: [COPY(A)], journals: [j], access: { e1: access } });
    await js.sweepHiddenPictures();
    assert.deepEqual(retired, [], access);
  }
});

test('sweep: a scene, a chat card or a journal sync does not own keeps the copy', async () => {
  const hidden = textPage('h1', `${img(COPY(A))}${img(COPY(B))}${img(COPY(C))}`);
  const closed = makeJournal({ id: 'j1', flags: { entityId: 'e1' }, pages: [hidden], ownership: { default: 0 } });
  const loose = makeJournal({ id: 'j2', flags: {}, pages: [textPage('l1', img(COPY(C)))], ownership: { default: 0 } });
  const scene = { toObject: () => ({ tokens: [{ texture: { src: COPY(A) } }] }) };
  const message = { toObject: () => ({ content: img(COPY(B)) }) };
  const { js, retired } = harness({ files: [COPY(A), COPY(B), COPY(C)], journals: [closed, loose], access: { e1: 'hidden' }, scenes: [scene], messages: [message] });
  await js.sweepHiddenPictures();
  assert.deepEqual(retired, []);
});

test('sweep: no walk when every copy is settled without one', async () => {
  const page = textPage('o1', img(COPY(A)), {}, ['p1']);
  const j = makeJournal({ id: 'j1', flags: { entityId: 'e9' }, pages: [page], ownership: { default: 2 } });
  const { js, walked } = harness({ files: [COPY(A)], journals: [j] });
  await js.sweepHiddenPictures();
  assert.deepEqual(walked, [], 'a page players can open in Foundry needs no Chronicle answer');
});

test('sweep: players and a world with no copies are left alone', async () => {
  const page = textPage('h1', img(COPY(A)));
  const j = makeJournal({ id: 'j1', flags: { entityId: 'e1' }, pages: [page], ownership: { default: 0 } });
  const { js, retired } = harness({ files: [COPY(A)], journals: [j], access: { e1: 'hidden' } });
  globalThis.game.user = { id: 'p', isGM: false };
  await js.sweepHiddenPictures();
  assert.deepEqual(retired, []);
  globalThis.game.user = { id: 'gm', isGM: true };

  const empty = harness({ files: [], journals: [j], access: { e1: 'hidden' } });
  await empty.js.sweepHiddenPictures();
  assert.deepEqual(empty.retired, []);
  assert.deepEqual(empty.walked, []);
});

test('the sweep runs after every connect', () => {
  const src = readFileSync(new URL('../scripts/journal-sync.mjs', import.meta.url), 'utf8');
  const post = /async onPostInitialSync\(\) \{([\s\S]*?)\n {2}\}/.exec(src);
  assert.ok(post && /await this\.sweepHiddenPictures\(\)/.test(post[1]), 'onPostInitialSync calls the sweep');
});
