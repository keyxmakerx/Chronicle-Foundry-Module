#!/usr/bin/env node
/** Whether players can open a Chronicle page, from what sync knows of it (scripts/_page-visibility.mjs). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { pageAccessOf, playersCanOpenPage, pageHiddenInJournal } from '../scripts/_page-visibility.mjs';

const types = new Map([[5, { id: 5, preset_category: 'adventures' }], [6, { id: 6, parent_type_id: 5 }], [7, { id: 7 }]]);
const OBSERVER = 2;

test('a private page, or one in a Director-only category, is hidden', () => {
  assert.equal(pageAccessOf({ is_private: true, entity_type_id: 7 }, types), 'hidden');
  assert.equal(pageAccessOf({ entity_type_id: 5 }, types), 'hidden');
  assert.equal(pageAccessOf({ entity_type_id: 6 }, types), 'hidden');
  assert.equal(pageAccessOf({ type_dm_only: true, entity_type_id: 7 }, types), 'hidden');
});

test('a default or everyone page is open; a custom one has to be looked up', () => {
  assert.equal(pageAccessOf({ entity_type_id: 7 }, types), 'open');
  assert.equal(pageAccessOf({ entity_type_id: 7, visibility: 'default' }, types), 'open');
  assert.equal(pageAccessOf({ entity_type_id: 7, visibility: 'everyone' }, types), 'open');
  assert.equal(pageAccessOf({ entity_type_id: 7, visibility: 'custom' }, types), 'custom');
});

test('an unrecognised visibility is hidden', () => {
  assert.equal(pageAccessOf({ entity_type_id: 7, visibility: 'weird' }, types), 'hidden');
  assert.equal(pageAccessOf(null, types), 'hidden');
});

test('playersCanOpenPage: open yes, hidden no, custom and unlisted follow the journal', () => {
  assert.equal(playersCanOpenPage('open', null, OBSERVER), true);
  assert.equal(playersCanOpenPage('hidden', OBSERVER, OBSERVER), false);
  // A catch-up connect lists no pages; the journal players can open decides.
  assert.equal(playersCanOpenPage(undefined, OBSERVER, OBSERVER), true);
  assert.equal(playersCanOpenPage(undefined, 0, OBSERVER), false);
  assert.equal(playersCanOpenPage(undefined, undefined, OBSERVER), false);
  assert.equal(playersCanOpenPage('custom', OBSERVER, OBSERVER), true);
  assert.equal(playersCanOpenPage('custom', 1, OBSERVER), false);
  assert.equal(playersCanOpenPage('custom', null, OBSERVER), false);
  assert.equal(playersCanOpenPage('custom', undefined, OBSERVER), false);
});

test('pageHiddenInJournal: only a page kept from someone who can open its journal', () => {
  const open = { default: 2 };
  assert.equal(pageHiddenInJournal({ default: 0 }, open, ['p']), true);
  assert.equal(pageHiddenInJournal({ default: 1 }, open, ['p']), true, 'Limited shows no text');
  assert.equal(pageHiddenInJournal({ default: -1 }, open, ['p']), false, 'follows the journal');
  assert.equal(pageHiddenInJournal(undefined, open, ['p']), false);
  assert.equal(pageHiddenInJournal({ default: 0 }, { default: 0 }, ['p']), false, 'the whole journal is private, and its page is too');
  assert.equal(pageHiddenInJournal({ default: 0 }, { default: 0, p: 2 }, ['p']), true, 'shared with one player');
  assert.equal(pageHiddenInJournal({ default: 0, p: 2 }, { default: 0, p: 2 }, ['p']), false, 'and shown to that player');
  assert.equal(pageHiddenInJournal({ default: 2, p: 0 }, open, ['p']), true, 'kept from one player');
  assert.equal(pageHiddenInJournal({ default: 0 }, { default: 0, gm: 3 }, ['p']), false, 'a GM is no player');
});
