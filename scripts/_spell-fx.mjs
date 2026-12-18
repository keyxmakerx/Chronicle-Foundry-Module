/**
 * Spell effects on the board: which spell an ability plays, which look wins
 * when someone has chosen one, the timing of each spell, and where it sits on
 * the screen. No Foundry and no drawing here, so tools/test-spell-fx.mjs runs
 * all of it. The picture is in _spell-fx-shader.mjs; the player in spell-fx.mjs.
 *
 * A spell is a shape (where it is) in an element (what it is made of) in a
 * look (matter, crisp light, or matter written first as a sigil), so six
 * shapes, four elements and three looks make 72 spells from the same pieces.
 *
 * Looks follow the order condition looks use (_condition-variants.mjs), the
 * closest choice winning field by field: the ability's own guess, the world's
 * default look, the campaign's default, the campaign's pick for the ability,
 * then whoever used it (a hero's pick only when the campaign offers it).
 * Picks sit under the key `spell` in the same `effect_looks` and
 * `token_effects` fields the conditions use, as words like `frost-sigil`.
 */

import { abilityLookKey, offered } from './_condition-variants.mjs';

export const SHAPES = Object.freeze(['bolt', 'beam', 'cone', 'ring', 'burst', 'aura']);
export const ELEMENTS = Object.freeze(['fire', 'frost', 'lightning', 'shadow']);
export const LOOKS = Object.freeze(['matter', 'light', 'sigil']);

/** The key a spell pick is kept under in a look map, beside the condition keys. */
export const SPELL_KEY = 'spell';

/** The size of a token's radius in the shader's own units. */
export const TOKEN_RADIUS = 0.085;
/** How far a spell reaches from the caster and the target, in those units. */
const REACH = 1;

const DAMAGE_ELEMENT = {
  fire: 'fire',
  cold: 'frost',
  lightning: 'lightning',
  sonic: 'lightning',
  holy: 'lightning',
  acid: 'shadow',
  poison: 'shadow',
  corruption: 'shadow',
  psychic: 'shadow',
};

const NAME_ELEMENT = [
  ['fire', /fire|flame|burn|inferno|ember|scorch|blaze|immolat/i],
  ['frost', /frost|\bice\b|icy|cold|freez|chill|snow|glacier|blizzard/i],
  ['lightning', /lightning|thunder|shock|storm|spark|electr/i],
  ['shadow', /shadow|dark|necro|void|death|corrupt|curse|doom|blight/i],
];

/** Draw Steel's ability reach types that make a spell, and the shape each draws. */
const DISTANCE_SHAPE = {
  ranged: 'bolt',
  meleeRanged: 'bolt',
  line: 'beam',
  burst: 'ring',
  cube: 'burst',
  wall: 'beam',
  aura: 'aura',
  special: 'burst',
};

/**
 * The element an ability is made of: its first damage type that has one, else
 * a word in its name, else null (a plain weapon blow plays no spell).
 * @param {{damageTypes?: unknown[], name?: unknown}} info
 * @returns {string|null}
 */
export function elementOf({ damageTypes = [], name = '' } = {}) {
  for (const t of damageTypes) {
    const e = DAMAGE_ELEMENT[String(t).toLowerCase()];
    if (e) return e;
  }
  for (const [el, re] of NAME_ELEMENT) if (re.test(String(name))) return el;
  return null;
}

/**
 * The shape an ability's reach draws, or null when it is not a spell at a
 * distance (a melee blow or a self-only effect).
 * @param {unknown} distanceType
 * @returns {string|null}
 */
export function shapeOf(distanceType) {
  return DISTANCE_SHAPE[String(distanceType)] ?? null;
}

/**
 * The spell an ability plays, or null when it plays none: it needs a reach
 * that draws a shape and an element, and a shot from a weapon (ranged, weapon
 * and not magic) is no spell, so a dart or an arrow draws nothing.
 * @param {{distanceType?: unknown, damageTypes?: unknown[], name?: unknown, keywords?: Iterable<string>}} info
 * @returns {{shape: string, element: string}|null}
 */
