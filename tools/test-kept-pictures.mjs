#!/usr/bin/env node
/** An actor whose page keeps its picture from players: scripts/_kept-pictures.mjs. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { keepsPicture, keptPicturePlan, shownAgain, retireWorn, retireOrTell } from '../scripts/_kept-pictures.mjs';

const ID = '11111111-1111-4111-8111-111111111111';
const COPY = `worlds/w/chronicle-media/${ID}.png`;
const FLAG = 'flags.chronicle-sync.pics';
const plan = (applied, current) => keptPicturePlan({ applied, current, stock: 'stock.svg', none: 'generic', flag: 'pics' });
const WORN = { img: ID, imgPath: COPY, token: ID, tokenPath: COPY, loop: ID, framed: ID, framedPath: COPY };

test('a page says whether it keeps its picture; one that does not say follows what the actor last heard', () => {
  assert.equal(keepsPicture({ kept_from_players: ['picture'] }), true);
  assert.equal(keepsPicture({ kept_from_players: ['words'] }, { kept: true }), false);
  assert.equal(keepsPicture({}, { kept: true }), true);
  assert.equal(keepsPicture({}, null), false);
});

test('sync\'s own copies come off and nothing on the actor names them', () => {
  const c = plan(WORN, { img: COPY, token: COPY });
  assert.equal(c.img, 'stock.svg');
  assert.equal(c['prototypeToken.texture.src'], 'stock.svg');
  assert.ok(!JSON.stringify(c).includes(ID), JSON.stringify(c));
  assert.equal(c[FLAG].kept, true);
  assert.deepEqual(plan(c[FLAG], { img: 'stock.svg', token: 'stock.svg' }), {}, 'done once');
  assert.equal(plan(null, null).img, 'stock.svg', 'a new actor starts without it');
});

test('a picture the GM chose in Foundry stays', () => {
  const c = plan(WORN, { img: 'mine.png', token: 'https://x.test/mine.png' });
  assert.deepEqual(Object.keys(c), [FLAG]);
  assert.ok(!JSON.stringify(c).includes(ID));
});

test('a page that shows its picture again drops the mark', () => {
  assert.deepEqual(shownAgain({ img: COPY }, null, 'pics'), { img: COPY });
  assert.deepEqual(shownAgain({ img: COPY }, { kept: true, img: '' }, 'pics'), { img: COPY, [FLAG]: { kept: false, img: '' } });
});

test('the files worn before are blanked, and one still in use is reported', async () => {
  const run = async (inUse, retire = async () => ID) => {
    const got = [];
    const gone = await retireWorn({ before: WORN, wore: [COPY, 'mine.png'], pictures: { retire: (p) => { got.push(p); return retire(p); } }, inUse: () => inUse });
    return [gone, got];
  };
  assert.deepEqual(await run(false), [true, [COPY]]);
  assert.deepEqual(await run(true), [false, []]);
  assert.deepEqual(await run(false, async () => null), [false, [COPY]]);
});

test('a copy the actor wears with no note that sync wrote it is left, and reported', async () => {
  const got = [];
  const gone = await retireWorn({ before: { kept: false }, wore: [COPY], pictures: { retire: async (p) => got.push(p) }, inUse: () => false });
  assert.deepEqual([gone, got], [false, []]);
});

test('the GM is told only when a second try still finds the file', async () => {
  const run = async (answers) => {
    let told = 0;
    await retireOrTell(async () => answers.shift(), () => { told += 1; }, 1);
    await new Promise((r) => setTimeout(r, 20));
    return told;
  };
  assert.equal(await run([true]), 0);
  assert.equal(await run([false, true]), 0);
  assert.equal(await run([false, false]), 1);
});
