#!/usr/bin/env node
/** A text push carries name and privacy only when the edit changed them. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeJournalChange, changedJournalFields, mergeHeldJournal, sameSharing } from '../scripts/_journal-push-fields.mjs';

test('a page or text edit changes neither name nor privacy', () => {
  const pending = mergeJournalChange(undefined, {});
  assert.deepEqual(changedJournalFields({ name: 'A', isPrivate: true }, pending), {});
  assert.deepEqual(changedJournalFields({ name: 'A', isPrivate: false }, mergeJournalChange(undefined)), {});
});

test('a rename sends the name only; an ownership edit sends is_private only', () => {
  assert.deepEqual(changedJournalFields({ name: 'B', isPrivate: true }, mergeJournalChange(undefined, { name: 'B' })), { name: 'B' });
  assert.deepEqual(changedJournalFields({ name: 'B', isPrivate: true }, mergeJournalChange(undefined, { ownership: { default: 0 } })), { is_private: true });
});

test('changes accumulate across a debounce burst', () => {
  let p = mergeJournalChange(undefined, { name: 'B' });
  p = mergeJournalChange(p, {});
  p = mergeJournalChange(p, { ownership: { default: 2 } });
  assert.deepEqual(changedJournalFields({ name: 'B', isPrivate: false }, p), { name: 'B', is_private: false });
});

test('two waiting changes keep whatever either touched', () => {
  const merged = mergeHeldJournal(
    { data: { entityId: 'e', ownership: true, players: ['a'] } },
    { data: { entityId: 'e', name: true, ownership: false, editedAt: 5, players: ['b'] } },
  );
  assert.deepEqual(merged, { entityId: 'e', name: true, ownership: true, editedAt: 5, players: ['a', 'b'] });
});

test('sameSharing: grants in any order, and only where Chronicle reads them', () => {
  const g = (id, permission = 'view') => ({ subject_type: 'user', subject_id: id, permission });
  const custom = (permissions) => ({ visibility: 'custom', is_private: true, permissions });
  assert.equal(sameSharing(custom([g('1'), g('2')]), custom([g('2'), g('1')])), true);
  assert.equal(sameSharing(custom([g('1')]), custom([g('1', 'edit')])), false);
  assert.equal(sameSharing(custom([g('1')]), { visibility: 'default', is_private: true, permissions: [] }), false);
  assert.equal(sameSharing({ visibility: 'default', is_private: false, permissions: [] }, { visibility: 'default', is_private: false, permissions: [g('1')] }), true);
  assert.equal(sameSharing({ visibility: 'default', is_private: true }, { visibility: 'default', is_private: false, permissions: [] }), false);
  assert.equal(sameSharing({}, custom([])), false);
});