export function spellFor({ distanceType, damageTypes = [], name = '', keywords = [] } = {}) {
  const shape = shapeOf(distanceType);
  const element = elementOf({ damageTypes, name });
  if (!shape || !element) return null;
  const words = new Set([...(keywords ?? [])].map((k) => String(k).toLowerCase()));
  if (shape === 'bolt' && words.has('weapon') && !words.has('magic')) return null;
  return { shape, element };
}

/**
 * Whether this person may see a chat card, and so the spell it plays. A
 * whispered or blind card from the GM must not draw its spell on a screen
 * that can't read the card. Foundry's own answer wins; without one, a card
 * whispered to others is hidden.
 * @param {{visible?: boolean, isContentVisible?: boolean, blind?: boolean, whisper?: string[], author?: {id?: string}}|null} message
 * @param {string} [userId]
 * @param {boolean} [isGM]
 * @returns {boolean}
 */
export function cardVisible(message, userId, isGM = false) {
  if (!message) return false;
  if (message.visible === false || message.isContentVisible === false) return false;
  if (typeof message.visible === 'boolean') return true;
  if (message.blind && !isGM) return false;
  const whisper = message.whisper ?? [];
  return !whisper.length || whisper.includes(userId) || message.author?.id === userId;
}

/**
 * The uuid of the ability a Draw Steel chat card is about. The card keeps it
 * on its parts: the `abilityUse` part, and the result parts, each carry
 * `abilityUuid`. A card with none (a roll that isn't an ability) gives null.
 * @param {{system?: {parts?: Iterable<{type?: string, abilityUuid?: unknown}>}}|null} message
 * @returns {string|null}
 */
export function abilityUuidOf(message) {
  const parts = [...(message?.system?.parts ?? [])];
  const part = parts.find((p) => p?.type === 'abilityUse' && typeof p.abilityUuid === 'string' && p.abilityUuid)
    ?? parts.find((p) => typeof p?.abilityUuid === 'string' && p.abilityUuid);
  return part ? part.abilityUuid : null;
}

/**
 * Every damage type named in an ability's data, in the order found. Draw
 * Steel keeps them in sets and lists called `types` (or a single `type`)
 * deep in the power roll effects; this walks the whole thing so a change in
 * where they sit still finds them.
 * @param {unknown} data
 * @returns {string[]}
 */
export function damageTypesIn(data) {
  const found = [];
  const seen = new Set();
  const walk = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 8 || seen.has(node)) return;
    seen.add(node);
    const entries = node instanceof Set || node instanceof Map ? [...node.entries()].map(([k, v]) => [node instanceof Set ? '' : k, v]) : Object.entries(node);
    for (const [key, value] of entries) {
      if ((key === 'types' || key === 'type') && value) {
        const list = typeof value === 'string' ? [value] : [...value];
        for (const v of list) if (typeof v === 'string' && v in DAMAGE_ELEMENT && !found.includes(v)) found.push(v);
      }
      walk(value, depth + 1);
    }
  };
  walk(data, 0);
  return found;
}

/**
 * A pick as words: `frost-sigil`, `bolt-fire`, `light`. Words may come in any
 * order; each must be a known shape, element or look, and a word that isn't
 * makes the whole pick unusable, so a typo never plays something else.
 * @param {unknown} value
 * @returns {{shape?: string, element?: string, look?: string}|null}
 */
