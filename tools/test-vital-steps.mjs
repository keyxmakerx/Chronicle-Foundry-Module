#!/usr/bin/env node
/**
 * The hero sheet's quick minus and plus (scripts/vital-steps.mjs and its pure
 * rules in scripts/_vital-steps.mjs): which numbers get them, how far each may
 * step, that a run of presses is one update, and that the sheet wires them for
 * heroes only and saves a waiting run on close. The update carries no
 * syncOptions, so actor sync sends it to Chronicle like a typed number and
 * Chronicle's sheet history records it.
 *
 * Run: `node --test tools/test-vital-steps.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STEP_FIELDS, STEP_PAUSE_MS, clampStep, currentOf, pressStep, runUpdate, stepLimits } from '../scripts/_vital-steps.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const SYSTEM = { stamina: { value: 18, max: 18 }, recoveries: { value: 8, max: 8 }, hero: { primary: { value: 0 }, surges: 0 } };

test('Stamina, Recoveries, the heroic resource and Surges get the buttons, by the names Draw Steel reads', () => {
  assert.deepEqual([...STEP_FIELDS], ['system.stamina.value', 'system.recoveries.value', 'system.hero.primary.value', 'system.hero.surges']);
  for (const look of ['chronicle', 'hall', 'steel', 'glass', 'gilded', 'sky']) {
    const tpl = read(`templates/hero-looks/${look}/stats.hbs`);
    for (const path of STEP_FIELDS) {
      const field = { 'system.stamina.value': 'stamina.fields.value', 'system.recoveries.value': 'recoveries.fields.value', 'system.hero.primary.value': 'hero.fields.primary.fields.value', 'system.hero.surges': 'hero.fields.surges' }[path];
      assert.ok(tpl.includes(`formInput systemFields.${field} `), `${look} draws ${path} as a field`);
    }
  }
});

test('the pause matches Chronicle\'s sheet', () => {
  assert.equal(STEP_PAUSE_MS, 450);
});

test('Stamina stops at its maximum and at minus half of it; Recoveries at 0 and theirs; Surges at 0; the resource is open', () => {
  assert.deepEqual(stepLimits(SYSTEM, 'system.stamina.value'), { min: -9, max: 18 });
  assert.deepEqual(stepLimits({ stamina: { max: 27 } }, 'system.stamina.value'), { min: -13, max: 27 });
  assert.deepEqual(stepLimits({ stamina: {} }, 'system.stamina.value'), { min: null, max: null });
  assert.deepEqual(stepLimits(SYSTEM, 'system.recoveries.value'), { min: 0, max: 8 });
  assert.deepEqual(stepLimits({ recoveries: {} }, 'system.recoveries.value'), { min: 0, max: null });
  assert.deepEqual(stepLimits(SYSTEM, 'system.hero.surges'), { min: 0, max: null });
  assert.deepEqual(stepLimits(SYSTEM, 'system.hero.primary.value'), { min: null, max: null });
  assert.equal(clampStep(-4, { min: null, max: null }), -4, 'a resource may go below 0');
  assert.equal(clampStep(19, { min: -9, max: 18 }), 18);
  assert.equal(clampStep(-10, { min: -9, max: 18 }), -9);
});

test('currentOf reads the prepared number, 0 when unset', () => {
  assert.equal(currentOf(SYSTEM, 'system.recoveries.value'), 8);
  assert.equal(currentOf(SYSTEM, 'system.hero.surges'), 0);
  assert.equal(currentOf({}, 'system.hero.primary.value'), 0);
});

test('a run of presses on one number is one update from where it started', () => {
  const lim = stepLimits(SYSTEM, 'system.recoveries.value');
  let { run, flush } = pressStep(null, 'system.recoveries.value', -1, 8, lim);
  assert.equal(flush, null);
  ({ run } = pressStep(run, 'system.recoveries.value', -1, 8, lim));
  ({ run } = pressStep(run, 'system.recoveries.value', -1, 8, lim));
  assert.deepEqual(run, { path: 'system.recoveries.value', from: 8, to: 5 });
  assert.deepEqual(runUpdate(run), { 'system.recoveries.value': 5 });
});

test('presses past a limit stay at it, and a run that ends where it began saves nothing', () => {
  const lim = stepLimits(SYSTEM, 'system.recoveries.value');
  let { run } = pressStep(null, 'system.recoveries.value', 1, 8, lim);
  assert.equal(run.to, 8);
  assert.equal(runUpdate(run), null);
  ({ run } = pressStep(null, 'system.hero.surges', 1, 0, stepLimits(SYSTEM, 'system.hero.surges')));
  ({ run } = pressStep(run, 'system.hero.surges', -1, 0, stepLimits(SYSTEM, 'system.hero.surges')));
  assert.equal(runUpdate(run), null);
});

test('a press on another number hands back the old run to save first', () => {
  const { run } = pressStep(null, 'system.hero.surges', 1, 0, { min: 0, max: null });
  const next = pressStep(run, 'system.stamina.value', -1, 18, stepLimits(SYSTEM, 'system.stamina.value'));
  assert.deepEqual(next.flush, { path: 'system.hero.surges', from: 0, to: 1 });
  assert.deepEqual(next.run, { path: 'system.stamina.value', from: 18, to: 17 });
});

test('the sheet wires the buttons after each draw and saves a waiting run on close', () => {
  const sheet = read('scripts/hero-looks.mjs');
  assert.match(sheet, /import \{ closeVitalSteps, wireVitalSteps \} from '\.\/vital-steps\.mjs';/);
  assert.match(sheet, /_onRender[\s\S]*wireVitalSteps\(this\)/);
  assert.match(sheet, /_onClose\(options\) \{[\s\S]*closeVitalSteps\(this\)[\s\S]*super\._onClose/);
});

test('heroes only, in play, for an editor; an ordinary update so sync sends it; the buttons stay out of the tab order', () => {
  const src = read('scripts/vital-steps.mjs');
  assert.match(src, /type === 'hero' && app\.isEditable && app\.isPlayMode !== false && !app\.folded && !app\.document\?\.limited/);
  assert.match(src, /actor\.update\(\{ \[path\]: to \}\)/);
  assert.doesNotMatch(src.replace(/\/\*[\s\S]*?\*\//g, ''), /syncOptions|APPLY_OPTION/, 'a quick change is the player\'s edit, so it syncs');
  assert.match(src, /tabIndex = -1/);
  // Reopening a sheet draws a new window, so the listener follows the element, not a once-only flag.
  assert.match(src, /if \(s\.root !== root\) \{\s*s\.root = root;\s*root\.addEventListener\('click'/);
  assert.match(src, /input\.disabled \|\| input\.readOnly/, 'a field an active effect locks gets no buttons');
  // A label labels its first button when it has no `for`, which would make its words press the minus.
  assert.match(src, /own\.htmlFor = input\.id/);
  // The line's words are text, never markup: the resource name is the hero's own.
  assert.match(src, /words\.textContent = text/);
  assert.doesNotMatch(src, /innerHTML/);
});

test('every look themes the buttons and the line, and the strings exist', () => {
  for (const look of ['hall', 'steel', 'glass', 'gilded', 'sky']) {
    const css = read(`styles/hero-look-${look}.css`);
    assert.match(css, new RegExp(`\\[data-cs-look="${look}"\\] \\.cs-step:hover`), look);
    assert.match(css, new RegExp(`\\[data-cs-look="${look}"\\] > \\.cs-step-note`), look);
  }
  const base = read('styles/hero-looks.css');
  assert.match(base, /\.cs-step-cell:hover \.cs-step \{ opacity: 1; pointer-events: auto; \}/);
  const steps = JSON.parse(read('lang/en.json')).CHRONICLE.HeroSheet.Steps;
  for (const k of ['Less', 'More', 'Line', 'PutBack', 'Undo', 'Failed']) assert.ok(steps[k], k);
  assert.equal(steps.Line, '{name} {from} → {to}');
});
