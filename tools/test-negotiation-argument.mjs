#!/usr/bin/env node
/**
 * Recording a negotiation argument from Foundry (scripts/_negotiation-argument.mjs):
 * the published outcomes, that any appeal uses the motivation up, the
 * natural 19 or 20 and repeated-argument rules, that the players' half
 * never names what isn't found, which choices are offered, and what a chat
 * test roll gives. With DRAW_STEEL_DIR set it also runs the Draw Steel
 * package's own tracker rules on the same inputs and requires the same
 * result, so Foundry and Chronicle record an argument identically.
 *
 * Run: node --test tools/test-negotiation-argument.mjs
 *      DRAW_STEEL_DIR=../Chronicle-Draw-Steel node --test tools/test-negotiation-argument.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ARGUMENT_RULES, MOTIVE_NAMES, OFFER_RESPONSES, applyArgument, argumentChoices, argumentOutcome,
  derivePublic, isTracker, parseChoice, testFromMessage,
} from '../scripts/_negotiation-argument.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NOW = '2026-01-01T00:00:00.000Z';
const gm = (over = {}) => ({
  attitude: 'neutral', interest: 3, patience: 3, impression: 4, speakers: 1,
  motivations: ['greed', 'protection', 'legacy'], pitfalls: ['freedom', 'justice'],
  found: { motivations: ['greed'], pitfalls: [] }, used: [], shown: false, over: false, log: [], ...over,
});
const last = (g) => g.log[g.log.length - 1].text;

test('appeals and arguments with no motivation move the meters by the published tiers', () => {
  for (const t of [1, 2, 3]) {
    const a = applyArgument(gm(), { type: 'appeal', slug: 'greed', tier: t }, NOW);
    assert.equal(a.interest, 3 + ARGUMENT_RULES.appeal[`t${t}`].interest);
    assert.equal(a.patience, 3 + ARGUMENT_RULES.appeal[`t${t}`].patience);
    const n = applyArgument(gm(), { type: 'none', tier: t }, NOW);
    assert.equal(n.interest, 3 + ARGUMENT_RULES.none[`t${t}`].interest);
    assert.equal(n.patience, 3 + ARGUMENT_RULES.none[`t${t}`].patience);
  }
});

test('any appeal uses the motivation up and makes it known, a tier 1 too', () => {
  const g = applyArgument(gm(), { type: 'appeal', slug: 'legacy', tier: 1 }, NOW);
  assert.deepEqual(g.used, ['legacy']);
  assert.ok(g.found.motivations.includes('legacy'));
  const again = applyArgument(g, { type: 'appeal', slug: 'legacy', tier: 3 }, NOW);
  assert.equal(again.interest, g.interest + ARGUMENT_RULES.reused.interest);
  assert.equal(again.patience, g.patience + ARGUMENT_RULES.reused.patience);
  assert.match(last(again), /again/);
});

test('no motivation: natural 19 or 20 keeps patience; the same argument again is an automatic tier 1', () => {
  for (const natural of [19, 20, true]) {
    assert.equal(applyArgument(gm(), { type: 'none', tier: 2, natural }, NOW).patience, 3);
  }
  assert.equal(applyArgument(gm(), { type: 'none', tier: 2, natural: 18 }, NOW).patience, 2);
  assert.equal(applyArgument(gm(), { type: 'appeal', slug: 'greed', tier: 2, natural: 20 }, NOW).patience, 2, 'only with no motivation');
  const rep = applyArgument(gm(), { type: 'none', tier: 3, natural: 20, repeat: true }, NOW);
  assert.equal(rep.interest, 3 + ARGUMENT_RULES.none.t1.interest);
  assert.equal(rep.patience, 3 + ARGUMENT_RULES.none.t1.patience);
});

test('pitfalls are learned by touching them; the end is logged once and nothing moves after it', () => {
  const g = applyArgument(gm(), { type: 'pitfall', slug: 'justice' }, NOW);
  assert.deepEqual(g.found.pitfalls, ['justice']);
  const end = applyArgument(gm({ patience: 1 }), { type: 'lie' }, NOW);
  assert.equal(end.over, false, 'a lie costs interest, not patience');
  const done = applyArgument(gm({ interest: 4, patience: 1 }), { type: 'appeal', slug: 'greed', tier: 2 }, NOW);
  assert.equal(done.over, true);
  assert.match(last(done), /final offer/);
  assert.equal(applyArgument(done, { type: 'none', tier: 3 }, NOW), done);
  assert.equal(argumentOutcome(done, { type: 'none', tier: 3 }), null);
});

test('fields an argument does not move are kept as Chronicle stored them', () => {
  const g = applyArgument(gm({ futureField: { x: 1 } }), { type: 'none', tier: 2 }, NOW);
  assert.equal(g.impression, 4);
  assert.equal(g.speakers, 1);
  assert.equal(g.attitude, 'neutral');
  assert.deepEqual(g.futureField, { x: 1 });
});

test('the players\' half names only found entries, and the meters only once shown', () => {
  const hidden = derivePublic(applyArgument(gm(), { type: 'appeal', slug: 'legacy', tier: 1 }, NOW));
  assert.deepEqual(hidden, { shown: false, motivationsFound: ['Greed', 'Legacy'], pitfallsFound: [] });
  const shown = derivePublic(gm({ shown: true, interest: 4 }));
  assert.equal(shown.response, OFFER_RESPONSES[4]);
  assert.ok(!JSON.stringify(shown).includes('Protection') && !JSON.stringify(shown).includes('Freedom'));
});

test('choices: fresh motivations, no motivation, pitfalls, a lie, then used ones as "again"', () => {
  const g = gm({ used: ['protection'] });
  const ids = argumentChoices(g).map((c) => c.id);
  assert.deepEqual(ids, ['appeal:greed', 'appeal:legacy', 'none', 'pitfall:freedom', 'pitfall:justice', 'lie', 'appeal:protection']);
  assert.equal(argumentChoices(g).at(-1).again, true);
  assert.equal(argumentChoices(g).find((c) => c.id === 'lie').rolls, false);
  assert.deepEqual(parseChoice(g, 'pitfall:justice'), { type: 'pitfall', slug: 'justice', rolls: false });
  assert.equal(parseChoice(g, 'appeal:power'), null, 'a stale button is refused');
  assert.deepEqual(argumentChoices({}), []);
  assert.equal(isTracker(null), false);
});

test('outcome preview: before and after', () => {
  assert.deepEqual(argumentOutcome(gm(), { type: 'appeal', slug: 'greed', tier: 2 }), { interest: [3, 4], patience: [3, 2], over: false });
});

test('a chat test gives its tier and natural roll; Might and Agility tests are not arguments', () => {
  const roll = (over) => ({ product: 2, naturalResult: 14, options: { characteristic: 'presence' }, ...over });
  const parts = (rolls, type = 'test') => ({ parts: { contents: [{ type: 'content' }, { type, rolls }] } });
  assert.deepEqual(testFromMessage(parts([roll()])), { tier: 2, natural: 14 });
  assert.deepEqual(testFromMessage(parts([roll({ options: {} })])), { tier: 2, natural: 14 }, 'no characteristic recorded');
  assert.deepEqual(testFromMessage(parts([roll(), roll({ product: 3, naturalResult: 19 })])), { tier: 3, natural: 19 }, 'a reroll counts');
  assert.equal(testFromMessage(parts([roll({ options: { characteristic: 'might' } })])), null);
  assert.equal(testFromMessage(parts([roll()], 'abilityResult')), null);
  assert.equal(testFromMessage(parts([{ total: 4 }])), null);
  assert.equal(testFromMessage({}), null);
  assert.equal(testFromMessage(null), null);
});

// ── parity with the Draw Steel package ───────────────────────

const dsDir = process.env.DRAW_STEEL_DIR ? resolve(process.env.DRAW_STEEL_DIR) : null;
const widget = dsDir && resolve(dsDir, 'widgets/negotiation-tracker.js');
const haveDs = !!(widget && existsSync(widget));

test('records an argument exactly as the Draw Steel package does (needs DRAW_STEEL_DIR)', { skip: !haveDs && 'DRAW_STEEL_DIR not set' }, () => {
  globalThis.Chronicle ??= { register() {}, escapeHtml: (s) => String(s) };
  const L = createRequire(import.meta.url)(widget);
  const data = JSON.parse(readFileSync(resolve(dsDir, 'data/negotiation.json'), 'utf8'));
  const rules = L.buildRules(data);
  assert.ok(rules);
  for (const m of rules.motivations) assert.equal(MOTIVE_NAMES[m.slug], m.name);
  for (let i = 0; i <= 5; i++) assert.equal(OFFER_RESPONSES[i], rules.offers[i].response);

  const states = [
    gm(), gm({ used: ['greed'] }), gm({ interest: 4, patience: 1 }), gm({ interest: 1, patience: 1 }),
    gm({ shown: true, interest: 2, patience: 5 }), gm({ over: true }), gm({ found: { motivations: [], pitfalls: ['freedom'] } }),
    // A full log, so both trim it to the same length.
    gm({ log: Array.from({ length: 40 }, (_, i) => ({ at: NOW, text: 'line ' + i })) }),
  ];
  const args = [];
  for (const tier of [1, 2, 3]) {
    for (const slug of ['greed', 'legacy', 'protection']) args.push({ type: 'appeal', slug, tier });
    for (const natural of [undefined, 12, 19, 20, true]) {
      args.push({ type: 'none', tier, natural });
      args.push({ type: 'none', tier, natural, repeat: true });
    }
  }
  args.push({ type: 'pitfall', slug: 'freedom' }, { type: 'pitfall', slug: 'justice' }, { type: 'lie' });
  const pick = (g) => ({ interest: g.interest, patience: g.patience, used: g.used, found: g.found, over: g.over, log: g.log.map((l) => l.text) });
  let n = 0;
  for (const s of states) {
    for (const a of args) {
      const ours = applyArgument(s, a, NOW);
      const theirs = L.applyArgument(rules, s, a, NOW);
      assert.deepEqual(pick(ours), pick(theirs), `${JSON.stringify(a)} on ${JSON.stringify(pick(s))}`);
      assert.deepEqual(derivePublic(ours), L.derivePublic(rules, theirs));
      n++;
    }
  }
  assert.ok(n > 200);
});
