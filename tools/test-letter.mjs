#!/usr/bin/env node
/** Pins who may read, pass and show a held letter (scripts/_letter.mjs), and that its words stay out of what everyone receives. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as L from '../scripts/_letter.mjs';
import { letterWords, withoutSecrets } from '../scripts/_gm-secrets.mjs';
import { decryptReply, encryptReply, generateRequestKeys } from '../scripts/_stash-crypto.mjs';

const M = L.LETTER_MSG;
const one = () => L.hand(null, { id: 'l1', page: 'page-1', holder: 'tyne', outside: 'A red seal' });
const asks = (hero) => ({ holds: (a) => a === hero, inParty: (a) => ['tyne', 'orrin'].includes(a) });

test('the shared state holds the outside of a letter and nothing of its page', () => {
  const s = L.hand(null, { id: 'l1', page: 'page-1', holder: 'tyne', outside: 'A red seal', name: 'The betrayal', html: '<p>words</p>' });
  assert.deepEqual(s, { v: 1, list: [{ id: 'l1', page: 'page-1', holder: 'tyne', outside: 'A red seal', shown: false }] });
  assert.deepEqual(L.lettersIn({ list: [null, { id: '<b>' }, { ...s.list[0], html: 'x' }] }), s.list);
});

test('a page is in one pair of hands, and the pile has an end', () => {
  const again = L.hand(one(), { id: 'l2', page: 'page-1', holder: 'orrin' });
  assert.deepEqual(again.list.map((l) => l.holder), ['orrin']);
  let s = null;
  for (let i = 0; i < L.MAX_LETTERS; i++) s = L.hand(s, { id: `l${i}`, page: `p${i}`, holder: 'tyne' });
  assert.equal(L.hand(s, { id: 'x', page: 'px', holder: 'tyne' }), null);
});

test('only the holder reads, passes or shows; once shown everyone reads and still only the holder passes', () => {
  const s = one();
  assert.ok(L.allowed({ type: M.READ, id: 'l1' }, s, asks('tyne')));
  assert.equal(L.allowed({ type: M.READ, id: 'l1' }, s, asks('orrin')), null);
  assert.equal(L.allowed({ type: M.SHOW, id: 'l1' }, s, asks('orrin')), null);
  assert.equal(L.allowed({ type: M.PASS, id: 'l1', to: 'orrin' }, s, asks('orrin')), null);
  assert.equal(L.allowed({ type: M.PASS, id: 'l1', to: 'a-monster' }, s, asks('tyne')), null);
  const passed = L.pass(s, 'l1', L.allowed({ type: M.PASS, id: 'l1', to: 'orrin' }, s, asks('tyne')).to);
  assert.equal(L.allowed({ type: M.READ, id: 'l1' }, passed, asks('tyne')), null, 'handed on, so no longer theirs to read');
  const shown = L.show(passed, 'l1');
  assert.ok(L.allowed({ type: M.READ, id: 'l1' }, shown, asks('tyne')));
  assert.equal(L.allowed({ type: M.PASS, id: 'l1', to: 'tyne' }, shown, asks('tyne')), null);
  assert.equal(L.allowed({ type: 'letter:other', id: 'l1' }, s, asks('tyne')), null);
  assert.equal(L.allowed({ type: M.READ, id: 'nope' }, s, asks('tyne')), null);
});

test('changes tell a new letter from one passed on, shown or taken back', () => {
  const s = one();
  assert.equal(L.changes(null, s).given.length, 1);
  assert.equal(L.changes(s, L.pass(s, 'l1', 'orrin')).passed.length, 1);
  assert.equal(L.changes(s, L.show(s, 'l1')).shown.length, 1);
  assert.deepEqual(L.changes(s, L.takeBack(s, 'l1')).gone, ['l1']);
});

test('a read is rebuilt from known fields and its answer opens for the asker alone', async () => {
  const pair = await generateRequestKeys();
  const req = L.readRequest({ id: 'l1', requestId: 'r1', publicKey: { ...pair.publicJwk, note: 'x' }, userId: 'someone' });
  assert.deepEqual(Object.keys(req.publicKey).sort(), ['crv', 'kty', 'x', 'y']);
  assert.ok(!('userId' in req));
  assert.equal(L.readRequest({ id: 'l1', requestId: 'r1', publicKey: {} }), null);
  assert.equal(L.readRequest({ id: 'l1', requestId: 'r1', publicKey: { ...pair.publicJwk, d: 'x' } }), null, 'a private key is refused');
  const sealed = await encryptReply(req.publicKey, { html: '<p>Meet me at the well</p>' });
  assert.doesNotMatch(JSON.stringify(sealed), /well/);
  assert.equal((await decryptReply(pair.privateKey, sealed)).html, '<p>Meet me at the well</p>');
  await assert.rejects(decryptReply((await generateRequestKeys()).privateKey, sealed));
});

test('GM-only text goes whole, and a letter keeps bare words', () => {
  const page = '<p>Dear <a href="/secret" data-mention-id="x">Tyne</a>, <span data-secret="true">it is a trap</span> come.</p><!-- trap --><section class="secret"><p>trap</p></section><img src="trap.webp"><h2 id="trap" onclick="trap()">Soon</h2><script>trap()</script>';
  const out = letterWords(withoutSecrets(page));
  assert.doesNotMatch(out, /trap|href|onclick|data-/);
  assert.match(out, /Dear Tyne/);
  assert.match(out, /<h2>Soon<\/h2>/);
  assert.equal(letterWords(withoutSecrets(undefined)), '');
});

test('GM-only diagrams and table rollers go too', () => {
  const out = letterWords(withoutSecrets('<p>Dear</p><pre class="ce-diagram ce-diagram--gm">graph TD; Baron--&gt;Murderer</pre><div class="ce-roll">Doom</div><pre class="ce-diagram">Open</pre>'));
  assert.equal(out, '<p>Dear</p>Open');
});

test('the shared state never names the page, only a mark made with the GM\'s key', () => {
  const src = readFileSync(new URL('../scripts/letters.mjs', import.meta.url), 'utf8');
  assert.match(src, /secretKeyer\(getSetting\('apiKey'\), 'letter'\)/);
  assert.match(src, /L\.hand\(s, \{ id: foundry\.utils\.randomID\(\), page,/);
  assert.equal(L.hand(null, { id: 'l1', entityId: 'page-1', holder: 'tyne' }), null);
});

test('the words are never put in a setting, a flag or an unsealed message', () => {
  const src = readFileSync(new URL('../scripts/letters.mjs', import.meta.url), 'utf8');
  for (const [, body] of src.matchAll(/socket\.emit\(CHANNEL, (\{[^;]*)\)/g)) assert.doesNotMatch(body, /html|answer/);
  assert.match(src, /REPLY, requestId: req\.requestId, toUserId: senderId, envelope \}, \{ recipients: \[senderId\] \}/);
  assert.doesNotMatch(src, /setFlag|setSetting/);
  assert.match(src, /game\.users\.get\(senderId\)/);
  // Asked again after Chronicle answers: the letter may have moved on.
  assert.equal((src.match(/L\.allowed\(data, store\.read\(\), rules\)/g) ?? []).length, 2);
});

test('playerWords reads the page fresh, hides unviewable names and sanitizes', () => {
  const src = readFileSync(new URL('../scripts/journal-sync.mjs', import.meta.url), 'utf8');
  const at = src.indexOf('async playerWords(');
  const body = src.slice(at, src.indexOf('_keepPieces(entityId, pieces) {', at));
  assert.match(body, /withoutSecrets\(entity\?\.entry_html\)/);
  assert.match(body, /playersCanOpenPage/);
  assert.match(body, /_sanitizeIncomingHTML\(letterWords\(html\)\)/);
});
