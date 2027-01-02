#!/usr/bin/env node
/**
 * Journal sync, both sides real: the module's code in a fake Foundry world
 * against a running Chronicle. Every scenario ends with the same checks:
 * no duplicate pages or journals, no failed requests, no hook errors, no
 * error pop-ups. Run with bench/run.sh (or CHRONICLE_URL pointing at a
 * Chronicle you started yourself).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { CHRONICLE_URL } from './chronicle.mjs';
import { openWorld, closeWorld, settle, recordRequests, waitFor, traffic } from './world.mjs';
import { FLAG, linked, byEntity, writes, pageText, chroniclePage, scenario } from './scenario.mjs';

test('a journal made in Foundry becomes exactly one page, with its text', () => scenario('fvtt-create', async ({ seed, world }) => {
  await openWorld(world);
  const j = await JournalEntry.create({ name: 'The Gilded Eel', pages: [{ name: 'The Gilded Eel', type: 'text', text: { content: '<p>A tavern by the docks.</p>' } }] });
  await settle();
  const entities = await seed.chronicle.allEntities();
  assert.equal(entities.length, 1);
  assert.equal(j.getFlag(FLAG, 'entityId'), entities[0].id);
  const full = await seed.chronicle.get(`/entities/${entities[0].id}`);
  assert.match(full.entry_html || '', /A tavern by the docks/);
}));

test('a page made in Chronicle while Foundry is open becomes one journal, with no push back', () => scenario('chr-create-live', async ({ seed, world }) => {
  await openWorld(world);
  const reqs = await recordRequests(async () => {
    await chroniclePage(seed, 'Harbor Master');
    await waitFor(() => linked(world).length === 1, 15000, 'journal to appear');
    await settle();
  });
  const j = linked(world)[0];
  assert.equal(j.name, 'Harbor Master');
  assert.match(pageText(j), /Harbor Master text/);
  assert.deepEqual(writes(reqs).filter((r) => r.url.startsWith('/entities')).map((r) => `${r.method} ${r.url}`), [], 'module wrote nothing back to Chronicle');
}));

test('a duplicated journal becomes its own page, and each journal then edits only its own', () => scenario('fvtt-duplicate', async ({ seed, world }) => {
  await openWorld(world);
  const j = await JournalEntry.create({ name: 'Twin', pages: [{ name: 'Twin', type: 'text', text: { content: '<p>first</p>' } }] });
  await settle();
  const firstId = j.getFlag(FLAG, 'entityId');
  const data = j.toObject();
  delete data._id;
  for (const p of data.pages) delete p._id;
  const copy = await JournalEntry.create({ ...data, name: 'Twin (Copy)' });
  await settle();
  const copyId = copy.getFlag(FLAG, 'entityId');
  assert.ok(copyId && copyId !== firstId, 'the copy has a page of its own');
  await copy.pages.contents[0].update({ 'text.content': '<p>second</p>' });
  await settle();
  assert.match((await seed.chronicle.get(`/entities/${firstId}`)).entry_html || '', /first/);
  assert.match((await seed.chronicle.get(`/entities/${copyId}`)).entry_html || '', /second/);
}));

test('clearing a page\'s text in Foundry clears it in Chronicle, and it stays cleared', () => scenario('fvtt-clear-text', async ({ seed, world }) => {
  const e = await chroniclePage(seed, 'Wiped', '<p>To be removed.</p>');
  await openWorld(world);
  await JournalSync_resync(world);
  const j = byEntity(world, e.id);
  await j.pages.contents.find((p) => p.type === 'text').update({ 'text.content': '' });
  await settle();
  assert.equal((await seed.chronicle.get(`/entities/${e.id}`)).entry_html || '', '', 'Chronicle\'s text is gone');
  await closeWorld(world);
  await openWorld(world);
  assert.equal(pageText(byEntity(world, e.id)), '', 'the old text did not come back');
}));

const DIRECTIONS = (journals) => JSON.stringify({ journals, maps: 'both', calendar: 'both', characters: 'both', shops: 'both' });

test('journals set to From Chronicle: a Chronicle edit arrives, and a Foundry edit, new journal and rename stay in Foundry', () => scenario('dir-from-chronicle', async ({ seed, world }) => {
  const e = await chroniclePage(seed, 'One Way In', '<p>from chronicle</p>');
  await openWorld(world);
  await JournalSync_resync(world);
  const j = byEntity(world, e.id);
  const reqs = await recordRequests(async () => {
    await j.pages.contents.find((p) => p.type === 'text').update({ 'text.content': '<p>typed in foundry</p>' });
    await j.update({ name: 'Renamed Here' });
    await JournalEntry.create({ name: 'Local Only', pages: [{ name: 'Local Only', type: 'text', text: { content: '<p>x</p>' } }] });
    await settle();
  });
  assert.deepEqual(writes(reqs).map((r) => `${r.method} ${r.url}`), [], 'nothing was sent');
  assert.equal((await seed.chronicle.allEntities()).length, 1, 'the new journal made no page');
  await seed.chronicle.put(`/entities/${e.id}`, { entry: '<p>chronicle again</p>' });
  await waitFor(() => /chronicle again/.test(pageText(j)), 15000, 'Chronicle edit to arrive');
}, { settings: { syncDirections: DIRECTIONS('pull') } }));

test('journals set to From Foundry: a Foundry edit arrives in Chronicle, and a Chronicle edit or new page stays in Chronicle, on reopen too', () => scenario('dir-from-foundry', async ({ seed, world }) => {
  await openWorld(world);
  const j = await JournalEntry.create({ name: 'One Way Out', pages: [{ name: 'One Way Out', type: 'text', text: { content: '<p>first</p>' } }] });
  await settle();
  const id = j.getFlag(FLAG, 'entityId');
  assert.ok(id, 'the new journal made its page');
  await seed.chronicle.put(`/entities/${id}`, { entry: '<p>edited in chronicle</p>' });
  await chroniclePage(seed, 'Made In Chronicle');
  await settle();
  assert.match(pageText(j), /first/, 'the Chronicle edit was not brought in');
  assert.equal(linked(world).length, 1, 'the Chronicle page made no journal');
  await closeWorld(world);
  await openWorld(world);
  assert.match(pageText(j), /first/, 'nor on reopen');
  assert.equal(linked(world).length, 1);
  await j.pages.contents.find((p) => p.type === 'text').update({ 'text.content': '<p>second</p>' });
  await settle();
  assert.match((await seed.chronicle.get(`/entities/${id}`)).entry_html || '', /second/, 'the Foundry edit won over the Chronicle one');
}, { settings: { syncDirections: DIRECTIONS('push') } }));

test('with live sync off, changes on both sides wait, survive a reopen, and Sync now sends and fetches them', () => scenario('hold-sync-now', async ({ seed, world }) => {
  const mine = await chroniclePage(seed, 'Edited Here', '<p>old</p>');
  const theirs = await chroniclePage(seed, 'Edited There', '<p>old</p>');
  let sm = await openWorld(world);
  assert.equal(linked(world).length, 0, 'nothing comes in by itself');
  await JournalSync_resync(world);
  assert.equal(linked(world).length, 2, 'the GM fetched both pages');

  const reqs = await recordRequests(async () => {
    await byEntity(world, mine.id).pages.contents.find((p) => p.type === 'text').update({ 'text.content': '<p>new here</p>' });
    await JournalEntry.create({ name: 'Made Here', pages: [{ name: 'Made Here', type: 'text', text: { content: '<p>made here</p>' } }] });
    await seed.chronicle.put(`/entities/${theirs.id}`, { entry: '<p>new there</p>' });
    await settle();
  });
  assert.deepEqual(writes(reqs).map((r) => `${r.method} ${r.url}`), [], 'nothing was sent while waiting');
  assert.match(pageText(byEntity(world, theirs.id)), /old/, 'Chronicle\'s edit waits');
  assert.equal(sm.heldCounts().foundry, 2);
  assert.equal(sm.heldCounts().chronicle, 1);

  await closeWorld(world);
  sm = await openWorld(world);
  assert.equal(sm.heldCounts().foundry, 2, 'the waiting changes survive a reopen');
  assert.match(pageText(byEntity(world, theirs.id)), /old/);

  const result = await sm.syncNow();
  await settle();
  assert.deepEqual(result, { sent: 2, failed: 0, pulled: true });
  assert.match((await seed.chronicle.get(`/entities/${mine.id}`)).entry_html || '', /new here/);
  assert.match(pageText(byEntity(world, theirs.id)), /new there/);
  assert.equal((await seed.chronicle.allEntities()).length, 3, 'the journal made here is a page now');
  assert.deepEqual(sm.heldCounts(), { foundry: 0, chronicle: 0 });
}, { settings: { autoSync: false } }));

test('renaming a journal in Foundry renames the page once, with no echo loop', () => scenario('fvtt-rename', async ({ seed, world }) => {
  await openWorld(world);
  const j = await JournalEntry.create({ name: 'Old Name', pages: [{ name: 'Old Name', type: 'text', text: { content: '<p>x</p>' } }] });
  await settle();
  const reqs = await recordRequests(async () => {
    await j.update({ name: 'New Name' });
    await settle();
  });
  const id = j.getFlag(FLAG, 'entityId');
  assert.equal((await seed.chronicle.get(`/entities/${id}`)).name, 'New Name');
  const puts = writes(reqs).filter((r) => r.url === `/entities/${id}`);
  assert.equal(puts.length, 1, `one PUT, got ${puts.length}`);
}));

test('a Chronicle edit reaches the open journal and is not pushed back', () => scenario('chr-edit-live', async ({ seed, world }) => {
  const e = await chroniclePage(seed, 'Lighthouse');
  await openWorld(world);
  await JournalSync_resync(world);
  const j = byEntity(world, e.id);
  assert.ok(j, 'journal exists');
  const reqs = await recordRequests(async () => {
    await seed.chronicle.put(`/entities/${e.id}`, { name: 'Lighthouse (ruined)', entry: '<p>Burned down.</p>' });
    await waitFor(() => j.name === 'Lighthouse (ruined)', 15000, 'rename to arrive');
    await settle();
  });
  assert.match(pageText(j), /Burned down/);
  assert.deepEqual(writes(reqs).filter((r) => r.url.startsWith('/entities')).map((r) => `${r.method} ${r.url}`), [], 'no echo');
}));

test('changes made while Foundry was closed arrive once on open, and a second open changes nothing', () => scenario('offline', async ({ seed, world }) => {
  const kept = await chroniclePage(seed, 'Kept Page');
  const edited = await chroniclePage(seed, 'Edited Page');
  const removed = await chroniclePage(seed, 'Removed Page');
  await openWorld(world);
  await JournalSync_resync(world);
  assert.equal(linked(world).length, 3);
  await closeWorld(world);

  const added = await chroniclePage(seed, 'Added While Away');
  await seed.chronicle.put(`/entities/${edited.id}`, { entry: '<p>Edited while away.</p>' });
  await seed.chronicle.del(`/entities/${removed.id}`);

  await openWorld(world);
  assert.ok(byEntity(world, added.id), 'new page arrived');
  assert.match(pageText(byEntity(world, edited.id)), /Edited while away/);
  assert.ok(byEntity(world, kept.id), 'untouched page kept');
  const setAside = world.game.journal.find((j) => j.name === 'Removed Page');
  assert.ok(setAside && !setAside.getFlag(FLAG, 'entityId'), 'removed page set aside, not deleted');
  assert.equal(world.game.journal.filter((j) => j.name === 'Added While Away').length, 1);
  await closeWorld(world);

  const before = world.log.writes.length;
  const reqs = await recordRequests(async () => {
    await openWorld(world);
  });
  assert.deepEqual(world.log.writes.slice(before).map((w) => `${w.op} ${w.type} ${JSON.stringify(w.change || {})}`), [], 'second open wrote nothing in Foundry');
  assert.deepEqual(writes(reqs).filter((r) => r.url.startsWith('/entities')).map((r) => `${r.method} ${r.url}`), [], 'second open wrote nothing in Chronicle');
}));

test('a journal link a player changes while no GM is online is undone on the next open, and nothing is sent through it', () => scenario('offline-relink', async ({ seed, world }) => {
  const mine = await chroniclePage(seed, 'Player Journal');
  const other = await chroniclePage(seed, 'Someone Else');
  await openWorld(world);
  await JournalSync_resync(world);
  const j = byEntity(world, mine.id);
  assert.ok(j, 'linked');
  await closeWorld(world);

  // With no GM online, the player who owns the journal changes its link and
  // its text.
  await world.asPlayer(() => j.update({ [`flags.${FLAG}.entityId`]: other.id }));
  await world.asPlayer(() => j.pages.contents[0]?.update({ 'text.content': '<p>Not yours.</p>' }));

  const reqs = await recordRequests(async () => {
    await openWorld(world);
  });
  assert.equal(j.getFlag(FLAG, 'entityId'), undefined, 'link undone');
  assert.deepEqual(writes(reqs).filter((r) => r.url.startsWith(`/entities/${other.id}`)).map((r) => `${r.method} ${r.url}`), [], 'nothing sent to the other page');
  const remote = await seed.chronicle.get(`/entities/${other.id}`);
  assert.doesNotMatch(remote.entry_html || remote.entry || '', /Not yours/);
  await closeWorld(world);

  // A second open finds nothing more to undo.
  const before = world.log.writes.length;
  await openWorld(world);
  assert.deepEqual(world.log.writes.slice(before).filter((w) => JSON.stringify(w.change || {}).includes('entityId')).map((w) => `${w.op} ${w.type}`), [], 'no link changed on the second open');
}));

test('a GM that is not the active GM, but runs sync, undoes a player\'s link change live and on open', () => scenario('relink-other-gm', async ({ seed, world }) => {
  const one = await chroniclePage(seed, 'Player Journal One');
  const two = await chroniclePage(seed, 'Player Journal Two');
  const other = await chroniclePage(seed, 'Someone Else Again');
  await openWorld(world);
  await JournalSync_resync(world);
  const j1 = byEntity(world, one.id);
  const j2 = byEntity(world, two.id);
  assert.ok(j1 && j2, 'linked');
  // The active GM is another GM whose client is not running sync.
  const users = world.game.users;
  const self = users.activeGM;
  users.activeGM = { id: 'benchOtherGM0001', name: 'Other GM', isGM: true };
  try {
    await world.asPlayer(() => j1.update({ [`flags.${FLAG}.entityId`]: other.id }));
    await settle();
    assert.equal(j1.getFlag(FLAG, 'entityId'), undefined, 'live change undone here');
    await closeWorld(world);
    await world.asPlayer(() => j2.update({ [`flags.${FLAG}.entityId`]: other.id }));
    const reqs = await recordRequests(async () => { await openWorld(world); });
    assert.equal(j2.getFlag(FLAG, 'entityId'), undefined, 'offline change undone on open');
    assert.deepEqual(writes(reqs).filter((r) => r.url.startsWith(`/entities/${other.id}`)).map((r) => `${r.method} ${r.url}`), [], 'nothing sent to the other page');
  } finally {
    users.activeGM = self;
  }
}));

test('a link a player changes while journals are not synced is undone, so switching them on pulls nothing through it', () => scenario('relink-journals-off', async ({ seed, world }) => {
  const mine = await chroniclePage(seed, 'Quiet Journal');
  const other = await chroniclePage(seed, 'Quiet Someone Else');
  await openWorld(world);
  await JournalSync_resync(world);
  const j = byEntity(world, mine.id);
  assert.ok(j, 'linked');
  await closeWorld(world);

  world.settingsValues.syncJournals = false;
  await openWorld(world);
  await world.asPlayer(() => j.update({ [`flags.${FLAG}.entityId`]: other.id }));
  await settle();
  assert.equal(j.getFlag(FLAG, 'entityId'), undefined, 'undone with journals off');

  // Journals switched on without a restart: an edit of the other page lands nowhere here.
  world.settingsValues.syncJournals = true;
  await seed.chronicle.put(`/entities/${other.id}`, { entry: '<p>Not for this journal.</p>' });
  await settle();
  assert.doesNotMatch(pageText(j) || '', /Not for this journal/);
}));

test('a link a player changes while sync is starting is undone before Foundry connects', () => scenario('relink-while-starting', async ({ seed, world }) => {
  const mine = await chroniclePage(seed, 'Starting Journal');
  const other = await chroniclePage(seed, 'Starting Someone Else');
  await openWorld(world);
  await JournalSync_resync(world);
  const j = byEntity(world, mine.id);
  assert.ok(j, 'linked');
  await closeWorld(world);

  // The relink lands as start's first Chronicle request leaves: after the
  // first link check, before any module's guard is on.
  let relinked = null;
  traffic.onSend = () => {
    relinked ??= world.asPlayer(() => j.update({ [`flags.${FLAG}.entityId`]: other.id }));
  };
  try {
    await openWorld(world);
  } finally {
    traffic.onSend = null;
  }
  assert.ok(relinked, 'relinked while starting');
  await relinked;
  assert.equal(j.getFlag(FLAG, 'entityId'), undefined, 'undone');
  await seed.chronicle.put(`/entities/${other.id}`, { entry: '<p>Not during start.</p>' });
  await settle();
  assert.doesNotMatch(pageText(j) || '', /Not during start/);
}));

test('a reopen reads only what changed (change feed), and its own pushes do not come back', () => scenario('feed-catchup', async ({ seed, world }) => {
  const pages = [];
  for (const n of ['North', 'South', 'East', 'West']) pages.push(await chroniclePage(seed, `${n} Gate`));
  const [north, south, east, west] = pages;
  await openWorld(world);
  await JournalSync_resync(world);
  // A Foundry edit pushed before closing: Chronicle's feed records it, and
  // the next open must recognise it as the module's own.
  await byEntity(world, west.id).update({ name: 'West Gate (ruined)' });
  await settle();
  await closeWorld(world);

  await seed.chronicle.put(`/entities/${north.id}`, { name: 'North Gate (rebuilt)' });
  await seed.chronicle.del(`/entities/${south.id}`);
  const added = await chroniclePage(seed, 'Harbour Gate');

  const before = world.log.writes.length;
  const reqs = await recordRequests(async () => { await openWorld(world); });
  const gets = reqs.filter((r) => r.method === 'GET').map((r) => r.url);
  assert.ok(gets.some((u) => u.startsWith('/sync/changes')), 'read the change feed');
  assert.deepEqual(gets.filter((u) => u.startsWith('/entities?')), [], 'did not walk every page');
  assert.ok(!gets.includes(`/entities/${east.id}`), 'did not refetch an untouched page');
  assert.equal(byEntity(world, north.id)?.name, 'North Gate (rebuilt)');
  assert.ok(byEntity(world, added.id), 'new page arrived');
  const ruined = world.game.journal.find((j) => j.name === 'South Gate');
  assert.ok(ruined && !ruined.getFlag(FLAG, 'entityId'), 'removed page set aside, not deleted');
  assert.equal(byEntity(world, west.id)?.name, 'West Gate (ruined)');
  const westId = byEntity(world, west.id).id;
  const westWrites = world.log.writes.slice(before).filter((w) => w.id === westId || w.parent === westId);
  assert.deepEqual(westWrites.map((w) => `${w.op} ${w.type} ${JSON.stringify(w.change)}`), [], 'own push not re-applied');
  assert.deepEqual(writes(reqs).filter((r) => r.url.startsWith('/entities')).map((r) => `${r.method} ${r.url}`), [], 'reopen wrote nothing in Chronicle');
  await closeWorld(world);

  // Nothing changed since: a third open reads the feed and fetches no page.
  // The list of kept parts is asked each time, as no feed says a layout changed.
  const again = await recordRequests(async () => { await openWorld(world); });
  assert.deepEqual(again.filter((r) => r.url.startsWith('/entities') && r.url !== '/entities/kept-from-players').map((r) => `${r.method} ${r.url}`), [], 'third open touched no page');
}));

test('a journal deleted in Foundry (page kept in Chronicle) does not come back on reopen', () => scenario('fvtt-delete-keep', async ({ seed, world }) => {
  const e = await chroniclePage(seed, 'Forgotten Shrine');
  await openWorld(world);
  await JournalSync_resync(world);
  world.answerConfirm = false; // "Also delete it in Chronicle?" → No.
  await byEntity(world, e.id).delete();
  await settle();
  await closeWorld(world);
  await openWorld(world);
  assert.equal(world.game.journal.filter((j) => j.name === 'Forgotten Shrine').length, 0);
  assert.ok(await seed.chronicle.get(`/entities/${e.id}`), 'Chronicle page kept');
}));

test('a burst of edits ends with the last one on both sides and no duplicate', () => scenario('burst', async ({ seed, world }) => {
  await openWorld(world);
  const j = await JournalEntry.create({ name: 'Draft 0', pages: [{ name: 'Body', type: 'text', text: { content: '<p>0</p>' } }] });
  for (let i = 1; i <= 8; i++) await j.update({ name: `Draft ${i}` });
  await settle();
  const entities = await seed.chronicle.allEntities();
  assert.equal(entities.length, 1);
  assert.equal(entities[0].name, 'Draft 8');
  assert.equal(j.name, 'Draft 8');
}));

test('editing a journal before its first push finishes still makes one page', () => scenario('create-race', async ({ seed, world }) => {
  await openWorld(world);
  const j = await JournalEntry.create({ name: 'Racing', pages: [{ name: 'Racing', type: 'text', text: { content: '<p>a</p>' } }] });
  await j.update({ name: 'Racing Renamed' });
  await settle();
  const entities = await seed.chronicle.allEntities();
  assert.equal(entities.length, 1, `pages: ${entities.map((e) => e.name).join(', ')}`);
  assert.equal(entities[0].name, 'Racing Renamed');
}));

test('editing page text in Foundry reaches Chronicle', () => scenario('fvtt-page-edit', async ({ seed, world }) => {
  await openWorld(world);
  const j = await JournalEntry.create({ name: 'Notes', pages: [{ name: 'Notes', type: 'text', text: { content: '<p>first</p>' } }] });
  await settle();
  await j.pages.contents[0].update({ 'text.content': '<p>second</p>' });
  await settle();
  const full = await seed.chronicle.get(`/entities/${j.getFlag(FLAG, 'entityId')}`);
  assert.match(full.entry_html || '', /second/);
}));

test('GM-only text never reaches the saved journal, and GM edits in Foundry keep it GM-only', () => scenario('gm-secrets', async ({ seed, world }) => {
  const e = await chroniclePage(seed, 'Duke Varn');
  await seed.chronicle.put(`/entities/${e.id}`, { entry: '<p>The duke is <span data-secret="true">a vampire</span> and kind.</p>' });
  await openWorld(world);
  await JournalSync_resync(world);
  const j = byEntity(world, e.id);
  assert.ok(j, 'journal exists');
  const page = j.pages.contents.find((p) => p.type === 'text');
  const html = page.text.content;
  assert.doesNotMatch(html, /vampire|data-secret/, 'the saved page every client receives holds no GM-only text');
  assert.match(html, /<section class="secret"[^>]* id="secret-chrk[0-9a-f]{32}"/);

  await page.update({ 'text.content': html.replace('and kind.', 'and cruel.') });
  await settle();
  let full = await seed.chronicle.get(`/entities/${e.id}`);
  assert.equal(full.entry_html, '<p>The duke is <span data-secret="true">a vampire</span> and cruel.</p>');

  // A secret block the GM types in Foundry goes to Chronicle GM-only, then
  // leaves the saved page.
  await page.update({ 'text.content': `${page.text.content}<section class="secret" id="secret-gm1"><p>hates garlic</p></section>` });
  await settle();
  full = await seed.chronicle.get(`/entities/${e.id}`);
  assert.match(full.entry_html, /<span data-secret="true">hates garlic<\/span>/);
  await waitFor(() => !/garlic/.test(pageText(j)), 15000, 'typed secret to leave the saved page');

  // Words typed after a placeholder's label reach Chronicle GM-only, then
  // leave the saved page.
  await page.update({ 'text.content': page.text.content.replace('kept in Chronicle</p>', 'kept in Chronicle and fears silver</p>') });
  await settle();
  full = await seed.chronicle.get(`/entities/${e.id}`);
  assert.match(full.entry_html, /<span data-secret="true">a vampire<\/span>/);
  assert.match(full.entry_html, /<span data-secret="true">and fears silver<\/span>/);
  await waitFor(() => !/silver/.test(pageText(j)), 15000, 'typed words to leave the saved page');

  await seed.chronicle.put(`/entities/${e.id}`, { entry: '<p>Now <span data-secret="true">a lich</span>.</p>' });
  await waitFor(() => /Now/.test(pageText(j)), 15000, 'Chronicle edit to arrive');
  await settle();
  assert.doesNotMatch(pageText(j), /lich|data-secret/);
  assert.equal(j.getFlag(FLAG, 'fields'), undefined, 'field values (GM-only ones included) are not stored on the journal');
}));

test('a journal an older version left with GM-only text in the clear is hidden on the next connect', () => scenario('gm-secrets-old', async ({ seed, world }) => {
  const e = await chroniclePage(seed, 'Old Keep');
  await seed.chronicle.put(`/entities/${e.id}`, { entry: '<p>Gate <span data-secret="true">is trapped</span>.</p>' });
  await openWorld(world);
  await JournalSync_resync(world);
  const j = byEntity(world, e.id);
  const page = j.pages.contents.find((p) => p.type === 'text');
  await closeWorld(world);
  // What an older module stored: the Chronicle span as is, and field values.
  await page.update({ 'text.content': '<p>Gate <span data-secret="true">is trapped</span>.</p>' }, { chronicleSync: true });
  await j.update({ [`flags.${FLAG}.fields`]: { gm_notes: 'x' } }, { chronicleSync: true });
  await openWorld(world);
  await settle();
  assert.doesNotMatch(pageText(j), /trapped|data-secret/);
  assert.equal(j.getFlag(FLAG, 'fields'), undefined);
}));

test('a GM-only diagram is hidden in Foundry, also one an older version saved in the clear', () => scenario('gm-diagram', async ({ seed, world }) => {
  const e = await chroniclePage(seed, 'Ledger');
  await seed.chronicle.put(`/entities/${e.id}`, { entry: '<p>Open.</p><pre class="ce-diagram ce-diagram--gm"><code>graph TD; Baron--&gt;Heist</code></pre>' });
  const stored = (await seed.chronicle.get(`/entities/${e.id}`)).entry_html;
  assert.match(stored, /ce-diagram--gm/);
  await openWorld(world);
  await JournalSync_resync(world);
  const j = byEntity(world, e.id);
  const page = j.pages.contents.find((p) => p.type === 'text');
  assert.doesNotMatch(page.text.content, /Heist|ce-diagram/);
  await closeWorld(world);
  await page.update({ 'text.content': stored }, { chronicleSync: true });
  await openWorld(world);
  await settle();
  assert.doesNotMatch(pageText(j), /Heist|ce-diagram/);
  assert.equal((await seed.chronicle.get(`/entities/${e.id}`)).entry_html, stored);

  // The same inside a link and inside bold.
  await seed.chronicle.put(`/entities/${e.id}`, { entry: '<p>Now <a href="https://example.com/"><pre class="ce-diagram ce-diagram--gm"><code>Heist</code></pre></a> and <strong><figure class="ce-img ce-img--gm"><img src="https://example.com/a.png"><figcaption>Vault</figcaption></figure></strong></p>' });
  await waitFor(() => /Now/.test(pageText(j)), 15000, 'Chronicle edit to arrive');
  await settle();
  assert.doesNotMatch(pageText(j), /Heist|Vault|--gm/);
}));

test('changes made while the connection was down arrive when it comes back', () => scenario('ws-drop', async ({ seed, world }) => {
  const e = await chroniclePage(seed, 'Watchtower');
  await openWorld(world);
  await JournalSync_resync(world);
  const api = world.syncManager.api;
  const connect = api._doConnect.bind(api);
  let hold = true;
  api._doConnect = () => (hold ? setTimeout(() => api._doConnect(), 100) : connect());
  api._ws.close();
  await waitFor(() => api._ws === null || api._ws.readyState !== 1, 5000, 'socket to drop');
  await seed.chronicle.put(`/entities/${e.id}`, { name: 'Watchtower (abandoned)' });
  const added = await chroniclePage(seed, 'Made During Outage');
  hold = false;
  await waitFor(() => byEntity(world, e.id)?.name === 'Watchtower (abandoned)', 30000, 'rename after reconnect');
  await waitFor(() => byEntity(world, added.id), 30000, 'new page after reconnect');
  await settle();
  assert.equal(world.game.journal.filter((j) => j.name === 'Made During Outage').length, 1);
}));

test('the same page edited on both sides at once ends the same on both sides', () => scenario('both-sides', async ({ seed, world }) => {
  const e = await chroniclePage(seed, 'Crossroads');
  await openWorld(world);
  await JournalSync_resync(world);
  const j = byEntity(world, e.id);
  await Promise.all([
    j.update({ name: 'Crossroads (Foundry)' }),
    seed.chronicle.put(`/entities/${e.id}`, { name: 'Crossroads (Chronicle)' }),
  ]);
  await settle();
  // Which side wins is the conflict setting's call; the bench only demands
  // that they agree (checked for every scenario) and nothing is duplicated.
  assert.equal(world.game.journal.filter((x) => x.name.startsWith('Crossroads')).length, 1);
}));

test('an edit queued while Chronicle was unreachable meets a Chronicle edit made meanwhile through the conflict setting, not a blind retry', () => scenario('retry-conflict', async ({ seed, world }) => {
  const e = await chroniclePage(seed, 'Old Mill', '<p>As it was.</p>');
  await openWorld(world);
  await JournalSync_resync(world);
  const j = byEntity(world, e.id);
  const api = world.syncManager.api;
  const connect = api._doConnect.bind(api);
  let hold = true;
  api._doConnect = () => (hold ? setTimeout(() => api._doConnect(), 100) : connect());
  api._ws.close();
  await waitFor(() => api._ws === null || api._ws.readyState !== 1, 5000, 'socket to drop');

  traffic.offline = true;
  const page = j.pages.contents.find((p) => p.type === 'text');
  await page.update({ 'text.content': '<p>Rebuilt by the Foundry GM.</p>' });
  await waitFor(() => api.getRetryQueueSize() === 1, 10000, 'the failed push to be queued');
  traffic.offline = false;
  await seed.chronicle.put(`/entities/${e.id}`, { entry: '<p>Burned down, says Chronicle.</p>' });

  hold = false;
  await waitFor(() => api._ws?.readyState === 1, 30000, 'reconnect');
  await settle();
  // "Foundry wins" is this world's setting, so the replay's 409 keeps the
  // Foundry text on both sides instead of retrying the stale check.
  assert.equal(api.getRetryQueueSize(), 0, 'nothing left queued');
  assert.match((await seed.chronicle.get(`/entities/${e.id}`)).entry_html || '', /Rebuilt by the Foundry GM/);
  assert.match(pageText(byEntity(world, e.id)), /Rebuilt by the Foundry GM/);
  // Chronicle's history hears how the conflict was settled, by field name only.
  const row = await conflictRow(world, seed, e.id);
  assert.equal(row.action, 'Foundry kept');
  assert.equal(row.direction, 'to_chronicle');
  assert.equal(row.reportedBy, 'client');
  assert.match(row.message, /^The conflict setting keeps the Foundry version\. Fields the Foundry edit sent: .*entry/);
  assert.doesNotMatch(row.message, /Rebuilt|Burned/, 'no values in the history');
}, { settings: { conflictResolution: 'foundry' } }));

/** The settled-conflict row Chronicle's sync history holds for a page. */
async function conflictRow(world, seed, entityId) {
  await world.syncManager._history.flush();
  let row;
  await waitFor(async () => {
    const rows = (await seed.chronicle.get('/sync/history?limit=200')).data;
    row = rows.find((r) => r.status === 'conflict' && r.resourceId === entityId);
    return Boolean(row);
  }, 10000, 'the conflict in the sync history');
  assert.equal(row.ok, true, 'a settled conflict is not a failure');
  return row;
}

