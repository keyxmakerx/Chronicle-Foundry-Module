/**
 * Pure rules for a piece (an ability or a trait) carried out of Chronicle's
 * monster maker onto a monster's token. The maker's window only says where a
 * piece is written and the few figures that fit this monster; the words are
 * read from Chronicle again here, so nothing the window says can put text or
 * a made-up ability into the world. `tools/test-build-pieces.mjs`.
 */
import { abilityItem, traitItem } from './_creature-abilities.mjs';

/** Item flag on a piece given to one token: `{fight: combat id or ''}`. Never creature sync's own key. */
export const PIECE_FLAG = 'givenPiece';

const FIELDS = ['traits', 'abilities_json', 'villain_actions_json'];
const KINDS = ['signature', 'action', 'maneuver', 'triggered', 'free triggered', 'trait', 'villain-action'];
const TIERS = ['tier1', 'tier2', 'tier3'];
const PHASES = ['lift', 'plus', 'move', 'drop', 'cancel'];
/** More than any published ability deals, low enough that a wrong one is plain. */
export const MAX_DAMAGE = 200;
const MAX_BONUS = 20;

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const whole = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

/** Chronicle's fingerprint of a part; must stay alike with `printOf` in Draw Steel's monster-maker.js. */
export function printOf(raw) {
  const flat = (v) => {
    if (Array.isArray(v)) return `[${v.map(flat).join()}]`;
    if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${flat(v[k])}`).join()}}`;
    return v === undefined ? 'null' : JSON.stringify(v);
  };
  const s = flat(raw);
  let a = 0x811c9dc5;
  let b = 0x1000193;
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 0x01000193) >>> 0;
    b = Math.imul(b + s.charCodeAt(i), 0x85ebca6b) >>> 0;
    b = (b ^ (b >>> 13)) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/** A picture the window drew itself, or ''. Only small webp data, never an address. */
export function safePicture(v, max = 24000) {
  return typeof v === 'string' && v.length <= max && /^data:image\/webp;base64,[A-Za-z0-9+/=]+$/.test(v) ? v : '';
}

/** Where a piece is written, checked, or null. */
export function pieceSource(from) {
  if (!from || typeof from !== 'object') return null;
  const field = FIELDS.includes(from.field) ? from.field : '';
  const name = text(from.name, 200);
  const at = field && name && whole(from.nth, 1, 99) ? { field, name, nth: from.nth } : null;
  if (typeof from.page === 'string') {
    if (!/^[0-9a-f-]{36}$/i.test(from.page) || !at || !/^[0-9a-f]{16}$/.test(from.print ?? '')) return null;
    return { page: from.page, ...at, print: from.print };
  }
  const book = text(from.book, 200);
  if (!book) return null;
  if (from.field === undefined) return { book };
  return at ? { book, ...at } : null;
}

/**
 * One message about a carried piece, checked, or null to ignore it.
 * @param {object} d - the frame's message
 */
export function pieceMessage(d) {
  if (!d || !PHASES.includes(d.phase) || !whole(d.id, 1, 1e9)) return null;
  const at = { phase: d.phase, id: d.id, x: Number(d.x), y: Number(d.y) };
  if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) return null;
  if (d.phase !== 'lift' && d.phase !== 'plus') return at;
  const from = pieceSource(d.from);
  const name = text(d.name, 200);
  return from && name ? { ...at, from, name, picture: safePicture(d.picture) } : null;
}

/** The figures a piece has on one creature, or null when they are not plain whole numbers within limits. */
export function pieceFigures(f) {
  if (!f || !KINDS.includes(f.kind)) return null;
  if (f.bonus !== null && !whole(f.bonus, -MAX_BONUS, MAX_BONUS)) return null;
  if (!Array.isArray(f.damage) || f.damage.length !== 3) return null;
  if (!f.damage.every((n) => n === null || whole(n, 0, MAX_DAMAGE))) return null;
  return { kind: f.kind, bonus: f.bonus, damage: [...f.damage] };
}

