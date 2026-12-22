/**
 * Which journal or actor held a page Chronicle deleted, so a page brought
 * back from Chronicle's trash goes back to it instead of making a second
 * one. Kept in a world setting, which only a GM can write: a note on the
 * document would let a player who owns it aim it at any page.
 * `tools/test-removed-links.mjs`.
 */

/** The world setting that holds the record. */
export const REMOVED_LINKS_SETTING = 'removedLinks';

/** The oldest are forgotten past this many. */
const MAX_LINKS = 500;

/**
 * @param {unknown} saved
 * @returns {Record<string, string>} page id -> document id
 */
export function readRemovedLinks(saved) {
  try {
    const value = typeof saved === 'string' ? JSON.parse(saved || '{}') : saved;
    return Object.fromEntries(Object.entries(value ?? {}).filter(([k, v]) => k && typeof v === 'string' && v));
  } catch {
    return {};
  }
}

/**
 * @param {Record<string, string>} links
 * @param {string} entityId
 * @param {string|null} docId - null forgets the page.
 * @returns {Record<string, string>} a new record, newest last
 */
export function withRemovedLink(links, entityId, docId) {
  const rest = Object.entries(links).filter(([k]) => k !== entityId);
  if (docId) rest.push([entityId, docId]);
  return Object.fromEntries(rest.slice(-MAX_LINKS));
}

/** Reads and writes the record; writes go one after another so none is lost. */
export class RemovedLinks {
  /** @param {{get: () => unknown, set: (json: string) => Promise<unknown>}} store */
  constructor({ get, set }) {
    this._get = get;
    this._set = set;
    this._saving = Promise.resolve();
  }

  /** @param {string} entityId @returns {string|null} the document's id */
  find(entityId) {
    let saved;
    try { saved = this._get(); } catch { return null; }
    return readRemovedLinks(saved)[entityId] ?? null;
  }

  /** Never throws: losing the note only means a second copy to tidy up. */
  note(entityId, docId) {
    this._saving = this._saving
      .then(() => this._set(JSON.stringify(withRemovedLink(readRemovedLinks(this._get()), entityId, docId))))
      .catch((err) => console.warn('Chronicle: could not note a removed page\'s link', err));
    return this._saving;
  }
}
