#!/usr/bin/env node
/**
 * The GM-only link record (scripts/_link-record.mjs, scripts/link-record.mjs):
 * only a GM's own writes are recorded, the record holds hashes and nothing a
 * player could read a journal or page from, and when a GM's sync starts a
 * link the record lacks is undone, with a warning, on every GM client running
 * sync. The first start with the record in place takes the links as they are.
 *
 * Run: node --test tools/test-link-record.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  linkOf, linkHash, readRecord, recordHolds, recordValue, unconfirmedLinks,
} from '../scripts/_link-record.mjs';

const SCOPE = 'chronicle-sync';

function doc(id, flags = {}, name = id) {
  return { id, uuid: `X.${id}`, name, flags: { ...flags }, getFlag(scope, k) { return scope === SCOPE ? this.flags[k] : undefined; } };
}

test('a link is the link flags a document carries, and only those', () => {
  assert.deepEqual(linkOf(doc('j', { entityId: 'e1', noteId: 'n1', lastSync: 'x' }), SCOPE, 'journals'), { entityId: 'e1', noteId: 'n1' });
  assert.deepEqual(linkOf(doc('a', { entityId: 'e1', noteId: 'n1' }), SCOPE, 'actors'), { entityId: 'e1' });
  assert.equal(linkOf(doc('j', { lastSync: 'x' }), SCOPE, 'journals'), null);
  assert.equal(linkOf(doc('j', { entityId: '' }), SCOPE, 'journals'), null);
});

test('a hash names one document\'s one link, and says nothing readable', async () => {
  const h = await linkHash('journals', 'j1', { entityId: 'e1' });
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(h, await linkHash('journals', 'j1', { entityId: 'e1' }));
  assert.notEqual(h, await linkHash('journals', 'j2', { entityId: 'e1' }));
  assert.notEqual(h, await linkHash('journals', 'j1', { entityId: 'e2' }));
  assert.notEqual(h, await linkHash('actors', 'j1', { entityId: 'e1' }));
  assert.notEqual(h, await linkHash('journals', 'j1', { entityId: 'e1', noteId: 'n1' }));
  assert.ok(!h.includes('e1') && !h.includes('j1'));
});

test('the record reads only well-formed hashes; no record is null', () => {
  const good = 'a'.repeat(64);
  assert.equal(readRecord(null), null);
  assert.equal(readRecord({ v: 1 }), null);
  assert.deepEqual([...readRecord({ v: 1, links: [good, 'nope', 5] })], [good]);
  assert.deepEqual(recordValue(['b'.repeat(64), good, good]), { v: 2, links: [good, 'b'.repeat(64)] });
});

test('only the record confirms a link; a page link, a note link or an actor link it lacks is not', async () => {
  const mk = async (kind, id, link) => ({ kind, id, link, hash: await linkHash(kind, id, link) });
  const recordedOne = await mk('journals', 'j1', { entityId: 'e1' });
  const page = await mk('journals', 'j2', { entityId: 'e2' });
  const note = await mk('journals', 'j3', { entityId: 'e3', noteId: 'n3' });
  const forged = await mk('actors', 'a1', { entityId: 'someone-else' });
  const out = unconfirmedLinks(
    [recordedOne, page, note, forged, { kind: 'journals', id: 'j4', link: null }],
    new Set([recordedOne.hash]),
  );
  assert.deepEqual(out.map((d) => d.id), ['j2', 'j3', 'a1']);
});

// --- The Foundry side -------------------------------------------------------

function world({ journals = [], actors = [], record = null, me = 'gm', isGM = true, activeGM = 'gm' } = {}) {
  const hooks = new Map();
  const settings = new Map([['chronicle-sync.linkRecord', record]]);
  const warns = [];
  globalThis.Hooks = {
    on(name, fn) { hooks.set(name, [...(hooks.get(name) || []), fn]); },
    off(name, fn) { hooks.set(name, (hooks.get(name) || []).filter((f) => f !== fn)); },
    call(name, ...args) { for (const fn of hooks.get(name) || []) fn(...args); },
  };
  globalThis.game = {
    user: { id: me, isGM },
    users: { activeGM: activeGM ? { id: activeGM } : null },
    settings: {
      get: (m, k) => settings.get(`${m}.${k}`),
      set: async (m, k, v) => { settings.set(`${m}.${k}`, v); return v; },
    },
    journal: { contents: journals },
    actors: { contents: actors },
    i18n: { format: (key, data) => `${key} ${JSON.stringify(data)}` },
  };
  globalThis.ui = { notifications: { warn: (msg) => warns.push(msg) } };
  return { hooks, settings, warns, record: () => settings.get('chronicle-sync.linkRecord') };
}

const { default: LinkRecord } = await import('../scripts/link-record.mjs');

function unlinker() {
  const undone = [];
  const fn = async (kind, d) => {
    undone.push(`${kind}:${d.id}`);
    for (const k of ['entityId', 'noteId', 'isNote']) delete d.flags[k];
  };
  return { undone, fn };
}

test('the first connect takes the links as they are, and undoes nothing', async () => {
  const j = doc('journal-one', { entityId: 'page-one' });
  const a = doc('actor-zed', { entityId: 'page-nine' });
  const w = world({ journals: [j], actors: [a] });
  const { undone, fn } = unlinker();
  const lr = new LinkRecord();
  assert.deepEqual(await lr.checkLinks(fn), []);
  assert.deepEqual(undone, []);
  const saved = readRecord(w.record());
  assert.equal(saved.size, 2);
  assert.ok(saved.has(await linkHash('journals', 'journal-one', { entityId: 'page-one' })));
  // Nothing in the saved value names a journal, an actor or a page.
  assert.doesNotMatch(JSON.stringify(w.record()), /journal|actor|page|one|zed|nine/);
});

test('a link a player made while no GM was online is undone on connect; the GM\'s stand', async () => {
  const gmMade = doc('j1', { entityId: 'e1' });
  const mine = doc('a1', { entityId: 'my-character' }, 'Hero <b>x</b>');
  const w = world({ journals: [gmMade], actors: [mine] });
  await new LinkRecord().checkLinks(async () => {});
  // The GM leaves; the player who owns the actor points it at another page.
  mine.flags.entityId = 'someone-elses-character';
  const { undone, fn } = unlinker();
  const out = await new LinkRecord().checkLinks(fn);
  assert.deepEqual(out.map((d) => d.id), ['a1']);
  assert.deepEqual(undone, ['actors:a1']);
  assert.equal(gmMade.flags.entityId, 'e1');
  assert.equal(w.warns.length, 1);
  assert.match(w.warns[0], /LinksUndoneOnConnect/);
  assert.match(w.warns[0], /&lt;b&gt;/, 'the name is escaped');
  // The record now holds only the links that stand, so a second connect undoes nothing.
  const again = unlinker();
  assert.deepEqual(await new LinkRecord().checkLinks(again.fn), []);
  assert.equal(readRecord(w.record()).size, 1);
});

test('a link the GM took away is undone if a player puts it back, though Chronicle still maps it', async () => {
  // The GM linked j1 to e1 (Chronicle keeps that mapping), then unlinked it.
  const j = doc('j1', {});
  const w = world({ journals: [j], record: recordValue([]) });
  const lr = new LinkRecord();
  lr.start();
  // A player who owns j1 puts the old link back with no GM online.
  j.flags.entityId = 'e1';
  const { undone, fn } = unlinker();
  assert.deepEqual((await lr.checkLinks(fn)).map((d) => d.id), ['j1']);
  assert.deepEqual(undone, ['journals:j1']);
  assert.deepEqual(w.record(), recordValue([]));
  lr.stop();
});

test('a GM\'s own link writes are recorded; a player\'s never are', async () => {
  const w = world({ record: recordValue([]) });
  const lr = new LinkRecord();
  lr.start();
  const made = doc('j1', { entityId: 'e1' });
  Hooks.call('createJournalEntry', made, {}, 'gm');
  const forged = doc('j2', { entityId: 'e2' });
  Hooks.call('createJournalEntry', forged, {}, 'player');
  // The GM relinks an actor: the old link leaves the record, the new one joins.
  const a = doc('a1', { entityId: 'old' });
  Hooks.call('createActor', a, {}, 'gm');
  Hooks.call('preUpdateActor', a, { flags: { [SCOPE]: { entityId: 'new' } } }, {}, 'gm');
  a.flags.entityId = 'new';
  Hooks.call('updateActor', a, { flags: { [SCOPE]: { entityId: 'new' } } }, {}, 'gm');
  // Without the preUpdate hook the new link still joins.
  const b = doc('a2', { entityId: 'b-new' });
  Hooks.call('updateActor', b, { 'flags.chronicle-sync.entityId': 'b-new' }, {}, 'gm');
  await lr.save();
  const saved = readRecord(w.record());
  assert.ok(saved.has(await linkHash('journals', 'j1', { entityId: 'e1' })));
  assert.ok(!saved.has(await linkHash('journals', 'j2', { entityId: 'e2' })));
  assert.ok(!saved.has(await linkHash('actors', 'a1', { entityId: 'old' })));
  assert.ok(saved.has(await linkHash('actors', 'a1', { entityId: 'new' })));
  assert.ok(saved.has(await linkHash('actors', 'a2', { entityId: 'b-new' })));
  // A delete drops it.
  Hooks.call('deleteJournalEntry', made, {}, 'gm');
  await lr.save();
  assert.ok(!readRecord(w.record()).has(await linkHash('journals', 'j1', { entityId: 'e1' })));
  lr.stop();
  assert.equal([...w.hooks.values()].flat().length, 0, 'stop removes every hook');
});

test('a link noted just before sync stops or the tab closes is saved, not left for the debounce', async () => {
  const w = world({ record: recordValue([]) });
  const lr = new LinkRecord();
  lr.start();
  Hooks.call('createJournalEntry', doc('j1', { entityId: 'e1' }), {}, 'gm');
  lr.stop();
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(readRecord(w.record()).has(await linkHash('journals', 'j1', { entityId: 'e1' })), 'flushed on stop');
  const unload = [];
  globalThis.window = { addEventListener: (n, fn) => unload.push([n, fn]), removeEventListener() {} };
  try {
    const lr2 = new LinkRecord();
    lr2.start();
    Hooks.call('createJournalEntry', doc('j2', { entityId: 'e2' }), {}, 'gm');
    for (const [n, fn] of unload) if (n === 'beforeunload') fn();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(readRecord(w.record()).has(await linkHash('journals', 'j2', { entityId: 'e2' })), 'flushed on unload');
    lr2.stop();
  } finally {
    delete globalThis.window;
  }
});

test('an actor\'s creature page is a link of its own, taken as it is the first time and checked after', async () => {
  const bear = doc('bear', { creatureEntityId: 'page-bear' });
  const both = doc('both', { entityId: 'npc-page', creatureEntityId: 'page-both' });
  // A record from before creature links were held.
  const v1 = recordValue([await linkHash('actors', 'both', { entityId: 'npc-page' })], 1);
  assert.equal(recordHolds(v1, 'actors'), true);
  assert.equal(recordHolds(v1, 'creatures'), false);
  const w = world({ actors: [bear, both], record: v1 });
  const first = unlinker();
  const lr = new LinkRecord();
  lr.start();
  // A link this GM's sync makes before the check doesn't pass the old record off as a new one.
  const wolf = doc('wolf', { creatureEntityId: 'page-wolf' });
  Hooks.call('createActor', wolf, {}, 'gm');
  await lr.save();
  assert.equal(w.record().v, 1);
  assert.deepEqual(await lr.checkLinks(first.fn), []);
  assert.deepEqual(first.undone, []);
  assert.equal(w.record().v, 2);
  assert.equal(readRecord(w.record()).size, 3);

  // From now on one the record lacks is undone, and the actor's other link stands.
  both.flags.creatureEntityId = 'page-other';
  const next = unlinker();
  assert.deepEqual((await lr.checkLinks(next.fn)).map((d) => d.kind), ['creatures']);
  assert.deepEqual(next.undone, ['creatures:both']);
  assert.ok(readRecord(w.record()).has(await linkHash('actors', 'both', { entityId: 'npc-page' })));
  lr.stop();
});

test('a link another GM\'s client made a moment ago stands once its record lands', async () => {
  const fresh = doc('imp', { creatureEntityId: 'page-imp' });
  const w = world({ actors: [fresh], record: recordValue([]) });
  const hash = await linkHash('creatures', 'imp', { creatureEntityId: 'page-imp' });
  setTimeout(() => w.settings.set('chronicle-sync.linkRecord', recordValue([hash])), 200);
  const { undone, fn } = unlinker();
  await new LinkRecord().checkLinks(fn);
  assert.deepEqual(undone, []);
  assert.deepEqual(w.record(), recordValue([hash]));
});

test('links noted before the first connect wait for it rather than start a partial record', async () => {
  const j = doc('j1', { entityId: 'e1' });
  const old = doc('j0', { entityId: 'e0' });
  const w = world({ journals: [old, j] });
  const lr = new LinkRecord();
  lr.start();
  Hooks.call('createJournalEntry', j, {}, 'gm');
  await lr.save();
  assert.equal(w.record(), null, 'no partial record that would leave older links unconfirmed');
  const { undone, fn } = unlinker();
  await lr.checkLinks(fn);
  assert.deepEqual(undone, []);
  assert.equal(readRecord(w.record()).size, 2);
  lr.stop();
});

test('every GM client running sync checks, the active GM or not; a player\'s client never does', async () => {
  for (const [opts, want] of [[{ me: 'gm2', activeGM: 'gm' }, ['actors:a1']], [{ me: 'p', isGM: false }, []]]) {
    const forged = doc('a1', { entityId: 'x' });
    const w = world({ actors: [forged], record: recordValue([]), ...opts });
    const { undone, fn } = unlinker();
    await new LinkRecord().checkLinks(fn);
    assert.deepEqual(undone, want);
    assert.deepEqual(w.record(), recordValue([]));
  }
});

test('every GM client records; the check runs when sync starts, before any module hook, pull or socket message, and again once the hooks are on; the setting is world-scoped and hidden', async () => {
  const { readFileSync } = await import('node:fs');
  const sm = readFileSync(new URL('../scripts/sync-manager.mjs', import.meta.url), 'utf8');
  const start = sm.slice(sm.indexOf('async _startOnce() {'), sm.indexOf('\n  }\n', sm.indexOf('async _startOnce() {')));
  const record = start.indexOf('this._linkRecord.start();');
  assert.ok(record > 0 && record < start.indexOf('isConfigured()'), 'every GM client records, configured or not');
  const check = start.indexOf('await this._checkLinks();');
  assert.ok(check > record, 'checked at start');
  for (const later of ['mod.init(this.api)', "this.api.on('*'", 'this.api.connect()']) {
    assert.ok(start.indexOf(later) > check, `${later} comes after the check`);
  }
  // Checked again once the modules' guards are on, before any socket message.
  const again = start.indexOf('await this._checkLinks();', check + 1);
  assert.ok(again > start.indexOf('mod.init(this.api)'), 'checked again after the modules start');
  assert.ok(again < start.indexOf("this.api.on('*'") && again < start.indexOf('this.api.connect()'), 'and before the socket');
  assert.equal((sm.match(/await this\._checkLinks\(\)/g) || []).length, 2, 'twice per start, nowhere else');
  const settings = readFileSync(new URL('../scripts/settings.mjs', import.meta.url), 'utf8');
  assert.match(settings, /register\(MODULE_ID, 'linkRecord', \{\n    scope: 'world',\n    config: false,/);
});
