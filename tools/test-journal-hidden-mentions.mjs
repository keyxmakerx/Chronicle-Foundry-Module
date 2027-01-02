#!/usr/bin/env node
/**
 * A journal's saved text never names a page players cannot open, and a push
 * sends Chronicle its own mention back (scripts/journal-sync.mjs).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import './_journal-test-env.mjs';
const { JournalSync } = await import('../scripts/journal-sync.mjs');

const A = (id, name) => `<a href="/campaigns/c1/entities/${id}" data-mention-id="${id}">@${name}</a>`;

function makeSync() {
  const js = Object.create(JournalSync.prototype);
  js._secretPieces = new Map();
  js._secretOwners = new Map();
  js._tree = { types: new Map(), folders: new Map(), parents: new Map(), access: new Map() };
  js._findJournal = () => null;
  js._withPictures = async (h) => h;
  js._api = null;
  js._warnedUnrestored = new Set();
  js._rememberEntity({ id: 'open1', visibility: 'default' });
  js._rememberEntity({ id: 'priv1', is_private: true });
  js._rememberEntity({ id: 'adv1', type_dm_only: true });
  return js;
}

test('a pulled page names only pages players can open', async () => {
  const js = makeSync();
  const html = `<p>${A('open1', 'Cyril')} ${A('priv1', 'The Pale King')} ${A('adv1', 'Heist')} ${A('never-seen', 'Ghost')}</p>`;
  const saved = await js._pullHtml('page1', html);
  assert.ok(saved.includes('Cyril'));
  for (const name of ['Pale King', 'Heist', 'Ghost', 'priv1', 'adv1', 'never-seen']) assert.ok(!saved.includes(name), name);
});

test('a push gives Chronicle the page text with every mention back', async () => {
  const js = makeSync();
  const html = `<p>${A('open1', 'Cyril')} ${A('priv1', 'The Pale King')}</p>`;
  const saved = await js._pullHtml('page1', html);
  const journal = { id: 'J', name: 'Page', getFlag: () => undefined };
  assert.equal(await js._forPush(journal, saved, 'page1', { fetch: false }), html);
});

test('a custom-visibility page is open to players only when its journal is', async () => {
  const js = makeSync();
  js._rememberEntity({ id: 'cust1', visibility: 'custom' });
  assert.equal(js.playersCanOpenPage('cust1'), false);
  js._findJournal = () => ({ ownership: { default: 2 } });
  assert.equal(js.playersCanOpenPage('cust1'), true);
  js._findJournal = () => ({ ownership: { default: 0 } });
  assert.equal(js.playersCanOpenPage('cust1'), false);
});
