/**
 * Chronicle creature abilities as Draw Steel ability items.
 *
 * Chronicle keeps a creature's abilities and villain actions as JSON text on
 * the page (`abilities_json`, `villain_actions_json`), with each tier result
 * written out ("6 damage; M < 2 {@condition slowed} (save ends)"). The Draw
 * Steel system only rolls an ability whose tiers are structured effects, so
 * this turns the text into its damage, applied (condition with potency),
 * forced-movement and other effects. A clause it can't read stays as that
 * tier's text, so nothing in the stat block is lost; it just has no Apply
 * button. Chronicle's bonus is used as written ("2d10 + 2" rolls +2).
 *
 * Only items carrying the ability flag are ours; an ability the GM put on the
 * actor (by hand or from the system's compendium) is never touched, and a
 * Chronicle ability of the same name is not added beside it.
 * `tools/test-creature-abilities.mjs`.
 */

import { escapeHtml } from './_escape-html.mjs';

/** Bump when the conversion changes, so existing actors are rebuilt once. */
export const CONVERTER_VERSION = 2;

/**
 * Bump when only a creature's conversion changes, so creature actors are
 * rebuilt once and the hero abilities sharing `fingerprint` are left alone.
 */
export const CREATURE_CONVERSION = 3;

/** Item flag naming the Chronicle ability an item was made from. */
export const ABILITY_FLAG = 'creatureAbility';

// Lists that become items: abilities, villain actions and traits (as features).
const SOURCE_FIELDS = ['abilities_json', 'villain_actions_json', 'traits'];
// Everything on the page that the creature sync reads, so an edit to any of
// them re-runs it; the last three become the actor's damage and movement
// values (`_creature-resist.mjs`).
const WATCHED_FIELDS = [...SOURCE_FIELDS, 'immunities', 'weaknesses', 'movement'];

const CHARACTERISTICS = { M: 'might', A: 'agility', R: 'reason', I: 'intuition', P: 'presence' };
const DAMAGE_TYPES = ['acid', 'cold', 'corruption', 'fire', 'holy', 'lightning', 'poison', 'psychic', 'sonic'];
const CONDITIONS = ['bleeding', 'dazed', 'frightened', 'grabbed', 'prone', 'restrained', 'slowed', 'taunted', 'weakened'];
const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const TIERS = ['tier1', 'tier2', 'tier3'];
const POTENCY_DEFAULTS = ['@potency.weak', '@potency.average', '@potency.strong'];
// Heroes' abilities name their potency by strength ("I < STRONG"); the system
// works the number out from the hero's own potency.
const POTENCY_WORDS = { weak: '@potency.weak', average: '@potency.average', strong: '@potency.strong' };
const ROLL_KEYS = { M: '@M', A: '@A', R: '@R', I: '@I', P: '@P' };

// Chronicle's ability type → the system's action type and category.
const TYPES = {
  signature: ['main', 'signature'],
  action: ['main', ''],
  maneuver: ['maneuver', ''],
  triggered: ['triggered', ''],
  'free triggered': ['freeTriggered', ''],
  villain: ['villain', 'villain'],
  'villain-action': ['villain', 'villain'],
};

/** `{@condition slowed}` → "slowed", `{@duration save-ends|save ends}` → "save ends". */
export function plainText(text) {
  return String(text ?? '')
    .replace(/\{@\w+ ([^}|]*)(?:\|([^}]*))?\}/g, (_, term, shown) => (shown || term))
    .replace(/\s+/g, ' ')
    .trim();
}

function count(word) {
  if (!word) return 1;
  return NUMBERS[word.toLowerCase()] ?? (Number(word) || 1);
}

