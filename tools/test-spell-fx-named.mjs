#!/usr/bin/env node
/**
 * The abilities Chronicle's list names: the board plays the look the Effects
 * tab previews, unless someone picked a spell or a blow for that ability, and
 * the list is asked before an ability's own words.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { namedLook } from '../scripts/_spell-fx-named.mjs';
import { LEVEL1_LOOKS, level1For } from '../scripts/_spell-fx-level1.mjs';
import { spellFor } from '../scripts/_spell-fx.mjs';
import { LOOKS } from '../vendor/chronicle/hero_styles.js';

test('a named ability plays the look on the list, not the one its words or damage suggest', () => {
  const offer = { distanceType: 'ranged', keywords: ['Magic', 'Ranged', 'Strike'], name: 'Sacrificial Offer' };
  assert.ok(spellFor({ ...offer, damageTypes: ['corruption'] }), 'its damage alone would throw a spell');
  assert.equal(namedLook('Sacrificial Offer'), 'curse');
  const defend = { distanceType: 'self', name: 'Defend', text: 'Ability rolls against you take a bane.' };
  assert.equal(level1For(defend), 'curse', 'its words alone would curse someone');
  assert.equal(namedLook('Defend'), 'ward');
});

test('capitals, spaces and the kind of apostrophe do not matter; an unlisted name has no look', () => {
  assert.equal(namedLook("  warrior's   PRAYER "), 'ward');
  assert.equal(namedLook('Warrior’s Prayer'), 'ward');
  for (const name of ['Sword Slash', '', null, undefined, 7]) assert.equal(namedLook(name), null, String(name));
});

test('every look the list can name is one the board draws', () => {
  const drawn = [...LEVEL1_LOOKS, 'blade'];
  for (const look of Object.keys(LOOKS)) assert.ok(drawn.includes(look), look);
});

test('a spell or a blow picked for the ability stands against the list', () => {
  const key = 'sacrificial offer';
  assert.equal(namedLook('Sacrificial Offer', { campaign: { abilities: { [key]: { spell: 'bolt-fire' } } } }), null);
  assert.equal(namedLook('Sacrificial Offer', { campaign: { abilities: { [key]: { blow: 'blunt' } } } }), null);
  assert.equal(namedLook('Sacrificial Offer', { campaign: { abilities: { [key]: { style: 'grave' } } } }), 'curse', 'a style is not another look');
  assert.equal(namedLook('Sacrificial Offer', { campaign: { abilities: { [key]: { spell: 'bolt-fier', blow: 'hamer' } } } }), 'curse', 'a typo picks nothing');
  const hero = { hero: true, looks: { [key]: { spell: 'bolt-fire' } } };
  assert.equal(namedLook('Sacrificial Offer', { caster: hero }), null);
  assert.equal(namedLook('Sacrificial Offer', { caster: hero, campaign: { offered: { spell: ['bolt-frost'] } } }), 'curse', 'a hero\'s pick the campaign no longer offers');
});

test('the board asks the list first, then the spell or blow, and never another guess at a named ability', async () => {
  const src = await readFile(new URL('../scripts/spell-fx.mjs', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('function onMessage('), src.indexOf('/** How far apart two tokens'));
  const first = fn.indexOf('if (named && queueLevel1(item, named,');
  assert.ok(first > 0 && first < fn.indexOf("if (guess === 'mind')") && first < fn.indexOf('queueBlow('));
  assert.match(fn, /\|\| \(!named && queueLevel1\(item, guess,/);
});
