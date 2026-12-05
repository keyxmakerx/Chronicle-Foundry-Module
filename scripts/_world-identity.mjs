/**
 * The identity that locks a Chronicle sync key to this Foundry world.
 *
 * Chronicle keeps the first identity a key sees and refuses any other, so a
 * key stays with the world it was set up in; moving to a new server means the
 * campaign owner presses Allow in Chronicle. The identity is made once, kept in
 * the hidden world setting `worldIdentity`, and sent on every Chronicle request
 * (REST as a header, the socket upgrade as a query value, since a browser
 * socket cannot set headers). The API key itself stays client-scoped.
 *
 * Pure apart from the live reader `currentWorldIdentity`. Pinned by
 * `tools/test-world-identity.mjs`.
 */

import { MODULE_ID } from './constants.mjs';

export const WORLD_IDENTITY_HEADER = 'X-Device-Fingerprint';
export const WORLD_IDENTITY_QUERY = 'device';

/** The error type Chronicle answers with when the key is locked to another world. */
export const KEY_LOCKED_CODE = 'key_locked_to_other_world';

// Chronicle accepts up to 128 characters; ours are 32 hex.
const VALID = /^[A-Za-z0-9-]{16,128}$/;

/** @param {unknown} value */
export function isValidWorldIdentity(value) {
  return typeof value === 'string' && VALID.test(value);
}

/**
 * 32 random hex characters.
 * @param {(bytes: Uint8Array) => Uint8Array} [fill] - crypto.getRandomValues
 * @returns {string}
 */
export function newWorldIdentity(fill = (b) => globalThis.crypto.getRandomValues(b)) {
  const bytes = fill(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Reuse the stored identity, or make and store one. A stored value that is not
 * a usable identity is replaced rather than sent.
 * @param {object} io
 * @param {() => unknown} io.read
 * @param {(value: string) => Promise<unknown>} io.write
 * @param {() => string} [io.generate]
 * @returns {Promise<string>}
 */
export async function ensureWorldIdentity({ read, write, generate = newWorldIdentity }) {
  const existing = read();
  if (isValidWorldIdentity(existing)) return existing;
  const made = generate();
  await write(made);
  return made;
}

/**
 * @param {unknown} identity
 * @returns {Object<string,string>} One-entry header map, or `{}` when there is
 *   no usable identity yet (an unlocked key then still works).
 */
export function buildWorldIdentityHeaders(identity) {
  return isValidWorldIdentity(identity) ? { [WORLD_IDENTITY_HEADER]: identity } : {};
}

/**
 * The socket upgrade's query suffix (`&device=...`), or '' without an identity.
 * @param {unknown} identity
 */
export function worldIdentityQuery(identity) {
  return isValidWorldIdentity(identity) ? `&${WORLD_IDENTITY_QUERY}=${encodeURIComponent(identity)}` : '';
}

/**
 * Whether an error from the API client is Chronicle saying the key is locked
 * to a different Foundry world.
 * @param {{status?: number, code?: string}|null|undefined} err
 */
export function isKeyLockedError(err) {
  return !!err && err.status === 403 && err.code === KEY_LOCKED_CODE;
}

/** The stored identity for this world, or '' when none is stored yet. */
export function currentWorldIdentity() {
  try {
    const value = globalThis.game?.settings?.get(MODULE_ID, 'worldIdentity');
    return isValidWorldIdentity(value) ? value : '';
  } catch { return ''; }
}

/** Header map for the running world; `{}` until the identity exists. */
export function worldIdentityHeaders() {
  return buildWorldIdentityHeaders(currentWorldIdentity());
}

/**
 * Make sure this world has an identity. Only a GM can write a world setting,
 * and only a GM's client talks to Chronicle, so any other user does nothing.
 * @returns {Promise<string>} The identity, or '' for a non-GM.
 */
export async function ensureCurrentWorldIdentity() {
  if (!globalThis.game?.user?.isGM) return '';
  return ensureWorldIdentity({
    read: () => globalThis.game.settings.get(MODULE_ID, 'worldIdentity'),
    write: (value) => globalThis.game.settings.set(MODULE_ID, 'worldIdentity', value),
  });
}
