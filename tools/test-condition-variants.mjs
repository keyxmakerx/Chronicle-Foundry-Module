#!/usr/bin/env node
/**
 * Which look a condition shows: the causing creature's own pick wins, a
 * hero's only when the campaign offers it, then the campaign's look for the
 * ability, its look for that kind of ability, the name guess for restrained, the campaign's look for the
 * condition and last the condition's first look. Also that a page's
 * token_effects become a clean actor flag, and that every extra look draws at
 * every beat without throwing.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { LOOKS } from '../scripts/_condition-looks-draw.mjs';
import { ABILITY_KINDS, LOOK_CATALOGUE, VARIANT_LOOKS, abilityKind, abilityLookKey, pageLooks, pageLooksChange, pickLook } from '../scripts/_condition-variants.mjs';

/** A 2D context that accepts every call. */
function fakeContext() {
  const gradient = { addColorStop() {} };
  return new Proxy({}, {
    get(o, key) {
      if (key in o) return o[key];
      if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => gradient;
      return () => undefined;
    },
    set(o, key, value) { o[key] = value; return true; },
  });
}

test('every looked condition has a catalogue, its own look first', () => {
  assert.deepEqual(Object.keys(LOOK_CATALOGUE).sort(), Object.keys(LOOKS).sort());
  for (const [k, list] of Object.entries(LOOK_CATALOGUE)) {
    assert.ok(list.length >= 1, k);
    assert.equal(new Set(list).size, list.length, `${k} has no repeats`);
  }
  for (const [k, byLook] of Object.entries(VARIANT_LOOKS)) {
    for (const v of Object.keys(byLook)) assert.ok(LOOK_CATALOGUE[k].includes(v), `${k}/${v} is in the catalogue`);
  }
});

test('ability keys match Chronicle: lower case, one space, nothing too long', () => {
  assert.equal(abilityLookKey('  Repent!   Now '), 'repent! now');
  assert.equal(abilityLookKey(''), '');
  assert.equal(abilityLookKey(null), '');
  assert.equal(abilityLookKey('x'.repeat(81)), '');
});

test('with nothing chosen a condition shows its own look', () => {
  for (const [k, list] of Object.entries(LOOK_CATALOGUE)) {
    if (k === 'restrained') continue;
    assert.equal(pickLook(k), list[0]);
  }
  assert.equal(pickLook('prone'), undefined);
});

test('the order: creature pick, campaign ability, guess, campaign default, fallback', () => {
  const campaign = {
    defaults: { dazed: 'sand', restrained: 'lines' },
    abilities: { 'holy word': { dazed: 'stars' } },
  };
  const boss = { looks: { 'holy word': { dazed: 'halo' } }, hero: false };
  assert.equal(pickLook('dazed', { abilityNames: ['Holy Word'], caster: boss, campaign }), 'halo');
  assert.equal(pickLook('dazed', { abilityNames: ['Holy Word'], campaign }), 'stars');
  assert.equal(pickLook('dazed', { abilityNames: ['Slam'], campaign }), 'sand');
  assert.equal(pickLook('restrained', { abilityNames: ['Dolabra and Net'], campaign }), 'net');
  assert.equal(pickLook('restrained', { abilityNames: ['Grab'], campaign }), 'lines');
  assert.equal(pickLook('restrained', { abilityNames: ['Spectral Grasp'], campaign }), 'spectral');
  assert.ok(LOOK_CATALOGUE.restrained.includes('spectral'));
  assert.equal(pickLook('restrained', { abilityNames: ['Grab'], fallback: 'stone' }), 'stone');
  assert.equal(pickLook('restrained', { abilityNames: ['Grab'], campaign: { no_guess: true }, fallback: 'stone' }), 'stone');
  assert.equal(pickLook('restrained', { abilityNames: ['Net'], campaign: { no_guess: true }, fallback: 'stone' }), 'stone');
});

