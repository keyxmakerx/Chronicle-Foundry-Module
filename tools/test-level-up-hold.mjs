#!/usr/bin/env node
/**
 * The level-up hold, module side: what a relayed request may say, which
 * Chronicle call it becomes, and how an answer reads. No Foundry needed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { HOLD_MESSAGE, HEARTBEAT_MS, sanitizeHoldRequest, planHoldCall, holdOutcome } from '../scripts/_level-up-hold.mjs';

test('a relayed request is rebuilt from known fields, and a player never takes over', () => {
  const req = sanitizeHoldRequest({ type: HOLD_MESSAGE, requestId: 'r1', action: 'take', characterId: 'e1', takeover: true, actingUserId: 'gm', side: 'chronicle' });
  assert.deepEqual(req, { requestId: 'r1', action: 'take', characterId: 'e1' });
  assert.equal(sanitizeHoldRequest({ requestId: 'r1', action: 'status', characterId: 'e1' }).action, 'status');
});

test('a malformed request is dropped', () => {
  assert.equal(sanitizeHoldRequest(null), null);
  assert.equal(sanitizeHoldRequest({ requestId: 'r1', action: 'steal', characterId: 'e1' }), null);
  assert.equal(sanitizeHoldRequest({ requestId: '', action: 'take', characterId: 'e1' }), null);
  assert.equal(sanitizeHoldRequest({ requestId: 'r1', action: 'take', characterId: '../x' }), null);
  assert.equal(sanitizeHoldRequest({ requestId: 'r1', action: 'take', characterId: 'a'.repeat(100) }), null);
});

test('each action becomes one Chronicle call, as Foundry', () => {
  assert.deepEqual(planHoldCall({ action: 'take', characterId: 'e1' }, 'u1'), { method: 'POST', path: '/entities/e1/levelup-hold', body: { actingUserId: 'u1', side: 'foundry' } });
  assert.deepEqual(planHoldCall({ action: 'renew', characterId: 'e1' }, 'u1'), { method: 'PUT', path: '/entities/e1/levelup-hold', body: { actingUserId: 'u1', side: 'foundry' } });
  assert.deepEqual(planHoldCall({ action: 'release', characterId: 'e1' }, 'u1'), { method: 'DELETE', path: '/entities/e1/levelup-hold', body: { actingUserId: 'u1' } });
  assert.deepEqual(planHoldCall({ action: 'status', characterId: 'e1' }, 'u1'), { method: 'GET', path: '/entities/e1/levelup-hold?actingUserId=u1', body: null });
});

test('the GM acts as the key holder and may take over', () => {
  assert.deepEqual(planHoldCall({ action: 'take', characterId: 'e1', takeover: true }, null, true), { method: 'POST', path: '/entities/e1/levelup-hold', body: { side: 'foundry', takeover: true } });
  assert.equal(planHoldCall({ action: 'take', characterId: 'e1', takeover: true }, 'u1', false).body.takeover, undefined, 'a player cannot ask');
});

test('an answer reads as one of a few outcomes', () => {
  assert.equal(holdOutcome({ status: 200, body: { held: true, mine: true } }), 'mine');
  assert.equal(holdOutcome({ status: 409, body: null }), 'other');
  assert.equal(holdOutcome({ status: 403, body: null }), 'refused');
  assert.equal(holdOutcome({ status: 404, body: null }), 'absent', 'an older Chronicle has no hold: carry on without one');
  assert.equal(holdOutcome({ status: 503, body: null }), 'unreachable');
  assert.equal(holdOutcome({ status: 504, body: null }), 'unreachable');
  assert.equal(holdOutcome(null), 'unreachable');
  assert.equal(holdOutcome({ status: 200, body: { held: false } }), 'free');
});

test('the heartbeat is well inside the hold', () => {
  assert.ok(HEARTBEAT_MS <= 30000);
});