/** "3 cube within 1" → the system's distance fields; anything unread is "special". */
export function parseDistance(text) {
  const s = plainText(text).toLowerCase().replace(/;.*$/, '').trim();
  const d = (type, primary = 1, secondary = 1, tertiary = 1, n = 1) => ({
    type, count: String(n), primary: String(primary), secondary: String(secondary), tertiary: String(tertiary),
  });
  let m;
  if ((m = s.match(/^melee (\d+) or ranged (\d+)$/))) return d('meleeRanged', m[1], m[2]);
  if ((m = s.match(/^melee (\d+)$/))) return d('melee', m[1]);
  if ((m = s.match(/^ranged (\d+)$/))) return d('ranged', m[1]);
  if ((m = s.match(/^(\d+) burst$/))) return d('burst', m[1]);
  if ((m = s.match(/^(?:(\d+) aura|aura (\d+))$/))) return d('aura', m[1] ?? m[2]);
  if ((m = s.match(/^(?:(\w+) )?(\d+) cubes? within (\d+)$/))) return d('cube', m[2], m[3], 1, count(m[1]));
  if ((m = s.match(/^(?:(\w+) )?(\d+) x (\d+) lines? within (\d+)$/))) return d('line', m[2], m[3], m[4], count(m[1]));
  if ((m = s.match(/^(\d+) wall within (\d+)$/))) return d('wall', m[1], m[2]);
  if (s === 'self') return d('self');
  return d('special');
}

/** "Two creatures or objects" → the system's target fields; anything unread keeps its words. */
export function parseTarget(text) {
  const raw = plainText(text);
  const s = raw.toLowerCase().replace(/\.$/, '');
  const perMinion = / per minion$/.test(s);
  const t = s.replace(/ per minion$/, '');
  const out = (type, value = null, custom = '') => ({ type, value, custom: perMinion ? raw : custom });
  if (t === 'self') return out('self');
  let m;
  if ((m = t.match(/^(one|two|three|four|five|six|\d+) (creatures?|enemy|enemies|ally|allies|objects?)( or objects?)?$/))) {
    const n = m[2];
    const base = n.startsWith('creature') ? 'creature' : n.startsWith('enem') ? 'enemy' : n.startsWith('all') ? 'ally' : 'object';
    const type = m[3] ? (base === 'creature' ? 'creatureObject' : base === 'enemy' ? 'enemyObject' : 'special') : base;
    return out(type, count(m[1]), type === 'special' ? raw : '');
  }
  if ((m = t.match(/^(?:each|all) (creature|enemy|enemies|creatures)(?: and| or) objects? in (?:the )?area$/))) {
    return out(m[1].startsWith('creature') ? 'creatureObject' : 'enemyObject');
  }
  if ((m = t.match(/^(?:each|all) (creatures?|enemy|enemies|ally|allies) in (?:the )?area$/))) {
    return out(m[1].startsWith('creature') ? 'creature' : m[1].startsWith('enem') ? 'enemy' : 'ally');
  }
  if (t === 'self and each ally in the area' || t === 'self and each ally') return out('selfAlly');
  if (t === 'self or one ally') return out('selfOrAlly', 1);
  if (t === 'self or one creature') return out('selfOrCreature', 1);
  // A trigger's target, or a count the fields can't hold, keeps its own words
  // as the label while the type still lets the system pick a legal target.
  if ((m = t.match(/^(?:the )?triggering (creature|enemy|ally)( or object)?$/))) {
    const base = m[1] === 'creature' ? (m[2] ? 'creatureObject' : 'creature') : m[1] === 'enemy' ? 'enemy' : 'ally';
    return { type: base, value: 1, custom: raw };
  }
  if ((m = t.match(/^self and (one|two|three|four|five|six|\d+) all(?:y|ies)$/))) return { type: 'selfAlly', value: count(m[1]), custom: raw };
  if ((m = t.match(/^each (enemy|ally|creature)$/))) return out(m[1]);
  return out('special', null, raw);
}

/**
 * One tier's text as clauses: damage, a condition (with its potency), forced
 * movement, or other text the system can only show.
 */
