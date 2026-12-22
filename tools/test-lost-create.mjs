#!/usr/bin/env node
/** A retried create finds the page its first try made, and only that one. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { pageFromLostCreate } from '../scripts/_lost-create.mjs';

const since = '2026-01-10T12:00:00Z';
const page = (over = {}) => ({ id: 'p1', name: 'Mira', created_at: '2026-01-10T11:59:50Z', ...over });
const find = (pages, over = {}) => pageFromLostCreate(pages, { names: ['Mira'], since, linked: () => false, ...over })?.id ?? null;

test('the page the lost create made is found, under the name it was sent with', () => {
  assert.equal(find([page()]), 'p1');
  assert.equal(find([page()], { names: ['Renamed', 'Mira'] }), 'p1');
});

test('another name, an older page, a linked page or an unknown time is not it', () => {
  assert.equal(find([page({ name: 'Other' })]), null);
  assert.equal(find([page({ created_at: '2026-01-10T11:00:00Z' })]), null);
  assert.equal(find([page()], { linked: (id) => id === 'p1' }), null);
  assert.equal(find([page()], { since: '' }), null);
  assert.equal(find([page({ created_at: undefined })]), null);
  assert.equal(find(null), null);
});
