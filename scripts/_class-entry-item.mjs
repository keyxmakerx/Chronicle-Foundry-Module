/**
 * A campaign's own class as a Draw Steel class item (system 1.3): the entry's
 * numbers and text, and its level table as the item's advancements, so the
 * system's own level-up steps run from it as they do from a printed class.
 * PURE: no Foundry globals. `tools/test-class-entry-item.mjs`.
 *
 * A row's features and abilities are items of their own in the world (an
 * item grant names them by uuid), so the table is read in two passes:
 * `classParts` lists those items, and `classAdvancements` builds the steps
 * once each has a uuid. An advancement's id comes from the entry and the
 * table item's own id, so a rebuilt table keeps the picks a hero made under it.
 *
 * What the system has no step for is left out and named in `skipped`: a
 * raise of anything but a characteristic (the class's own Stamina per level
 * and Recoveries cover those), a row above level 10, a word that is not one of
 * the system's skills or languages, and text still holding GM-only content.
 */

import { FLAG_SCOPE } from './constants.mjs';
import { hasClearSecrets } from './_gm-secrets.mjs';
import { _sanitizeIncomingHTML } from './_html-sanitizer.mjs';
import { entryTextHTML } from './_entry-text.mjs';
import { heroAbilityItem } from './_entry-abilities.mjs';
import { resolveChoice } from './_creature-fields.mjs';
import { entryItemFill } from './_campaign-entry-item.mjs';

/** Flag on the class item: the slug of the entry it was made from. */
export const ENTRY_CLASS_FLAG = 'entryClass';
/** Flag on an item made for a class's table: `<class slug>:<type>:<name>`. */
export const ENTRY_CLASS_PART_FLAG = 'entryClassPart';

const MAX_LEVEL = 10;
const CHARACTERISTICS = ['might', 'agility', 'reason', 'intuition', 'presence'];
const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

const norm = (s) => String(s ?? '').trim().toLowerCase();
const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);

/**
 * The field mapped to the system's class item, when its entries are written
 * onto items (`foundry_entry_fields`): the opt-in for making a class.
 * @param {Array<object>} fieldDefs - the adapter's field defs
 * @returns {object|null}
 */
export function classFieldDef(fieldDefs) {
  return (Array.isArray(fieldDefs) ? fieldDefs : []).find((d) => d && d.key !== 'level' && d.foundry_item_single
    && Array.isArray(d.foundry_item_type) && d.foundry_item_type.includes('class')
    && d.foundry_entry_fields && typeof d.foundry_entry_fields === 'object') ?? null;
}

/** A 16-character document id that is always the same for the same words. */
export function stableId(text) {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (const ch of String(text)) {
    a = Math.imul(a ^ ch.codePointAt(0), 0x01000193) >>> 0;
    b = Math.imul(b + ch.codePointAt(0), 0x85ebca6b) >>> 0;
  }
  let out = '';
  for (let i = 0; i < 16; i += 1) {
    a = Math.imul(a ^ (b >>> 7), 0x9e3779b1) >>> 0;
    b = Math.imul(b ^ (a >>> 11), 0xc2b2ae35) >>> 0;
    out += ID_CHARS[((a ^ b) >>> 0) % ID_CHARS.length];
  }
  return out;
}

/** The entry's level rows the system can hold: whole levels 1 to 10, each once, in order. */
export function classLevels(entry) {
  const seen = new Set();
  return list(entry?.properties?.levels)
    .filter((r) => Number.isInteger(r.level) && r.level >= 1 && r.level <= MAX_LEVEL && !seen.has(r.level) && seen.add(r.level))
    .map((r) => ({ level: r.level, gives: list(r.gives), asks: list(r.asks) }))
    .sort((x, y) => x.level - y.level);
}

/** The key one of a table's features or abilities is known by. */
export function partKey(entry, type, name) {
  return `${entry?.slug ?? ''}:${type}:${norm(name)}`;
}

