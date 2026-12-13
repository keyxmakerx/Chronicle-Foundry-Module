#!/usr/bin/env node
/**
 * The Scribe side of a page's sharing (scripts/_role-grants.mjs): role words
 * and numbers, who counts as a Scribe, and which grants a push must keep.
 *
 * Run: `node --test tools/test-role-grants.mjs`
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { roleRank, membersAtLeast, keptOnPush, scribeGrant } from '../scripts/_role-grants.mjs';

test('roleRank reads numbers and the older names; anything else is 0', () => {
  assert.equal(roleRank(1), 1);
  assert.equal(roleRank('2'), 2);
  assert.equal(roleRank(' Scribe '), 2);
  assert.equal(roleRank('owner'), 3);
  for (const bad of [undefined, null, '', 0, 4, '1.5', 'codm', {}]) assert.equal(roleRank(bad), 0, String(bad));
});

test('membersAtLeast picks Scribes and the owner, never Players or unkeyed rows', () => {
  const members = [
    { user_id: 'a', role: 1 }, { user_id: 'b', role: 2 }, { id: 'c', role: 'owner' }, { role: 2 }, null,
  ];
  const keyOf = (m) => (m && (m.user_id ?? m.id)) || null;
  assert.deepEqual([...membersAtLeast(members, keyOf)], ['b', 'c']);
  assert.deepEqual([...membersAtLeast(undefined, keyOf)], []);
});

test('keptOnPush keeps role grants above Player and group grants only', () => {
  assert.equal(keptOnPush({ subject_type: 'role', subject_id: '2', permission: 'view' }), true);
  assert.equal(keptOnPush({ subject_type: 'role', subject_id: 3, permission: 'edit' }), true);
  assert.equal(keptOnPush({ subject_type: 'group', subject_id: '4', permission: 'view' }), true);
  assert.equal(keptOnPush({ subject_type: 'role', subject_id: '1', permission: 'view' }), false);
  assert.equal(keptOnPush({ subject_type: 'user', subject_id: 'u', permission: 'edit' }), false);
  assert.equal(keptOnPush({ subject_type: 'public', permission: 'view' }), false);
  assert.equal(keptOnPush(null), false);
});

test('scribeGrant returns the strongest Scribe grant', () => {
  const g = (id, permission) => ({ subject_type: 'role', subject_id: id, permission });
  assert.equal(scribeGrant([g('2', 'view'), g('2', 'edit')]), 'edit');
  assert.equal(scribeGrant([g('2', 'view')]), 'view');
  assert.equal(scribeGrant([g('1', 'edit'), g('3', 'edit')]), '');
  assert.equal(scribeGrant(undefined), '');
});
