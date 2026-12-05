#!/usr/bin/env node
/**
 * Homebrew "Ask the Director" in Foundry: the waiting list's shape, the
 * answer body, which asks need a card and which cards are stale, and the
 * GM chat card, with every Chronicle word escaped.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CARD_STATE, REPLY_MAX, answerBody, answerPath, askEvent, askLines, asksNeedingCards, cardHtml, cardModel, cleanAsks,
  isRunId, modelFromFlag, settleModel, settledLine, settledState, staleCards,
} from '../scripts/_homebrew-ask.mjs';

const run = (id, extra = {}) => ({
  id, recipe: 'Fate\'s pull', what: 'x', status: 'held', lines: [], kind: 'ask',
  ask: { asker: 'Mira', askerId: 'u1', ask: 'draw from Omens', step: 1, later: [{ step: 2, action: 'add-condition', label: 'Add a condition' }, { step: 3, action: 'roll', label: 'Roll first' }] },
  ...extra,
});
const words = {
  wants: '{asker} wants to {ask}', asks: '{asker} asks you', rule: 'Homebrew rule “{recipe}” asks you first.', after: 'After Yes: {later}',
  someone: 'Someone', yes: 'Yes', no: 'No', other: 'Other', send: 'Send', replyLabel: 'Your reply', replyHint: 'A few words',
  answeredYes: 'Answered Yes', answeredNo: 'Answered No', answeredOther: 'Answered Other', by: '{answer} by {who}',
  takenBack: 'Taken back', gone: 'No longer waiting',
};

test('the waiting list keeps asks a Director can answer and leaves rolls and malformed runs out', () => {
  const asks = cleanAsks({ data: [run('r1'), run('r2', { kind: 'roll', roll: { player: 'Bo' }, ask: undefined }), run('bad id'), { id: 'r4' }, null, run('r5')], total: 6 });
  assert.deepEqual(asks.map((a) => a.id), ['r1', 'r5']);
  assert.deepEqual(asks[0], { id: 'r1', recipe: 'Fate\'s pull', asker: 'Mira', ask: 'draw from Omens', later: ['Add a condition', 'Roll first'] });
  assert.deepEqual(cleanAsks([run('r1')]).length, 1);
  assert.deepEqual(cleanAsks(undefined), []);
});

test('an answer is yes, no or other; only Other carries a reply, trimmed and folded', () => {
  assert.deepEqual(answerBody('yes', 'ignored'), { answer: 'yes' });
  assert.deepEqual(answerBody('no'), { answer: 'no' });
  assert.deepEqual(answerBody('other'), { answer: 'other' });
  assert.deepEqual(answerBody('other', '  not\n  tonight\t '), { answer: 'other', reply: 'not tonight' });
  assert.equal(answerBody('other', 'x'.repeat(REPLY_MAX + 50)).reply.length, REPLY_MAX);
  assert.equal(answerBody('maybe'), null);
  assert.equal(answerBody(undefined), null);
});

test('the answer path encodes the run id', () => {
  assert.equal(answerPath('run-1'), '/homebrew/asks/run-1/answer');
  assert.equal(answerPath('a/b'), '/homebrew/asks/a%2Fb/answer');
  assert.ok(isRunId('run-1') && !isRunId('a b') && !isRunId('') && !isRunId(5));
});

test('a live ask message is the run id and state only', () => {
  assert.deepEqual(askEvent({ type: 'homebrew.ask', payload: { id: 'r1', state: 'waiting', ask: 'leak' } }), { type: 'homebrew.ask', id: 'r1', state: 'waiting' });
  assert.deepEqual(askEvent({ type: 'homebrew.answered', payload: { id: 'r1', state: 'yes' } }), { type: 'homebrew.answered', id: 'r1', state: 'yes' });
  assert.equal(askEvent({ type: 'homebrew.ask', payload: { state: 'waiting' } }), null);
  assert.equal(askEvent({ type: 'entity.updated', payload: { id: 'r1' } }), null);
  assert.equal(askEvent(null), null);
});

test('a card is settled by the answer, a take-back, or anything else that ends the wait', () => {
  for (const s of ['yes', 'no', 'other']) assert.equal(settledState(s), s);
  assert.equal(settledState('taken_back'), 'taken_back');
  for (const s of ['rolled', 'missed', 'set_aside', '', undefined]) assert.equal(settledState(s), 'gone');
});

test('only asks without a card, and not being posted, need one: a replay never doubles', () => {
  const asks = [{ id: 'r1' }, { id: 'r2' }, { id: 'r3' }];
  assert.deepEqual(asksNeedingCards(asks, ['r1'], ['r3']).map((a) => a.id), ['r2']);
  assert.deepEqual(asksNeedingCards(asks, ['r1', 'r2', 'r3']), []);
  assert.deepEqual(asksNeedingCards(asks, new Set()).map((a) => a.id), ['r1', 'r2', 'r3']);
  // Run twice with the same state: the second pass posts nothing new once carded.
  const carded = new Set();
  const first = asksNeedingCards(asks, carded);
  first.forEach((a) => carded.add(a.id));
  assert.deepEqual(asksNeedingCards(asks, carded), []);
});

test('a card still waiting for a run that left the list is stale; settled cards are not', () => {
  const cards = [{ runId: 'r1', state: 'waiting' }, { runId: 'r2', state: 'waiting' }, { runId: 'r3', state: 'yes' }];
  assert.deepEqual(staleCards(cards, ['r1']), ['r2']);
  assert.deepEqual(staleCards(cards, []), ['r1', 'r2']);
  assert.deepEqual(staleCards(cards, ['r1', 'r2']), []);
});

test('the card words say who asked, for what, the rule and what follows a Yes', () => {
  const m = cardModel(cleanAsks([run('r1')])[0]);
  assert.deepEqual(askLines(m, words), {
    title: 'Mira wants to draw from Omens',
    rule: 'Homebrew rule “Fate\'s pull” asks you first.',
    after: 'After Yes: Add a condition, Roll first',
  });
  const bare = askLines({ asker: '', ask: '', recipe: '', later: [] }, words);
  assert.deepEqual(bare, { title: 'Someone asks you', rule: '', after: '' });
});

test('a waiting card has Yes, No and Other and a reply box; a settled one has only its line', () => {
  const m = cardModel(cleanAsks([run('r1')])[0]);
  const html = cardHtml(m, words);
  for (const a of ['yes', 'no', 'other', 'send-other']) assert.match(html, new RegExp(`data-hb-action="${a}"`));
  assert.match(html, /class="chronicle-hb-reply" hidden/);
  assert.match(html, /maxlength="200"/);
  const done = settleModel(m, 'yes', { by: 'GM' });
  const settled = cardHtml(done, words, settledLine(done, words));
  assert.doesNotMatch(settled, /<button/);
  assert.match(settled, /Answered Yes by GM/);
  assert.match(settled, /data-state="yes"/);
});

test('settled lines name the answer, who gave it, the reply, a take-back and a lost wait', () => {
  const m = cardModel(cleanAsks([run('r1')])[0]);
  assert.equal(settledLine(settleModel(m, 'no'), words), 'Answered No');
  assert.equal(settledLine(settleModel(m, 'other', { by: 'GM', reply: 'not tonight' }), words), 'Answered Other by GM: not tonight');
  assert.equal(settledLine(settleModel(m, 'taken_back'), words), 'Taken back');
  assert.equal(settledLine(settleModel(m, 'set_aside'), words), 'No longer waiting');
  assert.equal(settledLine(m, words), '');
});

test('the card escapes the asker, the ask, the rule and the later steps', () => {
  const ask = cleanAsks([run('r1', {
    recipe: '<script>r</script>',
    ask: { asker: '<img src=x onerror=1>', ask: '"><b>do</b>', step: 1, later: [{ label: '<i>later</i>' }] },
  })])[0];
  const html = cardHtml(cardModel(ask), words);
  assert.ok(!/<script|<img|<b>do|<i>later/.test(html));
  assert.match(html, /&lt;img src=x/);
  assert.match(html, /data-hb-run="r1"/);
});

test('a flag read back keeps only known fields and a build\'s unknown state reads as waiting', () => {
  const m = cardModel(cleanAsks([run('r1')])[0]);
  assert.deepEqual(modelFromFlag(m), m);
  assert.equal(modelFromFlag({ ...m, state: 'weird' }).state, CARD_STATE.WAITING);
  assert.equal(modelFromFlag({ runId: 'bad id' }), null);
  assert.equal(modelFromFlag(null), null);
  assert.equal(modelFromFlag({ ...m, extra: 'x' }).extra, undefined);
});
