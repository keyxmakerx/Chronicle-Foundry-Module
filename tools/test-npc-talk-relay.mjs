import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TALK_MSG, TALK_WS, cleanRolled, cleanTalk, directorPath, isTalkMessage, keepPicture, pictureURL, planTalkAsk, readTalkReply, talkReply,
} from '../scripts/_npc-talk-relay.mjs';
import { createChronicleShim } from '../scripts/_shop-room-data.mjs';
import { decryptReply, encryptReply, generateRequestKeys } from '../scripts/_stash-crypto.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TALK_FILES = [
  'static/js/widgets/npc_talk_view.js',
  'static/js/hovercard.js',
  'static/css/npc_talk.css',
];

const MIRA = { senderId: 'f-mira', senderIsGM: false, mappings: { 'member-mira': 'f-mira', 'member-gm': 'f-gm' } };
const PICTURE = '/talk-pictures/c1?npc=&user=member-mira&v=ab12&expires=99&sig=x-y_z';
const VIEW = {
  on: true, name: 'Hadrun Vane', short: 'Hadrun', picture: PICTURE, near: 2, candle: 3, manner: 'Hadrun is wary of you.', over: false,
  known: [{ name: 'Legacy', offends: false, text: 'Fame.' }], heroes: [{ id: 'h1', name: 'Vessa', hand: false }],
  ask: {
    id: 'a1', hero: 'Vessa', reading: false, stats: [{ key: 'reason', label: 'Reason', value: 1 }, { key: 'might', label: 'Might', value: null }],
    skills: [{ name: 'Persuade', talking: true }], skillValue: 2, rows: [{ range: '11 or lower', words: 'It goes badly' }],
  },
};
const ROLLED = { roll: { dice: [4, 9], stat: 'Reason', statValue: 1, skill: '', skillValue: 0, total: 14 }, row: 2, words: 'Hadrun is moved.', talk: VIEW };

const ask = async (more) => ({ type: TALK_MSG.ASK, requestId: 'abcd1234efgh', publicKey: (await generateRequestKeys()).publicJwk, ...more });

test("a player's ask is done as the sender's own member, whatever it names", async () => {
  const look = await ask({ do: 'look', user: 'member-gm', path: '/talk', body: { user: 'member-gm' } });
  assert.equal(isTalkMessage(look), true);
  assert.deepEqual(planTalkAsk(look, MIRA), { ok: true, method: 'GET', path: '/talk/player?user=member-mira' });
  assert.deepEqual(planTalkAsk(await ask({ do: 'hand', body: { hero: 'h1', up: true, user: 'member-gm' } }), MIRA),
    { ok: true, method: 'POST', path: '/talk/hand?user=member-mira', body: { hero: 'h1', up: true } });
  assert.deepEqual(planTalkAsk(await ask({ do: 'roll', body: { ask: 'a1', stat: 'reason', skill: '', total: 20, dice: [10, 10] } }), MIRA),
    { ok: true, method: 'POST', path: '/talk/roll?user=member-mira', body: { ask: 'a1', stat: 'reason', skill: '' }, rolled: true });
});

test("no player's ask reaches the Director's side", async () => {
  for (const what of ['npc', 'start', 'end', 'npc/n1', '../talk/npc/n1', '', undefined, 'constructor']) {
    assert.equal(planTalkAsk(await ask({ do: what, body: { hero: 'h1' } }), MIRA).ok, false, String(what));
  }
  assert.equal(planTalkAsk(await ask({ do: 'look' }), { ...MIRA, senderId: 'f-tam' }).code, 'no_mapping');
  assert.equal(planTalkAsk(await ask({ do: 'look' }), { ...MIRA, senderId: 'f-gm', senderIsGM: true }).code, 'not_player');
  assert.equal(planTalkAsk({ ...await ask({ do: 'look' }), publicKey: null }, MIRA).code, 'bad_request');
  for (const body of [null, {}, { hero: 7 }, { hero: 'x'.repeat(200) }]) assert.equal(planTalkAsk(await ask({ do: 'hand', body }), MIRA).ok, false);
  for (const body of [null, { ask: 'a1' }, { ask: 'a1', stat: 'reason', skill: {} }]) assert.equal(planTalkAsk(await ask({ do: 'roll', body }), MIRA).ok, false);
});

test('both ends keep only what a player may see', () => {
  const secret = {
    interest: 4, patience: 1, motivations: ['legacy'], attitude: { slug: 'hostile' }, options: [{ pick: 'legacy' }], turns: [{}], entityId: 'n1', director: true,
    link: '/campaigns/c1/entities/n1', offer: { answer: 'Yes' },
  };
  const view = { ...VIEW, ...secret, ask: { ...VIEW.ask, pick: 'legacy', kind: 'appeal' }, known: [{ ...VIEW.known[0], slug: 'legacy' }], heroes: [{ ...VIEW.heroes[0], owner: 'member-mira' }] };
  assert.deepEqual(cleanTalk(view), VIEW);
  assert.deepEqual(talkReply({}, { body: view }), { ok: true, data: VIEW });
  assert.deepEqual(readTalkReply(false, { ok: true, data: view }), { status: 200, body: VIEW });
  assert.deepEqual(cleanRolled({ ...ROLLED, turn: { k: 'appeal' }, talk: view, roll: { ...ROLLED.roll, tier: 2 } }), ROLLED);
  assert.deepEqual(cleanTalk({ on: false, ...VIEW, on: undefined }), { on: false });
  assert.deepEqual(cleanTalk(null), { on: false });
});

