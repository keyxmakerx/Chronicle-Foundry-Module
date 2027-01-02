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
import { dropPlace, foundryIsDark, sidebarBefore, tabsWithScreen } from '../scripts/_screen-tab.mjs';

const CID = 'abc12345-6789-4abc-def0-123456789abc';
const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

test('the screen frame is Chronicle\'s screen page, outside /notes, sub-path kept', () => {
  assert.equal(embedUrl('https://c.example/sub/', CID, 'screen'), `https://c.example/sub/embed/campaigns/${CID}/screen`);
  assert.equal(embedUrl('https://c.example', 'a/b', 'screen'), 'https://c.example/embed/campaigns/a%2Fb/screen');
});

test('the notes frames keep their addresses; an unknown mode makes none', () => {
  assert.equal(embedUrl('https://c.example', CID, 'calendar'), `https://c.example/embed/campaigns/${CID}/notes/calendar`);
  assert.deepEqual([...FRAME_MODES], ['journal', 'jots', 'calendar', 'screen', 'monster', 'hero']);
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
  assert.deepEqual(toolNames(gm), ['dashboard', 'dm-screen', 'table-tools']);
  assert.equal(gm['chronicle-director'].tools['table-tools'].title, 'Table tools');
  const player = {};
  addChronicleControls(player, { isGM: false, notebook: true, run, titles });
  assert.deepEqual(toolNames(player), ['screen', 'satchel']);
  const off = {};
  addChronicleControls(off, { isGM: false, notebook: false, run, titles });
  assert.deepEqual(toolNames(off), []);
});

