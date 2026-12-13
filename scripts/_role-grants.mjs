/**
 * Chronicle Sync - the Scribe side of a page's sharing
 *
 * Chronicle reads a role grant as "this role and above": a grant to role 2
 * covers Scribes (Co-DMs are Scribes too) and the owner, never Players.
 * Foundry has no such role, so a Scribe grant reaches Foundry as the same
 * level on each matched member who is a Scribe or above. A grant Foundry
 * cannot hold (a role above Player, a group) is kept when Foundry's sharing
 * is sent back, since Chronicle replaces every grant on that save.
 */

/** Chronicle's role ids. */
export const ROLE_PLAYER = 1;
export const ROLE_SCRIBE = 2;

const RANKS = { player: 1, scribe: 2, owner: 3 };

/**
 * A member's role as Chronicle's number (1 player, 2 scribe, 3 owner); older
 * Chronicle builds sent the name. 0 for anything else.
 * @param {number|string|undefined} role
 * @returns {number}
 */
export function roleRank(role) {
  if (role === null || role === undefined) return 0;
  const k = String(role).trim().toLowerCase();
  if (Object.hasOwn(RANKS, k)) return RANKS[k];
  const n = Number(k);
  return Number.isInteger(n) && n >= 1 && n <= 3 ? n : 0;
}

/**
 * The Chronicle ids of members at the given role or above.
 * @param {Array<object>} members - `GET /members`.
 * @param {(member: object) => (string|null)} keyOf
 * @param {number} [atLeast]
 * @returns {Set<string>}
 */
export function membersAtLeast(members, keyOf, atLeast = ROLE_SCRIBE) {
  const out = new Set();
  for (const m of Array.isArray(members) ? members : []) {
    const key = keyOf(m);
    if (key && roleRank(m?.role) >= atLeast) out.add(key);
  }
  return out;
}

/** Whether a grant is one Foundry ownership cannot express, so a push must keep it. */
export function keptOnPush(grant) {
  if (!grant || typeof grant !== 'object') return false;
  if (grant.subject_type === 'group') return true;
  return grant.subject_type === 'role' && roleRank(grant.subject_id) > ROLE_PLAYER;
}

/**
 * The highest Scribe-and-above role grant on a page, as 'edit', 'view' or ''.
 * @param {Array<object>} grants
 * @returns {''|'view'|'edit'}
 */
export function scribeGrant(grants) {
  let best = '';
  for (const g of Array.isArray(grants) ? grants : []) {
    if (g?.subject_type !== 'role' || roleRank(g.subject_id) !== ROLE_SCRIBE) continue;
    if (g.permission === 'edit') return 'edit';
    if (g.permission === 'view') best = 'view';
  }
  return best;
}