export function parseTier(text, known = {}) {
  const damageTypes = known.damageTypes ?? DAMAGE_TYPES;
  const conditions = known.conditions ?? CONDITIONS;
  const clauses = [];
  // "push 2, prone" and "4 damage, 3 psychic damage" are two results; a comma
  // inside other wording ("4 cold, fire, or sonic damage") is left alone.
  const parts = String(text ?? '').split(';').flatMap((part) => {
    const pieces = part.split(',');
    const simple = /^\s*(?:vertical )?(?:\{@movement )?(?:push|pull|slide)\}? \d+\s*$|^\s*(?:\{@condition )?\w+\}?\s*$|^\s*(?:[MARIP] ?< ?-?\d+ )?\d+(?: \+ @chr)? (?:\w+ )?damage\s*$|^\s*(?:\{@condition )?\w+\}?(?: \((?:\{@duration )?[\w |-]+\}?\))?\s*$/i;
    return pieces.length > 1 && pieces.every((p) => simple.test(p)) ? pieces : [part];
  });
  for (const part of parts) {
    const clause = plainText(part).replace(/\bsave-ends\b/gi, 'save ends').replace(/[.]$/, '');
    if (!clause) continue;
    let potency = null;
    let rest = clause;
    let m = clause.match(/^([MARIP]) ?< ?(-?\d+|weak|average|strong),? (.+)$/i);
    if (m) {
      const v = m[2].toLowerCase();
      potency = { characteristic: CHARACTERISTICS[m[1].toUpperCase()], value: POTENCY_WORDS[v] ?? v };
      rest = m[3];
    }
    // "3 + @chr fire damage" is a hero's: the system adds the characteristic
    // rolled. "4 corruption or fire damage" offers either type.
    if ((m = rest.match(/^(\d+(?: \+ @chr)?)(?: ((?:\w+, )*\w+,? or \w+|\w+))? damage$/i))) {
      const types = m[2] ? m[2].split(/,? or |, /).map((x) => x.toLowerCase()) : [];
      if (types.every((x) => damageTypes.includes(x))) {
        clauses.push({ kind: 'damage', value: m[1], types, ...(potency ? { potency } : {}) });
        continue;
      }
    }
    // "the target is slowed (save ends)" says the same as "slowed (save ends)".
    const said = rest.replace(/^(?:the target is|each target is|the target and the [\w ]+ are|they are|is) /i, '');
    // "dazed and slowed (save ends)" is two conditions sharing one ending.
    if ((m = said.match(/^(\w+)(?: and (\w+))?(?: \((save ends|eot|end of turn)\))?$/i))
      && [m[1], m[2]].filter(Boolean).every((c) => conditions.includes(c.toLowerCase()))) {
      const end = !m[3] ? '' : /save/i.test(m[3]) ? 'save' : 'turn';
      const tail = m[3] ? ` (${m[3]})` : '';
      for (const c of [m[1], m[2]].filter(Boolean)) {
        clauses.push({ kind: 'applied', condition: c.toLowerCase(), end, potency, display: `${potency ? '{{potency}} ' : ''}${c.toLowerCase()}${tail}` });
      }
      continue;
    }
    // "Slide 2 + R": the hero's characteristic joins the distance.
    if ((m = rest.match(/^(vertical )?(push|pull|slide) (\d+)(?: \+ ([MARIP]))?$/i))) {
      const distance = m[4] ? `${m[3]} + ${ROLL_KEYS[m[4].toUpperCase()]}` : m[3];
      clauses.push({ kind: 'forced', movement: m[2].toLowerCase(), distance, vertical: !!m[1], potency });
      continue;
    }
    clauses.push({ kind: 'other', text: clause });
  }
  return clauses;
}

function tierPotency(potency, n) {
  if (potency) return { value: potency.value, characteristic: potency.characteristic };
  return { value: POTENCY_DEFAULTS[n], characteristic: n === 0 ? 'none' : '' };
}

/** A 16-character id the system accepts, stable for the same effect. */
function effectId(prefix, name = '') {
  return `${prefix}${name}`.replace(/[^A-Za-z0-9]/g, '').slice(0, 16).padEnd(16, '0');
}

/**
 * The tiers' clauses as the system's power roll effects. A condition or
 * movement that a higher tier drops goes back to text: the system carries a
 * tier's wording up to the next tier, so it would read wrong there. It carries
 * nothing in a test the targets make, whose worst result is tier 1.
 */
