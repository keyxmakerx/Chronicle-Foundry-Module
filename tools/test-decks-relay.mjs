#!/usr/bin/env node
/**
 * The Satchel's Cards tab relay and its view model: who may ask, which member
 * the call runs as (the asker's own, whatever the request says), which moves
 * are relayed, what a player is given back (a face-down card carries nothing),
 * the round trip with real encryption, and the wiring.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DECKS_MSG, DECKS_WS, PLAYER_VERBS, deckCall, deckErrorFrom, deckReply, isDecksMessage, planDeckAsk, readDeckReply,
} from '../scripts/_decks-relay.mjs';
import { cardHtml, cleanCopy, cleanHand, cleanLook, cleanScreen, handSize, playerMoves } from '../scripts/_deck-view.mjs';
import { decryptReply, encryptReply, generateRequestKeys } from '../scripts/_stash-crypto.mjs';
import { SATCHEL_TABS } from '../scripts/_satchel.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const MAPPINGS = { 'member-mira': 'f-mira', 'member-gm': 'f-gm' };

const HAND = {
  decks: { d1: { name: 'Fate', kinds: [{ key: 'boon', name: 'Boon', colour: 'teal' }], discard: true,
    look: { shape: 'tall', border: 'gilt', back: { pattern: 'stars', colour: 'teal', words: 'Fate', sign: 'moon', picture: 'x' }, kinds: [{ key: 'boon', name: 'Boon', colour: 'teal', sign: 'sun' }, { key: '' }], junk: 1 } },
    'bad id!': { name: 'x' } },
  mine: [{ heroId: 'h1', name: 'Mira', acts: true, hand: [
    { deckId: 'd1', copy: { id: 'c1', deckId: 'd1', faceUp: false, waiting: false, face: { name: 'Leaked', words: 'secret' } } },
    { deckId: 'd1', copy: { id: 'c2', deckId: 'd1', faceUp: true, askFirst: true, face: { name: 'Second Wind', words: 'Regain 5 Stamina.', kindKey: 'boon', rare: true } } },
  ], play: [] }],
  party: [], table: [{ deckId: 'd1', cards: [{ copyId: 'c9', face: { name: 'The Tide' } }] }],
  others: [{ heroId: 'h2', heroName: 'Brannoc', deckId: 'd1', count: 2, faces: [] }],
  draws: [{ deckId: 'd1', pile: 7, canDraw: true, drawsLeft: 2, heroes: [{ id: 'h1', name: 'Mira' }] }],
  extra: 'dropped',
};

test('message types and the live message name', () => {
  assert.equal(DECKS_MSG.ASK, 'decks:ask');
  assert.equal(DECKS_WS, 'decks.changed');
  assert.ok(isDecksMessage({ type: 'decks:reply' }) && !isDecksMessage({ type: 'trackers:list' }) && !isDecksMessage(null));
  assert.deepEqual([...PLAYER_VERBS], ['turn', 'peek', 'show', 'play', 'discard']);
});

test('the call runs as the member the sender is matched to, never one the request names', async () => {
  const { publicJwk } = await generateRequestKeys();
  const plan = planDeckAsk({ requestId: 'abcd1234efgh', publicKey: publicJwk, op: 'hand', user: 'member-gm', member: 'member-gm' },
    { senderId: 'f-mira', senderIsGM: false, mappings: MAPPINGS });
  assert.deepEqual(plan, { ok: true, member: 'member-mira', call: { method: 'get', path: '/decks/hand?user=member-mira' } });
});

test('only a player\'s moves and a draw are relayed, with checked ids', () => {
  assert.deepEqual(deckCall({ op: 'move', verb: 'play', deckId: 'd1', copyId: 'c2' }, 'm'),
    { method: 'post', path: '/decks/d1/copies/c2/play?user=m', body: {} });
  assert.deepEqual(deckCall({ op: 'draw', deckId: 'd1', heroId: 'h1', count: 5 }, 'm'),
    { method: 'post', path: '/decks/d1/draw?user=m', body: { heroId: 'h1' } });
  assert.deepEqual(deckCall({ op: 'move', verb: 'discard', deckId: 'd1', copyId: 'c2' }, 'm'),
    { method: 'post', path: '/decks/d1/copies/c2/discard?user=m', body: {} });
  for (const verb of ['deal', 'take-back', 'keep', 'put-back', '']) {
    assert.equal(deckCall({ op: 'move', verb, deckId: 'd1', copyId: 'c2' }, 'm'), null, verb);
  }
  assert.equal(deckCall({ op: 'move', verb: 'play', deckId: '../x', copyId: 'c2' }, 'm'), null);
  assert.equal(deckCall({ op: 'move', verb: 'play', deckId: 'd1', copyId: 'c2?user=gm' }, 'm'), null);
  assert.equal(deckCall({ op: 'draw', deckId: 'd1' }, 'm'), null);
  // A pick from an offer names a place and the ask, and nothing else gets through.
  assert.deepEqual(deckCall({ op: 'draw', deckId: 'd1', heroId: 'h1', pick: 2, askKey: 'a1', cardId: 'k9' }, 'm').body, { heroId: 'h1', pick: 2, askKey: 'a1' });
  for (const bad of [{ pick: 0, askKey: 'a1' }, { pick: 9, askKey: 'a1' }, { pick: '2', askKey: 'a1' }, { pick: 2, askKey: '../x' }, { pick: 2 }]) {
    assert.equal(deckCall({ op: 'draw', deckId: 'd1', heroId: 'h1', ...bad }, 'm'), null, JSON.stringify(bad));
  }
  assert.equal(deckCall({ op: 'screen' }, 'm'), null);
});

test('a sender with no link, a GM sender, a bad request or a bad move', async () => {
  const { publicJwk } = await generateRequestKeys();
  const ask = { requestId: 'abcd1234efgh', publicKey: publicJwk, op: 'hand' };
  assert.equal(planDeckAsk(ask, { senderId: 'f-tam', senderIsGM: false, mappings: MAPPINGS }).code, 'no_mapping');
  assert.equal(planDeckAsk(ask, { senderId: 'f-gm', senderIsGM: true, mappings: MAPPINGS }).code, 'not_player');
  assert.equal(planDeckAsk({ ...ask, requestId: 'x' }, { senderId: 'f-mira', senderIsGM: false, mappings: MAPPINGS }).code, 'bad_request');
  assert.equal(planDeckAsk({ ...ask, publicKey: { kty: 'oct' } }, { senderId: 'f-mira', senderIsGM: false, mappings: MAPPINGS }).code, 'bad_request');
  assert.equal(planDeckAsk({ ...ask, op: 'move', verb: 'deal', deckId: 'd1', copyId: 'c1' }, { senderId: 'f-mira', senderIsGM: false, mappings: MAPPINGS }).code, 'bad_move');
});

test('errors: a refused move keeps Chronicle\'s sentence, short', () => {
  assert.deepEqual(deckErrorFrom({ status: 403 }), { code: 'refused' });
  assert.deepEqual(deckErrorFrom({ status: 404 }), { code: 'missing' });
  assert.deepEqual(deckErrorFrom({ status: 409, data: { message: 'Nothing left in this deck.' } }), { code: 'conflict', message: 'Nothing left in this deck.' });
  assert.equal(deckErrorFrom({ status: 422, serverMessage: 'x'.repeat(500) }).message.length, 200);
  assert.deepEqual(deckErrorFrom({ status: 500 }), { code: 'unreachable' });
});

test('a face-down card carries nothing but its id, even when the reply does', () => {
  const h = cleanHand(HAND);
  const down = h.mine[0].hand[0];
  assert.deepEqual(down, { id: 'c1', deckId: 'd1', faceUp: false, waiting: false, open: false, askFirst: false, face: null });
  assert.equal(JSON.stringify(h).includes('Leaked') || JSON.stringify(h).includes('secret'), false);
  assert.equal(h.mine[0].hand[1].face.name, 'Second Wind');
  assert.equal(h.decks['bad id!'], undefined);
  assert.equal('extra' in h, false);
  assert.equal(handSize(h), 2 + 1 + 2 + 1);
  assert.equal(cleanCopy({ id: '<img>' }), null);
});

test('a deck brings its look and whether a player may put a card back', () => {
  const d = cleanHand(HAND).decks.d1;
  assert.equal(d.discard, true);
  assert.equal(d.look.shape, 'tall');
  assert.deepEqual(d.look.back, { pattern: 'stars', colour: 'teal', words: 'Fate', sign: 'moon' });
  assert.deepEqual(d.look.kinds, [{ key: 'boon', name: 'Boon', colour: 'teal', sign: 'sun' }]);
  assert.equal('junk' in d.look, false);
  assert.equal(cleanHand({ decks: { d2: { name: 'x', discard: 'yes' } } }).decks.d2.discard, false);
  assert.equal(cleanLook({ shape: 'x'.repeat(99) }).shape.length, 24);
  assert.deepEqual(cleanLook(null).kinds, []);
});

test('the moves a player is offered', () => {
  const up = cleanCopy({ id: 'c', faceUp: true, face: { name: 'A' } });
  assert.deepEqual(playerMoves(cleanCopy({ id: 'c' }), { acts: true, inHand: true }), ['turn']);
  assert.deepEqual(playerMoves(up, { acts: true, inHand: true }), ['play', 'show']);
  assert.deepEqual(playerMoves(up, { acts: true, inHand: true, party: true }), ['play']);
  assert.deepEqual(playerMoves({ ...up, waiting: true }, { acts: true, inHand: true }), []);
  assert.deepEqual(playerMoves(up, { acts: false, inHand: true }), []);
  assert.deepEqual(playerMoves(up, { acts: true, inHand: false }), []);
  assert.deepEqual(playerMoves(up, { acts: true, inHand: true, discard: true }), ['play', 'show', 'discard']);
  assert.deepEqual(playerMoves(cleanCopy({ id: 'c' }), { acts: true, inHand: true, discard: true }), ['turn']);
  assert.deepEqual(playerMoves({ ...up, waiting: true }, { acts: true, inHand: true, discard: true }), []);
});

test('a card\'s words are escaped', () => {
  const html = cardHtml({ id: 'c1', deckId: 'd1', face: { name: '<b>x</b>', words: '"><script>', corner: '', kindKey: '' } }, { deckName: '<i>', buttons: [['play', 'Play']] });
  assert.ok(!html.includes('<b>x') && !html.includes('<script>') && !html.includes('<i>'));
  assert.ok(html.includes('data-deck-move="play"') && html.includes('data-copy="c1"'));
});

test('the Director\'s screen keeps picked decks and drawn cards', () => {
  const s = cleanScreen({ decks: [{ id: 'd1', name: 'Omens', pile: 9, picked: true, drawn: [{ copyId: 'c1', face: { name: 'The Tide' } }, { copyId: 'bad id', face: { name: 'x' } }] }, { id: '', name: 'bad' }],
    heroes: [{ id: 'h1', name: 'Mira' }, { id: 'h2' }] });
  assert.equal(s.decks.length, 1);
  assert.equal(s.decks[0].drawn.length, 1);
  assert.deepEqual(s.heroes, [{ id: 'h1', name: 'Mira' }]);
});

test('round trip: the GM seals, the player opens and rebuilds', async () => {
  const pair = await generateRequestKeys();
  const sent = deckReply('hand', { body: HAND });
  const opened = readDeckReply(await decryptReply(pair.privateKey, await encryptReply(pair.publicJwk, sent)));
  assert.equal(opened.ok, true);
  assert.equal(opened.hand.mine[0].hand[0].face, null);
  // A reply from a client that is not trusted is rebuilt the same way.
  const forged = readDeckReply({ ok: true, hand: { mine: [{ name: 'X', acts: true, hand: [{ copy: { id: 'c1', faceUp: false, face: { name: 'peek' } } }] }] } });
  assert.equal(forged.hand.mine[0].hand[0].face, null);
  assert.deepEqual(readDeckReply({ ok: false, error: { code: 'conflict', message: 'Gone.' } }), { ok: false, error: { code: 'conflict', message: 'Gone.' } });
  assert.deepEqual(deckReply('move', { body: { copyIds: ['c1'], deck: { secret: 1 } } }), { ok: true });
});

test('only a peek\'s answer carries a face, cut to what is drawn', () => {
  const body = { copyIds: ['c1'], face: { cardId: 'x', name: 'Moon', words: 'Dark.', picture: 'secret-file' } };
  for (const verb of ['turn', 'show', 'play', 'discard']) assert.deepEqual(deckReply('move', { body }, verb), { ok: true });
  const got = readDeckReply(deckReply('move', { body }, 'peek'));
  assert.equal(got.face.name, 'Moon');
  assert.ok(!JSON.stringify(got).includes('secret-file'));
  const h = cleanHand({ decks: { d1: { name: 'A', canPeek: true, showAll: 'yes' } } });
  assert.deepEqual([h.decks.d1.canPeek, h.decks.d1.showAll], [true, false]);
});

test('wiring: sealed answers, GM-only notices, the tab is the player\'s', () => {
  const relay = read('scripts/decks-relay.mjs');
  assert.ok(relay.includes('encryptReply(data.publicKey, body)'));
  assert.ok(relay.includes("case DECKS_MSG.CHANGED:\n        if (fromGM)"));
  assert.ok(relay.includes('if (fromGM && data.toUserId === game.user.id) settleSealed(data);'));
  assert.ok(!/userId:\s*game\.user/.test(relay), 'no user id in the ask');
  assert.ok(SATCHEL_TABS.includes('cards'));
  const satchel = read('scripts/satchel.mjs');
  assert.ok(satchel.includes("cards.hidden = !showTrackersTab(game.user)"));
  // Closing the window stops the tab's hooks, so no ask goes out for a closed window.
  assert.match(satchel, /_onClose\(options\) \{[\s\S]*?this\._closeCards\(\);[\s\S]*?super\._onClose/);
  const lang = JSON.parse(read('lang/en.json'));
  for (const k of ['Tab', 'TurnOver', 'Play', 'AskToPlay', 'Show', 'Draw', 'Deal', 'ToTable', 'PutBack', 'GMOff']) {
    assert.equal(typeof lang.CHRONICLE.Decks[k], 'string', k);
  }
});
