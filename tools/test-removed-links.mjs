#!/usr/bin/env node
/** Which document held a page Chronicle deleted (scripts/_removed-links.mjs). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readRemovedLinks, withRemovedLink, RemovedLinks } from '../scripts/_removed-links.mjs';

test('a record that cannot be read is empty', () => {
  assert.deepEqual(readRemovedLinks('not json'), {});
  assert.deepEqual(readRemovedLinks(null), {});
  assert.deepEqual(readRemovedLinks('{"e1":"j1","e2":3}'), { e1: 'j1' });
});

test('a page has one entry, null forgets it, and the oldest go first', () => {
  assert.deepEqual(withRemovedLink({ e1: 'j1', e2: 'j2' }, 'e1', 'j3'), { e2: 'j2', e1: 'j3' });
  assert.deepEqual(withRemovedLink({ e1: 'j1' }, 'e1', null), {});
  let links = {};
  for (let i = 0; i < 510; i++) links = withRemovedLink(links, `e${i}`, `j${i}`);
  assert.equal(Object.keys(links).length, 500);
  assert.equal(links.e9, undefined);
  assert.equal(links.e509, 'j509');
});

test('notes made at once are all kept, and a failed save throws nothing', async () => {
  let saved = '{}';
  const links = new RemovedLinks({ get: () => saved, set: async (json) => { await null; saved = json; } });
  await Promise.all([links.note('e1', 'j1'), links.note('e2', 'j2')]);
  assert.equal(links.find('e1'), 'j1');
  assert.equal(links.find('e2'), 'j2');
  await new RemovedLinks({ get: () => '{}', set: async () => { throw new Error('no'); } }).note('e1', 'j1');
});
