/**
 * Chronicle Sync - a monster dropped on an NPC's sheet gives it that
 * monster's stat block.
 *
 * A Chronicle character page that is an NPC arrives with a name and a face
 * and nothing to fight with, and Draw Steel's sheets ignore a dropped actor.
 * So the Director's drop of a monster (from a compendium or the world) on any
 * Draw Steel NPC sheet copies its numbers, abilities and features onto the
 * NPC, which stays itself: name, pictures, notes, negotiation and Chronicle
 * link are untouched. An NPC fights with one stat block: one that already has
 * numbers, abilities or features loses them, and only on a yes. A creature
 * page's actor is refused, since Chronicle owns its numbers. Director only. What is copied is decided in
 * `_npc-stat-block.mjs`.
 */

import { APPLY_OPTION, FLAG_SCOPE, syncOptions } from './constants.mjs';
import { confirmDialog } from './_dialogs.mjs';
import { escapeHtml, noticeText } from './_escape-html.mjs';
import { npcActorTypeFor } from './_npc-character.mjs';
import { hasStatBlock } from './_npc-looks.mjs';
import {
  STAT_BLOCK_FROM_FLAG, STAT_BLOCK_ITEM_FLAG,
  claimsDrop, dropVerdict, statBlockItems, statBlockSystem, statBlockTokenSize,
} from './_npc-stat-block.mjs';

/** The flag creature sync puts on a creature page's actor (scripts/creature-sync.mjs). */
const CREATURE_FLAG = 'creatureEntityId';

const t = (key) => globalThis.game.i18n.localize(`CHRONICLE.NpcSheet.StatBlock.${key}`);
const f = (key, data) => globalThis.game.i18n.format(`CHRONICLE.NpcSheet.StatBlock.${key}`, data);

/** This world's NPC actor type, or null when its system has none. */
function npcType() {
  const game = globalThis.game;
  return npcActorTypeFor(game?.system?.id, game?.documentTypes?.Actor);
}

/** An actor's items of one type. */
function count(actor, type) {
  return actor?.itemTypes?.[type]?.length ?? 0;
}

/** Whether an actor has numbers or abilities to fight with. */
function fights(actor) {
  return hasStatBlock({
    staminaMax: actor?.system?._source?.stamina?.max ?? actor?.system?.stamina?.max,
    abilityCount: count(actor, 'ability'),
  });
}

/** The update that replaces the system data whole: `_replace` where Foundry has it, else `==system`. */
function systemUpdate(system) {
  if (typeof globalThis._replace === 'function') return { system: globalThis._replace(system) };
  return { '==system': system };
}

/** Options marking a write as not for Chronicle: an NPC's numbers are never pushed. */
function quiet(extra = {}) {
  return syncOptions({ [APPLY_OPTION]: true, ...extra });
}

/**
 * Copy `source`'s stat block onto `target`. The numbers are written first
 * and whole, so a write Foundry refuses leaves the NPC as it was; then the
 * abilities and features it had go and the monster's come.
 * @param {Actor} target
 * @param {Actor} source
 */
export async function applyStatBlock(target, source) {
  const plain = source.toObject();
  const own = typeof target.system?.toObject === 'function' ? target.system.toObject() : target.system;
  const items = target.items?.contents ?? Array.from(target.items ?? []);
  const plan = statBlockItems({
    sourceItems: plain.items,
    targetItems: items.map((i) => ({ id: i.id, type: i.type, fromStatBlock: !!i.getFlag?.(FLAG_SCOPE, STAT_BLOCK_ITEM_FLAG) })),
    scope: FLAG_SCOPE,
    newId: () => foundry.utils.randomID(),
  });
  const update = {
    ...systemUpdate(statBlockSystem(plain.system, own)),
    [`flags.${FLAG_SCOPE}.${STAT_BLOCK_FROM_FLAG}`]: { uuid: source.uuid, name: source.name },
  };
  // A token's own actor has no prototype token to size.
  const size = target.isToken ? null : statBlockTokenSize(plain.prototypeToken);
  if (size) {
    update['prototypeToken.width'] = size.width;
    update['prototypeToken.height'] = size.height;
  }
  await target.update(update, quiet({ diff: false }));
  if (plan.removeIds.length) await target.deleteEmbeddedDocuments('Item', plan.removeIds, quiet());
  if (plan.add.length) await target.createEmbeddedDocuments('Item', plan.add, quiet({ keepId: true }));
}

/**
 * Answer a monster dropped on an NPC: say why not, ask before replacing, or
 * copy the stat block. Never throws; a failure is one notice.
 * @param {Actor} target - the NPC whose sheet took the drop.
 * @param {object} data - the drag data.
 */
export async function takeStatBlock(target, data) {
  const ui = globalThis.ui;
  try {
    const type = npcType();
    const source = typeof data?.uuid === 'string' ? await fromUuid(data.uuid) : null;
    const verdict = dropVerdict({
      npcType: type,
      source: source ? { type: source.type, uuid: source.uuid, hasStatBlock: fights(source) } : null,
      target: {
        uuid: target.uuid,
        creaturePage: !!target.getFlag?.(FLAG_SCOPE, CREATURE_FLAG),
        hasStatBlock: fights(target) || count(target, 'feature') > 0,
      },
    });
    const names = { npc: noticeText(target.name), monster: noticeText(source?.name ?? '') };
    if (verdict === 'self') return;
    if (verdict === 'notMonster') { ui.notifications.warn(t('NotMonster')); return; }
    if (verdict === 'creaturePage') { ui.notifications.warn(f('CreaturePage', names)); return; }
    if (verdict === 'empty') { ui.notifications.warn(f('Empty', names)); return; }
    if (verdict === 'ask') {
      const yes = await confirmDialog({
        title: t('AskTitle'),
        content: `<p>${escapeHtml(f('Ask', { npc: target.name, monster: source.name }))}</p>`,
      });
      if (!yes) return;
    }
    await applyStatBlock(target, source);
    ui.notifications.info(f('Done', names));
  } catch (err) {
    console.error('Chronicle Sync | stat block not copied', err);
    ui.notifications.error(t('Failed'));
  }
}

/**
 * The type of a dragged actor, read without waiting: a world actor, or a
 * compendium's index entry. Null when it cannot be read that way.
 */
function draggedType(data) {
  if (typeof data?.uuid !== 'string') return null;
  try {
    return globalThis.fromUuidSync?.(data.uuid)?.type ?? null;
  } catch {
    return null;
  }
}

/** Whether the Director's drop on this actor's sheet is a monster for an NPC. */
export function isStatBlockDrop(actor, data) {
  return claimsDrop({
    isGM: !!globalThis.game?.user?.isGM,
    npcType: npcType(),
    targetType: actor?.type,
    dataType: data?.type,
    sourceType: data?.type === 'Actor' ? draggedType(data) : null,
  });
}

/**
 * Take the drop on every NPC sheet, Draw Steel's own included: its sheets
 * announce a drop before handling it and do nothing with an actor. Returning
 * false stops the sheet's handling of that drop only.
 */
export function registerNpcStatBlockDrop() {
  globalThis.Hooks?.on?.('dropActorSheetData', (actor, _sheet, data) => {
    if (!isStatBlockDrop(actor, data)) return;
    takeStatBlock(actor, data);
    return false;
  });
}
