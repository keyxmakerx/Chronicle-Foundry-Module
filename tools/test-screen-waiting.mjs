#!/usr/bin/env node
/** Pins "Waiting for you": what Chronicle sends is cleaned and escaped, buttons stay on Chronicle, and a put-back is shown before it writes. */
import test from 'node:test';
import assert from 'node:assert/strict';

const t = (k) => k;
const hooks = new Map();
const store = { apiUrl: 'https://chronicle.example/', campaignId: 'c1' };
globalThis.Hooks = {
  on: (n, f) => { hooks.set(n, [...(hooks.get(n) ?? []), f]); return f; },
  off: (n, f) => hooks.set(n, (hooks.get(n) ?? []).filter((x) => x !== f)),
  once: () => {}, callAll: (n, ...a) => (hooks.get(n) ?? []).forEach((f) => f(...a)),
};
globalThis.foundry = { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (x) => x }, sidebar: { Sidebar: {} }, sheets: {}, ux: {}, handlebars: {} }, utils: { debounce: (f) => f } };
globalThis.game = { i18n: { localize: (k) => k, format: (k, d) => `${k}:${d.n}` }, settings: { get: (_, k) => store[k] }, user: { isGM: true }, actors: { contents: [] } };

const { cleanLines, cleanPreview, lineHtml, pageOf, putBackOf, sitePath } = await import('../scripts/_screen-waiting.mjs');

const hero = { key: 'hero:h-1', title: 'Tarak has no Stamina', why: 'Nobody can heal them.', count: 1, actions: [
  { kind: 'link', label: 'Finish Tarak', url: '/campaigns/c1/entities/h-1' }, { kind: 'remind', label: 'Ask Priya' }, { kind: 'hide', label: 'Not now' }] };
const emptied = { key: 'emptied:7', title: 'A sync emptied Orrin’s sheet', why: '', count: 1, actions: [
  { kind: 'putback', label: 'Put them back', url: '/campaigns/c1/waiting/put-back/h-2/7' }] };

test('a button only ever leads to a path on Chronicle', () => {
  for (const url of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '/a b', '', null, 3]) assert.equal(sitePath(url), '', String(url));
  assert.equal(sitePath('/campaigns/c1/entities/h#sheet-history'), '/campaigns/c1/entities/h#sheet-history');
  const [line] = cleanLines({ lines: [{ ...hero, actions: [{ kind: 'link', label: 'Go', url: '//x' }, { kind: 'shout', label: 'x' }, ...hero.actions] }] });
  assert.deepEqual(line.actions.map((a) => a.kind), ['link', 'remind', 'hide']);
});

test('malformed answers give no lines rather than an error', () => {
  for (const bad of [null, {}, { lines: 'x' }, [null, {}, { key: 'a' }]]) assert.deepEqual(cleanLines(bad), []);
});

test('a line knows its page, and a put-back its change', () => {
  const [h, e] = cleanLines({ lines: [hero, emptied] });
  assert.equal(pageOf(h), 'h-1');
  assert.equal(pageOf(e), 'h-2');
  assert.deepEqual(putBackOf(e), { entity: 'h-2', row: '7' });
  assert.equal(pageOf({ key: 'request:ai', actions: [] }), '');
});

test('everything Chronicle sends is escaped', () => {
  const bad = '<img src=x onerror=1>"';
  const [line] = cleanLines({ lines: [{ key: bad, title: bad, why: bad, actions: [{ kind: 'hide', label: bad }] }] });
  assert.ok(!lineHtml(line, { t }).includes('<img'));
  assert.ok(!lineHtml(line, { t, preview: [[bad, bad]] }).includes('<img'));
});

test('a put-back offers its yes only under what it writes', () => {
  const [line] = cleanLines({ lines: [emptied] });
  assert.doesNotMatch(lineHtml(line, { t }), /putback-yes/);
  const shown = lineHtml(line, { t, preview: cleanPreview({ values: [{ label: 'Class', value: 'Null' }, { label: 'Stamina', value: 21 }] }) });
  assert.match(shown, /<dt>Stamina<\/dt><dd>21<\/dd>/);
  assert.match(shown, /putback-yes/);
  assert.doesNotMatch(lineHtml(line, { t, preview: [] }), /putback-yes/);
});

test('the sheet is offered here only when it is here', () => {
  const [line] = cleanLines({ lines: [hero] });
  assert.match(lineHtml(line, { t, here: true }), /data-wait="sheet"/);
  assert.doesNotMatch(lineHtml(line, { t }), /data-wait="sheet"/);
});

test('the count: lines without the questions answered here; an older Chronicle counts nothing; a failed read keeps the last', async () => {
  const { waitingPanel, waitingCount } = await import('../scripts/screen-waiting.mjs');
  let answer = async () => ({ lines: [hero, { key: 'request:asks', title: 'Asked', count: 4 }, { key: 'request:ai', title: 'AI', count: 2 }] });
  const api = { get: (path) => { assert.equal(path, '/waiting'); return answer(); } };
  const mine = [];
  let end = null;
  const settle = () => new Promise((r) => { setTimeout(r, 5); });
  waitingPanel(() => api, { hook: (n) => mine.push(n), atEnd() {} });
  await settle();
  assert.equal(waitingCount(), 3);
  assert.deepEqual(mine, ['chronicleHomebrewAsksChanged', 'updateActor']);
  answer = async () => { throw new Error('offline'); };
  waitingPanel(() => api, { hook() {}, atEnd: (f) => { end = f; } });
  await settle();
  assert.equal(waitingCount(), 3);
  answer = async () => { throw Object.assign(new Error('gone'), { status: 404 }); };
  const panel = waitingPanel(() => api, { hook() {}, atEnd: (f) => { end = f; } });
  await settle();
  assert.equal(waitingCount(), 0);
  assert.equal(panel.who, 'gm');
  // Turned off while a read is on its way: the answer changes nothing.
  answer = async () => ({ lines: [hero] });
  waitingPanel(() => api, { hook() {}, atEnd: (f) => { end = f; } });
  end();
  await settle();
  assert.equal(waitingCount(), 0);
});
