#!/usr/bin/env node
/**
 * The Chronicle hero sheet's Abilities tab: the odds come from the real dice,
 * the template keeps the markup Draw Steel's list handlers read, and a roll
 * from the list sends Draw Steel's own window hidden only when it holds no
 * choice, leaving it showing otherwise.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { extraFor, flatBonus, flatFor, modifiersFor, netEdges, rollLabel, rollNet, tierOdds } from '../scripts/_ability-odds.mjs';
import { contextNeedsChoice, dialogNeedsChoice, nudge, refreshOdds, rollFromList } from '../scripts/hero-abilities.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE = readFileSync(resolve(ROOT, 'templates/hero-looks/chronicle/abilities.hbs'), 'utf8')
  .replace(/\{\{!--[\s\S]*?--\}\}/g, '');
const STYLES = readFileSync(resolve(ROOT, 'styles/hero-looks.css'), 'utf8');
const LANG = JSON.parse(readFileSync(resolve(ROOT, 'lang/en.json'), 'utf8'));

// Enough of Foundry for the browser-side helpers: i18n from the module's own strings.
const lookup = (key) => key.split('.').reduce((o, k) => (o == null ? o : o[k]), LANG) ?? key;
globalThis.game = {
  i18n: {
    localize: (k) => lookup(k),
    format: (k, data) => String(lookup(k)).replace(/\{(\w+)\}/g, (_, n) => data[n]),
  },
};

test('tier odds are the real 2d10 chances, edges and banes as Draw Steel counts them', () => {
  for (let bonus = -2; bonus <= 6; bonus++) {
    for (let net = -2; net <= 2; net++) {
      const t = tierOdds(bonus, net);
      assert.equal(t[0] + t[1] + t[2], 100, `${bonus}/${net} sums to 100`);
    }
  }
  assert.deepEqual(tierOdds(2, 0), [36, 43, 21]);
  assert.deepEqual(tierOdds(2, 1), [21, 43, 36], 'one edge is +2');
  assert.deepEqual(tierOdds(2, -1), [55, 35, 10], 'one bane is -2');
  assert.deepEqual(tierOdds(2, 2), [0, 36, 64], 'a double edge shifts the tier up');
  // A double bane drops every result a tier, except a natural 19 or 20.
  assert.deepEqual(tierOdds(4, -2), [64, 33, 3]);
  // A natural 19-20 is tier 3 whatever the bonus.
  assert.equal(tierOdds(-10, 0)[2], 3);
});

test('edges and banes cancel and are held to two', () => {
  assert.equal(netEdges(3, 0), 2);
  assert.equal(netEdges(1, 2), -1);
  assert.equal(netEdges(undefined, 1), -1);
  assert.equal(flatFor(1), 2);
  assert.equal(flatFor(-1), -2);
  assert.equal(flatFor(2), 0);
  assert.deepEqual(modifiersFor(2), { edges: 2, banes: 0 });
  assert.deepEqual(modifiersFor(-1), { edges: 0, banes: 1 });
  assert.deepEqual(modifiersFor(0), { edges: 0, banes: 0 });
});

test('edges and banes are held to two each before they cancel, as Draw Steel rolls', () => {
  assert.equal(rollNet(3, 1), 1, 'three edges and a bane is one edge');
  assert.equal(rollNet(0, 5), -2);
  assert.equal(rollNet(1, 1), 0);
  // A pick on the sheet never pushes the window's totals past its 0-2 pickers.
  assert.deepEqual(extraFor(2, { edges: 1, banes: 0 }), { edges: 1, banes: 0 });
  assert.deepEqual(extraFor(2, { edges: 2, banes: 0 }), { edges: 0, banes: 0 });
  assert.deepEqual(extraFor(-1, { edges: 0, banes: 2 }), { edges: 0, banes: 0 });
  assert.deepEqual(extraFor(1, { edges: 0, banes: 1 }), { edges: 1, banes: 0 });
  assert.deepEqual(extraFor(0, {}), { edges: 0, banes: 0 });
});

test('a lowered critical threshold counts as tier 3 whatever the total', () => {
  assert.equal(tierOdds(-10, 0, 18)[2], 6, 'natural 18, 19 and 20');
  assert.equal(tierOdds(-10, -2, 18)[2], 6, 'a critical never drops');
  assert.deepEqual(tierOdds(2, 0, undefined), tierOdds(2, 0));
});

test('only a plain 2d10 plus numbers gets odds', () => {
  assert.equal(flatBonus('2d10 + 2'), 2);
  assert.equal(flatBonus('2d10 + 2 - 1'), 1);
  assert.equal(flatBonus('2d10'), 0);
  assert.equal(flatBonus('2d10 + -1'), -1, 'a negative characteristic');
  assert.equal(flatBonus('2d10 - -1'), 1);
  assert.equal(flatBonus('2d10 + 2 - 1'), 1);
  assert.equal(flatBonus('3d10kh2 + 2'), null);
  assert.equal(flatBonus('2d10 + 1d4'), null);
  assert.equal(flatBonus('2d10 + @chr'), null);
  assert.equal(flatBonus(undefined), null);
});

test('the Roll label carries the dice with the edge and a tier shift', () => {
  assert.deepEqual(rollLabel(2, 1), { dice: '2d10 + 4', shift: null });
  assert.deepEqual(rollLabel(0, -1), { dice: '2d10 − 2', shift: null });
  assert.deepEqual(rollLabel(2, 2), { dice: '2d10 + 2', shift: 'up' });
  assert.deepEqual(rollLabel(2, -2), { dice: '2d10 + 2', shift: 'down' });
});

/** A stand-in for a window's element: which selectors match, and its selects' names. */
function fakeWindow({ submit = true, match = [], selects = [] } = {}) {
  const classes = new Set();
  return {
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
    querySelector(sel) {
      if (sel === 'button[type="submit"]') return submit ? { click() {} } : null;
      return match.some((m) => sel.includes(m)) ? {} : null;
    },
    querySelectorAll(sel) {
      return sel === 'select' ? selects.map((name) => ({ getAttribute: () => name })) : [];
    },
  };
}

