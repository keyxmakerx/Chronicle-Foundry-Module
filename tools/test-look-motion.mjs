#!/usr/bin/env node
/**
 * The Steel banner's ripple filter is put in the page once, and every looping
 * painted layer is gated off for Calm, Off and reduced motion.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { CLOTH_FILTER_ID, CLOTH_HOST_ID, clothFilterMarkup, ensureClothFilter } from '../scripts/_look-motion.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(resolve(ROOT, p), 'utf8');

function fakeDoc() {
  const html = [];
  return {
    html,
    body: { insertAdjacentHTML: (_where, markup) => html.push(markup) },
    getElementById: (id) => (html.some((m) => m.includes(`id="${id}"`)) ? {} : null),
  };
}

test('the filter markup carries the id the CSS names and the three primitives', () => {
  const m = clothFilterMarkup();
  assert.match(m, new RegExp(`<filter id="${CLOTH_FILTER_ID}"`));
  assert.match(m, new RegExp(`id="${CLOTH_HOST_ID}"`));
  for (const p of ['feTurbulence', 'feOffset', 'feDisplacementMap']) assert.ok(m.includes(p), p);
  assert.ok(read('styles/hero-look-steel.css').includes(`url(#${CLOTH_FILTER_ID})`));
});

test('ensureClothFilter adds the filter once however often it is called', () => {
  const doc = fakeDoc();
  assert.equal(ensureClothFilter(doc), true);
  assert.equal(ensureClothFilter(doc), false);
  assert.equal(doc.html.length, 1);
});

test('ensureClothFilter does nothing without a document body', () => {
  assert.equal(ensureClothFilter({ body: null, getElementById: () => null }), false);
});

test('every looping layer sits inside the reduced-motion and Calm gate', () => {
  for (const f of ['styles/hero-look-steel.css', 'styles/hero-look-sky.css', 'styles/hero-look-instrument.css', 'styles/hero-look-reliquary.css', 'styles/hero-look-wartable.css', 'styles/npc-look-steel.css']) {
    const css = read(f);
    const i = css.indexOf('Gentle ambient motion');
    assert.ok(i > 0, f);
    const tail = css.slice(i);
    assert.match(tail, /@media \(prefers-reduced-motion: no-preference\)/, f);
    assert.match(tail, /html:not\(\[data-cs-motion="calm"\], \[data-cs-motion="off"\]\)/, f);
    const gateStart = tail.indexOf('html:not(');
    const loops = [...tail.matchAll(/animation:\s*cs-[a-z-]+/g)].map((m) => m.index);
    for (const at of loops) assert.ok(at > gateStart, `${f}: a loop is outside the gate`);
  }
});
