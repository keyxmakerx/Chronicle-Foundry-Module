#!/usr/bin/env node
/** Pins the player upload notice (scripts/_upload-notice.mjs) and the wrap around Foundry's upload (scripts/upload-guard.mjs). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { heroEntityId, uploadNotice } from '../scripts/_upload-notice.mjs';

const url = 'https://c.example/campaigns/1/entities/2';

test('only a player without the upload right is stopped', () => {
  assert.equal(uploadNotice({ isGM: true, canUpload: false, mapped: true, heroUrl: url }), null);
  assert.equal(uploadNotice({ isGM: false, canUpload: true, mapped: true, heroUrl: url }), null);
  assert.deepEqual(uploadNotice({ isGM: false, canUpload: false, mapped: true, heroUrl: url }), { message: 'CHRONICLE.UploadBlocked.Hero', link: url });
});

test('the link needs a Chronicle account and a real web address', () => {
  const none = { message: 'CHRONICLE.UploadBlocked.NoHero', link: null };
  assert.deepEqual(uploadNotice({ isGM: false, canUpload: false, mapped: false, heroUrl: url }), none);
  assert.deepEqual(uploadNotice({ isGM: false, canUpload: false, mapped: true, heroUrl: null }), none);
  assert.deepEqual(uploadNotice({ isGM: false, canUpload: false, mapped: true, heroUrl: 'javascript:alert(1)' }), none);
});

test('the hero is the assigned character, else the only linked actor the player owns', () => {
  const entityIdOf = (a) => a?.eid ?? null;
  const mine = { isOwner: true, eid: 'e1' };
  const other = { isOwner: true, eid: 'e2' };
  assert.equal(heroEntityId({ character: { eid: 'c1' }, actors: [mine, other], entityIdOf }), 'c1');
  assert.equal(heroEntityId({ character: { eid: null }, actors: [mine, { isOwner: false, eid: 'x' }, { isOwner: true }], entityIdOf }), 'e1');
  assert.equal(heroEntityId({ character: null, actors: [mine, other], entityIdOf }), null);
  assert.equal(heroEntityId({ character: null, actors: [], entityIdOf }), null);
});

/** A Foundry-shaped world just big enough for registerUploadGuard. */
function world({ isGM = false, canUpload = false } = {}) {
  const calls = { uploads: 0, info: [], waits: [] };
  class FilePicker {
    static async upload() { calls.uploads += 1; return { path: 'x.png' }; }
  }
  FilePicker.implementation = FilePicker;
  globalThis.foundry = {
    applications: {
      apps: { FilePicker },
      api: { DialogV2: { wait: async (opts) => { calls.waits.push(opts); return null; } } },
    },
  };
  globalThis.ui = { notifications: { info: (m) => calls.info.push(m) } };
  const settings = { apiUrl: 'https://c.example', campaignId: '1', userMappings: JSON.stringify({ acct: 'u1' }) };
  globalThis.game = {
    user: { id: 'u1', isGM, can: (k) => (k === 'FILES_UPLOAD' ? canUpload : true), character: { getFlag: () => '2' } },
    actors: { contents: [] },
    settings: { get: (_m, k) => settings[k] },
    i18n: { localize: (k) => k },
  };
  return { FilePicker, calls };
}

test('a barred player\'s upload never reaches Foundry and gets one notice with the hero link', async () => {
  const { FilePicker, calls } = world();
  const { registerUploadGuard } = await import(`../scripts/upload-guard.mjs?t=${Date.now()}`);
  registerUploadGuard();
  registerUploadGuard();
  assert.equal(await FilePicker.upload('data', 'd', {}), false);
  await FilePicker.upload('data', 'd', {});
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(calls.uploads, 0);
  assert.equal(calls.waits.length, 1);
  assert.match(calls.waits[0].content, /CHRONICLE\.UploadBlocked\.Hero/);
});

test('without a hero link, a drop of several files gives one toast; a quiet upload gives none', async () => {
  const { FilePicker, calls } = world();
  globalThis.game.user.character = null;
  const { registerUploadGuard } = await import(`../scripts/upload-guard.mjs?t=${Date.now()}c`);
  registerUploadGuard();
  await FilePicker.upload('data', 'd', {}, {}, { notify: false });
  assert.equal(calls.info.length, 0);
  await FilePicker.upload('data', 'd', {});
  await FilePicker.upload('data', 'd', {});
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls.info, ['CHRONICLE.UploadBlocked.NoHero']);
  assert.equal(calls.uploads, 0);
});

test('the right given back lets uploads through without a reload; the GM is never wrapped', async () => {
  const { FilePicker, calls } = world();
  const { registerUploadGuard } = await import(`../scripts/upload-guard.mjs?t=${Date.now()}b`);
  registerUploadGuard();
  globalThis.game.user.can = () => true;
  assert.deepEqual(await FilePicker.upload('data', 'd', {}), { path: 'x.png' });
  assert.equal(calls.uploads, 1);

  const gm = world({ isGM: true });
  const original = gm.FilePicker.upload;
  registerUploadGuard();
  assert.equal(gm.FilePicker.upload, original);
});
