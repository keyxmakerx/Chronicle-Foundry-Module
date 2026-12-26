/**
 * Carries out the list-item steps from `_list-items.mjs`: each added name is
 * found as an Item of the field's type in the world or a compendium, the way
 * identity items are, and embedded flagged as added for the field; with no
 * match it is made from what Chronicle holds. Either way it starts with the
 * values the field declares (`foundry_item_added`). The removals are only items
 * sync added. Takes `game` as a parameter so tests can pass a fake world.
 * `tools/test-list-items.mjs`.
 */
import { FLAG_SCOPE, syncOptions, APPLY_OPTION } from './constants.mjs';
import { findIdentityItem } from './_identity-item-apply.mjs';
import { fillAdded } from './_item-declared.mjs';
import { LIST_FIELD_FLAG, madeListItem, listEntry } from './_list-items.mjs';

/** Marks these writes as sync's own so no item or actor hook pushes them back. */
const writeOptions = () => syncOptions({ [APPLY_OPTION]: true });

/**
 * @param {object} actor
 * @param {Array<{fieldKey: string, itemType: string, add: string[], removeIds: string[]}>} steps
 * @param {object} game
 * @param {object} ctx
 * @param {Record<string, object>} ctx.fieldsByKey - list field defs by key
 * @param {object} ctx.fieldsData - Chronicle `fields_data`
 * @param {Record<string, object|null>} [ctx.entryByField] - the campaign entry each field's step names
 * @param {(name: string) => string|null} [ctx.mentionId]
 * @param {object} [ctx.known] - the system's own ability keys, when they could be read
 * @param {object|null} [ctx.prefer] - which of several same-named items to take (findIdentityItem)
 * @returns {Promise<{done: string[], failed: string[]}>} field keys
 */
export async function applyListItems(actor, steps, game, { fieldsByKey, fieldsData, entryByField = {}, mentionId, known, prefer = null } = {}) {
  const done = [];
  const failed = [];
  for (const step of steps) {
    const field = fieldsByKey[step.fieldKey];
    try {
      const create = [];
      for (const name of step.add) {
        const listed = listEntry(fieldsData?.[step.fieldKey], name);
        const source = await findIdentityItem(game, step.itemType, name, prefer);
        let data;
        if (source) {
          data = typeof source.toObject === 'function' ? source.toObject() : { ...source };
          // A fresh id, and no folder or ownership belonging to the source's world or pack.
          delete data._id;
          delete data.folder;
          delete data.ownership;
          data.flags = { ...(data.flags ?? {}), [FLAG_SCOPE]: { ...(data.flags?.[FLAG_SCOPE] ?? {}), [LIST_FIELD_FLAG]: step.fieldKey } };
        } else {
          data = madeListItem({
            field, name, listed, entry: entryByField[step.fieldKey] ?? null, mentionId, known,
          });
        }
        fillAdded(data, field, listed);
        create.push(data);
      }
      // Added before anything goes, so a failed create leaves the sheet as it was.
      if (create.length) await actor.createEmbeddedDocuments('Item', create, writeOptions());
      if (step.removeIds.length) await actor.deleteEmbeddedDocuments('Item', step.removeIds, writeOptions());
      done.push(step.fieldKey);
    } catch (err) {
      console.error(`Chronicle: could not update ${step.fieldKey} on "${actor.name}"`, err);
      failed.push(step.fieldKey);
    }
  }
  return { done, failed };
}
