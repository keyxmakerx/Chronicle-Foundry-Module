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

import { holdBar, guardsClassWrite, HOLD_FRESH_MS } from '../scripts/_level-up-hold.mjs';

test('the bar shows only while the other side holds the hero', () => {
  const now = 1000000;
  const held = { held: true, mine: false, side: 'chronicle', userId: 'u2' };
  assert.deepEqual(holdBar({ state: held, at: now - 1000 }, now), { side: 'chronicle' });
  assert.equal(holdBar({ state: { ...held, mine: true }, at: now }, now), null, 'my own hold');
  assert.equal(holdBar({ state: { ...held, side: 'foundry' }, at: now }, now), null, 'held from Foundry: this side already knows');
  assert.equal(holdBar({ state: { held: false }, at: now }, now), null);
  assert.equal(holdBar({ state: held, at: now - HOLD_FRESH_MS - 1 }, now), null, 'a stale answer guards nothing');
  assert.equal(holdBar(null, now), null);
});

test('a class write is guarded when it changes the class or its level', () => {
  const cls = { type: 'class', name: 'Fury' };
  assert.equal(guardsClassWrite(cls, { system: { level: 3 } }, []), true);
  assert.equal(guardsClassWrite(cls, { system: { levels: 3 } }, []), true);
  assert.equal(guardsClassWrite(cls, { 'system.level': 3 }, []), true);
  assert.equal(guardsClassWrite(cls, { name: 'Censor' }, []), true);
  assert.equal(guardsClassWrite(cls, { img: 'x.webp' }, []), false);
  assert.equal(guardsClassWrite({ type: 'kit' }, { system: { level: 3 } }, []), false);
  assert.equal(guardsClassWrite(cls, { system: { level: 3 } }, [{ key: 'level', foundry_item_fields: { level: 'system.rank' } }]), true);
  assert.equal(guardsClassWrite(cls, { system: { rank: 2 } }, [{ key: 'level', foundry_item_fields: { level: 'system.rank' } }]), true);
});