test('a Foundry edit Chronicle beat to the page keeps Chronicle\'s version and says so in the sync history', () => scenario('conflict-chronicle-kept', async ({ seed, world }) => {
  const e = await chroniclePage(seed, 'Salt Market', '<p>Stalls by the quay.</p>');
  await openWorld(world);
  await JournalSync_resync(world);
  const j = byEntity(world, e.id);
  const api = world.syncManager.api;
  const connect = api._doConnect.bind(api);
  let hold = true;
  api._doConnect = () => (hold ? setTimeout(() => api._doConnect(), 100) : connect());
  api._ws.close();
  await waitFor(() => api._ws === null || api._ws.readyState !== 1, 5000, 'socket to drop');

  traffic.offline = true;
  await j.update({ name: 'Salt Market (Foundry)' });
  await waitFor(() => api.getRetryQueueSize() === 1, 10000, 'the failed push to be queued');
  traffic.offline = false;
  await seed.chronicle.put(`/entities/${e.id}`, { name: 'Salt Market (Chronicle)' });

  hold = false;
  await waitFor(() => api._ws?.readyState === 1, 30000, 'reconnect');
  await settle();
  assert.equal((await seed.chronicle.get(`/entities/${e.id}`)).name, 'Salt Market (Chronicle)');
  const row = await conflictRow(world, seed, e.id);
  assert.equal(row.action, 'Chronicle kept');
  assert.equal(row.direction, 'to_foundry');
  assert.equal(row.name, 'Salt Market (Chronicle)');
  assert.match(row.message, /^The conflict setting keeps the Chronicle version\. Fields the Foundry edit sent: name(, entry)?\.$/);
}, { settings: { conflictResolution: 'chronicle' } }));

