/**
 * Pure rules for the GM-only record of the Chronicle links sync made.
 *
 * Only sync makes a Chronicle link. The record lives in a world setting,
 * which a GM can write and a player cannot (unless a GM gives players the
 * "Modify Configuration Settings" permission); when a GM's sync starts,
 * every link is checked against it. A link it doesn't hold was not made by a
 * GM's sync. Chronicle's sync mappings are not used: they outlive an unlink,
 * so they would confirm a link the GM took away.
 *
 * Every client receives world settings, so the record holds only hashes of
 * the links: a player learns how many there are, never which journals or
 * pages, hidden ones included.
 */

/** Document kinds the record covers, each with the flags that form its link. */
export const LINK_KINDS = {
  journals: ['entityId', 'noteId'],
  actors: ['entityId'],
  creatures: ['creatureEntityId'],
};

/**
 * The record version that first held each kind added since version 1. Until a
 * record reaches it, that kind's links are taken as they are.
 */
const SINCE = { creatures: 2 };
const RECORD_VERSION = 2;

/**
 * The link a document carries, or null when it carries none.
 * @param {{getFlag: Function}} doc
 * @param {string} scope the module's flag scope
 * @param {'journals'|'actors'|'creatures'} kind
 * @returns {Record<string, string>|null}
 */
export function linkOf(doc, scope, kind) {
  const out = {};
  for (const key of LINK_KINDS[kind] || []) {
    const v = doc?.getFlag?.(scope, key);
    if (typeof v === 'string' && v) out[key] = v;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * The hash that stands for one document's link in the record.
 * @param {'journals'|'actors'|'creatures'} kind
 * @param {string} id the document's id
 * @param {Record<string, string>} link
 * @returns {Promise<string>}
 */
export async function linkHash(kind, id, link) {
  const parts = [kind, id, ...(LINK_KINDS[kind] || []).map((k) => link?.[k] ?? '')];
  const bytes = new TextEncoder().encode(parts.join('\u0000'));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The record's hashes, whatever the setting holds; null when there is no
 * record yet.
 * @param {unknown} raw
 * @returns {Set<string>|null}
 */
export function readRecord(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.links)) return null;
  return new Set(raw.links.filter((h) => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h)));
}

/**
 * The version of a saved record. A save between checks keeps it: only a
 * check has seen every document, so only a check may move it on.
 * @param {unknown} raw
 * @returns {number}
 */
export function recordVersion(raw) {
  return Number.isInteger(raw?.v) ? raw.v : 1;
}

/**
 * Whether a saved record holds this kind's links, so one it lacks was not
 * made by a GM's sync.
 * @param {unknown} raw
 * @param {string} kind
 * @returns {boolean}
 */
export function recordHolds(raw, kind) {
  return !!LINK_KINDS[kind] && recordVersion(raw) >= (SINCE[kind] ?? 1);
}

/**
 * The setting value for a set of hashes, sorted so the same links always
 * save the same value.
 * @param {Iterable<string>} hashes
 * @param {number} [v]
 * @returns {{v: number, links: string[]}}
 */
export function recordValue(hashes, v = RECORD_VERSION) {
  return { v, links: [...new Set(hashes)].sort() };
}

/**
 * The documents whose link no GM made: the record does not hold it.
 * @param {{kind: string, id: string, name?: string, link: object|null, hash?: string}[]} docs
 * @param {Set<string>} recorded
 * @returns {object[]} the unconfirmed documents, as given
 */
export function unconfirmedLinks(docs, recorded) {
  const out = [];
  for (const d of docs || []) {
    if (!d?.link || !LINK_KINDS[d.kind]) continue;
    if (d.hash && recorded?.has(d.hash)) continue;
    out.push(d);
  }
  return out;
}