function partData(entry, type, src, known) {
  const name = String(src?.name ?? '').trim().slice(0, 200);
  if (!name) return null;
  const key = partKey(entry, type, name);
  const flags = { [FLAG_SCOPE]: { chronicleMade: true, [ENTRY_CLASS_PART_FLAG]: key } };
  if (type === 'ability') {
    const data = heroAbilityItem(src, { known, key, hash: '' });
    if (hasClearSecrets(JSON.stringify(data.system ?? {}))) return { key, type, name, held: true };
    return { key, type, name, data: { ...data, flags } };
  }
  const html = typeof src.description === 'string' ? _sanitizeIncomingHTML(entryTextHTML(src.description)) : '';
  if (hasClearSecrets(html)) return { key, type, name, held: true };
  return { key, type, name, data: { name, type, system: { description: { value: html } }, flags } };
}

/**
 * The features and abilities the table gives or offers, each once by type and
 * name, as item data. `held` marks one left out for GM-only content.
 * @param {object} entry - one `GET /system-entries` row
 * @param {object} [known] - the system's own ability keys, when they could be read
 * @returns {Array<{key: string, type: string, name: string, data?: object, held?: true}>}
 */
export function classParts(entry, known = {}) {
  const out = new Map();
  const add = (type, src) => {
    const part = partData(entry, type, src, known);
    if (part && !out.has(part.key)) out.set(part.key, part);
  };
  for (const row of classLevels(entry)) {
    for (const g of row.gives) {
      if (g.kind === 'feature') add('feature', g);
      else if (g.kind === 'ability') add('ability', g.ability);
    }
    for (const a of row.asks) {
      if (a.kind !== 'feature' && a.kind !== 'ability') continue;
      for (const o of list(a.options)) add(a.kind, a.kind === 'ability' ? o.ability ?? o : o);
    }
  }
  return [...out.values()];
}

/** The perk names the table offers, each once. */
export function classPerkNames(entry) {
  const out = [];
  for (const row of classLevels(entry)) {
    for (const a of row.asks) {
      if (a.kind !== 'perk') continue;
      for (const w of Array.isArray(a.from) ? a.from : []) {
        const name = String(w ?? '').trim();
        if (name && !out.some((n) => norm(n) === norm(name))) out.push(name);
      }
    }
  }
  return out;
}

/**
 * The table as the class item's advancements.
 * @param {object} entry
 * @param {object} ctx
 * @param {(key: string) => string|null} ctx.partUuid - the uuid of the item made for a part
 * @param {(name: string) => string|null} ctx.perkUuid - the uuid of the perk of that name
 * @param {object|null} [ctx.skills] - the system's skill list, keyed by its keys
 * @param {object|null} [ctx.languages] - the system's languages, keyed by its keys
 * @returns {{advancements: Record<string, object>, skipped: string[]}}
 */
