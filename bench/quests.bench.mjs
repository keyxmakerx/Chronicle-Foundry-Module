#!/usr/bin/env node
/**
 * Handing out a quest's rewards from Foundry: nobody is paid twice when the
 * connection drops, or when the hand-out was begun on Chronicle's own page.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openWorld, traffic } from './world.mjs';
import { chroniclePage, scenario } from './scenario.mjs';

/** Two heroes with a Gold field and a quest worth 80 gold. */
async function questWithReward(seed) {
  await seed.enableAddon('armory');
  const type = (await seed.chronicle.entityTypes()).find((x) => x.slug === 'character');
  await seed.declareFields(type.id, [{ key: 'gold', label: 'Gold', type: 'number' }]);
  const heroes = [];
  for (const name of ['Ana', 'Bo']) {
    const e = await seed.chronicle.post('/entities', { name, entity_type_id: type.id });
    await seed.chronicle.put(`/entities/${e.id}/fields`, { fields_data: { gold: 10 } });
    heroes.push(e);
  }
  const page = await chroniclePage(seed, 'Rats in the cellar', '');
  await seed.chronicle.put(`/quests/${page.id}`, {
    version: 0, notice: { title: 'Rats' }, rewards: [{ id: 'm', kind: 'money', text: '80 gold', amount: 80 }],
  });
  const gold = async () => {
    const out = [];
    for (const h of heroes) out.push(Number((await seed.chronicle.get(`/entities/${h.id}`)).fields_data.gold));
    return out;
  };
  return { page, heroes, gold };
}

/**
 * The GM opens the quest in Foundry and its hand-out panel, both heroes ticked.
 * A `load` of its own loads the board afresh, as reloading Foundry does.
 */
async function openHandOut(world, questId, heroes, load = '') {
  const { QuestSheetWindow, registerQuestBoard } = await import(`../scripts/quest-board.mjs${load}`);
  registerQuestBoard(() => world.syncManager.api);
  const win = new QuestSheetWindow(questId);
  await win._load();
  await QuestSheetWindow.DEFAULT_OPTIONS.actions.openGive.call(win);
  // A new campaign comes with a sample character, who gets no share here.
  win._give.coinTo = new Set(heroes.map((h) => h.id));
  return { win, handOut: () => QuestSheetWindow.DEFAULT_OPTIONS.actions.runGive.call(win) };
}

test('a payment whose answer is lost is made once, even when Foundry is reloaded before the rest is paid', () => scenario('quest-lost-answer', async ({ seed, world }) => {
  const q = await questWithReward(seed);
  await openWorld(world);
  // An installed module knows its version and sends it, which is when a read
  // that failed is tried a second time.
  globalThis.game.modules = { get: (id) => (id === 'chronicle-sync' ? { version: '9.9.9' } : null) };
  const { win, handOut } = await openHandOut(world, q.page.id, q.heroes);
  let lost = 0;
  traffic.loseAnswer = (r) => r.url === '/quests/pay' && lost++ === 0;
  try { await handOut(); } finally { traffic.loseAnswer = null; }
  assert.deepEqual(await q.gold(), [50, 10], 'the first hero is paid once, the second not yet');
  assert.match(win._give.note, /MayHavePaid/);
  // Foundry is reloaded before the GM finishes, so only Chronicle still knows.
  const again = await openHandOut(world, q.page.id, q.heroes, '?reloaded');
  await again.handOut();
  assert.deepEqual(await q.gold(), [50, 50]);
  const quest = await seed.chronicle.get(`/quests/${q.page.id}`);
  assert.equal(quest.handedOut, true, 'the sheet saved after its version moved on');
  assert.equal(quest.paid.length, 2);
}));

test('a hand-out begun on Chronicle\'s page is finished in Foundry without paying anyone again', () => scenario('quest-both-places', async ({ seed, world }) => {
  const q = await questWithReward(seed);
  await openWorld(world);
  const { handOut } = await openHandOut(world, q.page.id, q.heroes);
  // Meanwhile the quest's page in Chronicle pays the first hero.
  const at = `/campaigns/${seed.campaignId}`;
  const claim = await seed.web.postJSON(`${at}/quests/${q.page.id}/handout`, { rewardId: 'm', characterId: q.heroes[0].id, amount: 4000 });
  assert.equal(claim.status, 200);
  const paid = await seed.web.post(`${at}/armory/pay`, { character_id: q.heroes[0].id, amount: '40.00', reason: 'as a reward for Rats' });
  assert.equal(paid.status, 200);
  assert.deepEqual(await q.gold(), [50, 10]);
  await handOut();
  assert.deepEqual(await q.gold(), [50, 50]);
  assert.equal((await seed.chronicle.get(`/quests/${q.page.id}`)).handedOut, true);
}));
