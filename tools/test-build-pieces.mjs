#!/usr/bin/env node
/** A piece dropped on a token: what is believed from the maker's window, and the item it becomes. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PIECE_FLAG, bookFile, bookPart, hasPiece, pagePart, pieceChoices, pieceFigures, pieceItem, pieceMessage, pieceSource,
  piecesToTakeOff, printOf, safePicture,
} from '../scripts/_build-pieces.mjs';

const FS = 'chronicle-sync';
const PAGE = '0c32d4f0-8064-4d27-8ea8-add1567ec20e';
const lift = { phase: 'lift', id: 1, x: 4, y: 5, name: 'Hex', from: { book: 'hex' }, picture: '' };
const figures = { kind: 'action', bonus: 3, damage: [5, 9, 12] };

test('the fingerprint is the one Draw Steel\'s maker sends, whatever order the keys come in', () => {
  assert.equal(printOf({ name: 'Hex', n: 1, list: [true, null, 'é'] }), '3020d9ee98086d5e');
  assert.equal(printOf({ list: [true, null, 'é'], n: 1, name: 'Hex' }), '3020d9ee98086d5e');
  assert.notEqual(printOf({ name: 'Hex', n: 2, list: [true, null, 'é'] }), '3020d9ee98086d5e');
});

test('a message about a piece is taken only when it has the right shape', () => {
  assert.equal(pieceMessage(lift).name, 'Hex');
  assert.deepEqual(pieceMessage({ phase: 'move', id: 1, x: 2, y: 3, name: 'x' }), { phase: 'move', id: 1, x: 2, y: 3 });
  for (const bad of [null, {}, { ...lift, phase: 'run' }, { ...lift, id: 0 }, { ...lift, id: '1' }, { ...lift, x: 'left' }, { ...lift, name: '' }, { ...lift, from: null }]) {
    assert.equal(pieceMessage(bad), null, JSON.stringify(bad));
  }
  assert.equal(pieceMessage({ ...lift, picture: 'https://evil.example/x.webp' }).picture, '', 'never an address');
  assert.equal(safePicture('data:image/svg+xml;base64,AAAA'), '');
  assert.equal(safePicture('data:image/webp;base64,AAAA'), 'data:image/webp;base64,AAAA');
});

test('where a piece is written: the book, a book monster, or a page with its fingerprint', () => {
  const at = { field: 'abilities_json', name: 'Hex', nth: 1 };
  assert.deepEqual(pieceSource({ book: 'hex' }), { book: 'hex' });
  assert.deepEqual(pieceSource({ book: 'goblin', ...at }), { book: 'goblin', ...at });
  assert.deepEqual(pieceSource({ page: PAGE, ...at, print: 'a'.repeat(16) }), { page: PAGE, ...at, print: 'a'.repeat(16) });
  for (const bad of [{ page: '../keys', ...at, print: 'a'.repeat(16) }, { page: PAGE, ...at }, { page: PAGE, ...at, field: 'dm_notes', print: 'a'.repeat(16) },
    { book: 'goblin', ...at, field: 'dm_notes' }, { book: 'goblin', ...at, nth: 0 }, {}, 'hex']) {
    assert.equal(pieceSource(bad), null, JSON.stringify(bad));
  }
});

test('figures are whole numbers within limits, or nothing', () => {
  assert.deepEqual(pieceFigures({ ...figures, extra: '<b>' }), figures);
  for (const bad of [{ ...figures, kind: 'spell' }, { ...figures, bonus: 2.5 }, { ...figures, bonus: 99 }, { ...figures, damage: [1, 2] },
    { ...figures, damage: [1, 2, 9999] }, { ...figures, damage: [1, 2, '3'] }, { ...figures, damage: [1, -2, 3] }, null]) {
    assert.equal(pieceFigures(bad), null, JSON.stringify(bad));
  }
});

const library = [{
  slug: 'hex', name: 'Hex', description: 'Good for hexers.',
  properties: { type: 'signature', keywords: ['Magic', 'Ranged'], distance: 'Ranged 10', target: '1 creature', power_roll: 'Might vs. Agility', tier1: '3 damage', tier2: '6 damage', tier3: '9 damage; {@condition slowed} (save ends)' },
}, { slug: 'grit', name: 'Grit', description: 'A trait.', properties: { type: 'trait', effect: 'It never <b>gives</b> up.' } }];
const damageOf = (item) => Object.values(item.system.power.effects).filter((e) => e.type === 'damage').map((e) => ['tier1', 'tier2', 'tier3'].map((t) => e.damage[t].value));

test('a book piece takes this monster\'s figures, its own words, and none of the library\'s remarks', () => {
  const source = { book: 'hex' };
  assert.equal(bookFile(source), 'creature-abilities.json');
  const item = pieceItem(bookPart(library, source), source, figures, { flagScope: FS, fight: 'c1' });
  assert.equal(item.name, 'Hex');
  assert.equal(item.system.category, '', 'it lands as a main action when the maker says so');
  assert.equal(item.system.power.roll.formula, '3');
  assert.deepEqual(damageOf(item), [['5', '9', '12']]);
  assert.doesNotMatch(JSON.stringify(item), /Good for hexers|Might vs/);
  assert.deepEqual(item.flags, { [FS]: { [PIECE_FLAG]: { fight: 'c1' } } }, 'never creature sync\'s own key');
  const trait = pieceItem(bookPart(library, { book: 'grit' }), { book: 'grit' }, { kind: 'trait', bonus: null, damage: [null, null, null] }, { flagScope: FS });
  assert.equal(trait.type, 'feature');
  assert.match(trait.system.description.value, /never &lt;b&gt;gives&lt;\/b&gt; up/);
});

test('figures for tiers the piece doesn\'t have, or too few, are refused whole', () => {
  const part = bookPart(library, { book: 'hex' });
  assert.equal(pieceItem(part, { book: 'hex' }, { ...figures, damage: [5, 9, null] }, { flagScope: FS }), null);
  assert.equal(pieceItem({ ...part, tier1: 'push 2' }, { book: 'hex' }, figures, { flagScope: FS }), null);
  assert.equal(pieceItem(part, { book: 'hex' }, { ...figures, kind: 'trait' }, { flagScope: FS }), null);
  assert.equal(bookPart(library, { book: 'nope' }), null);
});

test('a book monster\'s own part is found in the monster', () => {
  const list = [{ slug: 'goblin', properties: { traits: '[{"name":"Sly","description":"It hides."}]', abilities_json: '[{"name":"Stab","type":"signature","tier1":"2 damage"}]' } }];
  const source = { book: 'goblin', field: 'traits', name: 'Sly', nth: 1 };
  assert.equal(bookFile(source), 'monsters.json');
  const trait = pieceItem(bookPart(list, source), source, { kind: 'trait', bonus: null, damage: [null, null, null] }, { flagScope: FS });
  assert.match(trait.system.description.value, /It hides/);
  assert.equal(bookPart(list, { ...source, nth: 2 }), null);
});

test('a written piece is exactly the one lifted, keeps its damage, and never comes out of a hidden field', () => {
  const mine = { name: 'Ash', type: 'action', tier1: '7 fire damage', tier2: '11 fire damage', tier3: '14 fire damage', power_roll: '2d10 + 1' };
  const other = { ...mine, tier1: '1 fire damage' };
  const page = (list) => ({ fields_data: { abilities_json: JSON.stringify(list) } });
  const source = { page: PAGE, field: 'abilities_json', name: 'Ash', nth: 2, print: printOf(mine) };
  const found = pagePart(page([other, mine]), source);
  assert.deepEqual(found.part, mine);
  assert.deepEqual(damageOf(pieceItem(found.part, source, figures, { flagScope: FS })), [['7', '11', '14']]);
  assert.deepEqual(pagePart(page([mine, other]), source), { error: 'Changed' }, 'never a neighbour');
  assert.deepEqual(pagePart(page([mine]), source), { error: 'Changed' });
  assert.deepEqual(pagePart({}, source), { error: 'Changed' });
  assert.deepEqual(pagePart(page([other, mine]), source, new Set(['abilities_json'])), { error: 'Hidden' });
});

test('who it may go to', () => {
  const at = { linked: false, practice: false, kin: 3 };
  assert.deepEqual(pieceChoices(at), ['one', 'all']);
  assert.deepEqual(pieceChoices({ ...at, kin: 1 }), ['one']);
  assert.deepEqual(pieceChoices({ ...at, linked: true, kin: 1 }), ['all'], 'a shared sheet is the page');
  assert.deepEqual(pieceChoices({ ...at, practice: true }), ['one'], 'practice never changes the page');
  assert.deepEqual(pieceChoices({ ...at, practice: true, linked: true }), []);
});

test('a piece comes off with its own fight, and only then', () => {
  const given = (id, fight) => ({ _id: id, flags: { [FS]: { [PIECE_FLAG]: { fight } } } });
  const items = [given('a', 'c1'), given('b', 'c2'), given('c', ''), { _id: 'd', flags: { [FS]: { creatureAbility: 'x' } } }, { _id: 'e' }];
  assert.deepEqual(piecesToTakeOff(items, (f) => f === 'c1', FS), ['a']);
  assert.deepEqual(piecesToTakeOff(undefined, () => true, FS), []);
  assert.equal(hasPiece([{ name: 'HEX ' }], 'hex'), true);
});
