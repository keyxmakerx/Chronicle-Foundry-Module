#!/usr/bin/env node
/**
 * Pins the Chronicle screen (scripts/chronicle-screen.mjs): it is Chronicle's
 * own page in a frame, reached by the notebook's grant and message checks,
 * with the old window kept as Table tools for the Foundry-only tabs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { embedUrl, FRAME_MODES, frameMessage } from '../scripts/_notes-grant.mjs';
import { windowPlace } from '../scripts/_calendar-window.mjs';
import { IDLE_TOOL, addChronicleControls } from '../scripts/_scene-controls.mjs';

const CID = 'abc12345-6789-4abc-def0-123456789abc';
const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

test('the screen frame is Chronicle\'s screen page, outside /notes, sub-path kept', () => {
  assert.equal(embedUrl('https://c.example/sub/', CID, 'screen'), `https://c.example/sub/embed/campaigns/${CID}/screen`);
  assert.equal(embedUrl('https://c.example', 'a/b', 'screen'), 'https://c.example/embed/campaigns/a%2Fb/screen');
});

test('the notes frames keep their addresses; an unknown mode makes none', () => {
  assert.equal(embedUrl('https://c.example', CID, 'calendar'), `https://c.example/embed/campaigns/${CID}/notes/calendar`);
  assert.deepEqual([...FRAME_MODES], ['journal', 'jots', 'calendar', 'screen']);
  assert.equal(embedUrl('https://c.example', CID, '../admin'), '');
  assert.equal(embedUrl('https://c.example', CID, undefined), '');
});

test('the screen frame\'s messages count only from its own window at Chronicle\'s origin', () => {
  const frameWin = {};
  const ready = { type: 'chronicle:embed-ready', mode: 'screen' };
  const at = 'https://c.example';
  assert.deepEqual(frameMessage({ source: frameWin, origin: at, data: ready }, frameWin, at), ready);
  assert.equal(frameMessage({ source: {}, origin: at, data: ready }, frameWin, at), null, 'another window');
  assert.equal(frameMessage({ source: frameWin, origin: 'https://evil.example', data: ready }, frameWin, at), null, 'another origin');
  assert.equal(frameMessage({ source: frameWin, origin: at, data: { type: 'chronicle:grant-rejected' } }, null, at), null, 'no frame yet');
  assert.equal(frameMessage({ source: frameWin, origin: at, data: 'chronicle:embed-ready' }, frameWin, at), null, 'not an object');
});

test('a remembered window place keeps only sane numbers', () => {
  assert.deepEqual(windowPlace({ left: 10.4, top: 20, width: 900, height: 700 }), { left: 10, top: 20, width: 900, height: 700 });
  assert.deepEqual(windowPlace({ left: -5, top: 'x', width: 100, height: 100 }), {});
  assert.deepEqual(windowPlace(null), {});
  assert.deepEqual(windowPlace({ width: Infinity, height: 400 }), { height: 400 });
});

const run = { dashboard() {}, dmScreen() {}, tableTools() {}, screen() {}, satchel() {} };
const titles = { dashboard: 'D', dmScreen: 'GM Screen', tableTools: 'Table tools', screen: 'Screen', satchel: 'S' };
const toolNames = (obj) => Object.values(obj).flatMap((g) => Object.keys(g.tools)).filter((n) => n !== IDLE_TOOL);

test('GMs get the screen and Table tools; players get their screen and never Table tools', () => {
  const gm = {};
  addChronicleControls(gm, { isGM: true, notebook: true, run, titles });
  assert.deepEqual(toolNames(gm), ['dashboard', 'dm-screen', 'table-tools', 'satchel']);
  assert.equal(gm['chronicle-director'].tools['table-tools'].title, 'Table tools');
  const player = {};
  addChronicleControls(player, { isGM: false, notebook: true, run, titles });
  assert.deepEqual(toolNames(player), ['screen', 'satchel']);
  const off = {};
  addChronicleControls(off, { isGM: false, notebook: false, run, titles });
  assert.deepEqual(toolNames(off), []);
});

test('the screen button and key open Chronicle\'s screen; Table tools opens the old window', async () => {
  const mod = await read('scripts/module.mjs');
  assert.match(mod, /openDMScreen: \(\) => \{ openScreenWindow\(\); \}/);
  assert.match(mod, /dmScreen: \(\) => \{ openScreenWindow\(\); \}/);
  assert.match(mod, /tableTools: \(\) => \{ openDMScreen\(/);
  // Foundry builds ui[tab] from CONFIG.ui after init, so the tab must be added there.
  const init = mod.slice(mod.indexOf("Hooks.once('init'"), mod.indexOf("Hooks.once('init'") + 2000);
  assert.match(init, /registerScreenTab\(\);/);
  const dm = await read('scripts/dm-screen.mjs');
  assert.match(dm, /\[data-tool="table-tools"\]/);
});

test('the tab and window reuse the notebook\'s frame and draw the page edge to edge', async () => {
  const src = await read('scripts/chronicle-screen.mjs');
  assert.match(src, /new FrameHost\('screen', box\)/);
  assert.match(src, /new FrameHost\('screen', this\._box\)/);
  assert.doesNotMatch(src, /addEventListener\('message'/, 'no second message handler');
  assert.match(src, /Sidebar\.TABS\[SCREEN_TAB\] = \{/);
  assert.match(src, /CONFIG\.ui\[SCREEN_TAB\] = makeScreenTab/);
  assert.match(src, /async renderPopout\(\) \{\s+await openScreenWindow\(\);/);
  assert.match(src, /'chronicle-screen-window', 'cs-borderless'/);
  assert.match(src, /windowPlace\(getSetting\('screenWindowPlace'\)\)/);
  assert.match(src, /setSetting\('screenWindowPlace'/);
  const css = await read('styles/chronicle-sync.css');
  assert.match(css, /\.chronicle-screen-window\.cs-borderless \.window-content \{ padding: 0; border: 0;/);
  assert.match(css, /\.chronicle-screen-tab\.active \{ display: flex;/);
  const settings = await read('scripts/settings.mjs');
  assert.match(settings, /'screenWindowPlace', \{\s+scope: 'client'/);
});

test('every new string is in lang/en.json', async () => {
  const lang = JSON.parse(await read('lang/en.json')).CHRONICLE;
  assert.ok(lang.Screen.Title && lang.Screen.TabTooltip);
  assert.ok(lang.Notebook.ScreenTitle && lang.Notebook.ScreenNotConnected);
  assert.ok(lang.SceneControl.Screen && lang.SceneControl.TableTools);
});

test('a screen frame that never says ready says Chronicle needs updating, not a blank frame', async () => {
  const src = await read('scripts/player-notebook.mjs');
  assert.match(src, /export const SCREEN_READY_MS = \d+;/);
  assert.match(src, /if \(this\.mode === 'screen'\) \{[\s\S]*?frame\.addEventListener\('load'/);
  assert.match(src, /if \(!this\.ready && this\.frame === frame\) this\._showMessage\(t\('ScreenNeedsUpdate'\), false\);/);
  assert.match(src, /chronicle:embed-ready'\) \{\n\s+this\.ready = true;\n\s+clearTimeout\(this\._readyTimer\);/);
  const lang = JSON.parse(await read('lang/en.json'));
  assert.match(lang.CHRONICLE.Notebook.ScreenNeedsUpdate, /Chronicle needs updating/);
});