export function classAdvancements(entry, { partUuid, perkUuid, skills = null, languages = null }) {
  const advancements = {};
  const skipped = [];
  let sort = 0;
  const put = (level, tag, data) => {
    const _id = stableId(`${entry?.slug ?? ''}:${level}:${tag}`);
    sort += 1000;
    advancements[_id] = { _id, sort, requirements: { level }, ...data };
  };
  const pool = (level, what, uuids) => uuids.filter((u) => u || (skipped.push(`Level ${level}: ${what}`), false)).map((uuid) => ({ uuid }));
  const keysOf = (level, words, choices, what) => {
    const keys = [];
    for (const w of Array.isArray(words) ? words : []) {
      const key = choices ? resolveChoice(w, choices) : null;
      if (key && !keys.includes(key)) keys.push(key);
      else if (!key) skipped.push(`Level ${level}: ${what} “${String(w).trim()}”`);
    }
    return keys;
  };

  for (const row of classLevels(entry)) {
    const L = row.level;
    const granted = [];
    row.gives.forEach((g, gi) => {
      if (g.kind === 'feature' || g.kind === 'ability') {
        const name = g.kind === 'ability' ? g.ability?.name : g.name;
        granted.push(...pool(L, `${g.kind} “${String(name ?? '').trim()}”`, [partUuid(partKey(entry, g.kind, name))]));
      } else if (g.kind === 'increase') {
        const stat = norm(g.stat);
        const amount = Number.isInteger(g.amount) ? g.amount : 0;
        if (!CHARACTERISTICS.includes(stat) || amount < 1) {
          skipped.push(`Level ${L}: +${g.amount} ${g.stat}`);
          return;
        }
        // One step raises a characteristic by one; the cap is the game's own top score.
        for (let i = 0; i < amount; i += 1) {
          put(L, `increase:${g.id ?? gi}:${i}`, {
            type: 'characteristic', name: `Level ${L}: ${stat[0].toUpperCase()}${stat.slice(1)}`,
            characteristics: Object.fromEntries(CHARACTERISTICS.map((c) => [c, c === stat ? 1 : -1])), max: 5,
          });
        }
      }
    });
    if (granted.length) put(L, 'gives', { type: 'itemGrant', name: `Level ${L}`, pool: granted, chooseN: null });

    row.asks.forEach((a, i) => {
      const count = Number.isInteger(a.count) && a.count > 0 ? a.count : 1;
      // The kind is part of the id: a choice changed to another kind is a new
      // step, never the old one's pool under a new type.
      const tag = `ask:${a.kind}:${a.id ?? i}`;
      if (a.kind === 'skill' || a.kind === 'language') {
        const keys = keysOf(L, a.from, a.kind === 'skill' ? skills : languages, a.kind);
        // A step with nothing to pick from would stop the system's level-up.
        if (!keys.length) return;
        put(L, tag, a.kind === 'skill'
          ? { type: 'skill', name: `Level ${L}: skill`, chooseN: count, skills: { groups: [], choices: keys } }
          : { type: 'language', name: `Level ${L}: language`, chooseN: count, languages: keys });
        return;
      }
      const uuids = a.kind === 'perk'
        ? pool(L, 'a perk', (Array.isArray(a.from) ? a.from : []).map((n) => perkUuid(String(n ?? '').trim())))
        : pool(L, `an option of the ${a.kind} choice`, list(a.options).map((o) => partUuid(partKey(entry, a.kind, a.kind === 'ability' ? (o.ability ?? o).name : o.name))));
      if (!uuids.length) return;
      put(L, tag, { type: 'itemGrant', name: `Level ${L}: choose ${count} ${a.kind}${count === 1 ? '' : 's'}`, pool: uuids, chooseN: count });
    });
  }
  return { advancements, skipped };
}

/**
 * The class item for an entry: its text and mapped numbers as any made item
 * has them, and the table's advancements. A hero's own copy of the class
 * keeps its level, so `system.level` is never set here.
 * @param {object} entry
 * @param {object} ctx
 * @param {Record<string, object>} ctx.advancements
 * @param {object} [ctx.entryFields] - the class field's `foundry_entry_fields`
 * @param {(name: string) => string|null} [ctx.mentionId]
 * @returns {object}
 */
export function classItemData(entry, { advancements, entryFields, mentionId }) {
  const fill = entryItemFill(entry, { mentionId, entryFields });
  return {
    name: String(entry.name ?? '').trim().slice(0, 200),
    type: 'class',
    system: { ...fill.system, advancements },
    flags: { [FLAG_SCOPE]: { ...fill.flags[FLAG_SCOPE], [ENTRY_CLASS_FLAG]: entry.slug ?? '' } },
  };
}

/**
 * Whether the world's class item for an entry needs writing: none yet, or
 * made from an older version of the entry. An item of that name the GM made
 * (no flag) is theirs and is never touched.
 * @param {object|null} item - the world's class item of the entry's name
 * @param {object} entry
 * @returns {'make'|'update'|null}
 */
export function classItemStep(item, entry) {
  if (!item) return 'make';
  const flags = item.flags?.[FLAG_SCOPE] ?? {};
  if (!flags.chronicleMade || flags[ENTRY_CLASS_FLAG] == null) return null;
  return flags.entryUpdatedAt === (entry?.updatedAt ?? '') ? null : 'update';
}
