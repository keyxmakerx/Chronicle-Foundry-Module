#!/usr/bin/env node
/**
 * Effects in a fight: which effects become circles, how much of an end-of-turn
 * effect is left, who may change one, and that the bar and picker escape
 * every word and offer only what this person may do.
 *
 * Run: `node --test tools/test-fight-effects.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cssUrl, circleHtml, circlesOf, effectEndFor, endOf, expiryFor, fxBarHtml, mayAddOn, mayChangeEffect, pickerHtml, ringLeft,
} from '../scripts/_fight-effects.mjs';
import { effectRestorePlan } from '../scripts/_fight-practice.mjs';

const t = (key, data) => (data ? `${key}:${JSON.stringify(data)}` : key);
const statuses = [
  { id: 'slowed', name: 'Slowed', img: 'snail.svg', order: 2 },
  { id: 'winded', name: 'Winded', img: 'w.svg', order: 4 },
  { id: 'dead', name: 'Dead', img: 'd.svg', order: 0 },
  { id: 'dying', name: 'Dying', img: 'y.svg', hud: false },
];

test("endings follow the system's expiry events both ways", () => {
  assert.equal(endOf('turnEnd'), 'turn');
  assert.equal(endOf('save'), 'save');
  assert.equal(endOf('combatEnd'), 'encounter');
  assert.equal(endOf(''), 'none');
  assert.equal(endOf(undefined), 'none');
  assert.equal(effectEndFor('turn'), 'turn');
  assert.equal(effectEndFor('none'), '');
  assert.equal(expiryFor('save'), 'save');
  assert.equal(expiryFor('none'), null);
});

test('statuses the sheet sets itself stay out; other effects keep their own name and picture', () => {
  const c = circlesOf([
    { id: 'a', statuses: ['slowed'], expiry: 'save', by: 'Stalker' },
    { id: 'b', statuses: ['winded'] },
    { id: 'c', statuses: ['dead'] },
    { id: 'y', statuses: ['dying'] },
    { id: 'd', name: 'Damage weakness 5', img: 'x.webp', statuses: [], expiry: 'combatEnd' },
  ], statuses);
  assert.deepEqual(c.map((x) => x.id), ['a', 'd']);
  assert.equal(c[0].name, 'Slowed');
  assert.equal(c[0].status, 'slowed');
  assert.equal(c[0].end, 'save');
  assert.equal(c[1].status, null);
  assert.equal(c[1].end, 'encounter');
});

test("an end-of-turn ring empties as the creature's own turn comes closer", () => {
  const faces = [{ id: 'a', when: 'done' }, { id: 'b', when: 'now' }, { id: 'c', when: 'next' }, { id: 'd', when: 'later' }];
  assert.ok(ringLeft('turn', faces, 'b') < ringLeft('turn', faces, 'c'));
  assert.ok(ringLeft('turn', faces, 'c') < ringLeft('turn', faces, 'd'));
  // Already acted this round: it lasts through next round's turn.
  assert.equal(ringLeft('turn', faces, 'a'), 1);
  assert.equal(ringLeft('save', faces, 'b'), 1);
});

test('the Director changes anything; a player only their own hero, or what their hero caused', () => {
  assert.equal(mayChangeEffect({ gm: true }), true);
  assert.equal(mayChangeEffect({ ownsTarget: true }), true);
  assert.equal(mayChangeEffect({ ownsSource: true }), true);
  assert.equal(mayChangeEffect({}), false);
  assert.equal(mayAddOn({ gm: true, side: 'foes' }), true);
  assert.equal(mayAddOn({ ownsTarget: true, side: 'heroes' }), true);
  assert.equal(mayAddOn({ ownsTarget: true, side: 'foes' }), false);
  assert.equal(mayAddOn({ ownsTarget: false, side: 'heroes' }), false);
});

test('a circle escapes its name and picture', () => {
  const html = circleHtml({ id: 'x', status: null, name: '<img src=x onerror=1>', img: "a.svg')/**/;x:url('", end: 'none', by: '', colour: '#fff' }, 1, { label: '<b>' });
  assert.ok(!html.includes('<img src=x'));
  // The browser decodes entities in a style attribute, so the path itself must hold no quote or bracket.
  const url = html.match(/url\('([^']*)'\)/)?.[1] ?? '';
  assert.equal(url, 'a.svg%27%29/**/;x:url%28%27');
  assert.ok(html.includes('&lt;b&gt;'));
});

