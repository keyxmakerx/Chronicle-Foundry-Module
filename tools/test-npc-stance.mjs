#!/usr/bin/env node
/**
 * An NPC's stance on its Chronicle page and its Foundry token disposition.
 *
 * Run: `node --test tools/test-npc-stance.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DISPOSITION, stanceField, dispositionFor, stanceFor, startingDisposition } from '../scripts/_npc-stance.mjs';

test('stanceField finds the stance among a category fields', () => {
  assert.equal(stanceField(undefined), null);
  assert.equal(stanceField([{ key: 'race' }, { key: 'faction' }]), null);
  assert.deepEqual(stanceField([{ key: 'race' }, { key: 'Stance', options: ['Ally', 'Foe'] }]), { key: 'Stance', options: ['Ally', 'Foe'] });
  assert.deepEqual(stanceField([{ key: 'attitude' }]), { key: 'attitude', options: [] });
  assert.equal(stanceField([{ key: 'disposition' }, { key: 'stance' }]).key, 'stance', 'stance wins over the others');
});

test('dispositionFor reads the GM wording', () => {
  const cases = [
    [{ stance: 'Friendly' }, DISPOSITION.FRIENDLY],
    [{ stance: ' ally ' }, DISPOSITION.FRIENDLY],
    [{ stance: 'Neutral' }, DISPOSITION.NEUTRAL],
    [{ stance: 'Enemy' }, DISPOSITION.HOSTILE],
    [{ attitude: 'hostile' }, DISPOSITION.HOSTILE],
    [{ stance: 'Hidden' }, DISPOSITION.SECRET],
    [{ stance: '' }, null],
    [{ stance: 'grumpy' }, null],
    [{ stance: 3 }, null],
    [{}, null],
    [null, null],
  ];
  for (const [data, want] of cases) assert.equal(dispositionFor(data), want, JSON.stringify(data));
  assert.equal(dispositionFor({ stance: 'Foe', mood: 'Friendly' }, 'mood'), DISPOSITION.FRIENDLY, 'a named key is the only one read');
});

test('stanceFor keeps the GM option wording', () => {
  assert.equal(stanceFor(DISPOSITION.HOSTILE, ['Ally', 'Neutral', 'Foe']), 'Foe');
  assert.equal(stanceFor(DISPOSITION.FRIENDLY, ['Ally', 'Foe']), 'Ally');
  assert.equal(stanceFor(DISPOSITION.SECRET), 'Hidden');
  assert.equal(stanceFor(DISPOSITION.NEUTRAL), 'Neutral', 'no options: the plain name');
  assert.equal(stanceFor(DISPOSITION.SECRET, ['Ally', 'Neutral', 'Foe']), null, 'no matching option: nothing written');
  assert.equal(stanceFor(7), null);
});

test('a new NPC with no stance starts Neutral, never Hostile', () => {
  assert.equal(startingDisposition({}), DISPOSITION.NEUTRAL);
  assert.equal(startingDisposition({ stance: 'Enemy' }), DISPOSITION.HOSTILE);
});

test('nameplates: friends and neutrals show their name on hover, enemies and Hidden NPCs never, and otherwise the GM choice stays', async () => {
  const { startingNameplate, nameplateChange, NAMEPLATE } = await import('../scripts/_npc-stance.mjs');
  assert.equal(startingNameplate(DISPOSITION.NEUTRAL), NAMEPLATE.HOVER);
  assert.equal(startingNameplate(DISPOSITION.FRIENDLY), NAMEPLATE.HOVER);
  assert.equal(startingNameplate(DISPOSITION.HOSTILE), NAMEPLATE.NONE);
  assert.equal(startingNameplate(DISPOSITION.SECRET), NAMEPLATE.NONE);
  assert.equal(nameplateChange(DISPOSITION.FRIENDLY, DISPOSITION.SECRET), NAMEPLATE.NONE);
  assert.equal(nameplateChange(DISPOSITION.NEUTRAL, DISPOSITION.HOSTILE), NAMEPLATE.NONE);
  assert.equal(nameplateChange(DISPOSITION.HOSTILE, DISPOSITION.FRIENDLY), NAMEPLATE.HOVER);
  assert.equal(nameplateChange(DISPOSITION.HOSTILE, DISPOSITION.SECRET), null, 'both unnamed: left alone');
  assert.equal(nameplateChange(DISPOSITION.FRIENDLY, DISPOSITION.NEUTRAL), null, 'both named: left alone');
  assert.equal(nameplateChange(undefined, DISPOSITION.HOSTILE), NAMEPLATE.NONE);
});

test('the GM-only true stance is never read: tokens show only what players believe', () => {
  assert.equal(stanceField([{ key: 'stance_truth', options: ['Hostile'] }]), null);
  assert.equal(stanceField([{ key: 'stance_truth' }, { key: 'stance' }]).key, 'stance');
  assert.equal(dispositionFor({ stance: 'Friendly', stance_truth: 'Hostile' }), DISPOSITION.FRIENDLY);
  assert.equal(dispositionFor({ stance_truth: 'Hostile' }), null);
});
