import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  WORKED_OUT_MSG, WORKED_OUT_WS, afterReply, askAgainAfter, cleanGroups, countLines, isWorkedOutMessage, planWorkedOutAsk, workedOutReply,
} from '../scripts/_worked-out-relay.mjs';
import { decryptReply, encryptReply, generateRequestKeys } from '../scripts/_stash-crypto.mjs';

const MAPPINGS = { 'member-mira': 'f-mira', 'member-gm': 'f-gm' };
const DATA = [{ heading: 'Who rings the bell?', lines: [{ body: 'A name cut into the clapper.', page: 'The drowned abbey', at: '2027-01-02T00:00:00Z' }] }];

test('the lines are read for the sender\'s own member, whatever the request names', async () => {
  const { publicJwk } = await generateRequestKeys();
  const ask = { type: WORKED_OUT_MSG.LIST, requestId: 'abcd1234efgh', publicKey: publicJwk, user: 'member-gm', role: 3 };
  assert.equal(isWorkedOutMessage(ask), true);
  assert.equal(planWorkedOutAsk(ask, { senderId: 'f-mira', senderIsGM: false, mappings: MAPPINGS }).path, '/worked-out?user=member-mira');
  assert.deepEqual(planWorkedOutAsk(ask, { senderId: 'f-tam', senderIsGM: false, mappings: MAPPINGS }), { ok: false, code: 'no_mapping' });
});

test('both ends keep only the fields the panel draws', () => {
  const extra = [{ ...DATA[0], id: 4, title: 'The abbot did it', hidden: 3, lines: [{ ...DATA[0].lines[0], answer: 'the abbot', href: '/x' }, { body: '' }] }, { heading: 'Empty', lines: [] }];
  assert.deepEqual(cleanGroups(extra), DATA);
  assert.deepEqual(workedOutReply({ body: { data: extra, total: 5 } }), { ok: true, data: DATA });
  assert.equal(countLines(DATA), 1);
});

test('a line taken back, the add-on off and no matched member all clear the screen; a lost connection does not', () => {
  assert.deepEqual(afterReply(DATA, { ok: true, data: [] }), []);
  assert.deepEqual(afterReply(DATA, workedOutReply({ error: { status: 404, serverMessage: 'secret' } })), []);
  assert.deepEqual(workedOutReply({ error: { status: 404, serverMessage: 'secret' } }), { ok: false, gone: true });
  assert.deepEqual(afterReply(DATA, workedOutReply({ error: { status: 502 } })), DATA);
  assert.deepEqual(afterReply(DATA, undefined), DATA);
});

test('another player\'s client cannot read the sealed answer', async () => {
  const mira = await generateRequestKeys();
  const tam = await generateRequestKeys();
  const sealed = await encryptReply(mira.publicJwk, workedOutReply({ body: { data: DATA } }));
  assert.equal(JSON.stringify(sealed).includes('clapper'), false);
  await assert.rejects(decryptReply(tam.privateKey, sealed));
  assert.deepEqual((await decryptReply(mira.privateKey, sealed)).data, DATA);
});

test('players ask again when Chronicle says so, and a little after a page changes', () => {
  assert.equal(askAgainAfter(WORKED_OUT_WS), 'now');
  assert.equal(askAgainAfter('entity.updated'), 'soon');
  assert.equal(askAgainAfter('trackers.changed'), null);
});

test('nothing is written to Foundry, and only a GM\'s notice or answer counts', () => {
  const src = readFileSync(new URL('../scripts/worked-out-relay.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /setSetting|settings\.set|setFlag|ChatMessage|localStorage|sessionStorage/);
  assert.match(src, /else if \(!fromGM\) return;/);
});

test('the live message is let through, and both ends are registered', () => {
  const read = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), 'utf8');
  assert.match(read('api-client.mjs'), /'worked_out\.',/);
  assert.match(read('module.mjs'), /registerModule\(new WorkedOutRelay\(\)\);/);
  assert.match(read('module.mjs'), /registerWorkedOut\(\);/);
});
