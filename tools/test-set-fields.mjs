#!/usr/bin/env node
/**
 * Skills and languages picked in Chronicle reach a Draw Steel hero: the names
 * become the system's keys in the stored set, the skills an item's
 * advancement grants are never stored, and the generic adapter never writes
 * Chronicle's list text into the set. No Foundry needed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNames, planSetFields, setFieldDefs } from '../scripts/_set-fields.mjs';
import { createGenericAdapter } from '../scripts/adapters/generic-adapter.mjs';

// The fields as the Draw Steel package maps them.
const SKILLS = {
  key: 'skills_json', type: 'string', json_list: true, foundry_path: 'system.skills.value',
  foundry_format: 'set', foundry_choices: 'DRAW_STEEL.skills.list',
};
const LANGUAGES = {
  key: 'languages_json', type: 'string', json_list: true, foundry_path: 'system.biography.languages',
  foundry_format: 'set', foundry_choices: 'DRAW_STEEL.languages',
};
// A slice of Draw Steel 1.1's CONFIG lists, labels localized.
const CONFIG = {
  DRAW_STEEL: {
    skills: { list: { lie: { label: 'Lie' }, sneak: { label: 'Sneak' }, handleAnimals: { label: 'Handle Animals' }, alertness: { label: 'Alertness' } } },
    languages: { caelian: { label: 'Caelian' }, highKuric: { label: 'High Kuric' }, variac: { label: 'Variac' } },
  },
};
const choicesFor = (path) => path.split('.').reduce((o, k) => o?.[k], CONFIG) ?? null;

/** A hero as Draw Steel prepares it: `system` holds stored plus granted values, `_source` only the stored ones. */
function hero({ skills = [], granted = [], languages = [], grantedLanguages = [] } = {}) {
  return {
    system: {
      skills: { value: new Set([...skills, ...granted]) },
      biography: { languages: new Set([...languages, ...grantedLanguages]) },
    },
    _source: { system: { skills: { value: [...skills] }, biography: { languages: [...languages] } } },
  };
}

test('Chronicle\'s list reads as names whatever shape it was saved in', () => {
  assert.deepEqual(parseNames('["lie","sneak"]'), ['lie', 'sneak']);
  assert.deepEqual(parseNames('Caelian, High Kuric'), ['Caelian', 'High Kuric']);
  assert.deepEqual(parseNames(['Lie', 'lie ', '']), ['Lie'], 'duplicates and blanks dropped');
  assert.deepEqual(parseNames('[{"name":"Arcane Trick"},"Lucky Dog"]'), ['Arcane Trick', 'Lucky Dog']);
  assert.deepEqual(parseNames('[]'), []);
  assert.equal(parseNames(''), null, 'no value');
  assert.equal(parseNames(null), null);
  assert.equal(parseNames('["lie"'), null, 'broken JSON is no value, never an empty list');
});

test('skills picked in Chronicle become the stored skill keys; labels and ids both resolve', () => {
  const changes = planSetFields({
    fields: [SKILLS], fieldsData: { skills_json: '["lie","Handle Animals"]' }, actor: hero({ skills: ['sneak'] }), choicesFor,
  });
  assert.deepEqual(changes, { 'system.skills.value': ['lie', 'handleAnimals'] });
});

test('languages saved as names become the system\'s keys, and a homemade one is kept as written', () => {
  const changes = planSetFields({
    fields: [LANGUAGES], fieldsData: { languages_json: '["Caelian","High Kuric","Anvilic"]' }, actor: hero(), choicesFor,
  });
  assert.deepEqual(changes, { 'system.biography.languages': ['caelian', 'highKuric', 'Anvilic'] });
});

test('a skill an item\'s advancement grants is never stored, and one Chronicle dropped stays granted', () => {
  // Sneak comes from the career's advancement; Lie is the player's own pick.
  const actor = hero({ skills: ['lie'], granted: ['sneak'] });
  assert.deepEqual(
    planSetFields({ fields: [SKILLS], fieldsData: { skills_json: '["lie","sneak","alertness"]' }, actor, choicesFor }),
    { 'system.skills.value': ['lie', 'alertness'] },
  );
  // Chronicle holding exactly what the hero has (its last push) writes nothing.
  assert.deepEqual(planSetFields({ fields: [SKILLS], fieldsData: { skills_json: '["sneak","lie"]' }, actor, choicesFor }), {});
  // Chronicle dropping the granted skill can't take it away: nothing stored changes.
  assert.deepEqual(planSetFields({ fields: [SKILLS], fieldsData: { skills_json: '["lie"]' }, actor, choicesFor }), {});
});

test('an empty Chronicle list clears the stored set; no value or an unreadable one changes nothing', () => {
  const actor = hero({ skills: ['lie'], granted: ['sneak'] });
  assert.deepEqual(planSetFields({ fields: [SKILLS], fieldsData: { skills_json: '[]' }, actor, choicesFor }), { 'system.skills.value': [] });
  assert.deepEqual(planSetFields({ fields: [SKILLS], fieldsData: {}, actor, choicesFor }), {});
  assert.deepEqual(planSetFields({ fields: [SKILLS], fieldsData: { skills_json: '' }, actor, choicesFor }), {});
  assert.deepEqual(planSetFields({ fields: [SKILLS], fieldsData: { skills_json: '["lie",' }, actor, choicesFor }), {});
});

test('without the system\'s list the names are not written unconverted', () => {
  assert.deepEqual(planSetFields({ fields: [SKILLS], fieldsData: { skills_json: '["lie"]' }, actor: hero(), choicesFor: () => null }), {});
});

test('a field this page hides from players, or a GM-only or read-only one, is never written', () => {
  const fieldsData = { skills_json: '["lie"]' };
  assert.deepEqual(planSetFields({ fields: [SKILLS], fieldsData, actor: hero(), choicesFor, hidden: new Set(['skills_json']) }), {});
  assert.deepEqual(setFieldDefs([{ ...SKILLS, gm_only: true }, { ...SKILLS, foundry_writable: false }]), []);
});

test('a new actor gets Chronicle\'s whole list', () => {
  assert.deepEqual(
    planSetFields({ fields: [SKILLS, LANGUAGES], fieldsData: { skills_json: '["sneak"]', languages_json: '["Variac"]' }, actor: null, choicesFor }),
    { 'system.skills.value': ['sneak'], 'system.biography.languages': ['variac'] },
  );
});

test('the adapter never writes a set field\'s text through the scalar path, and lists it as a set field', async () => {
  const api = { get: async () => ({ preset_slug: 'drawsteel-character', foundry_actor_type: 'hero', fields: [
    SKILLS, LANGUAGES, { key: 'victories', type: 'number', foundry_path: 'system.hero.victories' },
  ] }) };
  const adapter = await createGenericAdapter(api, 'drawsteel');
  const update = adapter.fromChronicleFields({ name: 'Ash', fields_data: { skills_json: '["lie"]', languages_json: '["Caelian"]', victories: 2 } });
  assert.deepEqual(update, { 'system.hero.victories': 2, name: 'Ash' });
  assert.deepEqual(adapter.setFields.map((f) => f.key), ['skills_json', 'languages_json']);
  // The push still reads the prepared set, granted skills included.
  assert.deepEqual(JSON.parse(adapter.toChronicleFields(hero({ skills: ['lie'], granted: ['sneak'] })).skills_json), ['lie', 'sneak']);
});
