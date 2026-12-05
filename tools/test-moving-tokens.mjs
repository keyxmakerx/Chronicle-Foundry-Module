#!/usr/bin/env node
/**
 * Moving tokens: the loop choice and its fallbacks for creatures and heroes,
 * the checked copy into the world, that a loop is never pushed to Chronicle,
 * and hover art preferring the framed picture.
 *
 * Run: `node --test tools/test-moving-tokens.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import './_journal-test-env.mjs';

const { placedRepaintIds, framedPathFor, pictureChoice, pictureIds, loopIds, pictureUpToDate, picturePlan, PICTURES_FLAG } = await import('../scripts/_creature-pictures.mjs');
const { heroChoice, heroPictureIds, heroLoopIds, heroUpToDate, heroPicturePlan, HERO_PICTURES_FLAG } = await import('../scripts/_hero-pictures.mjs');
const { picturesToPush, sentFlag, tokenPushFields } = await import('../scripts/_hero-picture-push.mjs');
const { formEntity } = await import('../scripts/_creature-forms.mjs');
const { tokenArt, hoverArtFor } = await import('../scripts/_hover-art.mjs');
const { isChronicleLoopUrl } = await import('../scripts/_url-validation.mjs');
const { loopMetaOk, loopHeadersOk, loopBytesOk, MAX_LOOP_BYTES } = await import('../scripts/_loop-check.mjs');
const { PictureStore } = await import('../scripts/picture-store.mjs');

const A = '0f8b6c1e-2d3a-4b5c-8d9e-0a1b2c3d4e5f';
const T = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const L = '11111111-2222-4333-8444-555555555555';
const F = '99999999-8888-4777-8666-555555555555';
const API = 'https://chronicle.example';
const dir = 'worlds/w1/chronicle-media';
const PA = `${dir}/${A}.png`;
const PT = `${dir}/${T}.png`;
const PL = `${dir}/${L}.webm`;
const PF = `${dir}/${F}.png`;
const CFLAG = `flags.chronicle-sync.${PICTURES_FLAG}`;
const HFLAG = `flags.chronicle-sync.${HERO_PICTURES_FLAG}`;
const TOKEN = 'prototypeToken.texture.src';
const page = (fields) => ({ image_path: A, fields_data: { token_image: T, ...fields } });
const all = new Map([[A, PA], [T, PT], [L, PL], [F, PF]]);
const noLoop = new Map([[A, PA], [T, PT], [F, PF]]);

test('creature choice: moving with a loop picks it; still, absent or invalid keeps the still', () => {
  assert.deepEqual(pictureChoice(page({ token_motion: 'moving', token_loop: L })), { img: A, token: T, loop: L });
  assert.deepEqual(pictureChoice(page({ token_motion: 'still', token_loop: L })), { img: A, token: T });
  assert.deepEqual(pictureChoice(page({ token_loop: L })), { img: A, token: T }, 'absent means still');
  assert.deepEqual(pictureChoice(page({ token_motion: 'moving' })), { img: A, token: T }, 'no loop');
  for (const bad of ['not-an-id', 'https://evil.example/x.webm', 5]) {
    assert.deepEqual(pictureChoice(page({ token_motion: 'moving', token_loop: bad })), { img: A, token: T }, String(bad));
  }
  assert.deepEqual(loopIds({ loop: L }), [L]);
  assert.deepEqual(loopIds({}), []);
  assert.deepEqual(pictureIds({ img: A, token: T, loop: L, framed: F }), [A, T, F], 'a loop is copied by its own check, not as a picture');
});

test('creature: a copied loop becomes the token; the still stays the fallback record', () => {
  const choice = pictureChoice(page({ token_motion: 'moving', token_loop: L }));
  const ch = picturePlan({ choice, local: all, applied: null, current: null });
  assert.equal(ch[TOKEN], PL);
  assert.equal(ch.img, PA);
  assert.deepEqual(ch[CFLAG], { img: A, token: T, loop: L, tokenPath: PL, imgPath: PA });
});

test('creature: a loop that fails to copy leaves the still, then the loop lands on a later pull', () => {
  const choice = pictureChoice(page({ token_motion: 'moving', token_loop: L }));
  const first = picturePlan({ choice, local: noLoop, applied: null, current: null });
  assert.equal(first[TOKEN], PT);
  assert.deepEqual(first[CFLAG], { img: A, token: T, imgPath: PA, tokenPath: PT });
  assert.ok(!pictureUpToDate(first[CFLAG], choice), 'retried while the loop is missing');
  const again = picturePlan({ choice, local: noLoop, applied: first[CFLAG], current: { img: PA, token: PT } });
  assert.deepEqual(again, {}, 'no churn while it keeps failing');
  const later = picturePlan({ choice, local: all, applied: first[CFLAG], current: { img: PA, token: PT } });
  assert.equal(later[TOKEN], PL);
});

test('creature: a failed copy leaves a loop already on the token', () => {
  const choice = pictureChoice(page({ token_motion: 'moving', token_loop: L }));
  const applied = { img: A, token: T, loop: L, tokenPath: PL };
  assert.deepEqual(picturePlan({ choice, local: noLoop, applied, current: { img: PA, token: PL } }), {});
});

test('creature: Still puts the still back; a token the GM swapped by hand stays', () => {
  const applied = { img: A, token: T, loop: L, tokenPath: PL };
  const still = pictureChoice(page({ token_motion: 'still', token_loop: L }));
  const back = picturePlan({ choice: still, local: noLoop, applied, current: { img: PA, token: PL } });
  assert.equal(back[TOKEN], PT);
  assert.deepEqual(back[CFLAG], { img: A, token: T, tokenPath: PT });
  const hand = picturePlan({ choice: still, local: noLoop, applied, current: { img: PA, token: 'worlds/w1/mine.png' } });
  assert.equal(hand[TOKEN], undefined, 'hand-swapped token is kept');
  assert.deepEqual(hand[CFLAG], { img: A, token: T }, 'and the choice is noted so it is not retried');
  assert.ok(pictureUpToDate(hand[CFLAG], still));
});

test('creature: a swap by hand while Moving is untouched while the page is unchanged', () => {
  const choice = pictureChoice(page({ token_motion: 'moving', token_loop: L }));
  assert.ok(pictureUpToDate({ img: A, token: T, loop: L, tokenPath: PL }, choice));
});

test('creature: an actor that already had a hand-set token keeps it even when Moving', () => {
  const choice = pictureChoice(page({ token_motion: 'moving', token_loop: L }));
  const ch = picturePlan({ choice, local: all, applied: null, current: { img: PA, token: 'worlds/w1/mine.png' } });
  assert.equal(ch[TOKEN], undefined);
});

test('creature: the framed picture is copied and recorded for hover art, and dropped when removed', () => {
  const choice = pictureChoice(page({ framed_image: F }));
  const ch = picturePlan({ choice, local: all, applied: null, current: null });
  assert.equal(ch[CFLAG].framedPath, PF);
  const gone = picturePlan({ choice: pictureChoice(page({})), local: all, applied: ch[CFLAG], current: { img: PA, token: PT } });
  assert.ok(!('framedPath' in gone[CFLAG]));
});

test('a form with its own token or art does not inherit the loop', () => {
  const base = page({ token_motion: 'moving', token_loop: L, framed_image: F });
  const withToken = formEntity(base, { token: A, lists: {}, changes: {} });
  assert.equal(withToken.fields_data.token_loop, undefined);
  assert.equal(withToken.fields_data.token_motion, undefined);
  const plain = formEntity(base, { lists: {}, changes: {} });
  assert.equal(plain.fields_data.token_loop, L);
});

test('hero choice and plan follow the same rules', () => {
  const choice = heroChoice(page({ token_motion: 'moving', token_loop: L }));
  assert.deepEqual(choice, { img: A, token: T, loop: L });
  assert.deepEqual(heroPictureIds(choice), [A, T]);
  assert.deepEqual(heroLoopIds(choice), [L]);
  const ch = heroPicturePlan({ choice, local: all, applied: null, current: { img: 'icons/svg/mystery-man.svg', token: 'icons/svg/mystery-man.svg' } });
  assert.equal(ch[TOKEN], PL);
  assert.equal(ch[HFLAG].loop, L);
  assert.equal(ch[HFLAG].tokenPath, PL);

  const failed = heroPicturePlan({ choice, local: noLoop, applied: null, current: null });
  assert.equal(failed[TOKEN], PT, 'copy failed: the still');
  assert.equal(failed[HFLAG].loop, undefined);
  assert.ok(!heroUpToDate(failed[HFLAG], choice));
});

test('hero: back to Still restores the still unless the token was swapped by hand', () => {
  const applied = ch0();
  function ch0() { return heroPicturePlan({ choice: heroChoice(page({ token_motion: 'moving', token_loop: L })), local: all, applied: null, current: null })[HFLAG]; }
  const still = heroChoice(page({ token_motion: 'still', token_loop: L }));
  const back = heroPicturePlan({ choice: still, local: noLoop, applied, current: { img: PA, token: PL } });
  assert.equal(back[TOKEN], PT);
  assert.equal(back[HFLAG].loop, undefined);
  const hand = heroPicturePlan({ choice: still, local: noLoop, applied, current: { img: PA, token: 'worlds/w1/mine.png' } });
  assert.equal(hand[TOKEN], undefined);
  assert.equal(hand[HFLAG].loop, undefined);
  assert.ok(heroUpToDate(hand[HFLAG], still));
});

test('push: a loop or any .webm is never sent as the token image', () => {
  const applied = { img: A, token: T, loop: L, imgPath: PA, tokenPath: PL };
  assert.deepEqual(picturesToPush({ img: PA, token: PL, applied }), [], 'the copied loop');
  assert.deepEqual(picturesToPush({ img: PA, token: PL, applied: null }), [{ role: 'img', path: PA }], 'a loop with no record is still not sent');
  assert.deepEqual(picturesToPush({ img: 'worlds/w1/a.webm', token: 'worlds/w1/b.WEBM?x=1' , applied: null }), []);
  assert.deepEqual(picturesToPush({ img: PA, token: 'worlds/w1/mine.png', applied }).map((p) => p.role), ['token'], 'a hand-swapped still is sent');
  assert.equal(sentFlag(applied, 'token', 'm9', 'worlds/w1/mine.png')[HFLAG].loop, undefined, 'a sent still replaces the loop record');
});

test('hover art prefers the framed picture, with everything else unchanged', () => {
  const base = { actorImg: 'worlds/w1/portrait.png', framedImg: PF, tokenSrc: PT, isGM: false, worldOn: true, clientOn: true };
  assert.equal(tokenArt(base), PF);
  assert.equal(tokenArt({ ...base, framedImg: '' }), 'worlds/w1/portrait.png');
  assert.equal(tokenArt({ ...base, framedImg: 'icons/svg/mystery-man.svg' }), 'worlds/w1/portrait.png');
  assert.equal(tokenArt({ ...base, framedImg: PT }), '', 'not the token again');
  assert.equal(hoverArtFor(base), PF);
  assert.equal(hoverArtFor({ ...base, hidden: true }), '', 'hidden stays hidden');
  assert.equal(hoverArtFor({ ...base, disposition: -2 }), '', 'secret stays secret');
  assert.equal(hoverArtFor({ ...base, isGM: true, hidden: true }), PF);
  assert.equal(hoverArtFor({ ...base, flag: false }), '');
  assert.equal(hoverArtFor({ ...base, worldOn: false }), '');
});

test('the loop link must be Chronicle\'s loop route for that id', () => {
  const good = `${API}/media/loops/${L}?expires=9&sig=s`;
  assert.ok(isChronicleLoopUrl(good, API, L));
  assert.ok(isChronicleLoopUrl(good, `${API}/`, L.toUpperCase()));
  assert.ok(isChronicleLoopUrl(`${API}:8443/media/loops/${L}`, API, L), 'port may differ, as for pictures');
  assert.ok(isChronicleLoopUrl(`${API}/chron/media/loops/${L}`, `${API}/chron`, L), 'apiUrl path prefix');
  assert.equal(isChronicleLoopUrl(good, API, L), good, 'returns the string to fetch');
  assert.equal(isChronicleLoopUrl(`${API}/chron/media/loops/${L}`, `${API}/chron/`, L), `${API}/chron/media/loops/${L}`);
  // A malformed scheme-only link resolves to Chronicle's origin, never the page's own.
  assert.equal(isChronicleLoopUrl(`http:/media/loops/${L}`, 'http://chronicle.example', L), `http://chronicle.example/media/loops/${L}`);
  assert.equal(isChronicleLoopUrl(`https:/media/loops/${L}`, API, L), `${API}/media/loops/${L}`);
  assert.equal(isChronicleLoopUrl(`https:media/loops/${L}`, API, L), `${API}/media/loops/${L}`);
  assert.equal(isChronicleLoopUrl(`http:media/loops/${L}`, API, L), '', 'a scheme that differs from apiUrl is refused');
  assert.equal(isChronicleLoopUrl(`http:/media/loops/${L}`, API, L), '', 'a scheme that differs from apiUrl is refused');
  const bad = [
    `https://evil.example/media/loops/${L}`,
    `http://chronicle.example/media/loops/${L}`,
    `${API}/media/${L}`,
    `${API}/media/loops/${A}`,
    `${API}/media/loops/${L}/x`,
    `${API}/media/loops/../${L}`,
    `${API}/other/media/loops/${L}`,
    `https://user:pw@chronicle.example/media/loops/${L}`,
    `${API}/media/loops/${L}.webm`,
    '', 'javascript:alert(1)',
  ];
  for (const u of bad) assert.ok(!isChronicleLoopUrl(u, API, L), u);
  assert.ok(!isChronicleLoopUrl(good, '', L));
});

test('the loop checks: exact type, size cap, magic bytes', () => {
  const webm = (n = 16) => { const b = new Uint8Array(n); b.set([0x1a, 0x45, 0xdf, 0xa3]); return b; };
  assert.ok(loopMetaOk({ mime_type: 'video/webm', usage_type: 'token_loop', file_size: 100 }));
  assert.ok(!loopMetaOk({ mime_type: 'video/webm', usage_type: 'entity_image', file_size: 100 }));
  assert.ok(!loopMetaOk({ mime_type: 'video/mp4', usage_type: 'token_loop', file_size: 100 }));
  assert.ok(!loopMetaOk({ mime_type: 'video/webm', usage_type: 'token_loop', file_size: MAX_LOOP_BYTES + 1 }));
  assert.ok(!loopMetaOk(null));
  assert.ok(loopHeadersOk({ contentType: 'video/webm', contentLength: '100' }));
  assert.ok(loopHeadersOk({ contentType: 'video/webm', contentLength: String(MAX_LOOP_BYTES) }));
  for (const ct of ['video/webm; codecs=vp9', 'Video/WebM', 'image/png', 'application/octet-stream', '', null]) {
    assert.ok(!loopHeadersOk({ contentType: ct, contentLength: '1' }), String(ct));
  }
  assert.ok(!loopHeadersOk({ contentType: 'video/webm', contentLength: String(MAX_LOOP_BYTES + 1) }));
  assert.ok(loopBytesOk(webm()));
  assert.ok(loopBytesOk(webm(MAX_LOOP_BYTES)));
  assert.ok(!loopBytesOk(webm(MAX_LOOP_BYTES + 1)));
  assert.ok(!loopBytesOk(new Uint8Array(0)));
  assert.ok(!loopBytesOk(new Uint8Array([0x1a, 0x45, 0xdf])));
  assert.ok(!loopBytesOk(new TextEncoder().encode('<svg onload=alert(1)>')));
});

// --- the store's copy -------------------------------------------------------

function world({ meta, headers = { 'content-type': 'video/webm' }, body, ok = true } = {}) {
  globalThis.game.settings.get = (_m, k) => (k === 'apiUrl' ? API : '');
  const calls = { fetch: [], upload: [] };
  const picker = {
    browse: async () => ({ files: [] }),
    createDirectory: async () => {},
    upload: async (_s, d, file) => { calls.upload.push(file); return { path: `${d}/${file.name}` }; },
  };
  const api = { get: async () => meta };
  const fetchFn = async (url, opts) => {
    calls.fetch.push({ url, opts });
    return { ok, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) };
  };
  return { store: new PictureStore({ api, worldId: () => 'w1', fetchFn, picker: () => picker }), calls };
}
const goodMeta = { mime_type: 'video/webm', usage_type: 'token_loop', file_size: 20, url: `/media/loops/${L}?expires=9&sig=s` };
const goodBody = () => { const b = new Uint8Array(20); b.set([0x1a, 0x45, 0xdf, 0xa3]); return b; };

test('store: a good loop is copied once, as .webm, from the loop route only', async () => {
  const { store, calls } = world({ meta: goodMeta, body: goodBody() });
  const got = await store.ensure([], { loops: [L] });
  assert.equal(got.get(L), PL);
  assert.equal(calls.fetch[0].url, `${API}/media/loops/${L}?expires=9&sig=s`);
  assert.equal(calls.fetch[0].opts.redirect, 'error');
  assert.equal(calls.upload[0].name, `${L}.webm`);
  assert.equal(calls.upload[0].type, 'video/webm');
  await store.ensure([], { loops: [L] });
  assert.equal(calls.upload.length, 1, 'reused');
});

test('store: every kind of wrong loop is refused and nothing is stored', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
  const big = new Uint8Array(MAX_LOOP_BYTES + 1); big.set([0x1a, 0x45, 0xdf, 0xa3]);
  const rows = [
    ['wrong type in the metadata', { meta: { ...goodMeta, mime_type: 'image/png' }, body: goodBody() }],
    ['a picture row, not a loop', { meta: { ...goodMeta, usage_type: 'entity_image' }, body: goodBody() }],
    ['a link on another host', { meta: { ...goodMeta, url: `https://evil.example/media/loops/${L}` }, body: goodBody() }],
    ['the picture route', { meta: { ...goodMeta, url: `/media/${L}?expires=9&sig=s` }, body: goodBody() }],
    ['the response type is wrong', { meta: goodMeta, headers: { 'content-type': 'video/mp4' }, body: goodBody() }],
    ['the response type has parameters', { meta: goodMeta, headers: { 'content-type': 'video/webm; codecs=vp9' }, body: goodBody() }],
    ['the declared size is over', { meta: goodMeta, headers: { 'content-type': 'video/webm', 'content-length': String(MAX_LOOP_BYTES + 1) }, body: goodBody() }],
    ['the real bytes are over', { meta: goodMeta, body: big }],
    ['no magic bytes', { meta: goodMeta, body: png }],
    ['Chronicle says no', { meta: goodMeta, body: goodBody(), ok: false }],
  ];
  for (const [name, opts] of rows) {
    const { store, calls } = world(opts);
    const got = await store.ensure([], { loops: [L] });
    assert.equal(got.has(L), false, name);
    assert.equal(calls.upload.length, 0, name);
  }
});

// --- hand-set token on a Moving hero, placed tokens, hover art, refusals -------

test('push then pull: a hand-set token on a Moving hero stays on the next pull', () => {
  const moving = page({ token_motion: 'moving', token_loop: L });
  const first = heroPicturePlan({ choice: heroChoice(moving), local: all, applied: null, current: null });
  const applied = first[HFLAG];
  const mine = `${dir}/mine.png`;
  const M = '77777777-6666-4555-8444-333333333333';
  const wanted = picturesToPush({ img: PA, token: mine, applied });
  assert.deepEqual(wanted.map((w) => w.role), ['token']);

  // Chronicle's page as the module read it: Moving. The flag also says Moving.
  const sent = tokenPushFields({ id: M, applied, current: moving.fields_data });
  assert.deepEqual(sent, { token_image: M, token_motion: 'still' });
  const flag = sentFlag(applied, 'token', M, mine)[HFLAG];
  const afterPush = { image_path: A, fields_data: { ...moving.fields_data, ...sent } };
  const pull = heroPicturePlan({
    choice: heroChoice(afterPush), local: new Map([[A, PA], [M, mine], [L, PL]]), applied: flag, current: { img: PA, token: mine },
  });
  assert.equal(pull[TOKEN], undefined, 'the hand-set token is not replaced by the loop');

  // The flag lost its loop (a hand-set pull noted it) but the page still says Moving.
  const lost = { ...applied }; delete lost.loop;
  assert.equal(tokenPushFields({ id: M, applied: lost, current: moving.fields_data }).token_motion, 'still');
  // A Still hero sends only the token.
  assert.deepEqual(tokenPushFields({ id: M, applied: { img: A, token: T }, current: page({}).fields_data }), { token_image: M });
  assert.deepEqual(tokenPushFields({ id: M, applied: null, current: undefined }), { token_image: M });
});

test('placed tokens repaint only where they wear the path sync last applied', () => {
  const tokens = [{ id: 'a', src: PL }, { id: 'b', src: 'worlds/w1/mine.png' }, { id: 'c', src: PL }, { id: 'd' }];
  assert.deepEqual(placedRepaintIds({ appliedPath: PL, newPath: PT, tokens }), ['a', 'c']);
  assert.deepEqual(placedRepaintIds({ appliedPath: PT, newPath: PL, tokens: [{ id: 'x', src: PT }] }), ['x']);
  assert.deepEqual(placedRepaintIds({ appliedPath: PL, newPath: PL, tokens }), [], 'no change');
  assert.deepEqual(placedRepaintIds({ appliedPath: '', newPath: PT, tokens }), [], 'nothing recorded: a GM choice cannot be told apart');
  assert.deepEqual(placedRepaintIds({ appliedPath: PL, newPath: '', tokens }), []);
  assert.deepEqual(placedRepaintIds({ appliedPath: PL, newPath: PT, tokens: [] }), []);
  // Switching back to Still, as the plan does it: the path the plan replaces is the recorded one.
  const applied = { img: A, token: T, loop: L, tokenPath: PL, imgPath: PA };
  const back = picturePlan({ choice: pictureChoice(page({ token_motion: 'still', token_loop: L })), local: noLoop, applied, current: { img: PA, token: PL } });
  assert.deepEqual(placedRepaintIds({ appliedPath: applied.tokenPath, newPath: back[TOKEN], tokens }), ['a', 'c']);
  // A hand-set prototype means no change to the prototype, so nothing to repaint.
  const hand = picturePlan({ choice: pictureChoice(page({ token_motion: 'still', token_loop: L })), local: noLoop, applied, current: { img: PA, token: 'worlds/w1/mine.png' } });
  assert.deepEqual(placedRepaintIds({ appliedPath: applied.tokenPath, newPath: hand[TOKEN], tokens }), []);
  // Heroes record the same path.
  const hApplied = first_hero();
  function first_hero() { return heroPicturePlan({ choice: heroChoice(page({ token_motion: 'moving', token_loop: L })), local: all, applied: null, current: null })[HFLAG]; }
  const hBack = heroPicturePlan({ choice: heroChoice(page({})), local: noLoop, applied: hApplied, current: { img: PA, token: PL } });
  assert.deepEqual(placedRepaintIds({ appliedPath: hApplied.tokenPath, newPath: hBack[TOKEN], tokens }), ['a', 'c']);
});

test('hover art uses the framed copy only while the portrait is the file sync applied', () => {
  const flag = { framedPath: PF, imgPath: PA };
  assert.equal(framedPathFor(PA, flag), PF);
  assert.equal(framedPathFor('worlds/w1/my-portrait.png', flag), '', 'a GM portrait wins');
  assert.equal(framedPathFor(PA, { framedPath: PF }), '', 'no recorded portrait path');
  assert.equal(framedPathFor(PA, { framedPath: PF, imgPath: '' }), '', 'hand-set portrait noted');
  assert.equal(framedPathFor(PA, undefined, flag), PF, 'hero flag');
  const ch = picturePlan({ choice: pictureChoice(page({ framed_image: F })), local: all, applied: null, current: null });
  assert.equal(framedPathFor(PA, ch[CFLAG]), PF, 'the creature plan records imgPath');
  const handImg = picturePlan({ choice: pictureChoice(page({ framed_image: F })), local: all, applied: null, current: { img: 'worlds/w1/mine.png', token: PT } });
  assert.equal(framedPathFor('worlds/w1/mine.png', handImg[CFLAG]), '', 'an existing GM portrait is never the framed one');
});

test('store: a refused loop is not fetched again; a transient failure is retried', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const bad = world({ meta: { ...goodMeta, mime_type: 'image/png' }, body: goodBody() });
  await bad.store.ensure([], { loops: [L] });
  const metaCalls = [];
  bad.store._api.get = async (p) => { metaCalls.push(p); return { ...goodMeta, mime_type: 'image/png' }; };
  await bad.store.ensure([], { loops: [L] });
  assert.equal(metaCalls.length, 0, 'not looked at again');
  const wrongBytes = world({ meta: goodMeta, body: new Uint8Array([1, 2, 3, 4, 5]) });
  await wrongBytes.store.ensure([], { loops: [L] });
  await wrongBytes.store.ensure([], { loops: [L] });
  assert.equal(wrongBytes.calls.fetch.length, 1, 'refused bytes are not downloaded again');
  const down = world({ meta: goodMeta, body: goodBody(), ok: false });
  await down.store.ensure([], { loops: [L] });
  await down.store.ensure([], { loops: [L] });
  assert.equal(down.calls.fetch.length, 2, 'a route that was down is retried');
});

test('store: a scheme-only link is fetched from Chronicle or refused, never from Foundry', async (t) => {
  t.mock.method(console, 'warn', () => {});
  for (const url of [`http:/media/loops/${L}`, `http:media/loops/${L}`, `https:/media/loops/${L}`, `https:media/loops/${L}`]) {
    const { store, calls } = world({ meta: { ...goodMeta, url }, body: goodBody() });
    const got = await store.ensure([], { loops: [L] });
    for (const c of calls.fetch) assert.ok(c.url.startsWith(`${API}/`), `${url} fetched ${c.url}`);
    assert.equal(got.has(L), calls.fetch.length > 0, url);
  }
});