export function powerEffects(tierTexts, known = {}, { reactive = false } = {}) {
  const tiers = tierTexts.map((t) => parseTier(t, known));
  const has = (pred) => tiers.map((cl) => cl.some(pred));
  const steady = (flags) => flags.every((f, i) => i === 0 || f || !flags[i - 1]);
  const keep = new Set();
  for (const cl of tiers.flat()) {
    if (cl.kind === 'damage') continue;
    if (cl.kind === 'applied') keep.add(`applied:${cl.condition}`);
    if (cl.kind === 'forced') keep.add(`forced:${cl.movement}`);
  }
  for (const k of [...keep]) {
    const [kind, name] = k.split(':');
    const flags = has((c) => c.kind === kind && (c.condition ?? c.movement) === name);
    const twice = tiers.some((cl) => cl.filter((c) => c.kind === kind && (c.condition ?? c.movement) === name).length > 1);
    if ((!reactive && !steady(flags)) || twice) keep.delete(k);
  }

  const effects = {};
  let sort = 0;
  const other = [[], [], []];
  // One damage effect per place in the tier: a second damage clause ("3
  // psychic damage" after "4 damage", or a potency-gated one) gets its own.
  const damage = tiers.map((cl) => cl.filter((c) => c.kind === 'damage'));
  const slots = Math.max(0, ...damage.map((d) => d.length));
  for (let k = 0; k < slots; k++) {
    const id = effectId(k ? `chrdamage${k + 1}` : 'chrdamage');
    const gated = damage.some((d) => d[k]?.potency);
    effects[id] = { _id: id, type: 'damage', name: '', img: null, sort: sort++, damage: {} };
    TIERS.forEach((t, n) => {
      const c = damage[n][k];
      // A tier without potency says "none" outright, or the system would
      // carry the previous tier's characteristic into it.
      const potency = gated ? (c?.potency ? { value: c.potency.value, characteristic: c.potency.characteristic } : { value: POTENCY_DEFAULTS[n], characteristic: 'none' }) : tierPotency(null, n);
      effects[id].damage[t] = { value: c ? c.value : '0', types: c ? c.types : [], ignoredImmunities: [], potency };
    });
  }
  for (const k of keep) {
    const [kind, name] = k.split(':');
    const id = effectId(kind === 'applied' ? 'chrapp' : 'chrfrc', name);
    const effect = { _id: id, type: kind, name: kind === 'applied' ? name.charAt(0).toUpperCase() + name.slice(1) : name, img: null, sort: sort++, [kind]: {} };
    TIERS.forEach((t, n) => {
      const c = tiers[n].find((x) => x.kind === kind && (x.condition ?? x.movement) === name);
      if (kind === 'applied') {
        effect.applied[t] = {
          display: c ? c.display : '',
          potency: tierPotency(c?.potency, n),
          effects: c ? { [name]: { condition: c.potency ? 'failure' : 'always', end: c.end, properties: [] } } : {},
        };
      } else {
        effect.forced[t] = {
          display: c ? (c.potency ? '{{potency}} {{forced}}' : '{{forced}}') : '',
          movement: [name], distance: c ? c.distance : '0', properties: c?.vertical ? ['vertical'] : [],
          potency: tierPotency(c?.potency, n),
        };
      }
    });
    effects[id] = effect;
  }
  tiers.forEach((cl, n) => {
    for (const c of cl) {
      if (c.kind === 'other') other[n].push(c.text);
      else if (c.kind === 'applied' && !keep.has(`applied:${c.condition}`)) other[n].push(c.display.replace('{{potency}}', potencyText(c.potency)));
      else if (c.kind === 'forced' && !keep.has(`forced:${c.movement}`)) other[n].push(`${potencyText(c.potency)}${c.vertical ? 'vertical ' : ''}${c.movement} ${c.distance.replace(/@/g, '')}`.trim());
    }
  });
  if (other.some((o) => o.length)) {
    const id = effectId('chrother');
    effects[id] = { _id: id, type: 'other', name: '', img: null, sort: sort++, other: {} };
    TIERS.forEach((t, n) => { effects[id].other[t] = { display: other[n].join('; '), potency: tierPotency(null, n) }; });
  }
  return effects;
}

function potencyText(potency) {
  if (!potency) return '';
  const letter = Object.keys(CHARACTERISTICS).find((k) => CHARACTERISTICS[k] === potency.characteristic);
  const word = Object.keys(POTENCY_WORDS).find((k) => POTENCY_WORDS[k] === potency.value);
  return `${letter} < ${word ? word.toUpperCase() : potency.value} `;
}

/**
 * The flat bonus of a power roll, read as Chronicle's stat block reads it:
 * "2d10 + 2", "+2" and "2" are all 2, with either minus sign. Text naming
 * characteristics ("Might vs. Agility") has no number, so there is no power
 * roll and the tiers stay as text.
 */
export function rollBonus(text) {
  const plain = plainText(text).replace(/\s+/g, '');
  if (!plain) return null;
  const rest = plain.replace(/2d10/i, '');
  if (!rest) return '0';
  const m = rest.match(/^([+\-\u2212]?)(\d+)$/);
  if (!m) return null;
  const n = Number(m[2]);
  return String(m[1] === '-' || m[1] === '\u2212' ? -n : n);
}

