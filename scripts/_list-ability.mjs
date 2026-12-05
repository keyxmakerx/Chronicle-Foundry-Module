/**
 * A hero ability Chronicle lists (a Draw Steel hero's `abilities_json`) as
 * the `system` of a Draw Steel 1.1 ability item. PURE: no Foundry globals.
 * `tools/test-ability-list-items.mjs`.
 *
 * Chronicle's object is what Foundry pushed earlier or what an AI tool wrote.
 * Only parts whose shape is certain are written: plain strings and numbers,
 * the keys of the system's own lists, and the rules-text blocks in the shape
 * `_creature-abilities.mjs` already writes. `tiers` (Foundry's own nested
 * effect list) is never copied into the power roll's effects, since its
 * shape is not Chronicle's to invent. A tier Chronicle wrote in words (a
 * block marked `tier` 1 to 3 with its `text`, as a level-up ability has) is
 * read into rollable tier effects the way a creature's tiers are; an ability
 * with neither has no tier effects. A spend block's text joins the text
 * below the roll.
 * Text still holding GM-only content is left out.
 */
import { hasClearSecrets } from './_gm-secrets.mjs';
import { powerEffects } from './_creature-abilities.mjs';
import { heroTierText } from './_entry-abilities.mjs';

const ACTION_TYPES = ['main', 'maneuver', 'freeManeuver', 'move', 'triggered', 'freeTriggered', 'none'];
const CATEGORIES = ['signature', 'heroic', 'freeStrike'];
const CHARACTERISTICS = ['might', 'agility', 'reason', 'intuition', 'presence'];
// The distance and target types `_creature-abilities.mjs` writes.
const DISTANCE_TYPES = ['melee', 'ranged', 'meleeRanged', 'burst', 'aura', 'cube', 'line', 'wall', 'self', 'special'];
const TARGET_TYPES = ['self', 'creature', 'enemy', 'ally', 'object', 'creatureObject', 'enemyObject', 'selfAlly', 'selfOrAlly', 'special'];
const FORMULA = /^[\w@. +\-*/()]{1,40}$/;
const DICE = /\d*d\d/i;
const KEY = /^[A-Za-z][A-Za-z0-9]{0,39}$/;

const norm = (s) => String(s ?? '').trim().toLowerCase();

/** The entry of `allowed` that `value` names, ignoring case; null when none. */
function pick(value, allowed) {
  const v = norm(value);
  return allowed.find((a) => norm(a) === v) ?? null;
}

/** A list of words as the unique keys of `allowed` (when the system's list is known) or plain key-shaped words. */
function keyList(raw, allowed) {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
  const out = [];
  for (const w of list) {
    if (typeof w !== 'string') continue;
    const word = w.trim();
    const key = Array.isArray(allowed) ? pick(word, allowed) : KEY.test(word) ? word : null;
    if (key && !out.includes(key)) out.push(key);
  }
  return out;
}

/** A positive whole number from a number or numeric text; null otherwise. */
function positiveInt(v) {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 1 ? n : null;
}

function setPath(obj, path, value) {
  const keys = path.split('.');
  let cur = obj;
  for (const k of keys.slice(0, -1)) {
    if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
    cur = cur[k];
  }
  cur[keys.at(-1)] = value;
}

/** Rules text blocks as `{description, before, type, resource}` from `effects`, or the older `effectBefore`/`effectAfter`. */
function textBlocks(listed) {
  const blocks = [];
  if (Array.isArray(listed.effects)) {
    for (const e of listed.effects) {
      if (e && typeof e === 'object' && typeof e.description === 'string') blocks.push(e);
    }
  }
  if (!blocks.length) {
    for (const [key, before] of [['effectBefore', true], ['effectAfter', false]]) {
      if (typeof listed[key] === 'string' && listed[key].trim()) blocks.push({ description: listed[key], before, type: 'base' });
    }
  }
  return blocks;
}

const escapeText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * @param {object} listed - one object of Chronicle's `abilities_json`
 * @param {object} p
 * @param {{keywords?: string[]|null, types?: string[]|null}} [p.known] - the system's own keys, when they could be read
 * @param {(text: string) => string|null} p.html - text as cleaned HTML, null while it holds GM-only content
 * @returns {object} the item's `system`, possibly empty
 */
