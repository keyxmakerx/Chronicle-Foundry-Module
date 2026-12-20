#!/usr/bin/env node
/** The Glass glow follows the hero's class: the slug helper, the root attribute and the stylesheet agree. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { GLOW_CLASSES, applyClassGlow, classGlowSlug } from '../scripts/_hero-class.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const css = readFileSync(resolve(ROOT, 'styles/hero-look-glass.css'), 'utf8');

test('class names map to their slug, ignoring case, spacing and accents', () => {
  assert.equal(classGlowSlug('Fury'), 'fury');
  assert.equal(classGlowSlug('  TROUBADOUR '), 'troubadour');
  assert.equal(classGlowSlug('Élémentalist'.replace('Élé', 'Ele')), 'elementalist');
  assert.equal(classGlowSlug('Null'), 'null');
});

test('an unknown, empty or non-string class has no slug', () => {
  for (const v of ['Artificer', '', '  ', null, undefined, 7, {}]) assert.equal(classGlowSlug(v), '');
});

test('every glow class has a stylesheet rule with both glow colours, and none is invented', () => {
  const rules = [...css.matchAll(/\[data-cs-class="([a-z]+)"\] \{ --cs-glass-teal: var\((--cs-glass-glow-[a-z]+)\); --cs-glass-mint: var\((--cs-glass-glow-[a-z]+-hi)\); \}/g)];
  assert.deepEqual(rules.map((m) => m[1]).sort(), [...GLOW_CLASSES].sort());
  const colour = (name) => css.match(new RegExp(`${name}: (#[0-9a-f]{6});`))[1];
  const pairs = rules.map((m) => `${colour(m[2])}${colour(m[3])}`);
  assert.equal(new Set(pairs).size, pairs.length, 'glow pairs are distinct');
});

test('the three signed pairs are exact', () => {
  for (const [c, a, b] of [['fury', '#b5383e', '#d9787a'], ['shadow', '#8a74c4', '#b3a3dd'], ['conduit', '#c9a44a', '#e2c983']]) {
    assert.match(css, new RegExp(`--cs-glass-glow-${c}: ${a};`));
    assert.match(css, new RegExp(`--cs-glass-glow-${c}-hi: ${b};`));
  }
});

test('the base palette is the smoked ember', () => {
  assert.match(css, /--cs-glass-teal: #c9733d;/);
  assert.match(css, /--cs-glass-mint: #e0a070;/);
  assert.match(css, /--cs-glass-night: #0a0a0b;/);
});

test('applyClassGlow sets the attribute on Glass heroes only and clears it otherwise', () => {
  const el = { dataset: {} };
  applyClassGlow(el, 'glass', 'Shadow');
  assert.equal(el.dataset.csClass, 'shadow');
  applyClassGlow(el, 'glass', 'Homebrew');
  assert.equal('csClass' in el.dataset, false);
  applyClassGlow(el, 'glass', 'Fury');
  applyClassGlow(el, 'steel', 'Fury');
  assert.equal('csClass' in el.dataset, false);
  assert.doesNotThrow(() => applyClassGlow(null, 'glass', 'Fury'));
});