function readList(raw) {
  try {
    const list = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw;
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function nthOf(fields, { field, name, nth }) {
  let n = 0;
  for (const part of readList(fields?.[field])) {
    if (part && typeof part === 'object' && String(part.name ?? '').trim() === name && ++n === nth) return part;
  }
  return null;
}

/** Which of Chronicle's system files hold a book piece. */
export function bookFile(source) {
  return source.field ? 'monsters.json' : 'creature-abilities.json';
}

/** The book's own words for a piece, as a creature page writes one, or null. */
export function bookPart(list, source) {
  const entry = (Array.isArray(list) ? list : []).find((e) => e?.slug === source.book);
  if (!entry) return null;
  const p = entry.properties ?? {};
  if (source.field) return nthOf(p, source);
  return { ...p, name: entry.name, description: entry.description };
}

/**
 * The piece as its page has it now. Anything but exactly the one that was
 * lifted is refused, never a neighbour.
 * @param {object} page - Chronicle's page
 * @param {object} source - pieceSource
 * @param {Set<string>} hidden - the page's fields players never see
 * @returns {{part: object}|{error: 'Changed'|'Hidden'}}
 */
export function pagePart(page, source, hidden = new Set()) {
  if (hidden.has(source.field)) return { error: 'Hidden' };
  const part = nthOf(page?.fields_data, source);
  return part && printOf(part) === source.print ? { part } : { error: 'Changed' };
}

const LEADING = /^(\s*)(\d+)/;

/**
 * The item one token gets, or null when the figures don't fit the words: a
 * book piece takes each tier's number, exactly where it has one; a piece
 * somebody wrote keeps the damage they wrote.
 */
export function pieceItem(part, source, figures, { known = {}, flagScope, fight = '' }) {
  const name = text(part?.name, 200);
  if (!name) return null;
  const trait = source.field === 'traits' || part.type === 'trait';
  if (trait !== (figures.kind === 'trait')) return null;
  let item;
  if (trait) {
    item = traitItem({ name, description: part.description && source.field === 'traits' ? part.description : part.effect || part.description || '' }, { key: '', hash: '', flagScope });
  } else {
    const ability = { ...part, name, type: figures.kind };
    if (!source.page) {
      for (const [i, tier] of TIERS.entries()) {
        const has = LEADING.test(String(part[tier] ?? ''));
        if (has !== (figures.damage[i] !== null)) return null;
        if (has) ability[tier] = String(part[tier]).replace(LEADING, (_, space) => `${space}${figures.damage[i]}`);
      }
    }
    const rolled = TIERS.some((t) => String(part[t] ?? '').trim());
    if (rolled && figures.bonus !== null) ability.power_roll = `2d10 ${figures.bonus < 0 ? '-' : '+'} ${Math.abs(figures.bonus)}`;
    else if (!source.page) ability.power_roll = '';
    // The library describes an ability for whoever picks it; only its effect is the ability's own.
    if (!source.page && !source.field) ability.description = '';
    item = abilityItem(ability, { villain: figures.kind === 'villain-action', known, key: '', hash: '', flagScope });
  }
  item.flags = { [flagScope]: { [PIECE_FLAG]: { fight } } };
  return item;
}

/** Whether a monster already has something by this name. */
export function hasPiece(items, name) {
  const want = String(name ?? '').trim().toLowerCase();
  return [...items].some((i) => String(i?.name ?? '').trim().toLowerCase() === want);
}

/**
 * Who a dropped piece may go to.
 * @param {object} p
 * @param {boolean} p.linked - the token shares its monster's sheet
 * @param {boolean} p.practice - it stands in a practice fight
 * @param {number} p.kin - tokens of this monster on the scene, this one included
 */
export function pieceChoices({ linked, practice, kin }) {
  const out = [];
  if (!linked) out.push('one');
  if (!practice && (kin > 1 || linked)) out.push('all');
  return out;
}

/**
 * The given pieces that come off: those whose fight is over.
 * @param {Array<{id: string, flags?: object}>} items - a token's own items, as stored
 * @param {(fight: string) => boolean} over
 */
export function piecesToTakeOff(items, over, flagScope) {
  return [...(items ?? [])]
    .filter((i) => { const fight = i?.flags?.[flagScope]?.[PIECE_FLAG]?.fight; return typeof fight === 'string' && !!fight && over(fight); })
    .map((i) => i._id ?? i.id);
}
