#!/usr/bin/env node
/**
 * Rune dice for Dice So Nice (scripts/_rune-dice.mjs): one bad set never
 * drops the others, no set can point Dice So Nice outside the module's dice
 * folder, and a die whose set didn't register keeps the viewer's own look.
 * Also pins that the shipped list reads cleanly and every file it names is
 * in the repo, so a moved file fails here before it ships.
 *
 * Run: node --test tools/test-rune-dice.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  ASSET_ROOT, CRITS, CRIT_TRIGGER, GROUP, MANIFEST_PATH, RUNE_SET_IDS, appearanceFor, critRegistrations, critSfx, buildRegistrations, colorsetId, readManifest, rollAppearance, safeAssetPath, TEXTURES, syncAppearance, syncRegistrations, systemId, SYNC_ID,
} from '../scripts/_rune-dice.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const faces = (type, n) => Array.from({ length: n }, (_, i) => `${ASSET_ROOT}ember/${type}-${i + 1}.webp`);

test('a broken list is one problem, never a throw', () => {
  for (const bad of [undefined, null, 'x', 4, {}, { sets: 'no' }]) {
    const r = readManifest(bad);
    assert.deepEqual(r.sets, []);
    assert.equal(r.problems[0].code, 'ManifestShape');
  }
  assert.equal(readManifest({ version: 2, sets: [] }).problems[0].code, 'ManifestVersion');
});

test('a bad set drops alone; good sets keep loading', () => {
  const r = readManifest({
    version: 1,
    sets: [
      { id: 'Bad Id!', name: 'x' },
      {
        id: 'cage', name: 'Verdant cage', material: 'metal',
        colours: [
          { id: 'bronze', name: 'Bronze', background: '#330000', foreground: 'red' },
          { id: 'bronze', name: 'Again' },
          { id: 'Iron!' },
          { id: 'iron', name: 'Iron', edge: '#222' },
        ],
      },
      { id: 'cage', name: 'Again' },
      { id: 'frost', material: 'lava', faces: { d6: faces('d6', 6), d13: [] } },
    ],
  });
  assert.deepEqual(r.sets.map((s) => s.id), ['cage', 'frost']);
  assert.deepEqual(r.sets[0].colours, [
    { id: 'bronze', name: 'Bronze', values: { background: '#330000' } },
    { id: 'iron', name: 'Iron', values: { edge: '#222' } },
  ]);
  assert.equal(r.sets[0].material, 'metal');
  assert.equal(r.sets[1].name, 'frost');
  assert.equal(r.sets[1].material, null);
  assert.deepEqual(r.sets[1].colours, [{ id: 'default', name: 'frost', values: {} }]);
  assert.deepEqual(Object.keys(r.sets[1].faces), ['d6']);
  assert.deepEqual(r.problems.map((p) => p.code), ['SetId', 'SetColour', 'ColourId', 'ColourId', 'SetDuplicate', 'SetUnknown', 'SetMaterial', 'FaceType']);
});

test('no path can leave the dice folder or the module', () => {
  const img = /\.(png|webp)$/;
  assert.equal(safeAssetPath(`${ASSET_ROOT}a/d6-1.webp`, img), `${ASSET_ROOT}a/d6-1.webp`);
  for (const p of [
    `${ASSET_ROOT}../../../dice-so-nice/x.webp`,
    'modules/other/x.webp',
    'https://evil.example/x.webp',
    `${ASSET_ROOT}a.webp?x=1`,
    `${ASSET_ROOT}a\\b.webp`,
    `${ASSET_ROOT}a.svg`,
    42,
  ]) assert.equal(safeAssetPath(p, img), null, String(p));
});

test('a face list must cover every face of its die', () => {
  const short = readManifest({ version: 1, sets: [{ id: 'cage', faces: { d20: faces('d20', 19) } }] });
  assert.deepEqual(short.sets[0].faces, {});
  assert.equal(short.problems[0].code, 'FaceList');
  const outside = faces('d6', 6);
  outside[2] = 'modules/other/x.webp';
  assert.equal(readManifest({ version: 1, sets: [{ id: 'cage', faces: { d6: outside } }] }).problems[0].code, 'FaceList');
});

test('registrations: a theme per set colour, a dice set only where there is art', () => {
  const { sets } = readManifest({
    version: 1,
    sets: [
      {
        id: 'cage', name: 'Verdant cage',
        colours: [{ id: 'bronze', name: 'Bronze', background: '#300' }, { id: 'iron', name: 'Iron' }],
        faces: { d6: faces('d6', 6) }, models: { d20: `${ASSET_ROOT}ember/d20.glb` },
      },
      { id: 'plain', name: 'Plain' },
    ],
  });
  const r = buildRegistrations(sets, 'modules/chronicle-sync');
  assert.deepEqual(r.colorsets.map((c) => c.name), [colorsetId('cage', 'bronze'), colorsetId('cage', 'iron'), colorsetId('plain', 'default')]);
  assert.deepEqual(r.colorsets.map((c) => c.description), ['Verdant cage: Bronze', 'Verdant cage: Iron', 'Plain']);
  assert.equal(r.colorsets[0].category, GROUP);
  assert.equal(r.colorsets[0].background, '#300');
  assert.equal(r.setOf.get(colorsetId('cage', 'iron')), 'cage');
  assert.deepEqual(r.systems, [{ id: systemId('cage'), name: 'Verdant cage', group: GROUP }]);
  assert.deepEqual(r.presets.map((p) => [p.type, p.colorset]), [['d6', colorsetId('cage', 'bronze')], ['d20', colorsetId('cage', 'bronze')]]);
  assert.ok(r.presets[0].labels.every((p) => p.startsWith('modules/chronicle-sync/assets/dice/rune/')));
  assert.equal(r.presets[1].modelFile, 'modules/chronicle-sync/assets/dice/rune/ember/d20.glb');
  assert.equal(r.files.length, 7);
  assert.notEqual(colorsetId('a-b', 'c'), colorsetId('a', 'b-c'));
});

test("shared faces serve every set; a set's own faces win type by type", () => {
  const own = faces('d6', 6).map((p) => p.replace('ember/', 'cage/'));
  const r = readManifest({
    version: 1,
    faces: { d6: faces('d6', 6), d20: faces('d20', 20), d13: [] },
    sets: [{ id: 'cage', faces: { d6: own } }, { id: 'oak' }],
  });
  assert.deepEqual(r.problems, [{ code: 'SharedFaceType', detail: 'd13' }]);
  assert.deepEqual(r.sets[0].faces.d6, own);
  assert.deepEqual(r.sets[0].faces.d20, faces('d20', 20));
  assert.deepEqual(r.sets[1].faces, { d6: faces('d6', 6), d20: faces('d20', 20) });
  assert.equal(readManifest({ version: 1, faces: { d8: faces('d8', 7) }, sets: [{ id: 'oak' }] }).problems[0].code, 'SharedFaceList');
});

test("face pictures take each colour's ink; colour-only sets keep plain labels", () => {
  const { sets } = readManifest({
    version: 1,
    sets: [
      { id: 'cage', colours: [{ id: 'bronze', foreground: '#c48a52' }, { id: 'iron' }], faces: { d6: faces('d6', 6) } },
      { id: 'plain' },
    ],
  });
  const r = buildRegistrations(sets, '');
  assert.deepEqual(r.colorsets.map((c) => c.labelComposite), ['multiply', 'multiply', undefined]);
  const sync = syncRegistrations(r, { set: 'cage', colour: 'iron' }, 'Sync');
  assert.equal(sync.colorset.labelComposite, 'multiply');
});

test("a die wears its roller's set and colour only when they registered here", () => {
  const registered = {
    colorsets: new Set([colorsetId('cage', 'bronze'), colorsetId('cage', 'iron'), colorsetId('plain', 'default')]),
    systems: new Set([systemId('cage')]),
    defaults: new Map([['cage', colorsetId('cage', 'bronze')], ['plain', colorsetId('plain', 'default')]]),
  };
  assert.deepEqual(syncAppearance(true), { colorset: SYNC_ID, system: SYNC_ID });
  assert.deepEqual(syncAppearance(false), { colorset: SYNC_ID });
  assert.deepEqual(appearanceFor({ set: 'cage', colour: 'iron' }, registered), { colorset: colorsetId('cage', 'iron'), system: systemId('cage') });
  assert.deepEqual(appearanceFor({ set: 'cage', colour: 'gold' }, registered), { colorset: colorsetId('cage', 'bronze'), system: systemId('cage') });
  assert.deepEqual(appearanceFor({ set: 'cage' }, registered), { colorset: colorsetId('cage', 'bronze'), system: systemId('cage') });
  assert.deepEqual(appearanceFor({ set: 'plain', colour: 'url(x)' }, registered), { colorset: colorsetId('plain', 'default') });
  assert.equal(appearanceFor({ set: 'gone' }, registered), null);
  assert.equal(appearanceFor({}, registered), null);
  assert.equal(appearanceFor({ set: 'cage' }, null), null);
});

test("a relayed Chronicle roll is thrown in its roller's dice, else the campaign's", () => {
  const registered = {
    colorsets: new Set([colorsetId('cage', 'bronze'), colorsetId('cage', 'iron')]),
    systems: new Set([systemId('cage')]),
    defaults: new Map([['cage', colorsetId('cage', 'bronze')]]),
  };
  const sync = syncAppearance(true);
  // A player's own pick wins over the campaign's dice, as it does in Chronicle.
  assert.deepEqual(rollAppearance({ set: 'cage', colour: 'iron', own: true }, registered, sync), { colorset: colorsetId('cage', 'iron'), system: systemId('cage') });
  // The campaign's own set, carried on the roll, still resolves before the sync look is read.
  assert.deepEqual(rollAppearance({ set: 'cage', colour: 'iron' }, registered, null), { colorset: colorsetId('cage', 'iron'), system: systemId('cage') });
  // No set named (the campaign's default), an unknown set, or an old Chronicle with no rollerDice: the sync look.
  for (const rd of [{ set: '', colour: '' }, { set: 'gone' }, undefined, null, 'cage']) {
    assert.deepEqual(rollAppearance(rd, registered, sync), sync);
  }
  assert.equal(rollAppearance(undefined, registered, null), null);
});

test("the shipped sets give every Chronicle set a roller's look in Foundry", () => {
  const raw = JSON.parse(readFileSync(resolve(ROOT, MANIFEST_PATH), 'utf8'));
  const plan = buildRegistrations(readManifest(raw).sets, 'modules/chronicle-sync/');
  const registered = { colorsets: new Set(), systems: new Set(plan.systems.map((x) => x.id)), defaults: new Map() };
  for (const cs of plan.colorsets) {
    registered.colorsets.add(cs.name);
    const set = plan.setOf.get(cs.name);
    if (!registered.defaults.has(set)) registered.defaults.set(set, cs.name);
  }
  for (const set of RUNE_SET_IDS) {
    const look = rollAppearance({ set, colour: '' }, registered, syncAppearance(true));
    assert.equal(plan.setOf.get(look.colorset), set, `${set} falls back to the sync look`);
  }
});

test("a set's pattern reaches Dice So Nice as one of its own textures, and colours may be several", () => {
  const r = readManifest({ version: 1, sets: [
    { id: 'nebula', texture: 'astral', colours: [{ id: 'veil', background: ['#2fe27c', '#8a40ff'], foreground: '#e8ffee' }] },
    { id: 'oak', texture: 'modules/x/evil.webp', colours: [{ id: 'oak', background: ['#123456', 'red'] }] },
    { id: 'bone', colours: [{ id: 'bleached', background: Array(7).fill('#ffffff') }] },
  ] });
  const [nebula, oak, bone] = r.sets;
  assert.equal(nebula.texture, 'astral');
  assert.deepEqual(nebula.colours[0].values.background, ['#2fe27c', '#8a40ff']);
  // An unknown texture or a bad colour list is a problem and is left out, never passed on.
  assert.equal(oak.texture, null);
  assert.equal(oak.colours[0].values.background, undefined);
  assert.equal(bone.colours[0].values.background, undefined);
  assert.deepEqual(r.problems.map((p) => p.code).sort(), ['SetColour', 'SetColour', 'SetTexture']);
  const plan = buildRegistrations(r.sets, 'modules/chronicle-sync/');
  const theme = plan.colorsets.find((cs) => cs.name === colorsetId('nebula', 'veil'));
  assert.equal(theme.texture, 'astral');
  assert.deepEqual(theme.background, ['#2fe27c', '#8a40ff']);
  assert.equal(plan.colorsets.find((cs) => cs.name === colorsetId('oak', 'oak')).texture, undefined);
  // "Sync with Chronicle" carries the picked set's texture and colours.
  const sync = syncRegistrations(plan, { set: 'nebula', colour: 'veil' }, 'Sync');
  assert.equal(sync.colorset.texture, 'astral');
  assert.deepEqual(sync.colorset.background, ['#2fe27c', '#8a40ff']);
});

test('the shipped Nebula dice carry their clouds into Dice So Nice', () => {
  const r = readManifest(JSON.parse(readFileSync(resolve(ROOT, MANIFEST_PATH), 'utf8')));
  const nebula = r.sets.find((x) => x.id === 'nebula');
  assert.equal(nebula.texture, 'astral');
  for (const c of nebula.colours) assert.ok(Array.isArray(c.values.background) && c.values.background.length === 2, `${c.id} has its two cloud colours`);
  for (const x of r.sets) if (x.texture) assert.ok(TEXTURES.includes(x.texture));
});

test('the shipped list reads cleanly and every file it names exists', () => {
  const raw = JSON.parse(readFileSync(resolve(ROOT, MANIFEST_PATH), 'utf8'));
  const r = readManifest(raw);
  assert.deepEqual(r.problems, []);
  assert.equal(r.sets.length, raw.sets.length);
  for (const f of buildRegistrations(r.sets, '').files) assert.ok(existsSync(resolve(ROOT, f)), f);
});

test('the 24 rune sets are known; anything else is flagged but still loads', () => {
  assert.equal(RUNE_SET_IDS.length, 29);
  const known = readManifest({ version: 1, sets: RUNE_SET_IDS.map((id) => ({ id })) });
  assert.deepEqual(known.problems, []);
  const odd = readManifest({ version: 1, sets: [{ id: 'ember' }] });
  assert.deepEqual(odd.problems, [{ code: 'SetUnknown', set: 'ember' }]);
  assert.equal(odd.sets.length, 1);
});

test('crits: one trigger result per crit, stand-ins split by kind', () => {
  const { trigger, defaults } = critRegistrations();
  assert.equal(trigger.id, CRIT_TRIGGER);
  assert.deepEqual(trigger.results.map((r) => r.id), CRITS.map((c) => c.id));
  assert.equal(CRITS.filter((c) => c.kind === 'succ').length, 12);
  assert.equal(CRITS.filter((c) => c.kind === 'fail').length, 12);
  assert.deepEqual(defaults.map((d) => [d.diceType, d.onResult.length]), [[CRIT_TRIGGER, 12], [CRIT_TRIGGER, 12]]);
  assert.ok(defaults[0].onResult.includes('phoenix') && defaults[1].onResult.includes('grasp'));
});

test("a crit die plays its roller's crit; unknown picks fall back, non-crits play nothing", () => {
  assert.deepEqual(critSfx({ crit: 'succ', succ: 'storm', fail: 'hex' }), { id: CRIT_TRIGGER, result: 'storm' });
  assert.deepEqual(critSfx({ crit: 'fail', succ: 'storm', fail: 'hex' }), { id: CRIT_TRIGGER, result: 'hex' });
  assert.deepEqual(critSfx({ crit: 'succ', succ: 'renamed' }), { id: CRIT_TRIGGER, result: 'phoenix' });
  assert.deepEqual(critSfx({ crit: 'fail', fail: 'storm' }), { id: CRIT_TRIGGER, result: 'grasp' });
  assert.deepEqual(critSfx({ crit: 'succ', succ: 'koi' }), { id: CRIT_TRIGGER, result: 'koi' });
  assert.deepEqual(critSfx({ crit: 'fail', fail: 'melt' }), { id: CRIT_TRIGGER, result: 'melt' });
  assert.deepEqual(critSfx({ crit: 'fail', fail: 'koi' }), { id: CRIT_TRIGGER, result: 'grasp' });
  assert.equal(critSfx({ crit: null, succ: 'storm' }), null);
  assert.equal(critSfx({ crit: 'max' }), null);
  assert.equal(critSfx(undefined), null);
});

test('the shipped list is the 29 signed sets', () => {
  const r = readManifest(JSON.parse(readFileSync(resolve(ROOT, MANIFEST_PATH), 'utf8')));
  assert.deepEqual(r.sets.map((s) => s.id), [...RUNE_SET_IDS]);
  assert.ok(r.sets.every((s) => s.colours.length >= 3 && s.material));
  assert.equal(r.sets.find((s) => s.id === 'jewelled').colours[0].id, 'onyx');
  // Every set wears Chronicle's rune numerals. The d4 keeps Dice So Nice's own:
  // it draws d4 pictures untinted, so one white set could not take each colour.
  for (const s of r.sets) assert.deepEqual(Object.keys(s.faces), ['d6', 'd8', 'd10', 'd12', 'd20', 'd100'], s.id);
});
