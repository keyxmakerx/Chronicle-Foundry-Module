#!/usr/bin/env node
/**
 * The Summoner's Minions tab: the pure grouping and measuring
 * (scripts/_minions-tab.mjs), what the Foundry side reads from Draw Steel's
 * data (scripts/hero-minions.mjs) and how the sheet shows or drops the tab.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  chipsOf, costLabel, formationName, isSummoner, portfolioCards, squadBar, squadCards, summonRange, summonedRows,
} from '../scripts/_minions-tab.mjs';
import { minionRow } from '../scripts/_summons.mjs';
import { callForthOf, hasMinionsTab, minionsContext, portfolioOf } from '../scripts/hero-minions.mjs';
import { makeChronicleHeroSheet } from '../scripts/hero-looks.mjs';

const words = { each: '1 each', set: '{cost} for {count}' };

test('a card reads "1 each" for a signature minion and "cost for count" for a set', () => {
  assert.equal(costLabel({ cost: null, count: null }, words), '1 each');
  assert.equal(costLabel({ cost: 0, count: null }, words), '1 each');
  assert.equal(costLabel({ cost: 3, count: 2 }, words), '3 for 2');
  assert.equal(costLabel({ cost: 7, count: 2 }, words), '7 for 2');
  assert.equal(costLabel({ cost: 5, count: null }, words), '5');
});

test('Summoner\'s Range is 5 + Reason', () => {
  assert.equal(summonRange(2), 7);
  assert.equal(summonRange(-1), 4);
  assert.equal(summonRange(0), 5);
  assert.equal(summonRange(undefined), null);
  assert.equal(summonRange('x'), null);
});

test('the tab is for the Summoner class or for anyone with a portfolio', () => {
  assert.equal(isSummoner({ classDsid: 'summoner', portfolio: [] }), true);
  assert.equal(isSummoner({ classDsid: 'fury', portfolio: [] }), false);
  assert.equal(isSummoner({ classDsid: 'fury', portfolio: [{ uuid: 'x' }] }), true);
  assert.equal(isSummoner({}), false);
  assert.equal(isSummoner(), false);
});

test('the formation is the formation feature the hero holds', () => {
  const items = [
    { type: 'feature', dsid: 'minions', name: 'Minions' },
    { type: 'feature', dsid: 'platoon-formation', name: 'Platoon Formation' },
  ];
  assert.equal(formationName(items), 'Platoon Formation');
  assert.equal(formationName([{ type: 'ability', dsid: 'platoon-formation', name: 'Not a feature' }]), null);
  assert.equal(formationName([]), null);
  assert.equal(formationName(undefined), null);
});

test('the portfolio lists signature minions first, then by cost, and leaves off a minion it can\'t read', () => {
  const info = new Map([
    ['a', { name: 'Hulking Chimor', img: 'c.jpg', role: 'Defender', stamina: 7 }],
    ['b', { name: 'Razor', img: 'r.jpg', role: 'Harrier', stamina: 2 }],
    ['c', { name: 'Archer Spittlich', img: 's.jpg', role: 'Artillery', stamina: 5 }],
  ]);
  const entries = [
    { uuid: 'a', cost: 5, count: 3 }, { uuid: 'gone', cost: 1, count: 1 }, { uuid: 'c', cost: 3, count: 2 }, { uuid: 'b', cost: null, count: null },
  ];
  const cards = portfolioCards(entries, info, { essence: 4, words });
  assert.deepEqual(cards.map((c) => [c.name, c.label, c.affordable]), [
    ['Razor', '1 each', true], ['Archer Spittlich', '3 for 2', true], ['Hulking Chimor', '5 for 3', false],
  ]);
  assert.equal(cards[0].signature, true);
  assert.equal(cards[2].stamina, 7);
  assert.equal(portfolioCards(entries, info, { essence: null, words }).every((c) => c.affordable), true);
});

test('squad Stamina is drawn as one segment for each minion, filled across from the left', () => {
  // Three minions with 7 Stamina each: a pool of 12 fills one and a bit of the second.
  const bar = squadBar({ total: 3, standing: 2, value: 12, max: 21 });
  assert.deepEqual(bar.cells, [1, 0.7143, 0]);
  assert.equal(bar.fill, 0.5714);
  assert.equal(bar.perMinion, 7);
  assert.equal(bar.fallen, 1);
  // The pool pays for two minions (ceil(12 / 7)), as Draw Steel's check does.
  assert.equal(bar.poolStanding, 2);
  assert.deepEqual(squadBar({ total: 4, standing: 4, value: 8, max: 8 }).cells, [1, 1, 1, 1]);
  assert.deepEqual(squadBar({ total: 4, standing: 4, value: 7, max: 8 }).cells, [1, 1, 1, 0.5]);
});

test('a minion falls each time the pool drops past a notch', () => {
  const standing = (value) => squadBar({ total: 4, standing: 4, value, max: 8 }).poolStanding;
  assert.deepEqual([8, 7, 6, 5, 4, 3, 2, 1, 0].map(standing), [4, 4, 3, 3, 2, 2, 1, 1, 0]);
});

test('a bar with nothing to measure is empty, not wrong', () => {
  assert.deepEqual(squadBar({ total: 0, standing: 0, value: 5, max: 0 }).cells, [0]);
  assert.equal(squadBar({ total: 2, standing: 2, value: 99, max: 4 }).fill, 1);
  assert.equal(squadBar({ total: 2, standing: 2, value: -3, max: 4 }).fill, 0);
});

test('squad cards come from the fight strip\'s rows: creature name, count, fallen faces, pool', () => {
  const member = (id, name, defeated) => ({ id, actor: { id: `a${id}`, name, img: `${name}.jpg`, system: {} }, name, img: `${name}.jpg`, defeated });
  const members = [member('1', 'Hulking Chimor', false), member('2', 'Hulking Chimor', false), member('3', 'Hulking Chimor', true)];
  const unit = { id: 'g1', kind: 'group', doc: { name: 'Squad 1', type: 'squad', system: { staminaValue: 12, staminaMax: 21 } }, members, lead: members[0] };
  const [card] = squadCards([minionRow(unit)], () => 'Defender');
  assert.equal(card.name, 'Hulking Chimor');
  assert.equal(card.total, 3);
  assert.equal(card.role, 'Defender');
  assert.equal(card.pooled, true);
  assert.equal(card.fallen, 1);
  assert.deepEqual(card.faces.map((f) => f.down), [false, false, true]);
  assert.deepEqual(card.stamina, { value: 12, max: 21 });
  assert.equal(card.bar.cells.length, 3);
});

test('a squad is drawn with at most the eight minions Draw Steel allows', () => {
  const members = Array.from({ length: 10 }, (_, k) => ({ id: String(k), name: 'Razor', img: 'r.jpg', defeated: false }));
  const [card] = squadCards([{ id: 'g', name: 'Squad', squad: true, total: 10, standing: 10, stamina: { value: 20, max: 20 }, members }]);
  assert.equal(card.faces.length, 8);
});

test('outside a fight, summoned tokens group by creature and show their own Stamina', () => {
  const tok = (id, actorId, name, value, extra = {}) => ({ id, actorId, name, img: `${name}.jpg`, stamina: { value, max: 2 }, ...extra });
  const tokens = [
    tok('t1', 'razor', 'Razor', 2), tok('t2', 'razor', 'Razor', 1), tok('t3', 'razor', 'Razor', 0, { defeated: true }),
    tok('t4', 'chimor', 'Hulking Chimor', 2), tok('t5', 'chimor', 'Hulking Chimor', 2, { hidden: true }),
  ];
  const rows = summonedRows(tokens, { gm: false });
  assert.deepEqual(rows.map((r) => [r.name, r.total, r.standing, r.squad]), [['Hulking Chimor', 1, 1, false], ['Razor', 3, 2, false]]);
  assert.equal(summonedRows(tokens, { gm: true }).find((r) => r.name === 'Hulking Chimor').total, 2);
  const razor = squadCards(rows).find((c) => c.name === 'Razor');
  assert.deepEqual(razor.stamina, { value: 3, max: 6 });
  // Each segment is one minion's own Stamina, not a slice of a pool.
  assert.deepEqual(razor.bar.cells, [1, 0.5, 0]);
  assert.equal(razor.pooled, false);
  assert.equal(razor.fallen, 1);
});

test('the chips carry the formation only when there is one, and no ceiling on the count', () => {
  assert.deepEqual(chipsOf({ formation: 'Platoon Formation', minions: 7, range: 7 }).map((c) => c.id), ['formation', 'minions', 'range', 'turn']);
  assert.deepEqual(chipsOf({ formation: null, minions: 0, range: null }).map((c) => c.id), ['minions', 'turn']);
  assert.equal('max' in chipsOf({ formation: null, minions: 7, range: 7 })[0], false);
});

// ---- the Foundry side, against stand-ins of Draw Steel's documents ------------

const effect = (calls) => ({ type: 'portfolioSummon', performSummon: async () => { calls.push('summon'); return []; } });
function summoner({ withClass = true, portfolio = true, calls = [] } = {}) {
  const callForth = { type: 'ability', dsid: 'call-forth', name: 'Call Forth', system: { effects: { documentsByType: { portfolioSummon: [effect(calls)] } } } };
  const feature = { type: 'feature', dsid: 'platoon-formation', name: 'Platoon Formation' };
  return {
    id: 'hero1', type: 'hero', isOwner: true,
    items: [callForth, feature],
    itemTypes: { class: withClass ? [{ dsid: 'summoner' }] : [{ dsid: 'fury' }] },
    system: {
      hero: { primary: { label: 'Essence', value: 5 } },
      characteristics: { reason: { value: 2 } },
      _summonPortfolios: { 'call-forth': portfolio ? [{ uuid: 'Compendium.x.Actor.a', cost: null, count: null }, { uuid: 'Compendium.x.Actor.b', cost: 7, count: 2 }] : [], 'summon-fixture': [{ uuid: 'Compendium.x.Actor.f', cost: 0 }] },
    },
  };
}

function world({ canCreate = true, combat = null, tokens = [] } = {}) {
  const dict = { 'CHRONICLE.HeroSheet.Minions.Each': '1 each', 'CHRONICLE.HeroSheet.Minions.For': '{cost} for {count}', 'CHRONICLE.HeroSheet.Minions.NoCreate': 'cannot create', 'CHRONICLE.HeroSheet.Minions.NoEssence': 'no {resource}', 'CHRONICLE.HeroSheet.Minions.NotOwner': 'not owner' };
  const docs = {
    'Compendium.x.Actor.a': { name: 'Razor', img: 'r.jpg', system: { monster: { roleLabel: 'Harrier' }, stamina: { max: 2 } } },
    'Compendium.x.Actor.b': { name: 'Gorrre', img: 'g.jpg', system: { monster: { roleLabel: 'Brute' }, stamina: { max: 17 } } },
  };
  globalThis.game = {
    i18n: { localize: (k) => dict[k] ?? k, format: (k, d) => (dict[k] ?? k).replace(/\{(\w+)\}/g, (m, n) => d?.[n] ?? m) },
    user: { isGM: false, can: (p) => p === 'ACTOR_CREATE' && canCreate },
    combat, actors: [], scenes: { viewed: { tokens } },
  };
  globalThis.canvas = { scene: { tokens } };
  globalThis.fromUuid = async (uuid) => docs[uuid] ?? null;
}

test('the Call Forth portfolio is the one filed under the Call Forth ability, not the fixtures\'', () => {
  world();
  const hero = summoner();
  assert.equal(callForthOf(hero).key, 'call-forth');
  assert.deepEqual(portfolioOf(hero).map((e) => e.uuid), ['Compendium.x.Actor.a', 'Compendium.x.Actor.b']);
});

test('only a Summoner (the class, or a portfolio) has the tab', () => {
  world();
  assert.equal(hasMinionsTab(summoner()), true);
  assert.equal(hasMinionsTab(summoner({ withClass: false, portfolio: false })), false);
  assert.equal(hasMinionsTab(summoner({ withClass: false })), true);
  assert.equal(hasMinionsTab({ ...summoner(), type: 'npc' }), false);
});

test('outside a fight with nothing out, the tab lists the portfolio with prices and Range from Reason', async () => {
  world();
  const ctx = await minionsContext(summoner());
  assert.deepEqual(ctx.chips.map((c) => c.id), ['formation', 'minions', 'range', 'turn']);
  assert.equal(ctx.chips.find((c) => c.id === 'range').n, 7);
  assert.equal(ctx.chips.find((c) => c.id === 'minions').n, 0);
  assert.deepEqual(ctx.portfolio.map((c) => [c.name, c.label, c.disabled]), [['Razor', '1 each', false], ['Gorrre', '7 for 2', true]]);
  assert.equal(ctx.portfolio[1].why, 'no Essence');
  assert.equal(ctx.squads.length, 0);
});

test('a card is disabled with a reason when the user may not create actors, or does not own the hero', async () => {
  world({ canCreate: false });
  const ctx = await minionsContext(summoner());
  assert.deepEqual(ctx.portfolio.map((c) => [c.disabled, c.why]), [[true, 'cannot create'], [true, 'cannot create']]);
  world();
  const hero = { ...summoner(), isOwner: false };
  const seen = await minionsContext(hero);
  assert.equal(seen.portfolio[0].why, 'not owner');
});

test('without a fight, the minions standing on the scene are grouped by creature', async () => {
  const hero = summoner();
  const mk = (id, actorId, name, value) => ({
    id, actorId, name, hidden: false, texture: { src: `${name}.jpg` },
    actor: { id: actorId, name, img: `${name}.jpg`, statuses: new Set(), flags: { 'draw-steel': { summonSource: `Actor.hero1.Item.cf` } }, system: { stamina: { value, max: 2 }, monster: { roleLabel: 'Harrier' } } },
  });
  world({ tokens: [mk('t1', 'razor', 'Razor', 2), mk('t2', 'razor', 'Razor', 1)] });
  const ctx = await minionsContext(hero);
  assert.equal(ctx.inFight, false);
  assert.equal(ctx.chips.find((c) => c.id === 'minions').n, 2);
  assert.equal(ctx.squads[0].name, 'Razor');
  assert.equal(ctx.squads[0].role, 'Harrier');
  assert.deepEqual(ctx.squads[0].stamina, { value: 3, max: 4 });
});

test('a player who does not own the summoner sees the minions but not their Stamina', async () => {
  const hero = summoner();
  const mk = (id, value) => ({
    id, actorId: 'razor', name: 'Razor', hidden: false, texture: { src: 'Razor.jpg' },
    actor: { id: 'razor', name: 'Razor', img: 'Razor.jpg', statuses: new Set(), flags: { 'draw-steel': { summonSource: 'Actor.hero1.Item.cf' } }, system: { stamina: { value, max: 2 } } },
  });
  world({ tokens: [mk('t1', 2), mk('t2', 1)] });
  const seen = await minionsContext({ ...hero, isOwner: false });
  assert.equal(seen.squads[0].total, 2);
  assert.equal(seen.squads[0].hasStamina, false);
  assert.equal(seen.squads[0].stamina, null);
  assert.equal((await minionsContext(hero)).squads[0].hasStamina, true);
});

// ---- the sheet ------------------------------------------------------------------

function fakeBase() {
  return class Base {
    static PARTS = { header: { template: 'h' }, tabs: { template: 't' }, stats: { template: 's' }, abilities: { template: 'a' } };
    static TABS = { primary: { tabs: ['stats', 'abilities'].map((id) => ({ id })), initial: 'stats' } };
    constructor(document) { this.document = document; this.tabGroups = { primary: 'minions' }; }
    _configureRenderParts() { return structuredClone(this.constructor.PARTS); }
    _prepareTabs() { return { abilities: { id: 'abilities', cssClass: '' }, minions: { id: 'minions', cssClass: 'active', active: true } }; }
  };
}

test('the sheet has the part and tab, and drops them for a hero who is not a Summoner', () => {
  world();
  const Sheet = makeChronicleHeroSheet(fakeBase());
  assert.equal(Sheet.PARTS.minions.template, 'modules/chronicle-sync/templates/hero-looks/chronicle/minions.hbs');
  assert.deepEqual(Sheet.TABS.primary.tabs.map((t) => t.id), ['abilities', 'minions']);
  assert.equal(Sheet.TABS.primary.tabs[1].label, 'CHRONICLE.HeroSheet.Minions.Tab');
  const yes = new Sheet(summoner());
  assert.ok('minions' in yes._configureRenderParts({}));
  assert.ok('minions' in yes._prepareTabs('primary'));
  const no = new Sheet(summoner({ withClass: false, portfolio: false }));
  assert.ok(!('minions' in no._configureRenderParts({})));
  const tabs = no._prepareTabs('primary');
  assert.ok(!('minions' in tabs));
  // The open tab went with it, so Abilities opens.
  assert.equal(no.tabGroups.primary, 'abilities');
  assert.match(tabs.abilities.cssClass, /active/);
});

test('every look draws the one shared partial, and its colours stay in the look\'s tokens', () => {
  const tpl = readFileSync(new URL('../templates/hero-looks/chronicle/minions.hbs', import.meta.url), 'utf8');
  assert.match(tpl, /data-action="csCallForth"/);
  assert.match(tpl, /data-tab="minions"/);
  for (const look of ['hall', 'steel', 'glass', 'gilded', 'sky']) {
    const css = readFileSync(new URL(`../styles/hero-look-${look}.css`, import.meta.url), 'utf8');
    assert.match(css, new RegExp(`\\[data-cs-look="${look}"\\] \\.cs-mk-squad`), `${look} dresses the squads`);
    assert.match(css, new RegExp(`\\[data-cs-look="${look}"\\] \\.cs-mk-card`), `${look} dresses the cards`);
  }
});
