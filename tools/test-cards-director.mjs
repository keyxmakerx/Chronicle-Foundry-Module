#!/usr/bin/env node
/**
 * The Director's cards on the one screen: what Chronicle's replies are kept
 * to, what the one button says and which calls it makes, and the pane itself
 * against a stand-in page: it reads, presses, and lets go of everything.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calls, cleanBoard, cleanChooser, settle, ways, wording } from '../scripts/_cards-director.mjs';

const face = (name) => ({ cardId: 'k', name, words: 'w', picture: 'secret-media-id' });
const BODY = {
  decks: [
    { id: 'd1', name: 'Omens', pile: 6, drawn: [{ copyId: 'c1', face: face('The Tide') }], askable: [{ heroId: 'h1', hero: 'Brannoc' }] },
    { id: 'd2', name: 'Fates', pile: 2, drawn: [] },
  ],
  heroes: [{ id: 'h1', name: 'Brannoc', player: true }, { id: 'h2', name: 'Ilse', player: true }, { id: 'h3', name: 'Sorrel', player: false }],
  asks: [{ deckId: 'd1', userId: 'u2', heroId: 'h2', words: 'Ilse is asked to pick one of three.', cards: [face('A'), face('B'), face('C')] }, { deckId: '../x', userId: 'u', words: 'no' }],
  out: [
    { heroId: 'h1', name: 'Brannoc', cards: [{ deckId: 'd1', copyId: 'c2', face: face('The Bell'), status: 'Brannoc has not turned it over', canReveal: true }, { deckId: 'd1', copyId: 'bad/id', face: face('X') }] },
    { heroId: '', name: '', cards: [{ deckId: 'd1', copyId: 'c3', face: face('The Lamp'), status: 'Everyone sees it' }] },
  ],
};
const board = cleanBoard(BODY);
const pick = (o) => ({ deck: 'd1', who: 'me', how: 'any', card: '', cardName: '', ...o });

test('a reply is kept to what is drawn: bad ids go, and so do pictures', () => {
  assert.deepEqual(board.held.map((c) => [c.id, c.deckId, c.face.name]), [['c1', 'd1', 'The Tide']]);
  assert.equal(board.asks.length, 1);
  assert.deepEqual(board.out.map((o) => o.cards.map((c) => c.id)), [['c2'], ['c3']]);
  assert.equal(JSON.stringify(board).includes('secret-media-id'), false);
  assert.deepEqual(cleanBoard(null), { decks: [], heroes: [], held: [], asks: [], out: [], peeks: false, sameRoom: false });
});

test('a Chronicle that does not say who is played falls back to who can be asked', () => {
  const old = cleanBoard({ ...BODY, heroes: BODY.heroes.map(({ id, name }) => ({ id, name })), asks: undefined, out: undefined });
  assert.deepEqual(old.heroes.map((h) => h.player), [true, false, false]);
  assert.deepEqual([old.asks, old.out], [[], []]);
});

test('a pick that is no longer possible falls back', () => {
  assert.deepEqual(settle(board, pick({ deck: 'gone', who: 'gone', how: 'one', card: 'k1', cardName: 'X' })), pick({ how: 'one' }));
  assert.equal(settle(board, pick({ who: 'h3', how: 'three' })).how, 'any', 'nobody plays Sorrel');
  assert.equal(settle(board, pick({ who: 'all', how: 'one', card: 'k1' })).how, 'any', 'one card cannot go to everyone');
  assert.deepEqual(ways(board, pick({ who: 'me' })), ['any', 'one']);
  assert.deepEqual(ways(board, pick({ who: 'all' })), ['any', 'three']);
});

test('the button says what it will do', () => {
  const says = (o) => { const w = wording(board, pick(o)); return [w.go, w.give, w.line, w.ready, !!w.ask]; };
  assert.deepEqual(says({}), ['Draw', '', 'OnlyYou', true, false]);
  assert.deepEqual(says({ how: 'one' }), ['Draw', '', 'PressACard', false, false]);
  assert.deepEqual(says({ how: 'one', card: 'k' }), ['Take', '', 'ComesToYou', true, false]);
  assert.deepEqual(says({ who: 'h1' }), ['Ask', 'GiveOne', 'Draws', true, true]);
  assert.deepEqual(says({ who: 'h1', how: 'one', card: 'k' }), ['Ask', 'GiveCard', 'NotTold', true, true]);
  assert.deepEqual(says({ who: 'h1', how: 'three' }), ['AskPick', '', 'Picks', true, true]);
  assert.deepEqual(says({ who: 'h3' }), ['GiveOne', '', 'NobodyPlays', true, false]);
  assert.deepEqual(says({ who: 'all' }), ['AskAll', 'GiveAll', 'EachDraws', true, true]);
});

test('every wording is in the language file', () => {
  const dir = JSON.parse(readFileSync(new URL('../lang/en.json', import.meta.url), 'utf8')).CHRONICLE.Decks.Dir;
  for (const who of ['me', 'h1', 'h3', 'all']) {
    for (const how of ['any', 'one', 'three']) {
      for (const card of ['', 'k']) {
        const p = settle(board, pick({ who, how, card, cardName: card }));
        const w = wording(board, p);
        assert.ok(dir.Go[w.go] && dir.Line[w.line] && dir.How[p.how] && (!w.give || dir.Just[w.give]), JSON.stringify(w));
      }
    }
  }
  const src = readFileSync(new URL('../scripts/cards-director.mjs', import.meta.url), 'utf8');
  for (const [, k] of src.matchAll(/(?<![\w.])t\('([A-Za-z]+)'/g)) assert.equal(typeof dir[k], 'string', k);
});

test('the calls: asks reach only played heroes, and giving any card draws it first', () => {
  assert.deepEqual(calls(board, pick({}), false), [{ path: '/decks/d1/draw', body: { count: 1 } }]);
  assert.deepEqual(calls(board, pick({ how: 'one', card: 'k' }), false), [{ path: '/decks/d1/deal-card', body: { cardId: 'k', to: 'me' } }]);
  assert.deepEqual(calls(board, pick({ who: 'all', how: 'three' }), true).map((c) => c.body), [{ heroId: 'h1', offer: 3 }, { heroId: 'h2', offer: 3 }]);
  assert.deepEqual(calls(board, pick({ who: 'h1', how: 'one', card: 'k' }), true)[0].body, { heroId: 'h1', cardId: 'k' });
  assert.deepEqual(calls(board, pick({ who: 'h1', how: 'one', card: 'k' }), false)[0].body, { cardId: 'k', to: 'hand', heroId: 'h1' });
  assert.deepEqual(calls(board, pick({ who: 'h3' }), false), [{ path: '/decks/d1/draw', hero: 'Sorrel', body: { count: 1 }, deal: 'h3' }]);
});

test('a whole deck read for choosing keeps what is left and where the rest is', () => {
  assert.deepEqual(cleanChooser({ cards: [{ cardId: 'k1', face: face('A'), left: 2 }, { cardId: 'k2', face: face('B'), left: 0, where: 'With you' }, { cardId: 'x/y', face: face('C') }] })
    .map((c) => [c.id, c.left, c.where]), [['k1', 2, ''], ['k2', 0, 'With you']]);
});
