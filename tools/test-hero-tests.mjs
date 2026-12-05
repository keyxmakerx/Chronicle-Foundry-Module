#!/usr/bin/env node
/**
 * Characteristic tests from the Chronicle hero sheet: the panel's figures
 * match what Draw Steel will roll, its markup is escaped and drawn by the
 * ability list's odds code, and the roll hands Draw Steel the skill and pick,
 * sending its window hidden only when its figures are the panel's.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { SKILL_BONUS, testBase } from '../scripts/_ability-odds.mjs';
import { rollTest, sameModifiers, skillChoices, testFigures, testPanelHtml } from '../scripts/hero-tests.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LANG = JSON.parse(readFileSync(resolve(ROOT, 'lang/en.json'), 'utf8'));
const lookup = (key) => key.split('.').reduce((o, k) => (o == null ? o : o[k]), LANG) ?? key;
globalThis.game = {
  i18n: {
    localize: (k) => lookup(k),
    format: (k, data) => String(lookup(k)).replace(/\{(\w+)\}/g, (_, n) => data[n]),
  },
};
globalThis.ds = {
  CONFIG: {
    characteristics: { might: { label: 'Might' }, reason: { label: 'Reason' } },
    skills: { list: { lead: { label: 'Lead' }, alertness: { label: 'Alertness' }, odd: { label: '<b>Odd</b>' } } },
  },
};

function hero({ statuses = [], skills = ['lead', 'alertness'], mods = {} } = {}) {
  return {
    uuid: 'Actor.h',
    statuses: new Set(statuses),
    system: {
      characteristics: { might: { value: 2, edges: 0, banes: 0 }, reason: { value: -1, edges: 1, banes: 0 } },
      skills: { value: new Set(skills), modifiers: mods },
    },
  };
}

test('a test\'s own edges and banes are Draw Steel\'s: the characteristic, weakened, restrained on Might and Agility, the skill', () => {
  assert.deepEqual(testBase({ edges: 1, banes: 0 }, 'reason', new Set()), { edges: 1, banes: 0 });
  assert.deepEqual(testBase({}, 'might', new Set(['weakened'])), { edges: 0, banes: 1 });
  assert.deepEqual(testBase({}, 'might', new Set(['restrained'])), { edges: 0, banes: 1 });
  assert.deepEqual(testBase({}, 'reason', new Set(['restrained'])), { edges: 0, banes: 0 });
  assert.deepEqual(testBase({}, 'reason', new Set(), { edges: 1 }), { edges: 1, banes: 0 });
  assert.deepEqual(testBase(undefined, 'might', undefined), { edges: 0, banes: 0 });
});

test('the skill list is the hero\'s own, by label', () => {
  assert.deepEqual(skillChoices(hero()).map((s) => s.value), ['alertness', 'lead']);
  const named = skillChoices(hero({ mods: { lead: { edges: 1 } } })).find((s) => s.value === 'lead');
  assert.equal(named.extra, '+1 edge', 'a skill\'s own edge is named in the picker');
  const html = testPanelHtml(testFigures(hero(), 'might', ''), { skills: [named] });
  assert.ok(html.includes('Lead (+2, +1 edge)'));
  assert.deepEqual(skillChoices({ system: {} }), []);
});

test('the figures add the skill\'s +2 and Draw Steel\'s own edges', () => {
  const plain = testFigures(hero(), 'might', '');
  assert.equal(plain.name, 'Might test');
  assert.equal(plain.bonus, 2);
  assert.equal(plain.label, '2d10 + 2');
  const skilled = testFigures(hero(), 'might', 'lead');
  assert.equal(skilled.bonus, 2 + SKILL_BONUS);
  const reason = testFigures(hero(), 'reason', '');
  assert.equal(reason.edges, 1);
  assert.equal(reason.label, '2d10 + 1', 'an edge on -1 is +1');
  assert.equal(testFigures(hero(), 'presence', ''), null);
});

test('the panel is escaped and carries what the odds code reads', () => {
  const h = hero({ skills: ['odd'] });
  const html = testPanelHtml(testFigures(h, 'might', ''), { skills: skillChoices(h), odds: true });
  assert.ok(!html.includes('<b>Odd</b>'), 'a skill label is text, never markup');
  assert.ok(html.includes('&lt;b&gt;Odd&lt;/b&gt; (+2)'));
  for (const part of ['data-cs-bonus="2"', 'data-cs-edges="0"', 'data-cs-banes="0"', 'data-cs-crit="19"', 'data-cs-net="0"', 'data-cs-test="might"',
    '<dl class="power-roll-display">', '<dd class="tier1">', '<dd class="tier3">', 'data-cs-net-label', 'data-cs-roll-label',
    'data-action="csTestRoll"', 'data-action="csTestNudge"', 'data-action="csTestOdds"', 'data-action="csTestClose"', 'cs-odds-on', 'role="dialog"']) {
    assert.ok(html.includes(part), part);
  }
  const bare = testPanelHtml({ key: 'might', name: 'Might test', odds: false });
  assert.ok(!bare.includes('csTestNudge'), 'no odds, no nudge');
  assert.ok(!bare.includes('cs-tp-skill'), 'no skills, no picker');
});

test('Draw Steel\'s figures are compared field by field', () => {
  assert.equal(sameModifiers({ edges: 1, banes: 0, bonuses: 2 }, { edges: 1, banes: 0, bonuses: 2 }), true);
  assert.equal(sameModifiers({ edges: 1, banes: 0 }, { edges: 1, banes: 0, bonuses: 0 }), true, 'missing is 0');
  assert.equal(sameModifiers({ edges: 0, banes: 0, bonuses: 2 }, { edges: 1, banes: 0, bonuses: 2 }), false);
});

/** Rolls a test against a stand-in Draw Steel whose window holds `context`. */
async function testRoll(actor, key, skill, picked, { selects = ['modifiers.edges', 'modifiers.banes', 'skill'], context, ability } = {}) {
  const hooks = new Map();
  let next = 0;
  globalThis.Hooks = { on(n, fn) { hooks.set(++next, { n, fn }); return next; }, off(n, id) { hooks.delete(id); } };
  globalThis.requestAnimationFrame = (fn) => fn();
  globalThis.setTimeout = () => {};
  globalThis.ui = { notifications: { warn() {} } };
  const classes = new Set();
  const el = {
    isConnected: true,
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
    querySelector: (sel) => (sel === 'button[type="submit"]' ? {} : null),
    querySelectorAll: (sel) => (sel === 'select' ? selects.map((name) => ({ getAttribute: () => name })) : []),
  };
  let call = null;
  let submitted = 0;
  actor.system.rollCharacteristic = async (k, config, dialogOptions) => {
    call = { k, config, dialogOptions };
    const chr = actor.system.characteristics[k];
    const mods = { edges: config.edges + chr.edges, banes: config.banes + chr.banes, bonuses: config.bonuses };
    if (actor.statuses.has('weakened')) mods.banes += 1;
    const app = {
      options: { ability, context: context ?? { modifiers: mods, skills: actor.system.skills.value, ...dialogOptions.context } },
      element: el,
      submit() { submitted += 1; return Promise.resolve(); },
    };
    for (const { fn } of [...hooks.values()]) fn(app);
    return 'message';
  };
  const result = await rollTest(actor, key, skill, picked);
  return { result, call, submitted, hidden: classes.has('cs-quiet-roll'), hooksLeft: hooks.size };
}