// Two tiny, different PNGs: Chronicle gives identical bytes one media id.
const PNGS = [
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGM4IScHRAwQCgAfJgQRoo8irwAAAABJRU5ErkJggg==',
].map((b) => Buffer.from(b, 'base64'));

async function uploadPicture(seed, name, bytes) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'image/png' }), name);
  const res = await fetch(`${CHRONICLE_URL}/api/v1/campaigns/${seed.campaignId}/media`, {
    method: 'POST', headers: { authorization: `Bearer ${seed.moduleKey}` }, body: form,
  });
  assert.equal(res.status, 201, `upload ${name}: ${await res.clone().text()}`);
  return (await res.json()).id;
}

test('pictures inside page text show in Foundry, GM-only ones stay secret, and an edit sends both back unchanged', (t) => scenario('pictures', async ({ seed, world }) => {
  const shared = await uploadPicture(seed, 'mira.png', PNGS[0]);
  const secret = await uploadPicture(seed, 'traitor.png', PNGS[1]);
  assert.notEqual(shared, secret);
  const html = `<p>Mira runs the docks.</p>`
    + `<figure class="ce-img ce-img--w40 ce-img--right"><img src="/media/${shared}" alt="Mira"><figcaption>Mira Kell</figcaption></figure>`
    + `<figure class="ce-img ce-img--w30 ce-img--left ce-img--gm"><img src="/media/${secret}" alt="x"><figcaption>The traitor</figcaption></figure>`
    + `<p>She owes the guild.</p>`;
  const e = await chroniclePage(seed, 'Mira Kell', html);
  const stored = (await seed.chronicle.get(`/entities/${e.id}`)).entry_html || '';
  if (!stored.includes('ce-img--gm')) {
    t.skip('this Chronicle does not keep pictures inside page text yet (Chronicle#997)');
    return;
  }

  await openWorld(world);
  await JournalSync_resync(world);
  const j = byEntity(world, e.id);
  const text = pageText(j);
  const local = `worlds/bench-world/chronicle-media/${shared}.png`;
  assert.ok(text.includes(`src="${local}"`), `shared picture points at its copy: ${text}`);
  assert.ok(world.files.has(local), 'the copy is in the world files');
  // The GM-only picture is a placeholder in the saved page, like GM-only text.
  assert.ok(!text.includes(secret) && !text.includes('ce-img--gm'), `the GM-only picture is not in the saved page: ${text}`);
  assert.match(text, /<section class="secret[^"]*"[^>]* id="secret-chrk[0-9a-f]{32}"/);
  assert.ok(![...world.files.keys()].some((p) => p.includes(secret)), 'a GM-only picture is never copied');

  // A second pull reuses the copy.
  await JournalSync_resync(world);
  assert.equal([...world.files.keys()].filter((p) => p.includes(shared)).length, 1);

  // An edit in Foundry sends the plain Chronicle paths back, GM-only intact.
  const page = j.pages.contents.find((p) => p.type === 'text');
  await page.update({ 'text.content': page.text.content.replace('She owes the guild.', 'She owes the guild 40 gold.') });
  await settle();
  const after = (await seed.chronicle.get(`/entities/${e.id}`)).entry_html || '';
  assert.match(after, /40 gold/);
  assert.ok(after.includes(`src="/media/${shared}"`), `shared path restored: ${after}`);
  assert.match(after, new RegExp(`<figure class="[^"]*ce-img--gm[^"]*"><img src="/media/${secret}"`));
  assert.ok(!after.includes('chronicle-media') && !after.includes('<section'), `no Foundry-side markup leaks back: ${after}`);
}));

