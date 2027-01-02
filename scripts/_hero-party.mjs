/**
 * Everyone together while heroes are being made, as pure rules. Each player's
 * own builder window says what its hero is so far; Foundry passes it round on
 * the module's channel and nothing is stored.
 *
 * Who a seat belongs to is the user id Foundry's server gives the listener,
 * never something the message says, and everything in it is another person's
 * text: cut short here and only ever shown as text. A pick not everyone may
 * see arrives from Chronicle without its name and says "Homebrew class".
 * `tools/test-hero-party.mjs`.
 */
import { safePicture } from './_build-pieces.mjs';

export const PARTY_MSG = Object.freeze({ HELLO: 'heroparty:hello', SEAT: 'heroparty:seat', GONE: 'heroparty:gone' });

const ANCESTRY = ['ancestry', 'species', 'race'];
const CLASS = ['class'];
const KIT = ['kit', 'kits'];

const line = (v, max = 60) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const lines = (v, n) => (Array.isArray(v) ? v.map((x) => line(x)).filter(Boolean).slice(0, n) : []);

/**
 * My own seat from what my builder's window said.
 * @param {object} d - the frame's chronicle:hero-draft
 * @param {(label: string) => string} homebrew - the words for a pick not everyone may see
 */
export function seatFromDraft(d, homebrew) {
  const picks = Array.isArray(d?.picks) ? d.picks.filter((p) => p && typeof p === 'object') : [];
  const of = (keys) => picks.filter((p) => keys.includes(p.key)).map((p) => (p.hidden ? homebrew(line(p.label, 30).toLowerCase()) : p.name));
  return cleanSeat({
    name: d?.name, ancestry: of(ANCESTRY)[0], cls: of(CLASS)[0], kit: of(KIT),
    skills: d?.knows?.skill, left: d?.left, picture: d?.picture, made: false,
  });
}

/** A seat with nothing in it but short text, a count and a small picture. */
export function cleanSeat(s) {
  return {
    name: line(s?.name), ancestry: line(s?.ancestry), cls: line(s?.cls),
    kit: lines(s?.kit, 4), skills: lines(s?.skills, 30),
    left: Number.isInteger(s?.left) && s.left > 0 ? Math.min(s.left, 99) : 0,
    picture: safePicture(s?.picture, 16000), made: s?.made === true,
  };
}

/** Who sits at the table while heroes are made, by user id. */
export class PartySeats {
  constructor() {
    /** @type {Map<string, object>} */
    this.seats = new Map();
  }

  /**
   * A message from the channel.
   * @param {object} data
   * @param {{id: string}|null} sender - the user Foundry's server says sent it
   * @returns {boolean} whether the strip changed
   */
  heard(data, sender) {
    if (!sender?.id) return false;
    if (data?.type === PARTY_MSG.SEAT) { this.seats.set(sender.id, cleanSeat(data.seat)); return true; }
    if (data?.type === PARTY_MSG.GONE) return this.leave(sender.id);
    return false;
  }

  leave(userId) {
    return this.seats.delete(userId);
  }

  /**
   * The seats to show, mine first: none when nobody is still making a hero,
   * and none for a person who is the only one.
   * @param {string} me - my user id
   */
  shown(me) {
    const all = [...this.seats].map(([userId, seat]) => ({ userId, me: userId === me, ...seat }));
    if (!all.some((s) => !s.made) || !all.some((s) => !s.me)) return [];
    return all.sort((a, b) => Number(b.me) - Number(a.me));
  }
}

/** Who else has each of a seat's skills, so two heroes don't pick the same. */
export function sharedSkills(seat, seats) {
  return seat.skills.map((skill) => ({
    skill, also: seats.filter((s) => s.userId !== seat.userId && s.skills.some((x) => x.toLowerCase() === skill.toLowerCase())),
  }));
}