test('the screen buttons and key show the one screen, or the sidebar tab where it could not run', async () => {
  const mod = await read('scripts/module.mjs');
  for (const name of ['openDMScreen', 'dmScreen', 'screen']) assert.match(mod, new RegExp(`\\b${name}: screenButton,`));
  assert.match(mod, /function screenButton\(\) \{\s+if \(!toggleNewScreen\(\)\) openScreenTab\(\);/);
  assert.match(mod, /openScreenTab\(\{ section: 'rules', focus: 'search' \}\)/);
  assert.doesNotMatch(mod, /openScreenWindow/, 'the window is only the tab\'s pop-out and fallback');
  assert.match(mod, /registerFindRuleKey\(game\.keybindings/);
  assert.match(mod, /tableTools: \(\) => \{ openTableTools\(/);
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
  assert.match(src, /Sidebar\.TABS = tabsWithScreen\(sidebar\.Sidebar\.TABS, SCREEN_TAB,/);
  assert.match(src, /t\('PopOut'\), \(\) => \{ popOut\(\); \}/);
  assert.match(src, /t\('Close'\), \(\) => \{ closeScreenTab\(\); \}/);
  assert.match(src, /armPull\(head, content\);/);
  assert.match(src, /CONFIG\.ui\[SCREEN_TAB\] = makeScreenTab/);
  assert.match(src, /async renderPopout\(\) \{\s+if \(side\) side\.loose\(\); else await openScreenWindow\(\);/);
  assert.match(src, /'chronicle-screen-window', 'cs-borderless'/);
  assert.match(src, /windowPlace\(getSetting\('screenWindowPlace'\)\)/);
  assert.match(src, /setSetting\('screenWindowPlace'/);
  const css = await read('styles/chronicle-sync.css');
  assert.match(css, /\.chronicle-screen-window\.cs-borderless \.window-content \{ padding: 0; border: 0;/);
  assert.match(css, /\.chronicle-screen-tab\.active \{ display: flex;/);
  assert.match(css, /\.application\.chronicle-screen-window \.window-content \{ display: flex; overflow: hidden; \}/);
  assert.match(css, /\.chronicle-screen-tab \.chronicle-notes-frame \{ background: var\(--cs-surface\); \}/);
  const settings = await read('scripts/settings.mjs');
  assert.match(settings, /'screenWindowPlace', \{\s+scope: 'client'/);
});

test('every new string is in lang/en.json', async () => {
  const lang = JSON.parse(await read('lang/en.json')).CHRONICLE;
  assert.ok(lang.Screen.Title && lang.Screen.TabTooltip && lang.Screen.TabTitleGM && lang.Screen.TabTitlePlayer && lang.Screen.PopOut);
  assert.ok(lang.SceneControl.SyncNow && lang.SceneControl.Encounters && lang.SceneControl.FindRule);
  assert.ok(lang.Keybindings.FindRule.Name && lang.Keybindings.FindRule.Hint);
  assert.equal(lang.SceneControl.DMScreen, 'Open the DM Screen');
  assert.ok(lang.Notebook.ScreenTitle && lang.Notebook.ScreenNotConnected);
  assert.ok(lang.SceneControl.Screen && lang.SceneControl.TableTools);
});

test('a screen frame that never says ready says Chronicle needs updating, not a blank frame', async () => {
  const src = await read('scripts/player-notebook.mjs');
  assert.match(src, /export const SCREEN_READY_MS = \d+;/);
  assert.match(src, /this\.follows = this\.builds \|\| mode === 'screen';[\s\S]*?if \(this\.follows\) \{[\s\S]*?frame\.addEventListener\('load'/);
  assert.match(src, /if \(!this\.ready && this\.frame === frame\) this\._showMessage\(t\(this\.builds \? 'BuildNeedsUpdate' : 'ScreenNeedsUpdate'\), false\);/);
  assert.match(src, /chronicle:embed-ready'\) \{\n\s+this\.ready = true;\n\s+clearTimeout\(this\._readyTimer\);/);
  const lang = JSON.parse(await read('lang/en.json'));
  assert.match(lang.CHRONICLE.Notebook.ScreenNeedsUpdate, /Chronicle needs updating/);
});

test('the tab sits right after Combat, once, and last when there is no Combat tab', () => {
  const entry = { icon: 'x' };
  const tabs = { chat: {}, combat: {}, scenes: {}, actors: {} };
  assert.deepEqual(Object.keys(tabsWithScreen(tabs, 'chronicleScreen', entry)), ['chat', 'combat', 'chronicleScreen', 'scenes', 'actors']);
  const again = tabsWithScreen({ chronicleScreen: {}, ...tabs }, 'chronicleScreen', entry);
  assert.deepEqual(Object.keys(again), ['chat', 'combat', 'chronicleScreen', 'scenes', 'actors']);
  assert.equal(again.chronicleScreen, entry);
  assert.deepEqual(Object.keys(tabsWithScreen({ chat: {} }, 'chronicleScreen', entry)), ['chat', 'chronicleScreen']);
});

test('the screen takes the theme of the Foundry box it sits in', () => {
  const box = (cls, sidebar = false) => ({
    closest(sel) {
      if (sel === '#sidebar') return sidebar ? {} : null;
      return cls ? { classList: { contains: (c) => c === cls } } : null;
    },
  });
  assert.equal(foundryIsDark(box('theme-dark')), true);
  assert.equal(foundryIsDark(box('theme-light')), false);
  assert.equal(foundryIsDark(box(null, true)), true, 'v12 sidebar is dark');
  assert.equal(foundryIsDark(box(null, false)), false, 'v12 windows are light');
  assert.equal(foundryIsDark(null), false);
});

test('the screen frame gets its theme and any asked-for card once it is ready, after the token', async () => {
  const src = await read('scripts/player-notebook.mjs');
  assert.match(src, /this\._giveToken\(grant\);[\s\S]{0,300}?this\._postTheme\(\);\n\s+this\._postCard\(\);/);
  assert.match(src, /type: 'chronicle:theme', dark: foundryIsDark\(this\.container\)/);
  assert.match(src, /type: 'chronicle:screen-open', section: this\.card\.section/);
  assert.match(src, /alone: !!this\.home/, 'a panel standing on one card asks for that card alone');
  assert.match(src, /this\._theme\?\.disconnect\(\);/);
  const screen = await read('scripts/chronicle-screen.mjs');
  // The tab, when Foundry has one, else the window.
  assert.match(screen, /if \(!tab \|\| typeof sidebar\?\.changeTab !== 'function'\) return openScreenWindow\(card\);/);
  assert.match(screen, /if \(sidebar\.expanded === false\) sidebar\.expand\?\.\(\);/);
  assert.match(screen, /sidebar\.changeTab\(SCREEN_TAB, 'primary'\);/);
});

test('Encounters opens the module\'s own list, or Chronicle\'s Fight card without a key', async () => {
  const mod = await read('scripts/module.mjs');
  assert.match(mod, /encounters: openEncounters,/);
  const fn = mod.slice(mod.indexOf('function openEncounters()'));
  const body = fn.slice(0, fn.indexOf('\n}\n'));
  const [connected, without] = body.split('} else {');
  assert.match(connected, /getSetting\('apiKey'\)/, 'the list is read with this GM\'s own key');
  assert.match(connected, /openTableTools\(.*, 'encounters'\)/);
  assert.match(without, /openScreenTab\(\{ section: 'fight' \}\)/);
});

test('× goes back to the tab that was open, and folds the sidebar only if it was folded', () => {
  const none = { tab: 'chat', folded: false };
  const side = (primary, expanded) => ({ expanded, tabGroups: { primary } });
  assert.deepEqual(sidebarBefore(side('actors', true), 'chronicleScreen', none), { tab: 'actors', folded: false });
  assert.deepEqual(sidebarBefore(side('chat', false), 'chronicleScreen', none), { tab: 'chat', folded: true });
  const was = { tab: 'actors', folded: false };
  assert.deepEqual(sidebarBefore(side('chronicleScreen', true), 'chronicleScreen', was), was, 'a second press on its own tab changes nothing');
  assert.deepEqual(sidebarBefore(side('chronicleScreen', false), 'chronicleScreen', was), { tab: 'actors', folded: true });
  assert.equal(sidebarBefore(null, 'chronicleScreen', none), none);
});

test('the dropped window sits under the pointer and stays on screen', () => {
  const view = { width: 1600, height: 900 };
  const size = { width: 400, height: 600 };
  assert.deepEqual(dropPlace({ x: 500, y: 200 }, { x: 60, y: 10 }, size, view), { left: 440, top: 190, ...size });
  assert.deepEqual(dropPlace({ x: 1590, y: 890 }, { x: 60, y: 10 }, size, view), { left: 1200, top: 300, ...size });
  assert.deepEqual(dropPlace({ x: 5, y: 2 }, { x: 60, y: 10 }, size, view), { left: 0, top: 0, ...size });
  assert.deepEqual(dropPlace({ x: 300, y: 2 }, { x: 900, y: 10 }, { width: 2000, height: 2000 }, view), { left: 0, top: 0, width: 1600, height: 900 });
});

test('the window can go back to the sidebar, and the screen never opens twice', async () => {
  const src = await read('scripts/chronicle-screen.mjs');
  assert.match(src, /actions: \{ screenDock: ScreenWindow\._onDock \}/);
  assert.match(src, /if \(screenWindow\?\.rendered\) return openScreenWindow\(card\);/);
  const lang = JSON.parse(await read('lang/en.json')).CHRONICLE.Screen;
  assert.ok(lang.Pull && lang.Close && lang.Dock);
});