/**
 * The characteristics of a test the targets make ("Each target makes a Might
 * test"), or [] when the text asks for none.
 */
export function testCharacteristics(text) {
  const names = Object.values(CHARACTERISTICS);
  const found = [...plainText(text).matchAll(/\b(might|agility|reason|intuition|presence) test\b/gi)].map((m) => m[1].toLowerCase());
  return names.filter((n) => found.includes(n));
}

/** A short, stable fingerprint; not for security, only to notice a change. */
export function fingerprint(value) {
  const s = `${CONVERTER_VERSION}:${JSON.stringify(value ?? null)}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36);
}

/**
 * Chronicle's creature editor writes keywords as text ("Melee, Strike,
 * Weapon"); older pages and examples hold a list. Both are read, so one
 * ability's keyword format never drops the creature's other abilities.
 */
export function keywordList(raw) {
  const list = Array.isArray(raw) ? raw : (typeof raw === 'string' ? raw.split(',') : []);
  return list.map((k) => String(k ?? '').trim()).filter(Boolean);
}

/** One Chronicle ability as Draw Steel ability item data. */
export function abilityItem(ability, { villain = false, known = {}, key, hash, flagScope }) {
  const [type, category] = villain ? ['villain', 'villain'] : (TYPES[String(ability.type ?? '').toLowerCase()] ?? ['none', '']);
  const keywords = keywordList(ability.keywords)
    .map((k) => k.toLowerCase())
    .filter((k) => !known.keywords || known.keywords.includes(k));
  const tierTexts = TIERS.map((t) => ability[t] ?? '');
  const hasTiers = tierTexts.some((t) => plainText(t));
  const bonus = rollBonus(ability.power_roll);
  // Tiers with no power roll of the creature's own are a test its targets make:
  // the system then gives them the test buttons and rolls nothing for the creature.
  const tests = hasTiers && !plainText(ability.power_roll) ? testCharacteristics(ability.effect || ability.description) : [];
  const reactive = tests.length > 0;
  const special = {};
  const distanceText = plainText(ability.distance);
  const distance = parseDistance(distanceText);
  // Wording the fields can't hold is shown above the tiers instead.
  const before = [];
  if (distance.type === 'special' && distanceText && !/^special$/i.test(distanceText)) before.push(distanceText);
  if (bonus === null && plainText(ability.power_roll)) before.push(`Power roll: ${plainText(ability.power_roll)}`);
  if (before.length) {
    special.before0000000000 = {
      _id: 'before0000000000', type: 'base', before: true, name: '', img: null, sort: 0,
      description: before.map((b) => `<p>${escapeHtml(b)}</p>`).join(''),
    };
  }
  // Chronicle's stat block shows `description` where an ability has no `effect`.
  const effectText = plainText(ability.effect || ability.description);
  if (effectText) {
    special.after00000000000 = { _id: 'after00000000000', type: 'base', before: false, name: '', img: null, sort: 1, description: `<p>${escapeHtml(effectText)}</p>` };
  }
  // A monster's Malice cost lives in its name ("Noxious Bubble (2 Malice)");
  // as the ability's resource the system charges it when the ability is used.
  const costMatch = String(ability.name || '').match(/^(.*\S)\s*\((\d+) Malice\)$/i);
  const malice = costMatch ? Number(costMatch[2]) : null;
  return {
    name: costMatch ? costMatch[1] : String(ability.name || 'Ability'),
    type: 'ability',
    system: {
      type,
      category,
      keywords,
      trigger: plainText(ability.trigger),
      ...(malice > 0 ? { resource: malice } : {}),
      distance,
      target: parseTarget(ability.target),
      power: {
        roll: reactive ? { formula: '', characteristics: tests, reactive } : { formula: bonus ?? '0', characteristics: [], reactive },
        effects: hasTiers ? powerEffects(tierTexts, known, { reactive }) : {},
      },
      effects: special,
    },
    flags: { [flagScope]: { [ABILITY_FLAG]: key, [`${ABILITY_FLAG}Hash`]: hash } },
  };
}

/**
 * One Chronicle trait as a Draw Steel feature item. The description is text,
 * escaped, one paragraph per line, with `{@category term}` markers as words.
 */
export function traitItem(trait, { key, hash, flagScope }) {
  const paragraphs = String(trait.description ?? '').split(/\r?\n+/).map(plainText).filter(Boolean);
  return {
    name: String(trait.name),
    type: 'feature',
    system: { description: { value: paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('') } },
    flags: { [flagScope]: { [ABILITY_FLAG]: key, [`${ABILITY_FLAG}Hash`]: hash } },
  };
}

function readList(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Whether a page carries any ability fields this conversion reads. */
export function hasAbilityFields(fieldsData) {
  return WATCHED_FIELDS.some((f) => fieldsData && f in fieldsData);
}

/**
 * Fingerprint of a page's abilities, to skip actors already built from them.
 * Which watched fields are hidden counts too: hiding traits changes no field
 * text, yet must take them off an actor players can read.
 */
export function abilitiesFingerprint(fieldsData, hidden = new Set()) {
  const hid = WATCHED_FIELDS.filter((f) => hidden.has(f));
  return fingerprint([CREATURE_CONVERSION, WATCHED_FIELDS.map((f) => fieldsData?.[f] ?? null), ...(hid.length ? [hid] : [])]);
}

/** Every ability and trait item the page should give its actor, keyed by list and name. */
export function desiredAbilities(fieldsData, { known = {}, flagScope, hidden = new Set() }) {
  const out = [];
  const seen = new Map();
  for (const field of SOURCE_FIELDS) {
    // Traits are a field Chronicle can hide from players; the actor is theirs to read.
    if (field === 'traits' && hidden.has(field)) continue;
    for (const ability of readList(fieldsData?.[field])) {
      if (!ability || typeof ability !== 'object' || !ability.name) continue;
      const base = `${field}:${String(ability.name).toLowerCase()}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      const key = n > 1 ? `${base}#${n}` : base;
      const hash = fingerprint([CREATURE_CONVERSION, ability]);
      if (field === 'traits') {
        out.push({ key, hash, data: traitItem(ability, { key, hash, flagScope }) });
        continue;
      }
      out.push({ key, hash, data: abilityItem(ability, { villain: field === 'villain_actions_json', known, key, hash, flagScope }) });
    }
  }
  return out;
}

