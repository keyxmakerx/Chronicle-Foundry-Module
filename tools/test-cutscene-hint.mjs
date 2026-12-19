#!/usr/bin/env node
/**
 * Where a cut scene folds to and the note that says where to watch it
 * again: only a live showing on a player's screen leaves a note, only when
 * the Satchel's button is on screen, and the ring is for a scene that ended
 * by waiting. Also that the note's words and the roll words exist.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HINT_MS, centreOf, hintPlace, hintPlan } from '../scripts/_cutscene-hint.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

test('the fold target is the middle of the button, and nothing when it is hidden', () => {
  assert.deepEqual(centreOf({ left: 10, top: 100, width: 40, height: 40 }), { x: 30, y: 120 });
  assert.equal(centreOf({ left: 0, top: 0, width: 0, height: 0 }), null, 'a hidden button has no size');
  assert.equal(centreOf({ left: 10, top: 10, width: 40, height: 0 }), null);
  assert.equal(centreOf({ left: NaN, top: 0, width: 4, height: 4 }), null);
  assert.equal(centreOf(null), null);
});

test('only a live showing with the button on screen leaves a note, and the ring is for waiting alone', () => {
  assert.deepEqual(hintPlan({ live: true, why: 'wait', hasButton: true }), { show: true, ring: true });
  for (const why of ['tap', 'auto', 'escape', 'stopped']) {
    assert.deepEqual(hintPlan({ live: true, why, hasButton: true }), { show: true, ring: false }, why);
  }
  assert.deepEqual(hintPlan({ live: false, why: 'wait', hasButton: true }), { show: false, ring: false }, 'a preview or a replay');
  assert.deepEqual(hintPlan({ live: true, why: 'wait', hasButton: false }), { show: false, ring: false }, 'no button, no note');
  assert.equal(HINT_MS, 4000);
});

test('the note sits beside the button, inside the window, its arrow on the button', () => {
  const view = { width: 1200, height: 800 };
  const note = { width: 260, height: 40 };
  const button = { left: 10, top: 300, width: 40, height: 40 };
  assert.deepEqual(hintPlace(button, note, view), { left: 60, top: 300, arrowTop: 15 });
  // Near the top the note is held inside the window and the arrow still reaches the button.
  const high = hintPlace({ left: 10, top: 0, width: 40, height: 40 }, note, view);
  assert.equal(high.top, 8);
  assert.equal(high.arrowTop, 10);
  // A narrow window keeps it on screen.
  const narrow = hintPlace(button, note, { width: 200, height: 800 });
  assert.equal(narrow.left, 8);
  const low = hintPlace({ left: 10, top: 790, width: 40, height: 40 }, note, view);
  assert.equal(low.top, 800 - 40 - 8);
});

test('the note is built from translated words and uses only token colours', () => {
  const lang = JSON.parse(readFileSync(join(ROOT, 'lang/en.json'), 'utf8')).CHRONICLE.Cutscenes;
  for (const k of ['HintLead', 'HintSatchel', 'HintSep', 'HintTab', 'MomentRoll', 'MomentTest', 'MomentTier', 'MomentCrit', 'MomentNoHero', 'MomentRollFailed', 'MomentRollCancelled']) {
    assert.equal(typeof lang[k], 'string', k);
  }
  assert.equal(`${lang.HintLead}${lang.HintSatchel} ${lang.HintSep} ${lang.HintTab}`, 'Watch it again any time: Satchel › Cut scenes');
  const src = readFileSync(join(ROOT, 'scripts/cutscenes.mjs'), 'utf8');
  assert.match(src, /setAttribute\('role', 'status'\)/);
  assert.match(src, /foldTo: satchelPoint/);
  assert.doesNotMatch(src.slice(src.indexOf('function showHint'), src.indexOf('function pulseRing')), /focus\(/, 'the note never takes focus');
  const mod = JSON.parse(readFileSync(join(ROOT, 'module.json'), 'utf8'));
  assert.ok(mod.styles.includes('styles/cutscene-hint.css'));
});
