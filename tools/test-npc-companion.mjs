#!/usr/bin/env node
/** Companion lines on the creature sheet (scripts/_npc-companion.mjs) and their templates. */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { companionLines, heroOf } from '../scripts/_npc-companion.mjs';
import { NPC_LOOKS, SHARED_TEMPLATES, allNpcLookTemplates } from '../scripts/_npc-looks.mjs';

const users = [{ id: 'fu1', characterId: 'hero1' }, { id: 'fu2', characterId: null }];
const mappings = { cu1: 'fu1', cu2: 'fu2' };

test('heroOf: a creature page owned by the player whose character is the hero', () => {
  assert.equal(heroOf({ creature: true, owner: 'cu1', mappings, users }), 'hero1');
  assert.equal(heroOf({ creature: true, owner: 'cu2', mappings, users }), null);
  assert.equal(heroOf({ creature: true, owner: 'cu9', mappings, users }), null);
  assert.equal(heroOf({ creature: true, owner: null, mappings, users }), null);
  assert.equal(heroOf({ creature: false, owner: 'cu1', mappings, users }), null);
});

test('companionLines: only a Beastheart\'s companion, and the Stamina line only when the numbers agree', () => {
  assert.deepEqual(companionLines({ heroName: ' Maren ', heroClass: 'Beastheart', max: 33, heroMax: 33 }), { hero: 'Maren', follows: true, recoveries: true });
  assert.deepEqual(companionLines({ heroName: 'Maren', heroClass: 'Beastheart', max: 30, heroMax: 33 }), { hero: 'Maren', follows: false, recoveries: true });
  assert.deepEqual(companionLines({ heroName: 'Maren', heroClass: 'Beastheart', max: 0, heroMax: 0 }), { hero: 'Maren', follows: false, recoveries: true });
  assert.equal(companionLines({ heroName: 'Maren', heroClass: 'Fury', max: 33, heroMax: 33 }), null);
  assert.equal(companionLines({ heroName: 'Maren', heroClass: null }), null);
  assert.equal(companionLines({ heroName: '', heroClass: 'Beastheart' }), null);
  assert.equal(companionLines({}), null);
  assert.equal(companionLines(), null);
});

test('every look draws the lines and hides EV and Malice for a companion', () => {
  assert.ok(allNpcLookTemplates().includes(SHARED_TEMPLATES.companion));
  for (const look of NPC_LOOKS) {
    const dir = `templates/npc-looks/${look}`;
    const mon = fs.readdirSync(dir).filter((f) => f.startsWith('monster-') || ['blade.hbs', 'stamina-ring.hbs', 'stamina-row.hbs', 'stamina-tile.hbs', 'stamina-num.hbs', 'stamina-box.hbs'].includes(f));
    const text = mon.map((f) => fs.readFileSync(`${dir}/${f}`, 'utf8')).join('\n');
    assert.match(text, /npc-looks\/companion-lines\.hbs/, `${look} includes the lines`);
    assert.match(text, /unless npc\.companion/, `${look} hides EV for a companion`);
  }
});

test('the lines are in lang', () => {
  const en = JSON.parse(fs.readFileSync('lang/en.json', 'utf8')).CHRONICLE.NpcSheet.Companion;
  assert.match(en.Follows, /\{hero\}/);
  assert.match(en.Recoveries, /\{hero\}/);
});
