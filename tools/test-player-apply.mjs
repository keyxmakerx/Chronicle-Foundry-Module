#!/usr/bin/env node
/**
 * A player's ask to apply their own hit: only well-formed asks pass, and
 * each button has one key, so the same press is applied once.
 *
 * Run: `node --test tools/test-player-apply.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { alreadyApplied, applyKey, damageFigure, targetAllowed, validApplyAsk } from '../scripts/_player-apply.mjs';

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

test('only a card as it was made is applied: an edited target, tier or total is refused', async () => {
  const { cardMatches, cardPrint } = await import('../scripts/_player-apply.mjs');
  const made = cardPrint({ abilityUuid: 'A', targetUuid: 'T', tier: 2, rolls: [{ total: 7 }] });
  const dmg = { action: 'applyDamage', index: 0 };
  assert.equal(cardMatches(made, cardPrint({ abilityUuid: 'A', targetUuid: 'T', tier: 2, rolls: [{ total: 7 }] }), dmg), true);
  assert.equal(cardMatches(made, cardPrint({ abilityUuid: 'A', targetUuid: 'X', tier: 2, rolls: [{ total: 7 }] }), dmg), false);
  assert.equal(cardMatches(made, cardPrint({ abilityUuid: 'A', targetUuid: 'T', tier: 3, rolls: [{ total: 7 }] }), dmg), false);
  assert.equal(cardMatches(made, cardPrint({ abilityUuid: 'A', targetUuid: 'T', tier: 2, rolls: [{ total: 70 }] }), dmg), false);
  // A roll added since may follow, but only an original one is applied.
  const more = cardPrint({ abilityUuid: 'A', targetUuid: 'T', tier: 2, rolls: [{ total: 7 }, { total: 99 }] });
  assert.equal(cardMatches(made, more, dmg), true);
  assert.equal(cardMatches(made, more, { action: 'applyDamage', index: 1 }), false);
  // A card made before the Director's page loaded was never seen.
  assert.equal(cardMatches(undefined, made, dmg), false);
});

const monster = { sceneId: 'sceneA', hidden: false, actorUuid: 'Scene.sceneA.Token.t1.Actor.m1' };
const hit = { speakerSceneId: 'sceneA', targetUuid: monster.actorUuid, action: 'applyDamage', otherPlayerOwns: false, senderSeesScene: true };

test('a forged card cannot reach a hidden monster', () => {
  assert.equal(targetAllowed(monster, hit), true);
  assert.equal(targetAllowed({ ...monster, hidden: true }, hit), false);
});

test('a forged card cannot reach a creature on another scene, or one with no token', () => {
  assert.equal(targetAllowed({ ...monster, sceneId: 'sceneB' }, hit), false);
  assert.equal(targetAllowed(null, hit), false);
  assert.equal(targetAllowed(monster, { ...hit, speakerSceneId: undefined }), false);
  assert.equal(targetAllowed(monster, { ...hit, targetUuid: 'Actor.other' }), false);
});

test('a forged card cannot damage another player\'s hero, but may give or put on what the ability allows', () => {
  const ally = { ...hit, otherPlayerOwns: true };
  assert.equal(targetAllowed(monster, ally), false);
  assert.equal(targetAllowed(monster, { ...ally, action: 'applyEffect' }), true);
  assert.equal(targetAllowed(monster, { ...ally, action: 'gainResource' }), true);
});

test('a forged 9999 roll applies the ability\'s own figure, never the card\'s', () => {
  assert.equal(damageFigure(9999, { value: 7, exact: true }), 7);
  assert.equal(damageFigure(9999, { value: 12, exact: false }), 12);
  assert.equal(damageFigure(5, { value: 12, exact: false }), 5);
  assert.equal(damageFigure(-3, { value: 12, exact: false }), 0);
  assert.equal(damageFigure(5, { value: Number.NaN, exact: true }), null);
});

test('a forged card cannot name a scene the sender cannot see', () => {
  assert.equal(targetAllowed(monster, { ...hit, senderSeesScene: false }), false);
  assert.equal(targetAllowed(monster, { ...hit, senderSeesScene: undefined }), false);
});
