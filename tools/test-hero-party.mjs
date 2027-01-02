#!/usr/bin/env node
/** The strip of heroes being made: whose seat is whose, what it may hold, and when it shows. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { PARTY_MSG, PartySeats, cleanSeat, seatFromDraft, sharedSkills } from '../scripts/_hero-party.mjs';

const homebrew = (label) => `Homebrew ${label}`;
const ana = { id: 'u1' };
const bo = { id: 'u2' };
const seat = (over = {}) => ({ type: PARTY_MSG.SEAT, seat: { name: 'Corro', left: 3, ...over } });

test('my seat says what was picked, and only "Homebrew class" for what isn\'t everyone\'s to see', () => {
  const s = seatFromDraft({
    name: ' Corro ', left: 4, knows: { skill: ['Hide', 'Sneak'] },
    picks: [{ key: 'ancestry', label: 'Ancestry', name: 'Polder' }, { key: 'class', label: 'Class', name: 'Secret One', hidden: true }, { key: 'kit', label: 'Kit', name: 'Panther' }, { key: 'career', name: 'Spy' }],
  }, homebrew);
  assert.deepEqual(s, { name: 'Corro', ancestry: 'Polder', cls: 'Homebrew class', kit: ['Panther'], skills: ['Hide', 'Sneak'], left: 4, picture: '', made: false });
  assert.deepEqual(seatFromDraft(null, homebrew), cleanSeat({}));
});

test('a seat is short text, a count and a small picture, whatever was sent', () => {
  const s = cleanSeat({ name: 'x'.repeat(500), cls: { a: 1 }, kit: 'Panther', skills: Array(99).fill('Hide'), left: -2, made: 'yes', picture: 'https://evil.example/a.png', notes: 'no' });
  assert.equal(s.name.length, 60);
  assert.deepEqual([s.cls, s.kit, s.skills.length, s.left, s.made, s.picture, 'notes' in s], ['', [], 30, 0, false, '', false]);
});

test('a seat belongs to whoever Foundry says sent it, never to who the message names', () => {
  const t = new PartySeats();
  assert.equal(t.heard({ ...seat(), userId: 'u2', senderId: 'u2' }, ana), true);
  assert.deepEqual([...t.seats.keys()], ['u1']);
  assert.equal(t.heard(seat(), null), false);
  t.heard({ type: PARTY_MSG.GONE, userId: 'u1' }, bo);
  assert.equal(t.seats.size, 1, 'nobody can send another player away');
});

test('no strip for someone alone, mine first, and it goes when the last hero is made', () => {
  const t = new PartySeats();
  t.heard(seat(), ana);
  assert.deepEqual(t.shown('u1'), []);
  assert.equal(t.shown('gm').length, 1, 'the GM sees who is building');
  t.heard(seat({ name: 'Bram' }), bo);
  assert.deepEqual(t.shown('u2').map((s) => s.name), ['Bram', 'Corro']);
  t.heard(seat({ made: true, left: 0 }), ana);
  assert.equal(t.shown('u2').length, 2, 'Ready until the others are done');
  t.heard(seat({ name: 'Bram', made: true }), bo);
  assert.deepEqual(t.shown('u2'), []);
});

test('a skill another hero has is named', () => {
  const t = new PartySeats();
  t.heard(seat({ skills: ['Hide', 'Jump'] }), ana);
  t.heard(seat({ skills: ['hide'] }), bo);
  const all = t.shown('u1');
  assert.deepEqual(sharedSkills(all[0], all).map((x) => [x.skill, x.also.map((o) => o.userId)]), [['Hide', ['u2']], ['Jump', []]]);
});