test('Draw Steel\'s window counts as a choice only for a real choice', () => {
  assert.equal(dialogNeedsChoice(fakeWindow()), false, 'edges and banes as number boxes');
  assert.equal(dialogNeedsChoice(fakeWindow({ selects: ['modifiers.edges', 'modifiers.banes', 'targets.abc.edges'] })), false, 'their drop-downs');
  assert.equal(dialogNeedsChoice(fakeWindow({ match: ['swapMeleeRanged'] })), true, 'melee or ranged');
  assert.equal(dialogNeedsChoice(fakeWindow({ match: ['range-picker'] })), true, 'a resource to spend, several times');
  assert.equal(dialogNeedsChoice(fakeWindow({ match: ['checkbox'] })), true, 'a resource to spend once');
  assert.equal(dialogNeedsChoice(fakeWindow({ selects: ['damage-selection'] })), true, 'a damage type');
  assert.equal(dialogNeedsChoice(fakeWindow({ submit: false })), true, 'no Roll button to press');
  assert.equal(dialogNeedsChoice(fakeWindow({ match: ['placeTemplate'] })), true, 'an area nobody has placed');
  assert.equal(dialogNeedsChoice(fakeWindow({ match: ['placeTemplate', 'data-token-uuid'] })), false, 'an area whose targets are picked');
  assert.equal(dialogNeedsChoice(null), true);
});

/** Runs one roll from the list against a stand-in Draw Steel that draws `win`. */
async function rollWith(win, { useThrows = false, submitRejects = false, stillOpen = false, ability, context = {}, cost = 0, base = null } = {}) {
  const hooks = new Map();
  let next = 0;
  globalThis.Hooks = {
    on(name, fn) { const id = ++next; hooks.set(id, { name, fn }); return id; },
    off(name, id) { hooks.delete(id); },
  };
  globalThis.requestAnimationFrame = (fn) => fn();
  const timers = [];
  globalThis.setTimeout = (fn) => timers.push(fn);
  win.isConnected = true;
  const warned = [];
  globalThis.ui = { notifications: { warn: (m) => warned.push(m) } };
  const item = { uuid: 'Actor.a.Item.i', system: { resource: cost } };
  if (base) item.system.getActorModifiers = () => ({ ...base });
  let submitted = 0;
  let config = null;
  item.system.use = async (cfg) => {
    config = cfg;
    if (useThrows) throw new Error('boom');
    const app = {
      options: { ability: ability === undefined ? item : ability, context },
      element: win,
      submit() {
        submitted += 1;
        return submitRejects ? Promise.reject(new Error('blocked')) : Promise.resolve();
      },
    };
    // Foundry calls the hook for the class and each of its parents.
    for (const { name, fn } of [...hooks.values()]) if (name.startsWith('render')) fn(app);
    await Promise.resolve();
    await Promise.resolve();
    if (!stillOpen) win.isConnected = false;
    for (const fn of timers) fn();
    return 'message';
  };
  const origError = console.error;
  const origWarn = console.warn;
  console.error = () => {};
  console.warn = () => {};
  const result = await rollFromList(item, 1, null);
  console.error = origError;
  console.warn = origWarn;
  return { result, submitted, config, hooksLeft: hooks.size, warned };
}

