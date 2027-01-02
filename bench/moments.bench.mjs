#!/usr/bin/env node
/**
 * The respite's routes and a letter's words, against a real Chronicle: a
 * GM-only passage never reaches the words a letter carries, and the respite
 * answers the module's key.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openWorld, settle } from './world.mjs';
import { chroniclePage, scenario } from './scenario.mjs';

test('a letter carries a page\'s words without its GM-only text', () => scenario('fvtt-letter-words', async ({ seed, world }) => {
  const page = await chroniclePage(seed, 'The betrayal', '<h2>To Tyne</h2><p>Meet me at the well. <span data-secret="true">It is a trap.</span></p>');
  const mods = await openWorld(world, { modules: ['journals'] });
  await settle();
  const journals = mods._modules.find((m) => typeof m?.playerWords === 'function');
  assert.ok(journals, 'the journal sync is open');
  const words = await journals.playerWords(page.id);
  assert.match(words, /<h2>To Tyne<\/h2>/);
  assert.match(words, /Meet me at the well\./);
  assert.doesNotMatch(words, /trap|betrayal/);
}, { settings: { syncJournals: true } }));

test('the respite route answers: a view, or a plain "not here" for a system without one', () => scenario('fvtt-respite', async ({ seed }) => {
  let view = null;
  let status = 200;
  try { view = await seed.chronicle.get('/dm-screen/respite'); } catch (err) { status = err.status; }
  if (status === 200) assert.ok(Array.isArray(view.heroes));
  else assert.equal(status, 404);
}));
