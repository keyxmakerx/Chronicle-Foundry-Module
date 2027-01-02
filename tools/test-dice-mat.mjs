#!/usr/bin/env node
/**
 * The Dice mat shows only public rolls. These pin the checks on a roll (both
 * the module's and the vendored tray's own), the person's choices, the socket
 * message from a GM only, and the panel's wiring. With CHRONICLE_DIR set the
 * vendored tray files are compared byte for byte with Chronicle's.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import vm from 'node:vm';
import { THREE_FILE } from '../scripts/_hourglass.mjs';
import { DICE_CRIT_FILES, DICE_ENGINE_SOURCES, DICE_SET_FILES } from '../scripts/_dice-engine.mjs';
import {
  MAT_FILES, MAT_MESSAGE, MAT_POOL_SIDES, cleanChoices, cleanShape, createSeats, isMatRoll, matMessage, matView,
  matLevel, readMatMessage, seatColor, seatKey, seatSpot, MAT_SETS, finishChoices, groupChoices, surfaceChoices,
} from '../scripts/_dice-mat.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = join(ROOT, 'vendor', 'chronicle');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

const roll = (over = {}) => ({
  id: 'r1', origin: 'chronicle', rollerId: 'u1', rollerName: 'Mara', formula: '2d10+2',
  dice: [{ sides: 10, value: 7 }, { sides: 10, value: 9 }], modifier: 2, total: 18,
  mode: 'public', hidden: false, mine: false, rollerDice: { set: 'rune', colour: '#aabbcc' }, ...over,
});

// The vendored tray's own filter, run as Chronicle runs it.
function vendoredTray() {
  const ctx = { console, document: {}, Chronicle: {} };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of MAT_FILES) vm.runInContext(readFileSync(join(VENDOR, f), 'utf8'), ctx, { filename: f });
  return ctx.Chronicle.diceTray;
}

const NOT_DRAWN = {
  'gm roll': roll({ mode: 'gm' }),
  'blind roll': roll({ mode: 'blind' }),
  'self roll': roll({ mode: 'self' }),
  'blind stub': roll({ mode: 'blind', hidden: true, dice: [] }),
  'hidden public stub': roll({ hidden: true }),
  'no dice': roll({ dice: [] }),
  'odd die': roll({ dice: [{ sides: 7, value: 3 }] }),
  'value above sides': roll({ dice: [{ sides: 6, value: 7 }] }),
  'no id': roll({ id: '' }),
};

test('private, gm, blind, self and stub rolls are never drawn', () => {
  const tray = vendoredTray();
  for (const [name, r] of Object.entries(NOT_DRAWN)) {
    assert.equal(isMatRoll(r), false, name);
    assert.equal(matView(r), null, name);
    assert.equal(matMessage(r), null, name);
    // The tray's roll() refuses a roll with no id itself; its dice filter does not look at ids.
    if (name !== 'no id') assert.equal(tray.publicDice(r), null, `vendored tray: ${name}`);
  }
  assert.equal(isMatRoll(roll()), true);
  assert.equal(tray.publicDice(roll()).length, 2);
});

test('a view is rebuilt field by field and never carries extras', () => {
  const v = matView({ ...roll({ rollerName: '  Mara  ', modifier: 1e9, rollerDice: { set: 'Bad Set!', colour: 'red' } }), secret: 'x', why: 'gm note', mine: true });
  assert.equal(v.rollerName, 'Mara');
  assert.equal(v.modifier, 0);
  assert.deepEqual(v.rollerDice, { set: '', colour: '' });
  assert.equal(v.mine, false);
  assert.ok(!('secret' in v) && !('why' in v));
  assert.equal(matView(roll({ dice: Array.from({ length: 30 }, () => ({ sides: 6, value: 1 })) })).dice.length, 10);
});

test('cleanChoices falls back on bad input', () => {
  const plain = { level: 'detailed', finish: 'paper', surface: 'paper', others: true };
  assert.deepEqual(cleanChoices(undefined), plain);
  assert.deepEqual(cleanChoices({ level: 'x', finish: 5, surface: 5, others: 'no' }), plain);
  assert.deepEqual(cleanChoices({ level: 'flat', finish: 'kit', others: false }), { ...plain, level: 'flat', finish: 'kit', others: false });
});

// The vendored art, run as the page runs it.
function vendoredArt() {
  const ctx = { console, Chronicle: {} };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(readFileSync(join(VENDOR, MAT_FILES[0]), 'utf8'), ctx, { filename: MAT_FILES[0] });
  return ctx.Chronicle.diceTrayArt;
}

test('the art\'s finishes and mats are all offered and kept; unknown ones are Paper', () => {
  const art = vendoredArt();
  const finishes = finishChoices(art).map((c) => c.value);
  const mats = surfaceChoices(art).map((c) => c.value);
  assert.deepEqual(finishes, ['paper', 'kit', ...Object.keys(art.FINISHES)]);
  assert.deepEqual(mats, ['paper', ...Object.keys(art.SURFACES)]);
  assert.ok(finishes.length > 2 && mats.length > 1);
  for (const finish of finishes) assert.equal(cleanChoices({ finish }, art).finish, finish);
  for (const surface of mats) assert.equal(cleanChoices({ surface }, art).surface, surface);
  for (const bad of ['mahogany', 'constructor', '__proto__', '']) {
    assert.equal(cleanChoices({ finish: bad }, art).finish, 'paper', bad);
    assert.equal(cleanChoices({ surface: bad }, art).surface, 'paper', bad);
  }
});

test('a look added to the art shows up by itself, and mats are grouped as Chronicle groups them', () => {
  const art = { FINISHES: { jade: { label: 'Jade' } }, SURFACES: { ice: { label: 'Ice', set: 'otherworld' }, felt: { label: 'Felt', set: 'tabletop' }, odd: { label: 'Odd', set: 'new' } } };
  assert.deepEqual(finishChoices(art).at(-1), { value: 'jade', label: 'Jade' });
  const groups = groupChoices(surfaceChoices(art));
  assert.deepEqual(groups.map((g) => [g.set, g.items.map((c) => c.value)]), [[null, ['paper', 'odd']], ['tabletop', ['felt']], ['otherworld', ['ice']]]);
  // Every set the vendored art uses has a group and a name.
  const lang = JSON.parse(read('lang/en.json')).CHRONICLE.DiceMat;
  for (const s of Object.values(vendoredArt().SURFACES)) assert.ok(MAT_SETS.includes(s.set) && lang.Set[s.set], s.label);
});

test('the chosen mat reaches the tray and both settings are offered', () => {
  const src = read('scripts/dice-mat.mjs');
  assert.match(src, /surface: c\.surface, others: c\.others/);
  assert.match(src, /this\._tray\.setSurface\(c\.surface\)/);
  assert.match(src, /SETTINGS\.surface, \{[\s\S]*?choices: surfaceOptions/);
  assert.match(src, /loadVendored\(\[MAT_FILES\[0\]\]\)\.then\(useArt\)/);
  const lang = JSON.parse(read('lang/en.json')).CHRONICLE.DiceMat;
  assert.ok(lang.Choice.Mat && lang.Surface.paper && lang.Surface.Name && lang.Surface.Hint);
});

test('a socket message from a non-GM is ignored; from a GM the receiver sets mine', () => {
  const msg = matMessage(roll(), 'fvtt-me');
  assert.equal(msg.type, MAT_MESSAGE);
  assert.equal(readMatMessage(msg, { senderIsGM: false, selfId: 'fvtt-me' }), null);
  assert.equal(readMatMessage(msg, { senderIsGM: true, selfId: 'fvtt-me' }).mine, true);
  assert.equal(readMatMessage(msg, { senderIsGM: true, selfId: 'fvtt-other' }).mine, false);
  assert.equal(readMatMessage({ ...msg, roll: { ...msg.roll, mine: true } }, { senderIsGM: true, selfId: 'fvtt-other' }).mine, false);
});

test('receipt judges the roll again', () => {
  const forged = { type: MAT_MESSAGE, roll: roll({ mode: 'gm' }), rollerFoundryId: null };
  assert.equal(readMatMessage(forged, { senderIsGM: true, selfId: 'a' }), null);
  assert.equal(readMatMessage({ type: 'other', roll: roll() }, { senderIsGM: true, selfId: 'a' }), null);
  assert.equal(readMatMessage(null, { senderIsGM: true, selfId: 'a' }), null);
});

test('module.json loads the stylesheet and the strings exist', () => {
  assert.ok(JSON.parse(read('module.json')).styles.includes('styles/dice-mat.css'));
  const lang = JSON.parse(read('lang/en.json')).CHRONICLE;
  for (const k of ['Title', 'LoadFailed']) assert.ok(lang.DiceMat[k], k);
  assert.ok(lang.SceneControl.DiceMat);
});

test('the relay sends only judged rolls, and only the active GM relays', () => {
  const src = read('scripts/dice-mat.mjs');
  assert.match(src, /matMessage\(payload, rollerFoundryId\)/);
  assert.match(src, /if \(relay\) game\.socket\.emit/);
  assert.match(src, /senderIsGM: !!game\.users\.get\(senderId\)\?\.isGM/);
  assert.match(read('scripts/roll-relay.mjs'), /relay: _isActiveGM\(\)/);
});

const chronicleDir = process.env.CHRONICLE_DIR;
const rolls = chronicleDir && join(resolve(chronicleDir), 'internal', 'plugins', 'rolls', 'static', 'js');
// Only an unset CHRONICLE_DIR skips: a moved source must fail, not go unchecked.
test('vendored files match Chronicle (needs CHRONICLE_DIR)', { skip: !rolls && 'CHRONICLE_DIR not set' }, () => {
  for (const f of MAT_FILES) {
    assert.ok(existsSync(join(rolls, f)),
      `Chronicle has no internal/plugins/rolls/static/js/${f}; it moved or was renamed, so update tools/refresh-vendor.mjs`);
    assert.equal(readFileSync(join(VENDOR, f), 'utf8'), readFileSync(join(rolls, f), 'utf8'),
      `vendor/chronicle/${f} differs from Chronicle's; copy it again from internal/plugins/rolls/static/js/`);
  }
});

test('the window shows its choices and saves them to the same client settings', () => {
  const src = read('scripts/dice-mat.mjs');
  assert.match(src, /this\._host\.replaceChildren\(body, this\._rollRow\(\), this\._choicesRow\(c\)\)/);
  assert.match(src, /game\.settings\.set\(MODULE_ID, setting, value\)/);
  assert.match(src, /for \(const k of \['finish', 'surface'\]\)[\s\S]{0,120}line\.hidden = drawnLevel\(c\) !== 'detailed'/);
  assert.match(src, /this\._paintChoices\(this\._host\?\.querySelector\('\.cs-mat-set'\), c\)/);
  const lang = JSON.parse(read('lang/en.json')).CHRONICLE.DiceMat;
  for (const k of ['Level', 'Finish', 'OthersShort', 'Shape']) assert.ok(lang.Choice[k], k);
  assert.ok(lang.On && lang.Off);
});


test('a tray shape is a tower unless it is exactly bowl', () => {
  assert.equal(cleanShape('bowl'), 'bowl');
  for (const bad of [undefined, null, '', 'Bowl', '<svg>', 5, {}]) assert.equal(cleanShape(bad), 'tower');
});

test('the seats copy the vendored core: sides, order, colours and mat size', () => {
  const core = readFileSync(join(VENDOR, 'dice_tray_core.js'), 'utf8');
  assert.match(core, /var NEAR = Math\.PI \/ 2, OTHERS = \[Math\.PI, -Math\.PI \/ 2, 0\];/);
  assert.match(core, /var TAGS = \['#4f46e5', '#0f766e', '#92400e', '#a16207', '#9d174d', '#166534', '#9a3412', '#1d4ed8'\];/);
  assert.match(core, /var HW = 4\.6, HD = 3, EDGE = 0\.75;/);
  assert.match(core, /function keyOf\(v\) \{ return v\.mine \? 'me' : \(v\.rollerId \|\| 'n:' \+ \(v\.rollerName \|\| ''\)\); \}/);
  assert.match(core, /return key === 'me' \? TAGS\[0\] : TAGS\[1 \+ hash\(key\) % \(TAGS\.length - 1\)\];/);
  assert.match(core, /if \(st\.sides\[key\] == null\) st\.sides\[key\] = OTHERS\[st\.nextSide\+\+ % OTHERS\.length\];/);
  assert.match(core, /function hash\(s\) \{ var h = 0; for \(var i = 0; i < s\.length; i\+\+\) h = \(h \* 31 \+ s\.charCodeAt\(i\)\) \| 0; return Math\.abs\(h\); \}/);
  assert.deepEqual(MAT_POOL_SIDES, [4, 6, 8, 10, 12, 20]);
});

test('each roller takes the next side once, a repeat id is ignored, and each side keeps its latest roller', () => {
  const seats = createSeats();
  const a = seats.take(roll({ id: 'a1', rollerId: 'ua' }), { fid: 'fa' });
  const b = seats.take(roll({ id: 'b1', rollerId: 'ub' }));
  const me = seats.take(roll({ id: 'm1', mine: true }));
  assert.equal(seats.take(roll({ id: 'a1', rollerId: 'ua' })), null);
  const a2 = seats.take(roll({ id: 'a2', rollerId: 'ua' }));
  const c = seats.take(roll({ id: 'c1', rollerId: 'uc' }));
  const d = seats.take(roll({ id: 'd1', rollerId: '', rollerName: 'Guest' }));
  assert.equal(a.side, Math.PI);
  assert.equal(b.side, -Math.PI / 2);
  assert.equal(me.side, Math.PI / 2);
  assert.equal(a2.side, Math.PI);
  assert.equal(c.side, 0);
  assert.equal(d.side, Math.PI);
  assert.equal(d.key, 'n:Guest');
  assert.equal(a.fid, 'fa');
  assert.deepEqual(seats.others().map((s) => s.key).sort(), ['n:Guest', 'ub', 'uc']);
  assert.equal(seatKey({ mine: true, rollerId: 'x' }), 'me');
  assert.equal(seatColor('me'), '#4f46e5');
  assert.equal(seatColor('ua'), seatColor('ua'));
});

test('a seat stands on the border of its own edge, opening toward the middle', () => {
  const near = seatSpot(Math.PI / 2);
  assert.equal(near.left, 50);
  assert.ok(near.top > 85 && near.top < 100);
  assert.equal(near.turn, 0);
  const left = seatSpot(Math.PI);
  assert.ok(left.left > 0 && left.left < 10);
  assert.equal(left.top, 50);
  assert.equal(left.turn, 90);
  assert.ok(seatSpot(-Math.PI / 2).top < 15);
  assert.ok(seatSpot(0).left > 90);
});

test('the roll row makes an ordinary Foundry roll and its keys stand down while typing', () => {
  const src = read('scripts/dice-mat.mjs');
  assert.match(src, /new Roll\(f\);\s*await roll\.toMessage\(\{ speaker:/);
  assert.match(src, /if \(el\?\.isContentEditable \|\| \/\^\(input\|textarea\|select\)\$\/i\.test/);
  assert.match(src, /mv\.type = 'number';/, 'a modifier can be typed, as in the dice button\'s own tray');
  assert.doesNotMatch(src, /POOL_MAX/, 'a pool holds as many dice as the dice button\'s tray; the mat draws what fits');
  // A roller's shape comes from their own user flag, cleaned; the seats take every roll the core does.
  assert.match(src, /cleanShape\(game\.users\?\.get\(foundryId\)\?\.getFlag\?\.\(MODULE_ID, SHAPE_FLAG\)\)/);
  assert.match(src, /const seat = this\._seats\.take\(entry\.view, \{ fid: entry\.fid \}\);\s*this\._tray\.roll\(entry\.view\);/);
  assert.match(read('scripts/module.mjs'), /registerDiceMatHooks\(\);/);
  const lang = JSON.parse(read('lang/en.json')).CHRONICLE.DiceMat;
  for (const k of ['tower', 'bowl', 'Name', 'Hint']) assert.ok(lang.Shape[k], k);
  assert.ok(lang.Choice.Shape && lang.Choice.Roll && lang.RollHint);
});

// three.js is the dice's library too; the hourglass calendar loads this copy.
test('vendored three.js matches Chronicle (needs CHRONICLE_DIR)', { skip: !chronicleDir && 'CHRONICLE_DIR not set' }, () => {
  const theirs = join(resolve(chronicleDir), 'static', 'vendor', THREE_FILE);
  assert.ok(existsSync(theirs),
    `Chronicle has no static/vendor/${THREE_FILE}; it moved or was renamed, so update tools/refresh-vendor.mjs`);
  assert.ok(readFileSync(theirs).equals(readFileSync(join(VENDOR, THREE_FILE))),
    `vendor/chronicle/${THREE_FILE} differs from Chronicle's; copy it again from static/vendor/`);
});

// The thrown 3D dice: the engine, every set and crit, and the mat's stage.
test('vendored dice engine matches Chronicle (needs CHRONICLE_DIR)', { skip: !chronicleDir && 'CHRONICLE_DIR not set' }, () => {
  const root = resolve(chronicleDir);
  for (const [file, source] of DICE_ENGINE_SOURCES) {
    const theirs = join(root, source);
    assert.ok(existsSync(theirs), `Chronicle has no ${source}; it moved or was renamed, so update scripts/_dice-engine.mjs`);
    assert.ok(readFileSync(theirs).equals(readFileSync(join(VENDOR, file))),
      `vendor/chronicle/${file} differs from Chronicle's ${source}; run tools/refresh-vendor.mjs`);
  }
  // A set or crit Chronicle added would be asked for by a roll and fail to load here.
  for (const [dir, known] of [['sets', DICE_SET_FILES], ['crits', DICE_CRIT_FILES]]) {
    const at = join(root, 'static', 'js', 'dice', dir);
    if (!existsSync(at)) continue;
    const theirs = readdirSync(at).filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3));
    assert.deepEqual(theirs.filter((f) => !known.includes(f)), [], `Chronicle has dice ${dir} the module doesn't copy; add them to scripts/_dice-engine.mjs`);
  }
});

test('"No 3D dice" draws Detailed as Flat paper; other choices keep their level', () => {
  assert.equal(matLevel('detailed', 'off'), 'flat');
  assert.equal(matLevel('simple', 'off'), 'simple');
  assert.equal(matLevel('flat', 'off'), 'flat');
  for (const mode of ['chronicle', 'dice-so-nice', undefined]) assert.equal(matLevel('detailed', mode), 'detailed');
  const src = read('scripts/dice-mat.mjs');
  // Every place the tray's level is set or read goes through the Thrown dice choice.
  assert.doesNotMatch(src, /setLevel\(c\.level\)|level: c\.level|c\.level [!=]==/);
  assert.match(src, /Hooks\.on\(DICE_MODE_HOOK, \(\) => eachMat\(\(m\) => m\.applyChoices\(\)\)\)/);
  assert.match(read('scripts/chronicle-dice.mjs'), /onChange: \(\) => Hooks\.callAll\(DICE_MODE_HOOK\)/);
  const hint = JSON.parse(read('lang/en.json')).CHRONICLE.DiceMat.Level.Hint;
  assert.match(hint, /3D dice/);
  assert.doesNotMatch(hint, /Foundry draws flat dice at every level/);
});