test('a roll with nothing to choose sends Draw Steel\'s window once, hidden', async () => {
  const win = fakeWindow();
  const r = await rollWith(win);
  assert.equal(r.result, 'message');
  assert.equal(r.submitted, 1, 'sent once, though two render hooks fire');
  assert.ok(win.classList.contains('cs-quiet-roll'));
  assert.deepEqual(r.config.modifiers, { edges: 1, banes: 0 }, 'the edge picked on the sheet goes to Draw Steel');
  assert.equal(r.hooksLeft, 0, 'its hooks are removed afterwards');
});

test('a roll with a choice leaves Draw Steel\'s window showing', async () => {
  const win = fakeWindow({ match: ['swapMeleeRanged'] });
  const r = await rollWith(win);
  assert.equal(r.submitted, 0);
  assert.ok(!win.classList.contains('cs-quiet-roll'));
  assert.equal(r.hooksLeft, 0);
});

test('the hidden-window rule in the stylesheet is the class the roll adds', () => {
  assert.match(STYLES, /\.application\.cs-quiet-roll\s*\{[^}]*visibility:\s*hidden/);
});

test('a window Draw Steel refuses to send, or that stays open, is shown again', async () => {
  const blocked = fakeWindow();
  await rollWith(blocked, { submitRejects: true });
  assert.ok(!blocked.classList.contains('cs-quiet-roll'), 'a rejected send shows the window');
  const stuck = fakeWindow();
  await rollWith(stuck, { stillOpen: true });
  assert.ok(!stuck.classList.contains('cs-quiet-roll'), 'a window still open after the wait is shown');
});

test('only this ability\'s window is sent', async () => {
  const other = fakeWindow();
  const r = await rollWith(other, { ability: null });
  assert.equal(r.submitted, 0, 'a window with no ability, such as a test, is left alone');
});

test('totals past the window\'s pickers, or a cost the hero can\'t pay, keep the window showing', async () => {
  assert.equal(contextNeedsChoice({ modifiers: { edges: 3, banes: 0 } }), true);
  assert.equal(contextNeedsChoice({ modifiers: { edges: 2, banes: 2 } }), false);
  assert.equal(contextNeedsChoice({ resource: { current: 1 } }, 3), true);
  assert.equal(contextNeedsChoice({ resource: { current: 3 } }, 3), false);
  assert.equal(contextNeedsChoice({ resource: {} }, 3), false, 'an unknown balance is left to Draw Steel');
  const poor = fakeWindow();
  const r = await rollWith(poor, { cost: 5, context: { resource: { current: 2 } } });
  assert.equal(r.submitted, 0);
  assert.ok(!poor.classList.contains('cs-quiet-roll'));
});

test('the pick is trimmed to what Draw Steel\'s window can hold', async () => {
  const r = await rollWith(fakeWindow(), { base: { edges: 2, banes: 0 } });
  assert.deepEqual(r.config.modifiers, { edges: 0, banes: 0 });
});

test('a failed roll tells the player and leaves no hooks behind', async () => {
  const r = await rollWith(fakeWindow(), { useThrows: true });
  assert.equal(r.result, null);
  assert.equal(r.warned.length, 1);
  assert.equal(r.hooksLeft, 0);
});

