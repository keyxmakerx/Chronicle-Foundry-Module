#!/usr/bin/env node
/**
 * Rolling tables in the DM Screen: the list rows and find box, who a roll is
 * shown to, Chronicle's roll answer, and the chat message with every
 * Chronicle word escaped.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanRoll, rollAudience, rollChatHtml, rollPath, tableRows, unwrapTables } from '../scripts/_roll-table-view.mjs';

const list = { tables: [
  { id: 'a', name: 'Salt Coast rumours', visibility: 'everyone', lines: 12 },
  { id: 'b', name: 'Weather at sea', visibility: 'everyone', lines: 8 },
  { id: 'c', name: 'Wandering at night', visibility: 'dm_only', lines: 10 },
  { id: 'd', name: 'Shipwreck salvage', visibility: '', lines: 20, credit: { source: 'x' } },
] };

test('the list unwraps from {tables}, a bare array or {data}', () => {
  assert.equal(unwrapTables(list).length, 4);
  assert.equal(unwrapTables(list.tables).length, 4);
  assert.equal(unwrapTables({ data: list.tables }).length, 4);
  assert.deepEqual(unwrapTables(null), []);
});

test('rows carry the name, line count and Director-only mark', () => {
  const rows = tableRows(list);
  assert.deepEqual(rows.map((r) => [r.name, r.lines, r.dmOnly]), [
    ['Salt Coast rumours', 12, false], ['Weather at sea', 8, false], ['Wandering at night', 10, true], ['Shipwreck salvage', 20, false],
  ]);
});

test('the find box matches names in any case and a table without an id or name is left out', () => {
  assert.deepEqual(tableRows(list, 'SEA').map((r) => r.id), ['b']);
  assert.deepEqual(tableRows(list, '  night ').map((r) => r.id), ['c']);
  assert.deepEqual(tableRows(list, 'zzz'), []);
  assert.equal(tableRows({ tables: [{ name: 'No id', lines: 3 }, { id: 'x', name: '  ' }, { id: 'y', name: 'Fine' }] }).length, 1);
  assert.equal(tableRows({ tables: [{ id: 'y', name: 'Fine', lines: 'many' }] })[0].lines, 0);
});

test('a roll is shown to everyone only when asked so and the table is not the Director\'s', () => {
  assert.equal(rollAudience({ dmOnly: false }), 'everyone');
  assert.equal(rollAudience({ dmOnly: false }, { forMe: true }), 'gm');
  assert.equal(rollAudience({ dmOnly: true }), 'gm');
  assert.equal(rollAudience({ dmOnly: true }, { forMe: false }), 'gm');
  assert.equal(rollAudience(undefined), 'everyone');
});

test('the roll path encodes the table id', () => {
  assert.equal(rollPath('abc'), '/roll-tables/abc/roll');
  assert.equal(rollPath('a/b?c'), '/roll-tables/a%2Fb%3Fc/roll');
});

test('a roll answer is checked, and Chronicle\'s word that the table is Director only is kept', () => {
  const body = { table: { id: 'a', name: 'Salt Coast rumours', visibility: 'everyone' }, entry: { name: 'The keeper is missing.', brief: 'Gone a week.' }, index: 6, of: 12 };
  assert.deepEqual(cleanRoll(body), { id: 'a', name: 'Salt Coast rumours', dmOnly: false, entry: 'The keeper is missing.', brief: 'Gone a week.', index: 7, of: 12 });
  assert.equal(cleanRoll({ ...body, table: { ...body.table, visibility: 'dm_only' } }).dmOnly, true);
  assert.equal(cleanRoll({ ...body, index: 0 }).index, 1);
  assert.equal(cleanRoll({ ...body, index: -1 }).index, 0);
  assert.equal(cleanRoll({ ...body, index: 12 }).index, 0);
  assert.equal(cleanRoll({ ...body, index: 99 }).index, 0);
  assert.equal(cleanRoll({ table: body.table }), null);
  assert.equal(cleanRoll({ entry: body.entry }), null);
  assert.equal(cleanRoll(null), null);
});

test('the chat message escapes the table, the entry and the brief', () => {
  const roll = cleanRoll({ table: { id: 'a', name: '<script>t</script>', visibility: 'everyone' }, entry: { name: '<img src=x onerror=1>', brief: '"><b>b</b>' }, index: 0, of: 2 });
  const html = rollChatHtml(roll, { rolledIn: 'Rolled in Chronicle', position: 'line 1 of 2' });
  assert.ok(!/<script|<img|<b>b/.test(html));
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /Rolled in Chronicle · line 1 of 2/);
  assert.doesNotMatch(rollChatHtml({ ...roll, brief: '' }, { rolledIn: 'R', position: '' }), /roll-brief/);
});
