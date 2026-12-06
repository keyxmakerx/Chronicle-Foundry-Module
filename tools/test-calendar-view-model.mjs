#!/usr/bin/env node
/**
 * The built-in calendar's pure logic (`scripts/_calendar-view-model.mjs`):
 * stepping, labels, the month grid, and above all the player snapshot, which
 * must carry nothing a player may not see.
 *
 * Run: `node --test tools/test-calendar-view-model.mjs`
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import * as VM from '../scripts/_calendar-view-model.mjs';

const cal = {
  mode: 'fantasy', hours_per_day: 24, minutes_per_hour: 60,
  months: [
    { name: 'Hammer', days: 30 }, { name: 'Midwinter', days: 1, is_intercalary: true },
    { name: 'Alturiak', days: 30 }, { name: 'Ches', days: 30, leap_year_days: 1 },
  ],
  weekdays: Array.from({ length: 10 }, (_, i) => ({ name: `D${i + 1}` })),
  leap_year_every: 4, leap_year_offset: 0,
};

test('stepDate carries hours, days and weeks across months and years', () => {
  const cases = [
    [{ year: 1492, month: 1, day: 30, hour: 23, minute: 5 }, 'hour', 1, { year: 1492, month: 2, day: 1, hour: 0, minute: 5 }],
    [{ year: 1492, month: 1, day: 1, hour: 0, minute: 0 }, 'hour', -1, { year: 1491, month: 4, day: 30, hour: 23, minute: 0 }],
    [{ year: 1492, month: 4, day: 30, hour: 8, minute: 0 }, 'day', 1, { year: 1492, month: 4, day: 31, hour: 8, minute: 0 }],
    [{ year: 1493, month: 4, day: 30, hour: 8, minute: 0 }, 'day', 1, { year: 1494, month: 1, day: 1, hour: 8, minute: 0 }],
    [{ year: 1492, month: 1, day: 1, hour: 0, minute: 0 }, 'week', 1, { year: 1492, month: 1, day: 11, hour: 0, minute: 0 }],
    [{ year: 1492, month: 1, day: 1, hour: 0, minute: 0 }, 'hour', 48, { year: 1492, month: 1, day: 3, hour: 0, minute: 0 }],
  ];
  for (const [from, unit, n, want] of cases) {
    assert.deepEqual(VM.stepDate(cal, from, unit, n), want, `${JSON.stringify(from)} ${unit} ${n}`);
  }
  const short = { ...cal, hours_per_day: 10 };
  assert.deepEqual(VM.stepDate(short, { year: 1, month: 1, day: 1, hour: 9, minute: 0 }, 'hour', 1),
    { year: 1, month: 1, day: 2, hour: 0, minute: 0 }, 'uses the calendar\'s own day length');
  const d = { year: 1, month: 1, day: 1, hour: 0, minute: 0 };
  assert.equal(VM.stepDate(cal, d, 'fortnight', 1), d, 'unknown unit leaves the date alone');
});

test('clampDate refuses dates the calendar cannot hold', () => {
  assert.deepEqual(VM.clampDate(cal, { year: 1492, month: 4, day: 31, hour: 30, minute: -2 }),
    { year: 1492, month: 4, day: 31, hour: 23, minute: 0 });
  assert.equal(VM.clampDate(cal, { year: 1493, month: 4, day: 31 }), null, 'no leap day outside a leap year');
  assert.equal(VM.clampDate(cal, { year: 1492, month: 5, day: 1 }), null);
  assert.equal(VM.clampDate(cal, { year: 'x', month: 1, day: 1 }), null);
});

test('labels', () => {
  const d = { year: 1492, month: 3, day: 7, hour: 9, minute: 5 };
  assert.equal(VM.formatDate(cal, d), '7 Alturiak 1492');
  assert.equal(VM.formatTime(cal, d), '09:05');
  assert.equal(VM.formatTemperature(20), '20°C');
  assert.equal(VM.formatTemperature(20, 'F'), '68°F');
  assert.equal(VM.formatTemperature(null), '');
  assert.equal(VM.weatherIconClass('rain'), 'fa-cloud-rain');
  assert.equal(VM.weatherIconClass('<x>'), 'fa-cloud-sun');
  assert.equal(VM.safeColor('#a1b2c3'), '#a1b2c3');
  assert.equal(VM.safeColor('red;background:url(x)'), null);
});

test('monthGrid lays days under their weekdays; a festival month outside the week is one row', () => {
  const g = VM.monthGrid(cal, 1492, 1);
  assert.equal(g.headers.length, 10);
  assert.equal(g.rows.flat().filter(Boolean).length, 30);
  for (const row of g.rows) assert.equal(row.length, 10);
  const restart = { ...cal, month_starts_new_week: true };
  const f = VM.monthGrid(restart, 1492, 2);
  assert.equal(f.festival, true);
  assert.deepEqual(f.rows, [[1]]);
  const m = VM.monthGrid(restart, 1492, 3);
  assert.equal(m.rows[0][0], 1, 'a restarting week puts day 1 in the first column');
});

test('skyPhase follows the calendar\'s day length', () => {
  assert.equal(VM.skyPhase(cal, 2), 'night');
  assert.equal(VM.skyPhase(cal, 6), 'dawn');
  assert.equal(VM.skyPhase(cal, 12), 'day');
  assert.equal(VM.skyPhase(cal, 19), 'dusk');
  assert.equal(VM.skyPhase({ hours_per_day: 10 }, 5), 'day');
});

const isPublic = (e) => e.visibility === undefined || e.visibility === 'everyone';

test('player snapshot: hidden calendar shows nothing', () => {
  assert.deepEqual(VM.buildPlayerSnapshot({ calendar: null, dateInfo: null, events: [], isPublic }),
    { v: VM.SNAPSHOT_VERSION, hidden: true });
  assert.equal(VM.isUsableSnapshot({ v: VM.SNAPSHOT_VERSION, hidden: true }), false);
});

test('player snapshot copies only named fields and only public events', () => {
  const s = VM.buildPlayerSnapshot({
    calendar: { ...cal, current_year: 1492, eras: [{ name: 'secret' }], moons: [{ name: 'Hidden' }], secret_field: 1 },
    dateInfo: {
      year: 1492, month: 3, day: 7, hour: 9, minute: 5, audience: 'players',
      current_season: { id: 1, name: 'Spring', color: '#88cc88' },
      current_weather: { preset_label: 'Rain', icon: 'rain', color: 'javascript:x', temperature_celsius: 11, zone_name: 'Underdark' },
      current_moon_phases: [{ moon_id: 4, moon_name: 'Selûne', phase_name: 'Full', phase_icon: 'moon', phase_position: 0.5 }],
    },
    events: [
      { id: 'a', name: 'Fair', year: 1492, month: 3, day: 9, visibility: 'everyone', description: 'x', entity_id: 'e1' },
      { id: 'b', name: 'Ambush', year: 1492, month: 3, day: 9, visibility: 'gm-only' },
    ],
    eventsConfirmed: true,
    isPublic,
  });
  assert.ok(VM.isUsableSnapshot(s));
  assert.deepEqual(Object.keys(s.calendar).sort(), ['hemisphere', 'hours_per_day', 'leap_year_every', 'leap_year_offset', 'minutes_per_hour', 'mode', 'month_starts_new_week', 'months', 'tracks_real_time', 'weekdays']);
  assert.deepEqual(s.events.map((e) => e.id), ['a']);
  assert.deepEqual(Object.keys(s.events[0]).sort(), ['all_day', 'color', 'day', 'end_day', 'end_month', 'end_year', 'id', 'is_recurring', 'month', 'name', 'sky', 'start_hour', 'start_minute', 'year']);
  assert.equal(s.weather.color, null, 'unsafe colours are dropped');
  assert.equal('zone_name' in s.weather, false);
  assert.deepEqual(s.moons, [{ name: 'Selûne', phase_name: 'Full', phase_icon: 'moon' }]);
  assert.deepEqual(s.date, { year: 1492, month: 3, day: 7, hour: 9, minute: 5 });
});

test('player snapshot without an isPublic check keeps no events', () => {
  const s = VM.buildPlayerSnapshot({ calendar: cal, dateInfo: { year: 1, month: 1, day: 1 }, events: [{ id: 'a', visibility: 'everyone' }] });
  assert.deepEqual(s.events, []);
});

test('player snapshot keeps at most SNAPSHOT_EVENT_LIMIT events', () => {
  const many = Array.from({ length: VM.SNAPSHOT_EVENT_LIMIT + 5 }, (_, i) => ({ id: i, name: 'e', year: 1, month: 1, day: 1 }));
  const s = VM.buildPlayerSnapshot({ calendar: cal, dateInfo: { year: 1, month: 1, day: 1 }, events: many, eventsConfirmed: true, isPublic });
  assert.equal(s.events.length, VM.SNAPSHOT_EVENT_LIMIT);
});

test('eventsOn picks one day, all-day first then by start time', () => {
  const evs = [
    { id: 1, year: 1, month: 1, day: 2, start_hour: 9 },
    { id: 2, year: 1, month: 1, day: 2, all_day: true },
    { id: 3, year: 1, month: 1, day: 2, start_hour: 7, start_minute: 30 },
    { id: 4, year: 1, month: 1, day: 3 },
  ];
  assert.deepEqual(VM.eventsOn(evs, 1, 1, 2).map((e) => e.id), [2, 3, 1]);
});

test('an older Chronicle that ignored the players audience gets no moons, era or events', () => {
  const s = VM.buildPlayerSnapshot({
    calendar: cal,
    dateInfo: { year: 1, month: 1, day: 1, current_era: { name: 'Secret' }, current_moon_phases: [{ moon_name: 'Hidden' }], current_season: { name: 'Spring' } },
    events: [{ id: 'a', name: 'x', visibility: 'everyone' }],
    eventsConfirmed: false,
    isPublic,
  });
  assert.equal(s.era, null);
  assert.deepEqual(s.moons, []);
  assert.deepEqual(s.events, []);
  assert.deepEqual(s.skyMoons, [], 'no moons for the sky without the players echo either');
  assert.equal(s.season.name, 'Spring', 'season and weather are the same for everyone');
});

test('a calendar not open to every player gives a hidden snapshot', () => {
  const dateInfo = { year: 1, month: 1, day: 1, audience: 'players' };
  const cases = [
    [{ ...cal, visibility: 'dm_only' }, true],
    [{ ...cal, visibility: 'everyone', visibility_rules: '{"allowed_users":["u1"]}' }, true],
    [{ ...cal, visibility: 'everyone', visibility_rules: '{"denied_users":["u1"]}' }, true],
    [{ ...cal, visibility: 'everyone', visibility_rules: 'not json' }, true],
    [{ ...cal, visibility: 'everyone', visibility_rules: '{"allowed_users":[]}' }, false],
    [{ ...cal, visibility: 'everyone' }, false],
    [cal, false],
  ];
  for (const [c, hidden] of cases) {
    assert.equal(VM.buildPlayerSnapshot({ calendar: c, dateInfo, isPublic }).hidden, hidden, JSON.stringify([c.visibility, c.visibility_rules]));
  }
});

test('day weather reaches the snapshot only when confirmed, and never after today', () => {
  const dateInfo = { year: 1492, month: 2, day: 10, audience: 'players' };
  const days = [
    { year: 1492, month: 2, day: 9, icon: 'snow', preset_label: 'Snow', locked: true },
    { year: 1492, month: 2, day: 10, icon: 'clear' },
    { year: 1492, month: 2, day: 11, icon: 'storm' },
    { year: 1492, month: 3, day: 1, icon: 'rain' },
    { year: 1491, month: 4, day: 30, icon: 'fog' },
  ];
  const s = VM.buildPlayerSnapshot({ calendar: cal, dateInfo, isPublic, dayWeather: days, dayWeatherConfirmed: true });
  assert.deepEqual(s.dayWeather.map((d) => `${d.year}-${d.month}-${d.day}`), ['1492-2-9', '1492-2-10', '1491-4-30']);
  assert.deepEqual(Object.keys(s.dayWeather[0]).sort(), ['day', 'icon', 'label', 'month', 'precipitation', 'preset_id', 'year']);
  const old = VM.buildPlayerSnapshot({ calendar: cal, dateInfo, isPublic, dayWeather: days, dayWeatherConfirmed: false });
  assert.deepEqual(old.dayWeather, []);
});

test('mini sky particles follow weather and hour', () => {
  assert.equal(VM.skyParticles(cal, 12, 'snow'), 'snow');
  assert.equal(VM.skyParticles(cal, 12, 'storm'), 'rain');
  assert.equal(VM.skyParticles(cal, 23, 'clear'), 'stars');
  assert.equal(VM.skyParticles(cal, 12, 'clear'), 'none');
  assert.equal(VM.skyParticles(cal, 23, 'fog'), 'none');
});

test('clampPlace keeps the strip on screen', () => {
  const box = { width: 200, height: 24 };
  const vp = { width: 1000, height: 600 };
  assert.deepEqual(VM.clampPlace({ x: -5, y: 900 }, box, vp), { x: 0, y: 576 });
  assert.deepEqual(VM.clampPlace({ x: 950, y: 10 }, box, vp), { x: 800, y: 10 });
  assert.deepEqual(VM.clampPlace(null, box, vp), { x: 0, y: 0 });
});

test('the players\' sky gets the moons a players read sent, without hidden ones or lore links', () => {
  const s = VM.buildPlayerSnapshot({
    calendar: {
      ...cal,
      moons: [
        { id: 1, name: 'Selûne', cycle_days: 30, phase_offset: 2, color: '#c0c0ff', base_design: 'moon-realistic-selene', tint: '0.5', size: 1.2, lore_entity_id: 'e9', lore_entity_name: 'Secret' },
        { id: 2, name: 'Hidden', cycle_days: 9, hidden_from_players: true },
        { id: 3, name: 'Bad colour', cycle_days: 9, color: 'red;x' },
      ],
    },
    dateInfo: { year: 1, month: 1, day: 1, audience: 'players' },
    isPublic,
  });
  assert.deepEqual(s.skyMoons.map((m) => m.id), [1, 3]);
  assert.deepEqual(s.skyMoons[0], { id: 1, name: 'Selûne', cycle_days: 30, phase_offset: 2, color: '#c0c0ff', base_design: 'moon-realistic-selene', tint: 0.5, size: 1.2 });
  assert.equal(s.skyMoons[1].color, null);
});

test('a moon set by hand reaches the players\' sky with its shown marks, so the sky can leave it out until revealed', () => {
  const s = VM.buildPlayerSnapshot({
    calendar: {
      ...cal,
      moons: [
        { id: 4, name: 'Umbra', phase_mode: 'manual', cycle_days: 0, state_names: { full: 'Risen', dark: 7 },
          marks: [{ year: 1, month: 1, day: 5, state: 'full', shown: true }, { year: 1, month: 1, day: 6, state: 'glowing' }, { year: null, month: 1, day: 1, state: 'dark' }] },
        { id: 5, name: 'Quiet', phase_mode: 'manual' },
      ],
    },
    dateInfo: { year: 1, month: 1, day: 1, audience: 'players' },
    isPublic,
  });
  assert.deepEqual(s.skyMoons[0].marks, [{ year: 1, month: 1, day: 5, state: 'full' }], 'only well-formed marks, with no extra fields');
  assert.equal(s.skyMoons[0].phase_mode, 'manual');
  assert.deepEqual(s.skyMoons[0].state_names, { full: 'Risen' });
  assert.deepEqual(s.skyMoons[1].marks, [], 'a hand-set moon with no marks stays hand-set, so the sky leaves it out');
  assert.equal(s.skyMoons[1].phase_mode, 'manual');
});

test('a moon shown only on some days reaches the players\' sky with clean ranges, and stays revealed_only when it has none', () => {
  const d = (day) => ({ year: 5, month: 1, day });
  const s = VM.buildPlayerSnapshot({
    calendar: {
      ...cal,
      moons: [
        { id: 7, name: 'Umbra', hidden_from_players: true, revealed_only: true, cycle_days: 29,
          reveals: [{ kind: 'days', start: d(3), end: d(4), event_id: 'x' }, { kind: 'days', start: d(9) }, { kind: 'event', event_id: 'e' },
            { kind: 'days', start: { year: 5, month: 1, day: 'x' } }, { kind: 'days', start: d(1), end: { year: 5, month: 1.5, day: 2 } }, null] },
        { id: 8, name: 'None', hidden_from_players: true, revealed_only: true, cycle_days: 29, reveals: 'junk' },
        { id: 9, name: 'Owner copy', hidden_from_players: true, cycle_days: 29 },
        { id: 10, name: 'Plain', cycle_days: 29 },
      ],
    },
    dateInfo: { year: 5, month: 1, day: 10, audience: 'players' },
    isPublic,
  });
  assert.deepEqual(s.skyMoons.map((m) => m.id), [7, 8, 10], 'a hidden moon is in only when marked revealed_only');
  assert.equal(s.skyMoons[0].revealed_only, true);
  assert.deepEqual(s.skyMoons[0].reveals, [
    { kind: 'days', start: d(3), end: d(4) },
    { kind: 'days', start: d(9), end: d(9) },
  ]);
  assert.equal(s.skyMoons[1].revealed_only, true);
  assert.deepEqual(s.skyMoons[1].reveals, []);
  assert.ok(!('revealed_only' in s.skyMoons[2]));
});

test('an event keeps only its moon night for the sky', () => {
  assert.deepEqual(VM.skyNight('{"type":"blood","moons":[1,"2",null],"secret":"x"}'), { type: 'blood', moons: [1, 2] });
  assert.deepEqual(VM.skyNight({ type: 'eclipse', moons: [4] }), { type: 'eclipse', moons: [4] });
  assert.equal(VM.skyNight('{"type":"party"}'), null);
  assert.equal(VM.skyNight('not json'), null);
  assert.equal(VM.skyNight(undefined), null);
  const e = VM.snapshotEvent({ id: 1, name: 'Red night', year: 1, month: 1, day: 1, payload: '{"type":"blood","moons":[1]}' });
  assert.deepEqual(e.sky, { type: 'blood', moons: [1] });
  assert.equal('payload' in e, false);
});

test('a public sky event never carries the id of a moon hidden from players', () => {
  const moons = [{ id: 1, name: 'Selûne', cycle_days: 30 }, { id: 2, name: 'Hidden', cycle_days: 9, hidden_from_players: true }];
  const mk = (id, payload) => ({ id, name: 'E' + id, year: 1, month: 1, day: 1, payload: JSON.stringify(payload) });
  const s = VM.buildPlayerSnapshot({
    calendar: { ...cal, moons },
    dateInfo: { year: 1, month: 1, day: 1, audience: 'players' },
    events: [
      mk(1, { type: 'eclipse-solar', moons: [2] }),
      mk(2, { type: 'conjunction', moons: [1, 2] }),
      mk(3, { type: 'comet' }),
    ],
    eventsConfirmed: true,
    isPublic,
  });
  assert.equal(s.events[0].sky, null, 'an eclipse of only the hidden moon is dropped, not moved to a seen one');
  assert.deepEqual(s.events[1].sky.moons, [1]);
  assert.deepEqual(s.events[2].sky, { type: 'comet', moons: [] });
  assert.ok(!JSON.stringify(s).includes('"moons":[2') && !JSON.stringify(s.events).includes(',2]'), 'the hidden id is nowhere in the events');
});

test('an event keeps the sky event fields the sky reads, by name, and its end date', () => {
  const sky = VM.skyNight(JSON.stringify({
    type: 'comet', direction: { compass: 'SW', altitude: 'mid', secret: 1 }, color: '#aabbcc', colors: ['#112233', 'red', '#445566', '#778899'],
    tail_degrees: 30, intensity: '0.8', moonlit: true, subtype: 'total', shape: 'nope', size: 'large', note: 'GM only',
  }));
  assert.deepEqual(sky, {
    type: 'comet', moons: [], direction: { compass: 'SW', altitude: 'mid' }, color: '#aabbcc', colors: ['#112233', '#445566'],
    intensity: 0.8, tail_degrees: 30, moonlit: true, subtype: 'total', size: 'large',
  });
  assert.deepEqual(VM.skyNight({ type: 'eclipse-solar', moons: [7], color: 'red; x' }), { type: 'eclipse-solar', moons: [7] });
  const e = VM.snapshotEvent({ id: 2, name: 'Comet', year: 1, month: 3, day: 8, end_year: 1, end_month: 3, end_day: 20, is_recurring: false, payload: '{"type":"meteor-shower"}' });
  assert.deepEqual([e.end_year, e.end_month, e.end_day, e.is_recurring], [1, 3, 20, false]);
  assert.deepEqual(e.sky, { type: 'meteor-shower', moons: [] });
});

test('the players\' weather carries what the sky reads, and no more', () => {
  const s = VM.buildPlayerSnapshot({
    calendar: cal,
    dateInfo: {
      year: 1, month: 1, day: 1, audience: 'players',
      current_weather: { preset_id: 'blizzard', preset_label: 'Blizzard', icon: 'snow', precipitation: { type: 'snow', intensity: 0.9, secret: 1 }, wind: { speed_kph: 80 } },
    },
    isPublic,
  });
  assert.equal(s.weather.preset_id, 'blizzard');
  assert.deepEqual(s.weather.precipitation, { type: 'snow', intensity: 0.9 });
  assert.equal('wind' in s.weather, false);
});