/**
 * What to change on an actor's items: ours that are stale or gone are
 * removed, missing ones created; the GM's own abilities stay, and a Chronicle
 * ability already there under the same name is left to the GM's copy.
 * @param {{key:string,hash:string,data:object}[]} desired
 * @param {{id:string,name:string,type:string,key?:string,hash?:string}[]} items
 */
export function planAbilityItems(desired, items) {
  const ours = new Map(items.filter((i) => i.key).map((i) => [i.key, i]));
  // The GM's own item of the same type and name wins over a made one.
  const own = (type, name) => `${type}\u0000${String(name ?? '').trim().toLowerCase()}`;
  const theirs = new Set(items.filter((i) => !i.key).map((i) => own(i.type, i.name)));
  const wanted = new Set();
  const create = [];
  const remove = [];
  for (const d of desired) {
    if (theirs.has(own(d.data.type ?? 'ability', d.data.name))) continue;
    wanted.add(d.key);
    const have = ours.get(d.key);
    if (have && have.hash === d.hash) continue;
    if (have) remove.push(have.id);
    create.push(d.data);
  }
  for (const [key, item] of ours) if (!wanted.has(key)) remove.push(item.id);
  return { create, remove };
}

/**
 * The keywords, damage types and conditions Draw Steel knows here, which an
 * ability converted from a Chronicle page may use; null where unknown.
 */
export function knownAbilityTerms() {
  const dsConfig = globalThis.ds?.CONFIG ?? globalThis.CONFIG?.DRAW_STEEL ?? {};
  const keys = (obj) => (obj && typeof obj === 'object' ? Object.keys(obj) : null);
  const conditions = Array.isArray(globalThis.CONFIG?.statusEffects) ? globalThis.CONFIG.statusEffects.map((e) => e.id) : null;
  const speeds = Array.isArray(dsConfig.speedOptions) ? [...dsConfig.speedOptions] : null;
  return { keywords: keys(dsConfig.abilities?.keywords), damageTypes: keys(dsConfig.damageTypes), conditions, speeds };
}