/** A stand-in row: its data attributes, the nudge word, the Roll label and three results. */
function fakeRow(data) {
  const node = () => ({ textContent: '', style: { setProperty(k, v) { this[k] = v; } }, dataset: {}, classList: new Set(), setAttribute() {} });
  const tiers = [node(), node(), node()];
  for (const t of tiers) t.classList.toggle = function (c, on) { if (on) this.add(c); else this.delete(c); };
  const word = node();
  const label = node();
  return {
    dataset: { ...data },
    tiers,
    word,
    label,
    querySelector(sel) {
      if (sel === '[data-cs-net-label]') return word;
      if (sel === '[data-cs-roll-label]') return label;
      const m = /dd\.tier(\d)/.exec(sel);
      return m ? tiers[Number(m[1]) - 1] : null;
    },
  };
}

test('the row\'s odds follow the pick and Draw Steel\'s own edges and banes', () => {
  const li = fakeRow({ csBonus: '2', csEdges: '0', csBanes: '0' });
  refreshOdds(li);
  assert.deepEqual(li.tiers.map((t) => t.dataset.csPct), ['36%', '43%', '21%']);
  assert.equal(li.word.textContent, 'None');
  assert.equal(li.label.textContent, '2d10 + 2');
  nudge(li, 1);
  assert.deepEqual(li.tiers.map((t) => t.dataset.csPct), ['21%', '43%', '36%']);
  assert.equal(li.word.textContent, 'Edge');
  assert.equal(li.label.textContent, '2d10 + 4');
  nudge(li, 5);
  assert.equal(li.dataset.csNet, '2', 'held to a double edge');
  assert.equal(li.label.textContent, '2d10 + 2, tier up');
  // Weakened gives Draw Steel's own bane; an edge picked on the sheet cancels it.
  const weak = fakeRow({ csBonus: '2', csEdges: '0', csBanes: '1', csNet: '1' });
  refreshOdds(weak);
  assert.deepEqual(weak.tiers.map((t) => t.dataset.csPct), ['36%', '43%', '21%']);
  assert.ok(weak.tiers[1].classList.has('cs-likely'));
});

test('the template keeps Draw Steel\'s list markup and actions', () => {
  const flat = TEMPLATE.replace(/\s+/g, ' ');
  assert.ok(flat.includes('<div class="cs-ab-inner"{{#unless abilityContext.expanded}} inert{{/unless}}>'), 'a closed row\'s bar is out of the tab order');
  assert.ok(flat.includes('data-cs-crit="{{abilityContext.cs.crit}}"'));
  assert.match(flat, /<li class="item ability draggable expandable-document cs-ab" data-document-uuid="\{\{abilityContext\.item\.uuid\}\}"/);
  assert.match(flat, /<a class="fa-fw fa-solid fa-angle-\{\{ifThen abilityContext\.expanded "down" "right"\}\}" data-action="toggleDocumentDescription"/);
  assert.match(flat, /<div class="document-description item-embed \{\{#if abilityContext\.expanded\}\}expanded\{\{\/if\}\}">/);
  assert.match(flat, /\{\{\{abilityContext\.embed\.outerHTML\}\}\}/);
  assert.match(flat, /data-action="documentListContext"/);
  assert.match(flat, /data-action="createDoc" data-document-class="Item" data-type="ability" data-render-sheet="true" data-system\.type="\{\{@key\}\}"/);
  assert.match(flat, /class="tab abilities cs-abilities \{\{tab\.cssClass\}\}" data-group="primary" data-tab="abilities"/);
  const actions = [...new Set([...flat.matchAll(/data-action="([^"]+)"/g)].map((m) => m[1]))].sort();
  assert.deepEqual(actions, ['createDoc', 'csAbilityNudge', 'csAbilityOdds', 'csAbilityOpen', 'csAbilityStory', 'csRollAbility', 'documentListContext', 'toggleDocumentDescription']);
  // Rolling is for owners only, as Draw Steel's own rollable name is.
  assert.match(flat, /\{\{#if @root\.owner\}\} <button type="button" class="cs-ab-go"/);
  assert.match(flat, /class="cs-ab-roll" data-action="csRollAbility" \{\{#unless @root\.owner\}\}disabled\{\{\/unless\}\}/);
});

test('every string the tab uses exists', () => {
  const keys = [...new Set([...TEMPLATE.matchAll(/localize "(CHRONICLE\.[\w.-]+)"/g)].map((m) => m[1]))];
  for (const key of keys) assert.notEqual(lookup(key), key, key);
  for (const n of ['-2', '-1', '0', '1', '2']) assert.equal(typeof LANG.CHRONICLE.HeroSheet.Abilities.Net[n], 'string');
});