export function listAbilitySystem(listed, { known = {}, html }) {
  const out = {};
  if (!listed || typeof listed !== 'object') return out;

  const type = pick(listed.type, Array.isArray(known.types) ? ACTION_TYPES.filter((t) => known.types.includes(t)) : ACTION_TYPES);
  if (type) out.type = type;
  const category = pick(listed.category, Array.isArray(known.categories) ? CATEGORIES.filter((c) => known.categories.includes(c)) : CATEGORIES);
  if (category) out.category = category;
  const cost = positiveInt(listed.cost);
  if (cost !== null) out.resource = cost;
  const keywords = keyList(listed.keywords, known.keywords);
  if (keywords.length) out.keywords = keywords;

  const chars = keyList(listed.powerRollChars, CHARACTERISTICS);
  if (chars.length) setPath(out, 'power.roll', { formula: '@chr', characteristics: chars, reactive: false });

  for (const [src, path] of [['trigger', 'trigger'], ['story', 'story']]) {
    const v = listed[src];
    if (typeof v === 'string' && v.trim() && !hasClearSecrets(v)) out[path] = v.trim();
  }
  const display = pick(listed.damageDisplay, ['melee', 'ranged']);
  if (display) out.damageDisplay = display;

  const dType = pick(listed.distanceType, DISTANCE_TYPES);
  if (dType) {
    out.distance = { type: dType };
    for (const [src, key] of [['distance', 'primary'], ['distanceSecondary', 'secondary']]) {
      const v = typeof listed[src] === 'number' ? String(listed[src]) : listed[src];
      // The system's distance is a deterministic formula, so no dice.
      if (typeof v === 'string' && FORMULA.test(v.trim()) && !DICE.test(v)) out.distance[key] = v.trim();
    }
  }
  const tType = pick(listed.targetType, TARGET_TYPES);
  if (tType) {
    out.target = { type: tType };
    const n = positiveInt(listed.target);
    if (n !== null) out.target.value = n;
    if (typeof listed.targetCustom === 'string' && listed.targetCustom.trim() && !hasClearSecrets(listed.targetCustom)) {
      out.target.custom = listed.targetCustom.trim().slice(0, 300);
    }
  }

  // Plain text blocks go where the system keeps them (the shape creature
  // abilities write). A spend block or any other kind has a shape of its own,
  // so its words join the text below the roll, led by its spend; an ability
  // has no description field to hold them.
  const above = [];
  const below = [];
  const aside = [];
  const tierWords = ['', '', ''];
  for (const b of textBlocks(listed)) {
    // A tier in Chronicle's own words is the roll's, not text under it. With
    // no roll to hang it on, it stays text.
    if (out.power?.roll && Number.isInteger(b.tier) && b.tier >= 1 && b.tier <= 3 && typeof b.text === 'string') {
      if (b.text.trim() && !hasClearSecrets(b.text)) tierWords[b.tier - 1] = heroTierText(b.text.trim().slice(0, 600));
      continue;
    }
    const text = html(b.description);
    if (text === null) continue;
    if (!text) continue;
    const plain = b.type == null || b.type === 'base';
    if (plain) (b.before === true ? above : below).push(text);
    else {
      const n = positiveInt(b.resource?.value);
      aside.push(b.type === 'spend' && n !== null ? `<p><strong>${escapeText(`Spend ${n}`)}:</strong></p>${text}` : text);
    }
  }
  if (tierWords.some(Boolean)) out.power.effects = powerEffects(tierWords, known);
  const special = {};
  below.push(...aside);
  if (above.length) special.before0000000000 = { _id: 'before0000000000', type: 'base', before: true, name: '', img: null, sort: 0, description: above.join('') };
  if (below.length) special.after00000000000 = { _id: 'after00000000000', type: 'base', before: false, name: '', img: null, sort: 1, description: below.join('') };
  if (Object.keys(special).length) out.effects = special;
  return out;
}

/** Whether a listed ability carries any rules text: a text block, or tier effects. */
function hasRulesText(listed) {
  if (!listed || typeof listed !== 'object') return false;
  if (textBlocks(listed).some((b) => b.description.trim())) return true;
  const tiers = listed.tiers;
  return Array.isArray(tiers) ? tiers.length > 0 : !!(tiers && typeof tiers === 'object' && Object.keys(tiers).length);
}

function parseList(raw) {
  let list = raw;
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw); } catch { return null; }
  }
  return Array.isArray(list) ? list.filter((x) => x && typeof x === 'object' && typeof x.name === 'string') : null;
}

/**
 * Whether Chronicle's copy of a hero's abilities lacks rules text that the
 * Foundry hero holds, so sending Foundry's list fills it in. A copy pushed
 * before the module sent `effects` keeps only the roll's frame, and nothing
 * pushes it again until an ability changes. Never true while Chronicle names
 * an ability the hero lacks: sending the list would drop it there.
 * @param {string|Array<object>} chronicleRaw - Chronicle's `abilities_json`
 * @param {string|Array<object>} foundryRaw - the same field read off the actor
 * @returns {boolean}
 */
export function abilityTextMissing(chronicleRaw, foundryRaw) {
  const held = parseList(chronicleRaw);
  const here = parseList(foundryRaw);
  if (!held?.length || !here?.length) return false;
  const byName = new Map(here.map((a) => [norm(a.name), a]));
  if (held.some((a) => !byName.has(norm(a.name)))) return false;
  return held.some((a) => !hasRulesText(a) && hasRulesText(byName.get(norm(a.name))));
}

/**
 * The hero's ability list cut down to the abilities Chronicle's copy already
 * names, in the hero's form (a JSON string stays one). Filling in rules text
 * is the GM's sync writing a hero's list, so it never adds an ability.
 * @param {string|Array<object>} chronicleRaw - Chronicle's `abilities_json`
 * @param {string|Array<object>} foundryRaw - the same field read off the actor
 * @returns {string|Array<object>|null} null when either list is unreadable
 */
export function onlyNamedAbilities(chronicleRaw, foundryRaw) {
  const held = parseList(chronicleRaw);
  const here = parseList(foundryRaw);
  if (!held || !here) return null;
  const names = new Set(held.map((a) => norm(a.name)));
  const kept = here.filter((a) => names.has(norm(a.name)));
  return typeof foundryRaw === 'string' ? JSON.stringify(kept) : kept;
}
