/**
 * Carries out one identity-item swap from `_identity-item-plan.mjs`: finds the
 * named item in the world or a compendium, embeds it on the actor and removes
 * the actor's old item of that type. Takes `game` as a parameter so tests can
 * pass a fake world.
 */
import { FLAG_SCOPE, syncOptions, APPLY_OPTION } from './constants.mjs';
import { findEntry, entryItemFill, entryTextHeld } from './_campaign-entry-item.mjs';
import { mentionLookup } from './_entry-text.mjs';
import { isPreferred } from './_item-declared.mjs';

const norm = (s) => String(s ?? '').trim().toLowerCase();

/** Marks these writes as sync's own so no item or actor hook pushes them back. */
const writeOptions = () => syncOptions({ [APPLY_OPTION]: true });

/** Item compendiums, the game system's own first. */
function itemPacks(game) {
  const packs = Array.from(game?.packs ?? []).filter(
    (p) => (p?.documentName ?? p?.metadata?.type) === 'Item',
  );
  const rank = (p) => (p?.metadata?.packageType === 'system' ? 0 : 1);
  return packs.map((p, i) => [p, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([p]) => p);
}

/**
 * Find an Item of this type and name: the world's items first, then
 * compendiums. The pack index is read with only `type` and the preferred
 * paths, so packs are not loaded whole.
 * @param {Record<string, string|number|boolean>|null} [prefer] - what the item
 *   wanted holds when several share the name (`cleanPrefer`): the first that
 *   does wins, and with none the first of the name is taken.
 * @returns {Promise<object|null>} an Item document, or null
 */
export async function findIdentityItem(game, itemType, name, prefer = null) {
  const want = norm(name);
  const named = (list) => Array.from(list ?? []).filter((it) => it.type === itemType && norm(it.name) === want);
  const best = (list) => (prefer ? list.find((it) => isPreferred(it, prefer)) : list[0]);
  const load = async (pack, row) => {
    try {
      return await pack.getDocument(row._id);
    } catch (err) {
      console.warn(`Chronicle: could not load "${name}" from compendium "${pack.collection}"`, err);
      return null;
    }
  };

  const inWorld = named(game?.items);
  if (inWorld.length) return best(inWorld) ?? inWorld[0];
  const others = [];
  for (const pack of itemPacks(game)) {
    let rows;
    try {
      rows = named(await pack.getIndex({ fields: ['type', ...Object.keys(prefer ?? {})] }));
    } catch (err) {
      console.warn(`Chronicle: could not read compendium "${pack.collection}" for "${name}"`, err);
      continue;
    }
    const row = best(rows);
    const doc = row && await load(pack, row);
    if (doc) return doc;
    if (!row && rows.length) others.push([pack, rows[0]]);
  }
  for (const [pack, row] of others) {
    const doc = await load(pack, row);
    if (doc) return doc;
  }
  return null;
}

/**
 * Apply one planned swap. The new item is created before the old ones go, so
 * a failed create leaves the sheet as it was. A Foundry item of that name wins
 * over the campaign's entry, since it may carry the system's own advancements.
 * @param {Array<object>} [entries] - the campaign's entries for this field
 * @param {object} [entryFields] - the field's `foundry_entry_fields`
 * @param {object} [entryEffects] - the field's `foundry_entry_effects`
 * @param {object|null} [prefer] - see findIdentityItem
 * @returns {Promise<'found'|'made'>}
 */
export async function applyIdentityItem(actor, step, game, entries, entryFields, entryEffects, prefer = null) {
  const source = await findIdentityItem(game, step.itemType, step.wantName, prefer);
  let data;
  if (source) {
    data = typeof source.toObject === 'function' ? source.toObject() : { ...source };
    // A fresh id, and no folder or ownership belonging to the source's world or pack.
    delete data._id;
    delete data.folder;
    delete data.ownership;
  } else {
    // A campaign's own entry has no Foundry item to copy; the flag marks it as made here.
    data = { name: step.wantName, type: step.itemType, flags: { [FLAG_SCOPE]: { chronicleMade: true } } };
    const fill = entryItemFill(findEntry(entries, step.wantName), { mentionId: journalMentions(game), entryFields, entryEffects });
    if (fill) Object.assign(data, fill);
  }
  await actor.createEmbeddedDocuments('Item', [data], writeOptions());
  if (step.removeIds.length) {
    await actor.deleteEmbeddedDocuments('Item', step.removeIds, writeOptions());
  }
  return source ? 'found' : 'made';
}

/**
 * Chronicle page ids by journal name, for the mentions in an entry's text.
 * @returns {(name: string) => string|null}
 */
export function journalMentions(game) {
  const journals = [];
  for (const j of game?.journal ?? []) {
    const entityId = j?.getFlag?.(FLAG_SCOPE, 'entityId');
    if (entityId) journals.push({ name: j.name, entityId });
  }
  return mentionLookup(journals);
}

/**
 * Apply a whole plan; one failed step does not stop the rest.
 * @param {Record<string, Array<object>>} [entriesByField]
 * @param {Record<string, object>} [entryFieldsByField] - each field's `foundry_entry_fields`
 * @param {Record<string, object>} [entryEffectsByField] - each field's `foundry_entry_effects`
 * @param {object|null} [prefer] - see findIdentityItem
 * @returns {Promise<{done: string[], failed: string[], held: string[]}>} field keys done and
 *   failed, and the names of made items whose entry text was left out for holding GM-only content
 */
export async function applyIdentityPlan(actor, plan, game, entriesByField, entryFieldsByField, entryEffectsByField, prefer = null) {
  const done = [];
  const failed = [];
  const held = [];
  for (const step of plan) {
    try {
      const entries = entriesByField?.[step.fieldKey];
      const how = await applyIdentityItem(actor, step, game, entries, entryFieldsByField?.[step.fieldKey], entryEffectsByField?.[step.fieldKey], prefer);
      done.push(step.fieldKey);
      if (how === 'made' && entryTextHeld(findEntry(entries, step.wantName))) held.push(step.wantName);
    } catch (err) {
      console.error(`Chronicle: could not set ${step.fieldKey} "${step.wantName}" on "${actor.name}"`, err);
      failed.push(step.fieldKey);
    }
  }
  return { done, failed, held };
}

/**
 * Rewrite the text of items sync made whose campaign entry changed
 * (`planEntryRefresh`), one write for all of them, then each item's own
 * effect. Only the effect sync put there is rewritten or taken off.
 * @returns {Promise<string[]>} the field keys refreshed
 */
export async function applyEntryRefresh(actor, refresh) {
  if (!refresh.length) return [];
  await actor.updateEmbeddedDocuments('Item', refresh.map((r) => r.update), writeOptions());
  for (const { itemId, effect } of refresh) {
    const item = effect && actor.items?.get?.(itemId);
    if (!item) continue;
    if (effect.create) await item.createEmbeddedDocuments('ActiveEffect', [effect.create], writeOptions());
    if (effect.update) await item.updateEmbeddedDocuments('ActiveEffect', [effect.update], writeOptions());
    if (effect.remove) await item.deleteEmbeddedDocuments('ActiveEffect', [effect.remove], writeOptions());
  }
  return refresh.map((r) => r.fieldKey);
}
