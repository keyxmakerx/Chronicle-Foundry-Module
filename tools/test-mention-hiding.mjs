#!/usr/bin/env node
/**
 * Mentions of pages players cannot open are replaced before page text is
 * saved into a journal, and put back on a push so Chronicle never loses the
 * link (scripts/_mention-hiding.mjs).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { hideUnviewableMentions, restoreHiddenMentions } from '../scripts/_mention-hiding.mjs';

const keyOf = async (c) => `k${[...c].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(16)}`;
const A = (id, name) => `<a class="mention-link" href="/campaigns/c1/entities/${id}" data-mention-id="${id}">@${name}</a>`;
const LABEL = 'a hidden page';
const openOnly = (...ids) => (id) => ids.includes(id);

test('a mention of a page players can open is left as it is', async () => {
  const html = `<p>See ${A('e1', 'Cyril')}.</p>`;
  const r = await hideUnviewableMentions(html, openOnly('e1'), LABEL, keyOf);
  assert.equal(r.html, html);
  assert.equal(r.pieces.size, 0);
});

test('a mention of a hidden page loses its name, its address and its id', async () => {
  const html = `<p>Beware ${A('e2', 'The Pale King')} and ${A('e1', 'Cyril')}.</p>`;
  const r = await hideUnviewableMentions(html, openOnly('e1'), LABEL, keyOf);
  assert.ok(!r.html.includes('Pale King'));
  assert.ok(!r.html.includes('e2'));
  assert.ok(r.html.includes(A('e1', 'Cyril')));
  assert.ok(r.html.includes(LABEL));
  assert.equal(r.pieces.size, 1);
});

test('formatting inside a hidden mention goes with it, and an unclosed link is dropped to the end', async () => {
  const nested = '<p><a data-mention-id="e2" href="/x"><strong>The Pale</strong> King</a> rode.</p>';
  const r = await hideUnviewableMentions(nested, () => false, LABEL, keyOf);
  assert.ok(!r.html.includes('Pale') && !r.html.includes('King'));
  assert.ok(r.html.endsWith('rode.</p>'));
  const open = await hideUnviewableMentions('<p>x <a data-mention-id="e2">Secret name', () => false, LABEL, keyOf);
  assert.ok(!open.html.includes('Secret'));
});

test('single-quoted, unquoted and upper-case attributes are caught; an empty id is hidden', async () => {
  for (const tag of [`<a href='/x' data-mention-id='e2'>@Name</a>`, `<a data-mention-id=e2>@Name</a>`, `<A DATA-MENTION-ID="e2">@Name</A>`, `<a data-mention-id="">@Name</a>`]) {
    const r = await hideUnviewableMentions(`<p>${tag}</p>`, openOnly('e1'), LABEL, keyOf);
    assert.ok(!r.html.includes('Name'), tag);
  }
});

test('ordinary links are untouched', async () => {
  const html = '<p><a href="https://example.com">out</a></p>';
  assert.equal((await hideUnviewableMentions(html, () => false, LABEL, keyOf)).html, html);
});

test('a push puts every hidden mention back exactly', async () => {
  const html = `<p>${A('e2', 'The Pale King')} met ${A('e3', 'Aðr')} and ${A('e2', 'The Pale King')}.</p>`;
  const r = await hideUnviewableMentions(html, () => false, LABEL, keyOf);
  const back = restoreHiddenMentions(r.html, r.pieces);
  assert.equal(back.html, html);
  assert.deepEqual(back.missing, []);
});

test('text the GM wrote around a placeholder survives the restore', async () => {
  const r = await hideUnviewableMentions(`<p>${A('e2', 'King')}</p>`, () => false, LABEL, keyOf);
  const edited = r.html.replace('<p>', '<p>New words. ');
  assert.equal(restoreHiddenMentions(edited, r.pieces).html, `<p>New words. ${A('e2', 'King')}</p>`);
});

test('a placeholder with no known original is reported, not sent as a placeholder', async () => {
  const r = await hideUnviewableMentions(`<p>${A('e2', 'King')}</p>`, () => false, LABEL, keyOf);
  const back = restoreHiddenMentions(r.html, new Map());
  assert.equal(back.missing.length, 1);
});

test('the same mention hides to the same placeholder each time', async () => {
  const html = `<p>${A('e2', 'King')}</p>`;
  const a = await hideUnviewableMentions(html, () => false, LABEL, keyOf);
  const b = await hideUnviewableMentions(html, () => false, LABEL, keyOf);
  assert.equal(a.html, b.html);
});

test('text with no mention comes back untouched', async () => {
  assert.equal((await hideUnviewableMentions('<p>plain</p>', () => false, LABEL, keyOf)).html, '<p>plain</p>');
  assert.equal((await hideUnviewableMentions('', () => false, LABEL, keyOf)).html, '');
  assert.equal(restoreHiddenMentions('<p>plain</p>', new Map()).html, '<p>plain</p>');
});

test('the label is escaped', async () => {
  const r = await hideUnviewableMentions(`<p>${A('e2', 'K')}</p>`, () => false, '<b>x</b>', keyOf);
  assert.ok(!r.html.includes('<b>x</b>'));
});
