#!/usr/bin/env node
/**
 * Who can read a page, both sides real: sharing taken back, given again and
 * sent, and journal pages the GM keeps from players.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openWorld, closeWorld, settle } from './world.mjs';
import { FLAG, byEntity, chroniclePage, scenario, pageText } from './scenario.mjs';

const P = 'benchPlayer00001';
const JS = (w) => w.syncManager._modules.find((m) => m.constructor.name === 'JournalSync');

/** A private page shared with one player, and its journal. */
async function shared(seed, world) {
  const pl = await seed.addPlayer();
  const e = await chroniclePage(seed, 'Letter');
  await seed.chronicle.put(`/entities/${e.id}/permissions`, { visibility: 'custom', is_private: true, permissions: [{ subject_type: 'user', subject_id: pl.userId, permission: 'view' }] });
  await world.game.settings.set('chronicle-sync', 'userMappings', JSON.stringify({ [pl.userId]: P }));
  await openWorld(world);
  await JS(world).resyncAll({ verbose: false });
  await settle();
  return { pl, e, j: byEntity(world, e.id) };
}

test('a player Chronicle no longer shares a page with stops reading its journal', () => scenario('share-revoked', async ({ seed, world }) => {
  const { e, j } = await shared(seed, world);
  assert.equal(j.ownership[P], 2, 'pre: player reads');
  await seed.chronicle.put(`/entities/${e.id}/permissions`, { visibility: 'default', is_private: true, permissions: [] });
  await settle();
  assert.ok(!(j.ownership[P] > 0), 'player no longer reads');
}));

test('a share given again in Foundry after Chronicle changed it is sent again', () => scenario('share-again', async ({ seed, world }) => {
  const { pl, e, j } = await shared(seed, world);
  await j.update({ ownership: { default: 0, [P]: 3 } });
  await settle();
  await seed.chronicle.put(`/entities/${e.id}/permissions`, { visibility: 'custom', is_private: true, permissions: [{ subject_type: 'user', subject_id: pl.userId, permission: 'view' }] });
  await settle();
  await j.update({ ownership: { [P]: 3 } });
  await settle();
  const p = await seed.chronicle.get(`/entities/${e.id}/permissions`);
  assert.equal(p.permissions.find((g) => g.subject_type === 'user')?.permission, 'edit');
}));

test('a page the GM hides in a journal players can open stays in Foundry, and a pull keeps it', () => scenario('page-hidden', async ({ seed, world }) => {
  await openWorld(world);
  const j = await JournalEntry.create({ name: 'Keep', ownership: { default: 2 }, pages: [
    { name: 'Hall', type: 'text', sort: 1, text: { content: '<p>open words</p>' } },
    { name: 'Vault', type: 'text', sort: 2, text: { content: '<p>hidden words</p>' }, ownership: { default: 0 } }] });
  await settle();
  const id = j.getFlag(FLAG, 'entityId');
  let html = (await seed.chronicle.get(`/entities/${id}`)).entry_html;
  assert.match(html, /open words/); assert.doesNotMatch(html, /hidden words|Vault/);
  await seed.chronicle.put(`/entities/${id}`, { entry: '<p>changed there</p><h2>More</h2><p>second</p>' });
  await settle();
  const vault = j.pages.contents.find((p) => p.name === 'Vault');
  assert.match(vault?.text.content || '', /hidden words/, 'kept through a pull');
  assert.match(pageText(j), /changed there/); assert.match(pageText(j), /second/);
  assert.equal(j.pages.contents.length, 3);
  // Hiding a page that was sent takes it out of Chronicle and keeps it here.
  const more = j.pages.contents.find((p) => p.name === 'More');
  await more.update({ ownership: { default: 0 } });
  await settle();
  html = (await seed.chronicle.get(`/entities/${id}`)).entry_html;
  assert.doesNotMatch(html, /second/); assert.match(html, /changed there/);
  assert.match(more.text.content, /second/); assert.equal(j.pages.contents.length, 3);
}));

test('making a page GM-only from the dashboard also takes it from the players it was shared with', () => scenario('page-private', async ({ seed, world }) => {
  const { e, j } = await shared(seed, world);
  await JS(world).setPagePrivacy(e.id, true);
  await settle();
  const p = await seed.chronicle.get(`/entities/${e.id}/permissions`);
  assert.equal(p.is_private, true); assert.ok(!p.permissions.some((g) => g.subject_type === 'user') || p.visibility !== 'custom', JSON.stringify(p));
  assert.ok(!(j.ownership[P] > 0)); assert.equal(j.ownership.default, 0);
}));