/** The dashboard's Resync, used where a scenario needs every page linked up front. */
async function JournalSync_resync(world) {
  const js = world.syncManager._modules.find((m) => m.constructor.name === 'JournalSync');
  await js.resyncAll({ verbose: false });
  await settle();
}

test('both directions land in one sync history, without the echo', () => scenario('history-both-ways', async ({ seed, world }) => {
  const e = await chroniclePage(seed, 'Lantern Row');
  const sm = await openWorld(world);
  await JournalSync_resync(world);
  const j = await JournalEntry.create({ name: 'The Gilded Eel', pages: [{ name: 'The Gilded Eel', type: 'text', text: { content: '<p>x</p>' } }] });
  await settle();
  await seed.chronicle.put(`/entities/${e.id}`, { name: 'Lantern Row (flooded)' });
  await waitFor(() => byEntity(world, e.id)?.name === 'Lantern Row (flooded)', 15000, 'rename to arrive');
  await settle();
  await sm._history.flush();
  assert.equal(sm._history.disabled, false, 'Chronicle took the reports');

  const eelId = j.getFlag(FLAG, 'entityId');
  let rows = [];
  await waitFor(async () => {
    await new Promise((r) => setTimeout(r, 400));
    rows = (await seed.chronicle.get('/sync/history?limit=200')).data;
    return rows.some((r) => r.resourceId === eelId) && rows.some((r) => r.direction === 'to_foundry' && r.resourceId === e.id);
  }, 10000, 'history rows');
  const pushed = rows.find((r) => r.resourceId === eelId && r.direction === 'to_chronicle');
  assert.ok(pushed, 'the Foundry-made page is recorded going to Chronicle');
  assert.equal(pushed.reportedBy, 'chronicle');
  assert.equal(pushed.name, 'The Gilded Eel');
  assert.equal(pushed.ok, true);
  const applied = rows.find((r) => r.resourceId === e.id && r.direction === 'to_foundry');
  assert.equal(applied.reportedBy, 'client');
  assert.equal(applied.name, 'Lantern Row (flooded)', 'Chronicle names the page the module reported');
  assert.equal(applied.ok, true);
  assert.deepEqual(rows.filter((r) => r.resourceId === eelId && r.direction === 'to_foundry'), [], 'the module’s own push coming back is not a change');
}));