test('a picture path with a space still works', () => {
  assert.equal(cssUrl('icons/my file.svg'), 'icons/my%20file.svg');
});

const circle = { id: 'e1', status: 'slowed', name: 'Slowed', img: 'snail.svg', end: 'turn', by: '', colour: '#4aa3c9' };
const faces = [{ id: 'u1', when: 'now', img: 'a.webp', name: 'Tyne' }, { id: 'u2', when: 'next', img: '', name: '<script>' }];

test('the bar offers Take it off and the endings only where the person may change it', () => {
  const may = fxBarHtml({ name: 'Tyne', unitId: 'u1', rows: [{ creature: 'Tyne', circle, may: true, effectKey: 'c1:e1' }], faces, sel: 'c1:e1', adding: null }, t);
  assert.ok(may.includes('data-tr="fxoff"'));
  assert.ok(may.includes('data-tr="fxend"'));
  const not = fxBarHtml({ name: 'Tyne', unitId: 'u1', rows: [{ creature: 'Tyne', circle, may: false, effectKey: 'c1:e1' }], faces, sel: 'c1:e1', adding: null }, t);
  assert.ok(!not.includes('data-tr="fxoff"'));
  assert.ok(!not.includes('data-tr="fxend"'));
  assert.ok(!may.includes('<script>'));
});

test('the picker asks which creature in a group, and Put it on waits for a choice', () => {
  const base = { members: [{ id: 'm1', name: 'Stalker 1' }, { id: 'm2', name: 'Stalker 2' }], member: null, statuses, status: 'slowed', end: 'save' };
  assert.ok(pickerHtml(base, t).includes('data-tr="fxmember"'));
  assert.ok(pickerHtml(base, t).includes('data-tr="fxput" disabled'));
  assert.ok(!pickerHtml({ ...base, member: 'm2' }, t).includes('data-tr="fxput" disabled'));
  const one = { ...base, members: [{ id: 'm1', name: 'Tyne' }], status: null };
  assert.ok(!pickerHtml(one, t).includes('data-tr="fxmember"'));
  assert.ok(pickerHtml(one, t).includes('data-tr="fxput" disabled'));
});

test('ending a practice removes gained effects, puts lost ones back and resets changed endings', () => {
  const before = [
    { _id: 'kept', duration: { expiry: 'save' }, disabled: false },
    { _id: 'lost', duration: { expiry: 'turnEnd' }, disabled: false },
    { _id: 'same', duration: { expiry: '' }, disabled: false },
  ];
  const now = [
    { id: 'kept', duration: { expiry: 'combatEnd' }, disabled: false },
    { id: 'same', duration: { expiry: '' }, disabled: false },
    { id: 'new', duration: {}, disabled: false },
  ];
  const plan = effectRestorePlan(before, now);
  assert.deepEqual(plan.remove, ['new']);
  assert.deepEqual(plan.add.map((e) => e._id), ['lost']);
  assert.deepEqual(plan.reset, [{ _id: 'kept', duration: { expiry: 'save' }, start: {}, disabled: false }]);
});

test('an older snapshot of ids only still removes what practice added, and puts nothing back', () => {
  const plan = effectRestorePlan(['a'], [{ id: 'a' }, { id: 'b' }]);
  assert.deepEqual(plan, { remove: ['b'], add: [], reset: [] });
});