test('a kind of ability: keywords pick one group, and its look sits under the ability’s', () => {
  assert.deepEqual([...ABILITY_KINDS], ['weapon', 'magic', 'psionic', 'other']);
  assert.equal(abilityKind(new Set(['melee', 'strike', 'weapon'])), 'weapon');
  assert.equal(abilityKind(['Magic', 'Weapon']), 'magic');
  assert.equal(abilityKind(new Set(['psionic', 'magic'])), 'psionic');
  assert.equal(abilityKind(new Set(['area'])), 'other');
  assert.equal(abilityKind(null), '');
  assert.equal(abilityKind('weapon'), '');
  const campaign = {
    defaults: { restrained: 'lines' },
    kinds: { weapon: { restrained: 'stone' }, magic: { restrained: 'nonsense' } },
    abilities: { 'iron grip': { restrained: 'manacles' } },
  };
  assert.equal(pickLook('restrained', { abilityNames: ['Iron Grip'], kind: 'weapon', campaign }), 'manacles');
  // The owner's group choice wins over the guess from a net in the name.
  assert.equal(pickLook('restrained', { abilityNames: ['Snare Net'], kind: 'weapon', campaign }), 'stone');
  assert.equal(pickLook('restrained', { abilityNames: ['Snare Net'], kind: 'psionic', campaign }), 'net');
  assert.equal(pickLook('restrained', { abilityNames: ['Grab'], kind: 'magic', campaign }), 'lines');
  assert.equal(pickLook('restrained', { abilityNames: ['Grab'], kind: 'bogus', campaign }), 'lines');
});

test('a hero gets only the looks the campaign offers', () => {
  const hero = { looks: { 'judgment': { dazed: 'halo' } }, hero: true };
  assert.equal(pickLook('dazed', { abilityNames: ['Judgment'], caster: hero, campaign: { offered: { dazed: ['stars'] } } }), 'stars');
  assert.equal(pickLook('dazed', { abilityNames: ['Judgment'], caster: hero, campaign: { offered: { dazed: ['stars', 'halo'] } } }), 'halo');
  assert.equal(pickLook('dazed', { abilityNames: ['Judgment'], caster: hero, campaign: {} }), 'halo', 'no list offers every look');
  assert.equal(pickLook('dazed', { abilityNames: ['Judgment'], caster: hero, campaign: { offered: { dazed: [] } } }), 'stars', 'an empty list offers none');
});

test('unknown looks are ignored, never drawn', () => {
  const c = { looks: { slam: { dazed: 'confetti' } } };
  assert.equal(pickLook('dazed', { abilityNames: ['Slam'], caster: c, campaign: { defaults: { dazed: 'nope' } }, fallback: 'also-no' }), 'stars');
});

test('a page’s token_effects become a clean flag, and only change it when they differ', () => {
  const fields = { token_effects: { ' Holy  Word ': { dazed: 'halo', 'Bad Key': 'x' }, '': { dazed: 'halo' }, junk: 'no' } };
  assert.deepEqual(pageLooks(fields), { 'holy word': { dazed: 'halo' } });
  assert.equal(pageLooks({}), null);
  assert.equal(pageLooks({ token_effects: [] }), null);
  assert.deepEqual(pageLooksChange(fields, null, 'm'), { 'flags.m.effectLooks': { 'holy word': { dazed: 'halo' } } });
  assert.deepEqual(pageLooksChange(fields, { 'holy word': { dazed: 'halo' } }, 'm'), {});
  assert.deepEqual(pageLooksChange({}, null, 'm'), {});
  assert.deepEqual(pageLooksChange({}, { a: { dazed: 'halo' } }, 'm'), { 'flags.m.-=effectLooks': null });
});

test('every extra look draws at every beat and motion level', () => {
  for (const [k, byLook] of Object.entries(VARIANT_LOOKS)) {
    for (const [v, parts] of Object.entries(byLook)) {
      for (const p of [
        { a: 0, l: 0, lt: 0 }, { a: 0.5, l: 0, lt: 1.2 }, { a: 1, l: 0, lt: 9, still: true },
        { a: 1, l: 0.5, lt: 3, end: 'save' }, { a: 1, l: 1, lt: 3, end: 'time' },
      ]) {
        for (const draw of Object.values(parts)) assert.doesNotThrow(() => draw(fakeContext(), { k, ...p }), `${k}/${v}`);
      }
    }
  }
});