test('a test with the skill picked in the panel goes straight to chat', async () => {
  const h = hero();
  const r = await testRoll(h, 'might', 'lead', 1);
  assert.equal(r.result, 'message');
  assert.equal(r.call.k, 'might');
  assert.deepEqual(r.call.config, { edges: 1, banes: 0, bonuses: SKILL_BONUS });
  assert.deepEqual(r.call.dialogOptions, { context: { skill: 'lead' } }, 'the window opens with the skill set, as if picked there');
  assert.equal(r.submitted, 1);
  assert.ok(r.hidden);
  assert.equal(r.hooksLeft, 0);
});

test('a skill\'s own edges go to Draw Steel the way its window adds them', async () => {
  const h = hero({ mods: { lead: { edges: 1 } } });
  const r = await testRoll(h, 'might', 'lead', 0);
  assert.deepEqual(r.call.config, { edges: 1, banes: 0, bonuses: SKILL_BONUS });
  assert.equal(r.submitted, 1);
});

test('the pick is trimmed to the window\'s pickers, and weakened still counts', async () => {
  const h = hero({ statuses: ['weakened'] });
  const r = await testRoll(h, 'might', '', -2);
  assert.deepEqual(r.call.config, { edges: 0, banes: 1, bonuses: 0 }, 'weakened is one bane, so only one more fits');
  assert.equal(r.submitted, 1);
  assert.deepEqual(r.call.dialogOptions, {});
});

test('when Draw Steel\'s figures differ from the panel\'s, its window shows', async () => {
  const h = hero();
  const r = await testRoll(h, 'might', '', 0, { context: { modifiers: { edges: 0, banes: 1, bonuses: 0 }, skills: h.system.skills.value } });
  assert.equal(r.submitted, 0);
  assert.ok(!r.hidden);
});

test('a copy of the hero\'s skill list in the window still counts as this test\'s window', async () => {
  const h = hero();
  const mods = { edges: 0, banes: 0, bonuses: 0 };
  const r = await testRoll(h, 'might', '', 0, { context: { modifiers: mods, skills: new Set(h.system.skills.value) } });
  assert.equal(r.submitted, 1);
  const other = await testRoll(hero(), 'might', '', 0, { context: { modifiers: mods, skills: new Set(['lead']) } });
  assert.equal(other.submitted, 0, 'another hero\'s window is left alone');
});

test('a window with another choice in it shows, and an ability\'s window is not taken for a test', async () => {
  const withChoice = await testRoll(hero(), 'might', '', 0, { selects: ['skill', 'damage-selection'] });
  assert.equal(withChoice.submitted, 0);
  const abilityWin = await testRoll(hero(), 'might', '', 0, { ability: {} });
  assert.equal(abilityWin.submitted, 0);
});