test("Chronicle's refusal is told to the player who asked, and nothing else of a fault", () => {
  const no = talkReply({}, { error: { status: 409, serverMessage: 'That roll was taken back.', message: 'POST /x', stack: 's' } });
  assert.deepEqual(no, { ok: false, status: 409, message: 'That roll was taken back.' });
  assert.deepEqual(readTalkReply(true, no), { status: 409, body: { message: 'That roll was taken back.' } });
  assert.equal(talkReply({}, { error: { status: 409, data: { message: 'Changed.' } } }).message, 'Changed.');
  assert.deepEqual(talkReply({}, { error: { status: 500, serverMessage: 'sql: n1' } }), { ok: false, status: 500, message: '' });
  // No answer in time is not "nothing is on".
  assert.equal(readTalkReply(false, { ok: false, error: { code: 'timeout' } }).status, 502);
  assert.equal(readTalkReply(false, null).status, 502);
});

test("another player's client cannot read the sealed answer", async () => {
  const mira = await generateRequestKeys();
  const tam = await generateRequestKeys();
  const sealed = await encryptReply(mira.publicJwk, talkReply({}, { body: VIEW }));
  assert.equal(JSON.stringify(sealed).includes('Hadrun'), false);
  await assert.rejects(decryptReply(tam.privateKey, sealed));
  assert.deepEqual((await decryptReply(mira.privateKey, sealed)).data, VIEW);
});

test("the picture is only ever the talk's own address on this world's Chronicle", () => {
  const api = 'https://chronicle.example/app/';
  assert.equal(pictureURL(PICTURE, api), `https://chronicle.example/app${PICTURE}`);
  for (const bad of ['https://evil.example/talk-pictures/c1?v=1', '//evil.example/talk-pictures/c1?v=1', '/media/abc', '/talk-pictures/../admin?x=1', '/talk-pictures/c1?v=1")', '', null, 7]) {
    assert.equal(pictureURL(bad, api), '', String(bad));
    assert.equal(cleanTalk({ ...VIEW, picture: bad }).picture, '');
  }
});

test('a fresh link to the picture on show is not loaded again, and a new picture is', () => {
  const first = pictureURL(PICTURE, 'https://c.example');
  const again = first.replace('expires=99&sig=x-y_z', 'expires=120&sig=other');
  assert.equal(keepPicture(first, again), first);
  assert.equal(keepPicture(first, again.replace('v=ab12', 'v=cd34')), again.replace('v=ab12', 'v=cd34'));
  assert.equal(keepPicture(first, ''), '');
  assert.equal(keepPicture(undefined, first), first);
});

test("the Director's drawing reaches only the talk's own routes", () => {
  assert.equal(directorPath('/npc/n-1'), '/talk/npc/n-1');
  assert.equal(directorPath('/npc/n-1/start'), '/talk/npc/n-1/start');
  assert.equal(directorPath('/end'), '/talk/end');
  for (const bad of ['', '/npc/', '/npc/a/b', '/npc/..%2fx', '/../members', '/npc/n1?user=x', '/player?user=x']) assert.equal(directorPath(bad), null, bad);
});

test("Chronicle's stand-in does an action as Chronicle does", async () => {
  const shim = createChronicleShim();
  shim.setRoute('/campaigns/c1/talk', (url, method, body) => (body?.bad ? { status: 409, body: { message: 'No.' } } : { status: 200, body: { url, method, body } }));
  assert.deepEqual(await shim.apiAction('/campaigns/c1/talk/end', { method: 'POST', body: {} }), { url: '/campaigns/c1/talk/end', method: 'POST', body: {} });
  await assert.rejects(shim.apiAction('/campaigns/c1/talk/end', { method: 'POST', body: { bad: 1 } }), { message: 'No.' });
});

test('nothing of a talk is kept in Foundry, and only a GM\'s notice or answer counts', () => {
  const read = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), 'utf8');
  const src = read('npc-talk.mjs');
  assert.doesNotMatch(src, /setSetting|settings\.set|setFlag|ChatMessage|localStorage/);
  assert.match(src, /if \(game\.users\.get\(senderId\)\?\.isGM !== true\) return;/);
  assert.match(src, /if \(msg\.requiresDm !== true\) knock\(\);/);
  assert.match(read('api-client.mjs'), /'talk\.',/);
  assert.equal(TALK_WS, 'talk.changed');
});

const chronicleDir = process.env.CHRONICLE_DIR;
test('the vendored talk files match Chronicle (needs CHRONICLE_DIR)', { skip: !chronicleDir && 'set CHRONICLE_DIR to a Chronicle checkout' }, () => {
  for (const src of TALK_FILES) {
    const theirs = join(resolve(chronicleDir), src);
    assert.ok(existsSync(theirs), `Chronicle has no ${src}; it moved or was renamed, so update tools/refresh-vendor.mjs`);
    const file = src.split('/').pop();
    assert.equal(readFileSync(join(ROOT, 'vendor', 'chronicle', file), 'utf8'), readFileSync(theirs, 'utf8'),
      `vendor/chronicle/${file} differs from Chronicle's; copy it again with tools/refresh-vendor.mjs`);
  }
});
