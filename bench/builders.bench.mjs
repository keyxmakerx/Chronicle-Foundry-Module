#!/usr/bin/env node
/**
 * The Actors tab's build buttons, both sides real: what a person makes on the
 * Chronicle pages those buttons open arrives in the open world by itself.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openWorld, settle, waitFor } from './world.mjs';
import { FLAG, scenario } from './scenario.mjs';
import { CHRONICLE_URL } from './chronicle.mjs';
import { buildKind, buildUrl } from '../scripts/_build-buttons.mjs';

const at = (seed) => ({ apiUrl: CHRONICLE_URL, campaignId: seed.campaignId });
const path = (url) => url.slice(CHRONICLE_URL.length);

test('a monster made on the page "Build a monster" opens comes in by itself, and its stat block follows', () => scenario('build-monster', async ({ seed, world }) => {
  await openWorld(world, { modules: ['journals', 'creatures'] });
  const types = await seed.chronicle.entityTypes();
  const type = types.find((t) => t.slug === 'creature');
  await seed.declareFields(type.id, [{ key: 'challenge_rating', type: 'text' }, { key: 'hp', type: 'number' }]);

  const url = buildUrl({ ...at(seed), kind: 'monster', creatureTypeId: type.id });
  const page = await seed.web.get(path(url));
  assert.equal(page.status, 200);
  assert.match(await page.text(), new RegExp(`value="${type.id}"`), 'the form opens on the creature category');
  const made = await seed.web.post(`/campaigns/${seed.campaignId}/entities`, { name: 'Ash Warden', entity_type_id: String(type.id) });
  assert.ok(made.status < 400, `form saved: HTTP ${made.status}`);
  await made.text();
  const actor = () => world.game.actors.find((a) => a.name === 'Ash Warden');
  await waitFor(() => actor(), 10000, 'the monster arrived');
  await seed.chronicle.put(`/entities/${actor().getFlag(FLAG, 'npcEntityId')}/fields`, { fields_data: { challenge_rating: '3', hp: 60 } });
  await waitFor(() => actor()?.system?.cr === '3', 10000, 'its stat block followed');
  await settle();
  assert.equal(world.game.actors.filter((a) => a.name === 'Ash Warden').length, 1);
}, { settings: { syncCreatures: true } }));

test('a hero a player makes on the page "Build your hero" opens comes in by itself, theirs, and the button goes', () => scenario('build-hero', async ({ seed, world }) => {
  await seed.enableClaiming();
  const member = await seed.addPlayer('Hero Builder');
  const player = {
    id: 'benchBuilder0001', name: 'Hero Builder', isGM: false, role: 1, flags: {}, character: null,
    async update(change) { Object.assign(player, change); },
  };
  world.game.users.set(player.id, player);
  await openWorld(world, { modules: ['journals', 'actors'] });
  await world.game.settings.set('chronicle-sync', 'userMappings', JSON.stringify({ [member.userId]: player.id }));
  await settle();
  const button = () => buildKind({ isGM: false, connected: true, heroType: 'character', linked: true, user: player, actors: [...world.game.actors] });
  assert.equal(button(), 'hero');

  const page = await member.web.get(path(buildUrl({ ...at(seed), kind: 'hero' })));
  assert.equal(page.status, 200, 'the creator opens for a player with no hero');
  assert.match(await page.text(), /hero-creator/);
  const made = await member.web.postJSON(`/campaigns/${seed.campaignId}/characters/new`, { name: 'Ser Calder', picks: {} });
  const text = await made.text();
  assert.equal(made.status, 201, text.slice(0, 300));
  const { id } = JSON.parse(text);
  const actor = () => world.game.actors.find((a) => a.getFlag(FLAG, 'entityId') === id);
  await waitFor(() => actor()?.ownership?.[player.id] === 3, 10000, 'the hero arrived, owned by its player');
  await settle();
  assert.equal(player.character, actor().id, 'it is their character');
  assert.equal(world.game.actors.filter((a) => a.name === 'Ser Calder').length, 1);
  assert.equal(button(), null);
  const again = await member.web.get(path(buildUrl({ ...at(seed), kind: 'hero' })));
  assert.equal(again.status, 403);
  assert.match(await again.text(), /hero/i, 'Chronicle says they already have one');
}, { settings: { syncCharacters: true } }));

/** What a builder window in Foundry holds: a grant allowed to build, and the calls its page makes with it. Chronicle's own address needs no admin to allow it. */
async function buildGrant(seed, person = seed.web) {
  const allowed = await person.postJSON(`/campaigns/${seed.campaignId}/notes/allow-app`, { origin: CHRONICLE_URL, build: true });
  const { token } = JSON.parse(await allowed.text());
  assert.ok(token, 'the grant was made');
  return async (method, route, body) => {
    const res = await fetch(`${CHRONICLE_URL}/api/notes-app/campaigns/${seed.campaignId}${route}`, {
      method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
    });
    const text = await res.text();
    assert.ok(res.ok, `${method} ${route}: HTTP ${res.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  };
}

test('a monster saved in the window inside Foundry is there to put on the map at once, once; what is saved on its page reaches it and leaves its Stamina alone', () => scenario('build-window-monster', async ({ seed, world }) => {
  const types = await seed.chronicle.entityTypes();
  const type = types.find((t) => t.slug === 'creature');
  await seed.declareFields(type.id, [{ key: 'challenge_rating', type: 'text' }, { key: 'hp', type: 'number' }]);
  await openWorld(world, { modules: ['journals', 'creatures'] });
  const call = await buildGrant(seed);
  const made = await call('POST', '/build/pages', { name: 'Cinder Halberd', entity_type_id: type.id });
  // The maker writes only the game system's own stat block, which no bench campaign has.
  await seed.chronicle.put(`/entities/${made.id}/fields`, { fields_data: { challenge_rating: '2', hp: 40 } });
  const creatures = world.syncManager._modules.find((m) => m.constructor.name === 'CreatureSync');
  // "Put on the map" doesn't wait for the page to arrive by itself.
  const actor = await creatures.ensureActor(made.id);
  assert.equal(actor?.getFlag(FLAG, 'creatureEntityId'), made.id);
  await settle();
  const all = () => world.game.actors.filter((a) => a.getFlag(FLAG, 'creatureEntityId') === made.id);
  assert.equal(all().length, 1, 'the page arriving by itself made no second one');
  assert.equal(all()[0].system.cr, '2');
  // A token's own hurt is not the page's business.
  await all()[0].update({ 'system.hp': 25 });
  const page = await call('GET', `/build/pages/${made.id}`);
  await call('PUT', `/build/pages/${made.id}`, { expected_updated_at: page.updated_at, name: 'Cinder Halberdier' });
  await seed.chronicle.put(`/entities/${made.id}/fields`, { fields_data: { challenge_rating: '3', hp: 40 } });
  await waitFor(() => all()[0]?.name === 'Cinder Halberdier' && all()[0].system.cr === '3', 10000, 'the save arrived');
  await settle();
  assert.equal(all().length, 1);
  assert.equal(all()[0].system.hp, 25);
}, { settings: { syncCreatures: true } }));

test('a hero made in the window inside Foundry arrives once, as its player\'s own', () => scenario('build-window-hero', async ({ seed, world }) => {
  await seed.enableClaiming();
  const member = await seed.addPlayer('Window Builder');
  const player = {
    id: 'benchBuilder0002', name: 'Window Builder', isGM: false, role: 1, flags: {}, character: null,
    async update(change) { Object.assign(player, change); },
  };
  world.game.users.set(player.id, player);
  await openWorld(world, { modules: ['journals', 'actors'] });
  await world.game.settings.set('chronicle-sync', 'userMappings', JSON.stringify({ [member.userId]: player.id }));
  await settle();
  const call = await buildGrant(seed, member.web);
  const { id } = await call('POST', '/characters/new', { name: 'Mira Vale', picks: {} });
  const actor = () => world.game.actors.find((a) => a.getFlag(FLAG, 'entityId') === id);
  await waitFor(() => actor()?.ownership?.[player.id] === 3, 10000, 'the hero arrived, owned by its player');
  await settle();
  assert.equal(world.game.actors.filter((a) => a.name === 'Mira Vale').length, 1);
  assert.equal(player.character, actor().id);
}, { settings: { syncCharacters: true } }));
