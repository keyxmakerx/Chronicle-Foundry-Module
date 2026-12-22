/**
 * Which journal fields a Foundry -> Chronicle push may carry.
 *
 * Chronicle update endpoints are partial and write any field that is present.
 * Name and privacy are derived from the Foundry document on every push, so
 * sending them unconditionally lets an ordinary text edit rename a page or
 * flip its privacy (the ownership-to-privacy mapping is not symmetric under
 * the Players settings). They go out only when the edit itself changed them.
 *
 * Pure; see tools/test-journal-push-fields.mjs.
 */

/**
 * Fold one update's change diff into the pending record for a journal. The
 * record survives the debounce window, so an edit burst keeps every field any
 * of its updates touched.
 * @param {{name: boolean, ownership: boolean}|undefined} pending
 * @param {object} [change] - The updateJournalEntry diff; page edits pass none.
 * @returns {{name: boolean, ownership: boolean}}
 */
export function mergeJournalChange(pending, change) {
  return {
    name: Boolean(pending?.name) || (change != null && Object.hasOwn(change, 'name')),
    ownership: Boolean(pending?.ownership) || (change != null && Object.hasOwn(change, 'ownership')),
  };
}

/**
 * The scalar fields for a push body: only those the edit changed.
 * @param {{name: string, isPrivate: boolean}} current
 * @param {{name?: boolean, ownership?: boolean}} [changed]
 * @returns {{name?: string, is_private?: boolean}}
 */
export function changedJournalFields(current, changed) {
  const body = {};
  if (changed?.name) body.name = current.name;
  if (changed?.ownership) body.is_private = current.isPrivate;
  return body;
}

/**
 * Two waiting changes to one journal as one: whatever either touched, and
 * everyone who made them. For `holdChange`.
 * @param {{data: object}} before
 * @param {{data: object}} next
 * @returns {object}
 */
export function mergeHeldJournal(before, next) {
  return {
    ...next.data,
    name: !!before.data.name || !!next.data.name,
    ownership: !!before.data.ownership || !!next.data.ownership,
    players: [...new Set([...(before.data.players ?? []), ...(next.data.players ?? [])])],
    // The first failure saw the pages as Chronicle still has them.
    ...(before.data.pagesBefore && { pagesBefore: before.data.pagesBefore }),
  };
}

/**
 * Whether Chronicle already has the sharing a push would save.
 * @param {{visibility?: string, is_private?: boolean, permissions?: object[]}|null} current
 *   the `GET /entities/:id/permissions` answer
 * @param {{visibility: string, is_private: boolean, permissions: object[]}} body
 * @returns {boolean}
 */
export function sameSharing(current, body) {
  if (!current || current.is_private !== body.is_private) return false;
  if ((current.visibility || 'default') !== body.visibility) return false;
  // Grants count only under custom visibility.
  if (body.visibility !== 'custom') return true;
  const grants = (list) => (list ?? []).map((g) => `${g.subject_type}:${g.subject_id}:${g.permission}`).sort().join('|');
  return grants(current.permissions) === grants(body.permissions);
}