test('a page shared with one player, hidden and shown again from Foundry, goes back to that player and no one else', () => scenario('hide-and-show', async ({ seed, world }) => {
  const { pl, e, j } = await shared(seed, world);
  const other = await seed.addPlayer('Other Player');
  const O = 'benchPlayer00002';
  await world.game.settings.set('chronicle-sync', 'userMappings', JSON.stringify({ [pl.userId]: P, [other.userId]: O }));
  // An older Chronicle does not keep the list while a page is hidden, so
  // showing it there shows everyone; Foundry then only has to agree.
  const probe = await chroniclePage(seed, 'Probe');
  const keepsList = 'visibility' in await seed.chronicle.post(`/entities/${probe.id}/reveal`, { is_private: true });
  const reads = async (player) => (await player.web.get(`/campaigns/${seed.campaignId}/entities/${e.id}`)).status === 200;
  const opens = (id) => Math.max(j.ownership[id] ?? 0, j.ownership.default ?? 0) >= 2;

  await JS(world).setPagePrivacy(e.id, true);
  await settle();
  assert.deepEqual([await reads(pl), await reads(other), opens(P), opens(O)], [false, false, false, false], 'hidden from both');

  await JS(world).setPagePrivacy(e.id, false);
  assert.equal(opens(O), !keepsList, 'not even until Chronicle\'s live copy arrives');
  await settle();
  assert.deepEqual([await reads(pl), opens(P)], [true, true], 'the player it was shared with has it again');
  assert.deepEqual([await reads(other), opens(O)], keepsList ? [false, false] : [true, true], 'the other player');
  await JS(world).resyncAll({ verbose: false });
  await settle();
  assert.equal(opens(O), !keepsList, 'and a full sync agrees');
}));

test('hiding a journal\'s only page takes its text out of Chronicle and keeps what the GM then writes', () => scenario('only-page-hidden', async ({ seed, world }) => {
  const e = await chroniclePage(seed, 'Lone', '<p>first words</p>');
  await openWorld(world);
  await JS(world).resyncAll({ verbose: false });
  await settle();
  const j = byEntity(world, e.id);
  const page = j.pages.contents.find((p) => p.type === 'text');
  await page.update({ ownership: { default: 0 } });
  await settle();
  await page.update({ 'text.content': '<p>private words</p>' });
  await settle();
  assert.equal((await seed.chronicle.get(`/entities/${e.id}`)).entry_html || '', '');
  assert.match(page.text.content, /private words/);
  assert.equal(j.pages.contents.length, 1, 'no blank page appears beside it');
}));

test('opening a GM-only page from the dashboard first takes its hidden pages out of Chronicle', () => scenario('open-with-hidden', async ({ seed, world }) => {
  await openWorld(world);
  const j = await JournalEntry.create({ name: 'Cellar', ownership: { default: 0 }, pages: [
    { name: 'Stairs', type: 'text', sort: 1, text: { content: '<p>open words</p>' } },
    { name: 'Trap', type: 'text', sort: 2, text: { content: '<p>hidden words</p>' }, ownership: { default: 0 } }] });
  await settle();
  const id = j.getFlag(FLAG, 'entityId');
  assert.match((await seed.chronicle.get(`/entities/${id}`)).entry_html, /hidden words/, 'GM-only on both sides');
  await JS(world).setPagePrivacy(id, false);
  await settle();
  const page = await seed.chronicle.get(`/entities/${id}`);
  assert.equal(page.is_private, false);
  assert.match(page.entry_html, /open words/);
  assert.doesNotMatch(page.entry_html, /hidden words/);
  assert.match(pageText(j), /hidden words/);
}));

test('taking a page back in Foundry from the last player it was shared with reaches Chronicle', () => scenario('unshare-last', async ({ seed, world }) => {
  const { e, j } = await shared(seed, world);
  await j.update({ [`ownership.-=${P}`]: null });
  await settle();
  const p = await seed.chronicle.get(`/entities/${e.id}/permissions`);
  assert.equal(p.visibility, 'default');
  assert.equal(p.is_private, true);
  assert.ok(!(j.ownership[P] > 0), 'and the player does not get it back');
}));

test('merging a category into the GM-only one takes its journals away from players, live and on the next open', () => scenario('merge-into-gm-only', async ({ seed, world }) => {
  const mergeInto = async (name, title) => {
    await seed.customizeCategories({ [`new-${name.toLowerCase()}`]: { new: true, name, name_plural: `${name}s` } });
    const kind = (await seed.chronicle.entityTypes()).find((t) => t.name === name);
    const e = await seed.chronicle.post('/entities', { name: title, entity_type_id: kind.id, is_private: false });
    return { e, merge: async () => {
      const to = (await seed.chronicle.entityTypes()).find((t) => t.preset_category === 'adventures');
      await seed.customizeCategories({ [kind.id]: { delete: true, move_to: String(to.id) } });
    } };
  };
  await openWorld(world);
  const live = await mergeInto('Plot', 'The Heist');
  const later = await mergeInto('Twist', 'The Double');
  await settle();
  await JS(world).resyncAll({ verbose: false });
  await settle();
  const [a, b] = [live, later].map((x) => byEntity(world, x.e.id));
  assert.equal(a.ownership.default, 2); assert.equal(b.ownership.default, 2);
  await live.merge();
  await settle();
  assert.equal(a.ownership.default, 0, 'hidden while Foundry is open');
  assert.equal(b.ownership.default, 2, 'another category is left alone');
  await closeWorld(world);
  await later.merge();
  await openWorld(world);
  assert.equal(b.ownership.default, 0, 'hidden on the next open');
}));
