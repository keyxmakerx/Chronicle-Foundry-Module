#!/usr/bin/env node
/**
 * A player's ask to apply their own hit: only well-formed asks pass, and
 * each button has one key, so the same press is applied once.
 *
 * Run: `node --test tools/test-player-apply.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { alreadyApplied, applyKey, validApplyAsk } from '../scripts/_player-apply.mjs';

const base = { messageId: 'abcDEF1234567890', partId: 'tier2Result00000' };

test('the three Apply buttons pass with their own details; anything else does not', () => {
  assert.equal(validApplyAsk({ ...base, action: 'applyDamage', index: 0 }), true);
  assert.equal(validApplyAsk({ ...base, action: 'applyEffect', uuid: 'Actor.x.Item.y.PowerRollEffect.z', effectId: 'slowed' }), true);
  assert.equal(validApplyAsk({ ...base, action: 'gainResource', uuid: 'Actor.x.Item.y.PowerRollEffect.z' }), true);
  assert.equal(validApplyAsk({ ...base, action: 'delete', index: 0 }), false);
  assert.equal(validApplyAsk({ ...base, action: 'applyDamage', index: -1 }), false);
  assert.equal(validApplyAsk({ ...base, action: 'applyDamage', index: 1.5 }), false);
  assert.equal(validApplyAsk({ ...base, action: 'applyEffect', uuid: 'x' }), false);
  assert.equal(validApplyAsk({ ...base, messageId: '../x', action: 'applyDamage', index: 0 }), false);
  assert.equal(validApplyAsk(null), false);
});

test('the same press has the same key, and is recorded once', () => {
  const a = applyKey({ partId: 'p', action: 'applyDamage', index: 0 });
  assert.equal(a, applyKey({ partId: 'p', action: 'applyDamage', index: 0 }));
  assert.notEqual(a, applyKey({ partId: 'p', action: 'applyDamage', index: 1 }));
  assert.notEqual(applyKey({ partId: 'p', action: 'applyEffect', effectId: 'slowed' }), applyKey({ partId: 'p', action: 'applyEffect', effectId: 'dazed' }));
  assert.equal(alreadyApplied([a], a), true);
  assert.equal(alreadyApplied(undefined, a), false);
});