test('a page in nested Chronicle folders lands in the same Foundry folders, and a reopen moves nothing', () => scenario('folders-nested', async ({ seed, world }) => {
  const type = (await seed.chronicle.entityTypes())[0];
  const outer = await seed.createFolder('Sword Coast', type.id);
  const inner = await seed.createFolder('Waterdeep', type.id, outer.id);
  const e = await chroniclePage(seed, 'Yawning Portal');
  await seed.fileInFolder(e.id, inner.id);
  await openWorld(world);
  await JournalSync_resync(world);
  const j = byEntity(world, e.id);
  assert.ok(j, 'journal exists');
  const chain = [];
  for (let f = j.folder; f; f = f.folder) chain.unshift(f.name);
  assert.deepEqual(chain, [type.name, 'Sword Coast', 'Waterdeep']);
  const folderCount = world.game.folders.size;
  await closeWorld(world);
  const reqs = await recordRequests(async () => {
    await openWorld(world);
    await settle();
  });
  assert.equal(world.game.folders.size, folderCount, 'no new folders on reopen');
  assert.equal(byEntity(world, e.id).folder?.name, 'Waterdeep');
  assert.deepEqual(writes(reqs).filter((r) => r.url.startsWith('/entities')).map((r) => `${r.method} ${r.url}`), [], 'module wrote nothing back');
}));

