#!/usr/bin/env node
/**
 * The hand of cards on the table: which cards sit in the fan and which decks
 * are piles, where each card sits, the words under an opened card (a put
 * back only where the deck allows it), which cards are new, the wiring, and
 * that the vendored card scripts and stylesheet are Chronicle's own.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import vm from 'node:vm';
import {
  FAN, MOST_PILES, arrivals, deckLayout, directorView, fanDepth, freshAsk, pileWords, fanSpots, fanWidth, handSpot, openWords, playerFan, playerPiles,
} from '../scripts/_card-hand.mjs';
import { cleanCopy, cleanHand, cleanScreen } from '../scripts/_deck-view.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const VENDOR = new URL('../vendor/chronicle/', import.meta.url).pathname;

// Chronicle's card markup, its moves and its stylesheet, as Chronicle has them.
const DECK_FILES = [
  'internal/plugins/decks/static/js/deck_card_markup.js',
  'internal/plugins/decks/static/js/deck_cards.js',
  'static/css/decks_card.css',
];

const HAND = cleanHand({
  decks: {
    d1: { name: 'Fate', discard: true, look: { shape: 'tall' } },
    d2: { name: 'Omens', look: { shape: 'small' } },
  },
  mine: [
    { heroId: 'h1', name: 'Mira', acts: true, hand: [
      { deckId: 'd1', copy: { id: 'c1', deckId: 'd1', faceUp: false, face: { name: 'Leaked' } } },
      { deckId: 'd2', copy: { id: 'c2', deckId: 'd2', faceUp: true, face: { name: 'Second Wind' } } },
    ], play: [{ deckId: 'd1', copy: { id: 'c3', deckId: 'd1', faceUp: true, face: { name: 'In play' } } }] },
  ],
  party: [{ deckId: 'd2', hand: [{ id: 'c4', faceUp: true, face: { name: 'Rally' } }], used: [] }],
  draws: [
    { deckId: 'd1', pile: 7, canDraw: true, heroes: [{ id: 'h1', name: 'Mira' }, { id: 'h2', name: 'Tam' }] },
    { deckId: 'd2', pile: 3, canDraw: false, heroes: [{ id: 'h1', name: 'Mira' }] },
  ],
});

test('a player\'s fan is their heroes\' hands and the party\'s, not the cards in play', () => {
  const fan = playerFan(HAND);
  assert.deepEqual(fan.map((c) => c.copy.id), ['c1', 'c2', 'c4']);
  assert.equal(fan[0].copy.face, null, 'a face-down card still carries nothing');
  assert.equal(fan[0].who, 'Mira');
  assert.equal(fan[2].party, true);
  assert.equal(fan[2].deckId, 'd2', 'a party card takes its deck from the party hand');
  assert.deepEqual(playerFan(null), []);
});

test('a card with its own rune is drawn with it, face up only', () => {
  const page = {};
  vm.runInNewContext(readFileSync(join(VENDOR, 'deck_card_markup.js'), 'utf8'), { window: page });
  const { card } = page.Chronicle.deckCardMarkup;
  const draw = (raw) => {
    const copy = cleanCopy(raw, 'd1');
    return card({ shape: 'tall' }, { up: copy.faceUp, face: copy.face }, { size: 'hand' });
  };
  const face = { name: 'The Drowned Bell', sign: 'deep' };
  assert.match(draw({ id: 'c1', faceUp: true, face }), /dk-rune/);
  assert.doesNotMatch(draw({ id: 'c1', faceUp: true, face: { name: 'Plain' } }), /dk-rune/);
  assert.doesNotMatch(draw({ id: 'c1', faceUp: false, face }), /dk-rune/);
});

test('only the decks a player may draw from now are piles, with the deck\'s look', () => {
  const piles = playerPiles(HAND);
  assert.equal(piles.length, 1);
  assert.equal(piles[0].deckId, 'd1');
  assert.equal(piles[0].name, 'Fate');
  assert.equal(piles[0].look.shape, 'tall');
  assert.deepEqual(piles[0].heroes.map((h) => h.id), ['h1', 'h2']);
});

test('the Director\'s piles are the picked decks, and drawn cards wait in the fan', () => {
  const screen = cleanScreen({
    decks: [
      { id: 'd1', name: 'Omens', pile: 9, picked: true, look: { shape: 'tall' }, drawn: [{ copyId: 'c1', face: { name: 'The Tide' } }] },
      { id: 'd2', name: 'Arcana', pile: 4, drawn: [{ copyId: 'c2', face: { name: 'The Sun' } }] },
    ],
    heroes: [{ id: 'h1', name: 'Mira' }],
  });
  const v = directorView(screen);
  assert.deepEqual(v.piles.map((p) => p.deckId), ['d1']);
  assert.deepEqual(v.fan.map((c) => [c.copy.id, c.deckId]), [['c1', 'd1'], ['c2', 'd2']]);
  assert.equal(v.fan[0].copy.faceUp, true);
  assert.deepEqual(v.heroes, [{ id: 'h1', name: 'Mira' }]);
  const many = cleanScreen({ decks: Array.from({ length: 9 }, (_, i) => ({ id: `d${i}`, name: `D${i}` })) });
  assert.equal(directorView(many).piles.length, MOST_PILES, 'with none picked, the first few decks');
});

test('the fan spreads from the middle and keeps its width past nine cards', () => {
  assert.deepEqual(fanSpots(0), []);
  assert.deepEqual(fanSpots(1), [{ x: 0, y: 0, r: 0 }]);
  const three = fanSpots(3);
  assert.deepEqual(three.map((s) => s.x), [-FAN.gap, 0, FAN.gap]);
  assert.equal(three[0].y, three[2].y);
  assert.ok(three[0].r < 0 && three[2].r > 0);
  assert.equal(fanWidth(20, 106), fanWidth(FAN.most, 106));
  assert.equal(fanWidth(1, 106), 106);
});

test('the words under an opened card: a put back only where the deck allows it', () => {
  const [down, up] = playerFan(HAND);
  assert.deepEqual(openWords(up, { director: false }).map((w) => w.verb), ['play', 'show']);
  assert.deepEqual(openWords(up, { director: false, discard: true }).map((w) => w.verb), ['play', 'show', 'discard']);
  assert.equal(openWords(up, { director: false, discard: true }).at(-1).key, 'PutBack');
  assert.deepEqual(openWords(down, { director: false }).map((w) => w.verb), ['turn']);
  const ask = { ...up, copy: { ...up.copy, askFirst: true } };
  assert.equal(openWords(ask, { director: false })[0].key, 'AskToPlay');
  const dm = openWords(up, { director: true, heroes: [{ id: 'h1', name: 'Mira' }] });
  assert.deepEqual(dm.map((w) => w.verb), ['deal-hero', 'deal-table', 'put-back']);
  assert.equal(dm[0].heroId, 'h1');
});

test('Show says it reaches every player only on a deck where it does', () => {
  const card = { copy: { id: 'c', faceUp: true, face: { name: 'A' } }, acts: true };
  const word = (showAll) => openWords(card, { director: false, showAll }).find((w) => w.verb === 'show').key;
  assert.deepEqual([word(false), word(true)], ['Show', 'ToTable']);
});

test('only cards that were not there before travel in', () => {
  const fan = playerFan(HAND);
  assert.deepEqual(arrivals(null, fan), [], 'the first look moves nothing');
  assert.deepEqual(arrivals(new Set(['c1', 'c4']), fan), ['c2']);
});

test('one deck is a plain pile; several are fanned until one is chosen', () => {
  const a = { deckId: 'd1' };
  const b = { deckId: 'd2' };
  assert.deepEqual(deckLayout([], null), { mode: 'none' });
  assert.deepEqual(deckLayout([a], null), { mode: 'pile', pile: a, others: false });
  assert.deepEqual(deckLayout([a], 'd9'), { mode: 'pile', pile: a, others: false });
  assert.deepEqual(deckLayout([a, b], null), { mode: 'fan', piles: [a, b] });
  assert.deepEqual(deckLayout([a, b], 'd2'), { mode: 'pile', pile: b, others: true });
  assert.deepEqual(deckLayout([a, b], 'gone'), { mode: 'fan', piles: [a, b] }, 'a deck no longer offered is forgotten');
});

test('the Director\'s ask to draw: read defensively, popped up once, its deck marked', () => {
  const h = cleanHand({
    decks: { d1: { name: 'Fate' } },
    draws: [{ deckId: 'd1', pile: 3, canDraw: true, invited: true, heroes: [{ id: 'h2', name: 'Tam' }] }],
    asks: [{ deckId: 'd1', deckName: 'Fate', heroId: 'h2', key: 'ask1', offer: 3, cards: [{ place: 1, gone: false, face: { name: 'Sun', words: 'w' } }, { place: 2, gone: true }, { place: 0 }] }, { deckId: 'bad id', heroId: 'h2', key: 'x' }, { deckId: 'd1', heroId: 'h2' }],
  });
  assert.deepEqual(h.asks.map(({ cards, ...a }) => a), [{ deckId: 'd1', deckName: 'Fate', heroId: 'h2', key: 'ask1' }]);
  assert.deepEqual(h.asks[0].cards.map((c) => [c.place, c.face?.name ?? null]), [[1, 'Sun'], [2, null]], 'the cards an ask offers, by place');
  assert.deepEqual(cleanHand({}).asks, []);
  const piles = playerPiles(h);
  assert.equal(piles[0].askedFor, 'h2');
  assert.equal(playerPiles(HAND)[0].askedFor, '');
  assert.equal(freshAsk(h.asks, new Set(), piles).key, 'ask1');
  assert.equal(freshAsk(h.asks, new Set(['ask1']), piles), null, 'each ask pops up once');
  assert.equal(freshAsk(h.asks, new Set(), []), null, 'not for a deck the player cannot draw from');
});

test('the Director\'s words on a pile: draw, ask each hero\'s player, take an ask back', () => {
  const s = cleanScreen({ decks: [{ id: 'd1', name: 'Omens', pile: 4,
    askable: [{ heroId: 'h1', hero: 'Mira', player: 'Sam' }, { heroId: 'h2', hero: 'Tam', player: 'Jo' }, { heroId: '', hero: 'x' }],
    asked: [{ userId: 'u2', player: 'Jo' }, { userId: 'bad id' }] }] });
  assert.equal(s.decks[0].askable.length, 2);
  assert.deepEqual(s.decks[0].asked, [{ userId: 'u2', player: 'Jo' }]);
  const pile = directorView(s).piles[0];
  assert.deepEqual(pileWords(pile).map((w) => w.verb + (w.heroId || w.userId || '')), ['draw', 'askh1', 'take-backu2']);
  assert.deepEqual(pileWords({}).map((w) => w.verb), ['draw'], 'with no one to ask, only the draw');
});

test('two players with the same name keep their own ask words, matched by id', () => {
  const s = cleanScreen({ decks: [{ id: 'd1', name: 'Omens', pile: 4,
    askable: [{ heroId: 'h1', userId: 'u1', hero: 'Mira', player: 'Sam' }, { heroId: 'h2', userId: 'u2', hero: 'Tam', player: 'Sam' }],
    asked: [{ userId: 'u2', player: 'Sam' }] }] });
  const words = pileWords(directorView(s).piles[0]).map((w) => w.verb + (w.heroId || w.userId || ''));
  assert.deepEqual(words, ['draw', 'askh1', 'take-backu2']);
});

test('the hand grows by how far its lowest card reaches', () => {
  assert.equal(fanDepth(0, 80), 0);
  assert.equal(fanDepth(1, 80), 0, 'one card lies straight');
  const spots = fanSpots(9);
  assert.ok(fanDepth(9, 80) > Math.max(...spots.map((s) => s.y)), 'the tilt swings the outer corner lower than the drop');
  assert.ok(fanDepth(12, 80) <= fanDepth(9, 80) + 1, 'a squeezed fan reaches no lower than a full one');
});

test('the card faces the module declares ship in fonts/ with their licence', () => {
  const src = readFileSync(new URL('../scripts/card-hand.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /src: local\(/, 'no face falls back to a local font');
  for (const m of src.matchAll(/\$\{fonts\}\/([\w-]+\.woff2)/g)) {
    assert.ok(existsSync(new URL(`../fonts/${m[1]}`, import.meta.url)), m[1]);
    assert.match(readFileSync(new URL(`../fonts/${m[1].split('-')[0]}-OFL.txt`, import.meta.url), 'utf8'), /SIL Open Font License/, m[1]);
  }
});

test('the hand starts centred over the hotbar', () => {
  assert.deepEqual(handSpot({ width: 400, height: 200 }, { width: 1200, height: 800 }, 700), { x: 400, y: 488 });
  assert.deepEqual(handSpot({ width: 400, height: 200 }, { width: 1200, height: 800 }), { x: 400, y: 518 });
});

test('wiring: the rail, Chronicle\'s own cards and moves, nothing saved in Foundry', () => {
  const src = read('scripts/card-hand.mjs');
  assert.match(src, /railHtml\(\{[\s\S]*?lock: 'cs-ch-lock'[\s\S]*?shrink:[\s\S]*?away: 'cs-ch-away'/);
  assert.match(src, /putAwayWidget\('cards'\)/);
  assert.match(src, /loadVendored\(\['deck_card_markup\.js', 'deck_cards\.js'\]\)/);
  assert.match(src, /loadVendoredStyles\(\['decks_card\.css'\]\)/);
  assert.match(src, /DeckCards\.move\(card, 'draw'/);
  assert.match(src, /DeckCards\.turnOver\(el, loadFace\)/);
  assert.match(src, /askDecks\(\{ op: 'hand' \}\)/);
  assert.match(src, /api\.get\('\/decks\/screen'\)/);
  assert.doesNotMatch(src, /\.(update|create|setFlag)\(/, 'nothing is written to a Foundry document');
  assert.ok(read('module.json').includes('"styles/card-hand.css"'));
  const settings = read('scripts/settings.mjs');
  assert.match(settings, /register\(MODULE_ID, 'cardHand', \{[\s\S]*?scope: 'client'[\s\S]*?onChange: \(\) => Hooks\.callAll\('chronicleCardHandChanged'\)/);
  assert.match(read('scripts/module.mjs'), /registerCardHand\(\(\) => syncManager\?\.api \?\? null\)/);
  const lang = JSON.parse(read('lang/en.json')).CHRONICLE;
  assert.match(src, /deckLayout\(view\.piles, chosenDeck\)/);
  assert.match(src, /api\.post\(`\/decks\/\$\{pile\.deckId\}\/ask`, \{ heroId: w\.heroId \}\)/);
  assert.match(src, /api\.delete\(`\/decks\/\$\{pile\.deckId\}\/ask\/\$\{w\.userId\}`\)/);
  assert.match(src, /freshAsk\(view\.asks, seenAsks\(\), view\.piles\)/);
  for (const k of ['Label', 'Fold', 'Grow', 'FaceDown', 'CardOf', 'DrawFrom', 'DeckWords', 'DrawToLook', 'AskToDraw', 'TakeBackAsk', 'AskedPile', 'AskedTitle', 'DrawForHero', 'Later', 'DrawFor', 'DealTo', 'BackToHand', 'ChooseDeck', 'ChooseThis', 'OtherDecks']) {
    assert.ok(lang.CardHand[k], k);
  }
  for (const k of ['TurnOver', 'Play', 'AskToPlay', 'Show', 'PutBack', 'OnTable', 'Refused', 'MoveFailed']) assert.ok(lang.Decks[k], k);
});

test('Chronicle\'s card motion follows the person\'s motion setting', () => {
  const motion = read('scripts/motion.mjs');
  assert.match(motion, /if \(lv === 'full'\) delete root\.dataset\.motion;\s*else root\.dataset\.motion = lv;/);
});

const chronicleDir = process.env.CHRONICLE_DIR;
// Only an unset CHRONICLE_DIR skips: a moved source must fail, not go unchecked.
test('vendored card scripts and stylesheet match Chronicle (needs CHRONICLE_DIR)', { skip: !chronicleDir && 'CHRONICLE_DIR not set' }, () => {
  for (const src of DECK_FILES) {
    const theirs = join(resolve(chronicleDir), src);
    assert.ok(existsSync(theirs), `Chronicle has no ${src}; it moved or was renamed, so update tools/refresh-vendor.mjs`);
    const file = src.split('/').pop();
    assert.equal(readFileSync(join(VENDOR, file), 'utf8'), readFileSync(theirs, 'utf8'),
      `vendor/chronicle/${file} differs from Chronicle's; copy it again with tools/refresh-vendor.mjs`);
  }
});
