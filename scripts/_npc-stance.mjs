/**
 * Chronicle Sync - an NPC's stance toward the party (pure)
 *
 * A character page's Stance select says whether its players believe an NPC is
 * a friend, neutral, an enemy or hidden; Foundry shows the same thing as a
 * token's disposition. The page's GM-only True stance (`stance_truth`) is never
 * read: tokens reach players, so they show only what players believe, and
 * Chronicle's Reveal changes Stance when the truth comes out.
 * The words are the GM's own select options, so common synonyms are read.
 * A page with no stance gives no disposition: the token keeps whatever it has,
 * and a new NPC starts Neutral (Foundry's own default, Hostile, marked every
 * townsperson an enemy). Its name shows on hover unless it is an enemy or Hidden.
 */

/** Foundry's CONST.TOKEN_DISPOSITIONS. */
export const DISPOSITION = Object.freeze({ SECRET: -2, HOSTILE: -1, NEUTRAL: 0, FRIENDLY: 1 });

/** Field keys read as the stance, first match wins. */
export const STANCE_KEYS = Object.freeze(['stance', 'attitude', 'disposition']);

const WORDS = new Map([
  ['friendly', DISPOSITION.FRIENDLY], ['friend', DISPOSITION.FRIENDLY], ['ally', DISPOSITION.FRIENDLY], ['allied', DISPOSITION.FRIENDLY],
  ['neutral', DISPOSITION.NEUTRAL], ['indifferent', DISPOSITION.NEUTRAL],
  ['hostile', DISPOSITION.HOSTILE], ['enemy', DISPOSITION.HOSTILE], ['foe', DISPOSITION.HOSTILE],
  ['hidden', DISPOSITION.SECRET], ['secret', DISPOSITION.SECRET], ['unknown', DISPOSITION.SECRET],
]);

/** The word written back to Chronicle for each disposition. */
const NAMES = new Map([
  [DISPOSITION.FRIENDLY, 'Friendly'], [DISPOSITION.NEUTRAL, 'Neutral'],
  [DISPOSITION.HOSTILE, 'Hostile'], [DISPOSITION.SECRET, 'Hidden'],
]);

/**
 * The stance field among a category's field definitions.
 * @param {Array<{key?: string, type?: string, options?: string[]}>|undefined} fields
 * @returns {{key: string, options: string[]}|null}
 */
export function stanceField(fields) {
  if (!Array.isArray(fields)) return null;
  for (const key of STANCE_KEYS) {
    const def = fields.find((f) => String(f?.key ?? '').toLowerCase() === key);
    if (def) return { key: def.key, options: Array.isArray(def.options) ? def.options : [] };
  }
  return null;
}

/**
 * The disposition a page's stance asks for.
 * @param {object|undefined} fieldsData - the page's fields_data
 * @param {string} [key] - the stance field's key; the known keys when absent
 * @returns {number|null} null when the page says nothing readable
 */
export function dispositionFor(fieldsData, key) {
  if (!fieldsData || typeof fieldsData !== 'object') return null;
  const keys = key ? [key] : STANCE_KEYS;
  for (const k of keys) {
    const raw = fieldsData[k];
    if (typeof raw !== 'string') continue;
    const d = WORDS.get(raw.trim().toLowerCase());
    if (d !== undefined) return d;
  }
  return null;
}

/**
 * The stance value to write for a disposition: the select option that reads
 * as it, so the page keeps the GM's own wording; the plain name when the
 * field lists no options. A select with no matching option gets nothing,
 * since Chronicle would store a value the select cannot show.
 * @param {number} disposition
 * @param {string[]} [options]
 * @returns {string|null} null when there is nothing to write
 */
export function stanceFor(disposition, options = []) {
  if (!NAMES.has(disposition)) return null;
  if (!options.length) return NAMES.get(disposition);
  const own = options.find((o) => typeof o === 'string' && WORDS.get(o.trim().toLowerCase()) === disposition);
  return own ?? null;
}

/**
 * The token disposition a new NPC starts with.
 * @param {object|undefined} fieldsData
 * @param {string} [key]
 * @returns {number}
 */
export function startingDisposition(fieldsData, key) {
  return dispositionFor(fieldsData, key) ?? DISPOSITION.NEUTRAL;
}

/** Foundry's CONST.TOKEN_DISPLAY_MODES used here. */
export const NAMEPLATE = Object.freeze({ NONE: 0, HOVER: 30 });

/** Whether a token with this disposition shows its name: never for an enemy or a Hidden NPC. */
const namesShown = (d) => d !== DISPOSITION.HOSTILE && d !== DISPOSITION.SECRET;

/**
 * The nameplate an NPC's token starts with: its name on hover for everyone,
 * since Foundry's default shows players no name at all; none for an enemy or
 * a Hidden one, which players should not know by name.
 * @param {number} disposition
 * @returns {number}
 */
export function startingNameplate(disposition) {
  return namesShown(disposition) ? NAMEPLATE.HOVER : NAMEPLATE.NONE;
}

/**
 * The nameplate change a stance change brings: only crossing between named
 * (friend, neutral) and unnamed (enemy, Hidden) touches it, so a GM's own
 * nameplate choice otherwise stays.
 * @param {number|undefined} from
 * @param {number} to
 * @returns {number|null} null when the nameplate stays as it is
 */
export function nameplateChange(from, to) {
  const was = from === undefined ? null : namesShown(from);
  const now = namesShown(to);
  return was === now ? null : startingNameplate(to);
}