export function parseSpellPick(value) {
  if (typeof value !== 'string' || !value || value.length > 32) return null;
  const out = {};
  for (const word of value.toLowerCase().split('-')) {
    if (SHAPES.includes(word) && !out.shape) out.shape = word;
    else if (ELEMENTS.includes(word) && !out.element) out.element = word;
    else if (LOOKS.includes(word) && !out.look) out.look = word;
    else return null;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * The spell an ability plays, after every choice has had its say.
 * @param {{shape: string, element: string, look?: string}} base  what the ability itself suggests
 * @param {object} [from]
 * @param {unknown[]} [from.abilityNames]  the ability's name (and its effect's)
 * @param {{looks?: object|null, hero?: boolean}|null} [from.caster]  who used it, with their page's picks
 * @param {object|null} [from.campaign]  Chronicle's `effect_looks`
 * @param {string} [from.worldLook]  the world's default look
 * @returns {{shape: string, element: string, look: string}}
 */
export function pickSpell(base, { abilityNames = [], caster = null, campaign = null, worldLook } = {}) {
  const out = { shape: base.shape, element: base.element, look: LOOKS.includes(base.look) ? base.look : 'matter' };
  const apply = (pick) => {
    if (!pick) return;
    if (pick.shape) out.shape = pick.shape;
    if (pick.element) out.element = pick.element;
    if (pick.look) out.look = pick.look;
  };
  if (LOOKS.includes(worldLook)) out.look = worldLook;
  apply(parseSpellPick(campaign?.defaults?.[SPELL_KEY]));
  const keys = abilityNames.map(abilityLookKey).filter(Boolean);
  for (const key of keys) apply(parseSpellPick(campaign?.abilities?.[key]?.[SPELL_KEY]));
  const own = caster?.looks && typeof caster.looks === 'object' ? caster.looks : null;
  if (own) {
    for (const key of keys) {
      const v = own[key]?.[SPELL_KEY];
      if (parseSpellPick(v) && (!caster.hero || offered(campaign, SPELL_KEY, v))) apply(parseSpellPick(v));
    }
  }
  return out;
}

/**
 * How much of a spell this screen plays: the person's own choice for spells,
 * held down further by their motion level. Off wins; Calm plays it small.
 * @param {string} choice  the client setting: 'on', 'low' or 'off'
 * @param {'full'|'calm'|'off'} motion
 * @returns {'full'|'low'|'off'}
 */
export function spellLevel(choice, motion) {
  if (choice === 'off' || motion === 'off') return 'off';
  return choice === 'low' || motion === 'calm' ? 'low' : 'full';
}

/**
 * The notes of one spell, in seconds. g is when it leaves the caster: after
 * the gather, or once a sigil is written and held whole, so nothing is thrown
 * from a half-written circle.
 * @param {string} shape
 * @param {string} look
 * @returns {object[]}
 */
export function spellScore(shape, look) {
  const sigil = look === 'sigil';
  let g = sigil ? 0.95 : 0.34;
  const n = [];
  if (shape === 'bolt' && !sigil) g = 0.52;
  if (sigil) n.push({ at: 0, for: 0.62, do: 'sigil' }, { at: 0.62, for: g - 0.62, do: 'sigilheld' }, { at: g, for: 1.2, do: 'release' });
  else n.push({ at: 0, for: g, do: 'gather' });
  if (shape === 'bolt') {
    n.push({ at: g - 0.36, for: 0.36, do: 'charge' }, { at: g, for: 0.4, do: 'bolt' }, { at: g + 0.4, for: 2, do: 'burst', on: 'B' }, { at: g + 0.4, do: 'hold', for: 0.05 });
  } else if (shape === 'beam') n.push({ at: g, for: 1.15, do: 'beam' });
  else if (shape === 'cone') n.push({ at: g, for: 2.4, do: 'cone' });
  else if (shape === 'ring') n.push({ at: g, for: 2.2, do: 'ring' });
  else if (shape === 'burst') n.push({ at: g + 0.12, for: 2, do: 'burst', on: 'B' }, { at: g + 0.12, do: 'hold', for: 0.05 });
  else n.push({ at: g, for: 1.9, do: 'aura', on: 'B' });
  return n;
}

/**
 * Where a spell sits on this screen: the canvas rectangle that covers it,
 * and the numbers the picture needs to draw it at the board's own scale.
 * Positions are world pixels; `stage` is the board's transform (scale a and d,
 * offset tx and ty), so the answer follows a pan and a zoom when asked again.
 * @param {object} o
 * @param {number} o.gridSize  world pixels in one grid square
 * @param {{x:number,y:number}} o.caster
 * @param {{x:number,y:number}} [o.target]  defaults to the caster
 * @param {{a:number,d:number,tx:number,ty:number}} o.stage
 * @param {{w:number,h:number}} o.view  the screen, in CSS pixels
 * @param {number} [o.scale]  backing pixels per CSS pixel
 * @param {{left:number,top:number,width:number,height:number}} [o.rect]  keep this rectangle (the spell has started)
 */
export function spellGeometry({ gridSize, caster, target = caster, stage, view, scale = 1, rect }) {
  const toScreen = (p) => ({ x: stage.a * p.x + stage.tx, y: stage.d * p.y + stage.ty });
  const c = toScreen(caster), t = toScreen(target);
  // One unit is 1/TOKEN_RADIUS of a token's radius.
  const ppu = (gridSize * Math.abs(stage.a)) / (2 * TOKEN_RADIUS);
  let box = rect;
  if (!box) {
    const m = REACH * ppu;
    const left = Math.max(0, Math.floor(Math.min(c.x, t.x) - m)), top = Math.max(0, Math.floor(Math.min(c.y, t.y) - m));
    const right = Math.min(view.w, Math.ceil(Math.max(c.x, t.x) + m)), bottom = Math.min(view.h, Math.ceil(Math.max(c.y, t.y) + m));
    box = { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
  }
  const org = [(c.x - box.left) * scale, (box.top + box.height - c.y) * scale];
  const B = [(t.x - c.x) / ppu, -(t.y - c.y) / ppu];
  return { rect: box, org, ppu: ppu * scale, B, scale };
}

/**
 * The backing pixels per CSS pixel for a canvas of this size: sharp on a
 * dense screen, held down so one spell never costs more than `maxPixels`.
 * @param {number} width
 * @param {number} height
 * @param {number} dpr
 * @param {'full'|'low'} level
 * @returns {number}
 */
export function backingScale(width, height, dpr, level) {
  const cap = level === 'low' ? 450000 : 1500000;
  const want = level === 'low' ? Math.min(dpr, 0.75) : Math.min(dpr, 1.5);
  const area = Math.max(1, width * height);
  return Math.max(0.25, Math.min(want, Math.sqrt(cap / area)));
}

/**
 * What the picture needs for one frame from the notes sounding now: how far
 * through each part of the spell is (the player's `step` result, each with
 * its `note`, `k` and `age`).
 * @param {{note: {do: string, for?: number}, k: number, age: number}[]} sounding
 * @returns {object} shader uniforms for the spell's parts
 */
export function partUniforms(sounding) {
  const u = { uGather: [0, 0], uSigil: [-1, -1], uBolt: [0, 0], uBeam: [0, 0], uCone: -1, uRing: -1, uBurst: -1, uCharge: -1, uAura: [-1, 1] };
  for (const { note, k, age: a } of sounding) {
    const d = note.do;
    if (d === 'gather') u.uGather = [k, 1];
    else if (d === 'sigil') u.uSigil = [k, u.uSigil[1]];
    else if (d === 'sigilheld') { if (u.uSigil[1] < 0) u.uSigil = [1, -1]; }
    else if (d === 'release') u.uSigil = [1, a];
    else if (d === 'charge') u.uCharge = k;
    else if (d === 'bolt') u.uBolt = [k, k < 1 ? 1 : 0];
    else if (d === 'beam') u.uBeam = [Math.min(1, a / 0.12), 1 - Math.max(0, (a - 0.85) / 0.3)];
    else if (d === 'cone') u.uCone = a;
    else if (d === 'ring') u.uRing = a;
    else if (d === 'burst') u.uBurst = a;
    else if (d === 'aura') u.uAura = [a, note.for];
  }
  return u;
}