test('a page in the DM-only Adventures category becomes a journal players cannot open, outside its sidebar folders', () => scenario('chr-adventures-hidden', async ({ seed, world }) => {
  const type = (await seed.chronicle.entityTypes()).find((t) => t.preset_category === 'adventures');
  assert.ok(type, 'the campaign has its Adventures category');
  const folder = await seed.createFolder('The Betrayal', type.id);
  const e = await seed.chronicle.post('/entities', { name: 'The Duke Turns', entity_type_id: type.id, is_private: false });
  await seed.fileInFolder(e.id, folder.id);
  const listed = (await seed.chronicle.allEntities()).find((x) => x.id === e.id);
  assert.equal(listed?.type_dm_only, true, 'Chronicle marks the page');
  await openWorld(world);
  await JournalSync_resync(world);
  const j = byEntity(world, e.id);
  assert.ok(j, 'journal exists for the GM');
  assert.equal(j.ownership?.default, 0, 'players get no access');
  assert.equal(j.folder?.name, type.name, 'filed in its category folder only');
  assert.equal(world.game.folders.filter((f) => f.name === 'The Betrayal').length, 0, 'no folder carries the sidebar folder\'s name');
}));

test('categories that share a name share one folder; an older world\'s twin folders merge, its empty ones go, and nothing else is touched', () => scenario('folders-twins', async ({ seed, world }) => {
  const types = (await seed.chronicle.entityTypes()).filter((t) => !/character/i.test(`${t.slug} ${t.name}`));
  const first = types[0];
  const other = types[1];
  const twin = await seed.chronicle.post('/entity-types', { name: first.name, name_plural: `${first.name} (more)` });
  const a = await seed.chronicle.post('/entities', { name: 'The Emerald Way', entity_type_id: first.id, is_private: false });
  const b = await seed.chronicle.post('/entities', { name: 'The Adventurers Guild', entity_type_id: twin.id, is_private: false });

  // What an older version left: a folder per category, two of them with one
  // name, one with nothing in it, and a folder of the GM's own.
  const flagged = (name, typeId) => Folder.create({ name, type: 'JournalEntry', flags: { [FLAG]: { entityTypeId: typeId } } });
  const fa = await flagged(first.name, first.id);
  const fb = await flagged(first.name, twin.id);
  const stale = await flagged(other.name, other.id);
  const mine = await Folder.create({ name: 'GM notes', type: 'JournalEntry' });
  const journal = (e, folder) => JournalEntry.create({
    name: e.name, folder: folder.id, flags: { [FLAG]: { entityId: e.id } },
    pages: [{ name: e.name, type: 'text', text: { content: '' } }],
  });
  await journal(a, fa);
  await journal(b, fb);

  await openWorld(world);
  const shared = world.game.folders.filter((f) => f.name === first.name);
  assert.equal(shared.length, 1, 'one folder for the two same-named categories');
  assert.equal(byEntity(world, a.id).folder?.id, shared[0].id);
  assert.equal(byEntity(world, b.id).folder?.id, shared[0].id);
  assert.equal(world.game.folders.get(stale.id), null, 'the empty category folder sync made is gone');
  assert.ok(world.game.folders.get(mine.id), 'the GM\'s own folder stays');
  assert.equal(world.game.journal.size, 2, 'no journal deleted');

  // A new page in the second category lands in the shared folder too.
  const c = await seed.chronicle.post('/entities', { name: 'Ninth Lantern', entity_type_id: twin.id, is_private: false });
  await waitFor(() => byEntity(world, c.id), 15000, 'journal for the new page');
  await settle();
  assert.equal(byEntity(world, c.id).folder?.id, shared[0].id);
  assert.equal(world.game.folders.filter((f) => f.name === first.name).length, 1);

  const count = world.game.folders.size;
  await closeWorld(world);
  await openWorld(world);
  assert.equal(world.game.folders.size, count, 'a reopen makes no folder');
}));

test('sharing a journal in Foundry keeps the Scribes\' access Chronicle gave the page', () => scenario('fvtt-share-keeps-scribes', async ({ seed, world }) => {
  const e = await chroniclePage(seed, 'Scribe Ledger');
  await seed.chronicle.put(`/entities/${e.id}/permissions`, {
    visibility: 'custom', is_private: true,
    permissions: [{ subject_type: 'role', subject_id: '2', permission: 'edit' }],
  });
  await openWorld(world);
  await JournalSync_resync(world);
  const j = byEntity(world, e.id);
  assert.ok(j, 'journal exists');
  assert.equal(j.ownership?.default, 0, 'a Scribe grant never opens the page to players');
  await j.update({ ownership: { default: 2 } });
  await settle();
  const perms = await seed.chronicle.get(`/entities/${e.id}/permissions`);
  assert.equal(perms.visibility, 'custom');
  const grants = perms.permissions.map((g) => `${g.subject_type}:${g.subject_id}:${g.permission}`).sort();
  assert.deepEqual(grants, ['role:1:view', 'role:2:edit'], 'players get view and Scribes keep edit');
}));
