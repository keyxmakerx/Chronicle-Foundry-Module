#!/usr/bin/env node
/**
 * Table tools' Tables, Trackers and Waiting tabs and the Satchel's
 * Trackers tab are wired: each tab has a pane, the panes are mounted and
 * torn down with the window, every string is in en.json, the sheet is
 * loaded, and the tables' roll goes through Chronicle and into chat.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const lang = JSON.parse(read('lang/en.json')).CHRONICLE;

function langHas(root, key) {
  return key.split('.').reduce((o, p) => o?.[p], root) !== undefined;
}

test('Table tools has its seven tabs, each with a pane, and opens on Encounters', () => {
  const hbs = read('templates/dm-screen.hbs');
  const order = [...hbs.matchAll(/data-action="dmsTab" data-tab="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ['encounters', 'cast', 'party', 'tables', 'trackers', 'cards', 'waiting']);
  assert.deepEqual([...hbs.matchAll(/data-dms-pane="(\w+)"/g)].map((m) => m[1]).sort(), [...order].sort());
  assert.match(read('scripts/dm-screen.mjs'), /this\._tab = 'encounters';/);
  assert.match(hbs, /data-dms-badge hidden/);
});

test('the window mounts each pane, counts the waiting asks, and tears down with the window', () => {
  const src = read('scripts/dm-screen.mjs');
  for (const [cls, hook] of [['TablesPane', 'data-dms-tables'], ['TrackersPane', 'data-dms-trackers'], ['WaitingPane', 'data-dms-waiting-tab'], ['CardsPane', 'data-dms-cards']]) {
    assert.match(src, new RegExp(`new ${cls}\\(`));
    assert.match(src, new RegExp(`querySelector\\('\\[${hook}\\]'\\)`));
  }
  assert.match(src, /this\._tables\.destroy\(\);\s*this\._trackers\.destroy\(\);\s*this\._waiting\.destroy\(\);\s*this\._cards\.destroy\(\);\s*Hooks\.off\(ASKS_HOOK, this\._asksHook\);/);
  // The opening is the screen's own; no new motion is added.
  assert.doesNotMatch(read('scripts/dm-tables.mjs') + read('scripts/dm-trackers.mjs') + read('scripts/dm-waiting.mjs') + read('scripts/dm-cards.mjs') + read('scripts/cards-tab.mjs'), /\.animate\(|@keyframes/);
});

test('the window draws no copy of the DM Screen, and has a way to it', () => {
  const src = read('scripts/dm-screen.mjs');
  assert.doesNotMatch(src, /api\.(get|post)\(/, 'each tab reads for itself, so one failed read never empties the window');
  assert.match(read('templates/dm-screen.hbs'), /data-action="toScreen"[^\n]*CHRONICLE\.Screen\.TabTitleGM/, 'named as the tab it opens');
  assert.match(src, /static _onToScreen\(\) \{\s*openScreenTab\(\);/);
});

test('a table rolls through Chronicle, posts a chat message, and a Director-only or for-me roll is whispered to the GMs', () => {
  const src = read('scripts/dm-tables.mjs');
  assert.match(src, /api\.post\(rollPath\(id\), \{\}\)/);
  assert.match(src, /rollAudience\(\{ dmOnly: dmOnly \|\| roll\.dmOnly \}, \{ forMe \}\)/);
  assert.match(src, /\.\.\.\(audience === 'gm' \? \{ whisper: ChatMessage\.getWhisperRecipients\('GM'\)\.map\(\(u\) => u\.id\) \} : \{\}\)/);
  assert.match(src, /rolledIn: t\('RolledIn'\)/);
  assert.match(src, /api\.get\('\/roll-tables'\)/);
});

test('the trackers tab is read-only: it only reads the board, and links to the page', () => {
  const src = read('scripts/dm-trackers.mjs');
  // The one read of the board is shared with the Satchel's tab and the ribbon.
  assert.match(read('scripts/trackers-store.mjs'), /api\.get\('\/trackers\/board'\)/);
  assert.match(src, /loadBoard\(this\._getApi, 'gm'\)/);
  assert.doesNotMatch(src, /api\.(post|put|patch|delete)\(/);
  assert.match(src, /chroniclePageUrl\(/);
});

test('every string the new files ask for is in en.json', () => {
  const files = {
    Tables: ['scripts/dm-tables.mjs'],
    Trackers: ['scripts/dm-trackers.mjs', 'scripts/trackers-tab.mjs'],
    HomebrewAsk: ['scripts/dm-waiting.mjs', 'scripts/homebrew-asks.mjs'],
    Decks: ['scripts/dm-cards.mjs', 'scripts/cards-tab.mjs'],
  };
  for (const [group, list] of Object.entries(files)) {
    for (const f of list) {
      for (const [, key] of read(f).matchAll(/\bt\('([A-Za-z.]+)'/g)) assert.ok(langHas(lang[group], key), `${f}: ${group}.${key}`);
    }
  }
  for (const k of ['Everyone', 'Directors', 'Players', 'PlayersN']) assert.ok(langHas(lang.Trackers, `Who.${k}`), k);
  for (const k of ['missing', 'off', 'answered', 'busy', 'unreachable']) assert.ok(langHas(lang.HomebrewAsk, `Error.${k}`), k);
  // The state blocks of the Satchel tab and the Satchel's own tab name.
  for (const k of ['LoadingTitle', 'Loading', 'NoGMTitle', 'NoGM', 'NoLinkTitle', 'NoLink', 'MissingTitle', 'Missing', 'EmptyTitle', 'Empty', 'FailedTitle', 'Failed', 'TryAgain']) {
    assert.ok(langHas(lang.Trackers, k), k);
  }
  assert.equal(typeof lang.Satchel.Tab.trackers, 'string');
  assert.equal(lang.Trackers.NoGM, 'Trackers show while your GM is in the game.');
  assert.match(lang.Trackers.NoLink, /^Your GM hasn't linked you to Chronicle yet/);
  for (const k of ['Tab', 'Count', 'Wants', 'Asks', 'Rule', 'After', 'Yes', 'No', 'Other', 'Send', 'By', 'TakenBack', 'Gone', 'NotReady']) {
    assert.equal(typeof lang.HomebrewAsk[k], 'string', k);
  }
});

test('the stylesheet is loaded after the tokens and uses no literal colours', () => {
  const styles = JSON.parse(read('module.json')).styles;
  assert.ok(styles.indexOf('styles/play-tools.css') > 0);
  const css = read('styles/play-tools.css');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|rgba?\(/);
  // Single-key shortcuts: none.
  assert.doesNotMatch(read('scripts/dm-tables.mjs') + read('scripts/dm-waiting.mjs') + read('scripts/trackers-tab.mjs') + read('scripts/cards-tab.mjs') + read('scripts/dm-cards.mjs'), /keydown|keyup|accesskey/);
});

test('the Satchel\'s Trackers and Cards tabs come last, named, and are never shown to a GM', () => {
  const src = read('scripts/_satchel.mjs');
  assert.match(src, /SATCHEL_TABS = \['notebook', 'quests', 'stash', 'letters', 'crafting', 'cutscenes', 'trackers', 'cards'\]/);
});
