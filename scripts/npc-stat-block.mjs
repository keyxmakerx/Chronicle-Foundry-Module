/**
 * Chronicle Sync - an NPC's stat block in Foundry.
 *
 * A Chronicle character page that is an NPC says how the NPC fights: a stat
 * block of its own, or the monster it fights as (from the Draw Steel book, a
 * creature page, or a monster in Foundry). Its Foundry actor follows the
 * page: the numbers, abilities and features become the NPC's while it stays
 * itself (name, pictures, notes, negotiation and Chronicle link are
 * untouched), and when the page stops naming one, what the page gave goes.
 *
 * The Director can also drop a monster (from a compendium or the world) on
 * any Draw Steel NPC sheet. On an NPC made for a page the choice is saved on
 * the page; on the Director's own NPC it is copied here only. An NPC fights
 * with one stat block, so one that already has numbers, abilities or
 * features loses them, and only on a yes. A creature page's actor is
 * refused, since Chronicle owns its numbers. Director only. What is copied
 * is decided in `_npc-stat-block.mjs`.
 */

import { APPLY_OPTION, FLAG_SCOPE, syncOptions } from './constants.mjs';
import { choiceDialog, confirmDialog } from './_dialogs.mjs';
import { escapeHtml, noticeText } from './_escape-html.mjs';
import { npcActorTypeFor } from './_npc-character.mjs';
import { hasStatBlock } from './_npc-looks.mjs';
import { creatureUpdate } from './_creature-fields.mjs';
import { desiredAbilities, fingerprint, knownAbilityTerms } from './_creature-abilities.mjs';
import { playsFoundry } from './_creature-matches.mjs';
import { isAnsweringGM } from './_stash-relay.mjs';
import { log } from './logger.mjs';
import { flagRemoval } from './_flag-removal.mjs';
import {
  FIGHTS_AS_KEY, STAT_BLOCK_FROM_FLAG, STAT_BLOCK_ITEM_FLAG,
  claimsDrop, dropVerdict, fightsAsFromDrop, hasOwnStatBlock, npcStatBlockPlan, pageMade,
  statBlockItems, statBlockRef, statBlockSystem, statBlockTokenSize, statFingerprint, systemFromPaths,
} from './_npc-stat-block.mjs';

/** The flag creature sync puts on a creature page's actor (scripts/creature-sync.mjs). */
const CREATURE_FLAG = 'creatureEntityId';

/** Actor flag: the page ref the Director said No to, so it is asked once. */
const DECLINED_FLAG = 'statBlockDeclined';

/** The system's creature fields, read once a session by the monster report, which shares them. */
async function loadDefs(api) {
  const { loadDefs: load } = await import('./monster-report.mjs');
  return load(api);
}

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

/** An actor's items, as `statBlockItems` reads them. */
function itemRows(actor) {
  const items = actor.items?.contents ?? Array.from(actor.items ?? []);
  return items.map((i) => ({ id: i.id, type: i.type, fromStatBlock: !!i.getFlag?.(FLAG_SCOPE, STAT_BLOCK_ITEM_FLAG) }));
}

/** An actor's system data, plain. */
function plainSystem(actor) {
  return typeof actor.system?.toObject === 'function' ? actor.system.toObject() : actor.system;
}

/** The update that sets an actor flag whole, so no key of the old value (an old ref) survives. */
function flagSet(key, value) {
  if (typeof globalThis._replace === 'function') return { [`flags.${FLAG_SCOPE}.${key}`]: globalThis._replace(value) };
  return { [`flags.${FLAG_SCOPE}.==${key}`]: value };
}

/**
 * Write a stat block onto `target`. The numbers go first and whole, so a
 * write Foundry refuses leaves the NPC as it was; then the old stat block's
 * items go and the new ones come.
 * @param {Actor} target
 * @param {{system: object, items: object[], from: object|null, size?: {width: number, height: number}|null, onlyFlagged?: boolean}} block
 *   `from` is the flag naming where it came from; null removes the flag.
 *   `onlyFlagged` keeps abilities and features no stat block brought.
 */
async function writeStatBlock(target, { system, items, from, size = null, onlyFlagged = false }) {
  const plan = statBlockItems({
    sourceItems: items,
    targetItems: itemRows(target),
    scope: FLAG_SCOPE,
    newId: () => foundry.utils.randomID(),
    onlyFlagged,
  });
  const update = {
    ...systemUpdate(system),
    ...(from ? flagSet(STAT_BLOCK_FROM_FLAG, from) : flagRemoval(FLAG_SCOPE, STAT_BLOCK_FROM_FLAG)),
  };
  // A token's own actor has no prototype token to size.
  if (size && !target.isToken) {
    update['prototypeToken.width'] = size.width;
    update['prototypeToken.height'] = size.height;
  }
  await target.update(update, quiet({ diff: false }));
  if (plan.removeIds.length) await target.deleteEmbeddedDocuments('Item', plan.removeIds, quiet());
  if (plan.add.length) await target.createEmbeddedDocuments('Item', plan.add, quiet({ keepId: true }));
}

/**
 * Copy `source`'s stat block onto `target`.
 * @param {Actor} target
 * @param {Actor} source
 * @param {string|null} [ref] - set when the NPC's Chronicle page gives it.
 * @param {{onlyFlagged?: boolean}} [opts]
 */
export async function applyStatBlock(target, source, ref = null, { onlyFlagged = false } = {}) {
  const plain = source.toObject();
  await writeStatBlock(target, {
    system: statBlockSystem(plain.system, plainSystem(target)),
    items: plain.items,
    from: { uuid: source.uuid, name: source.name, ...(ref ? { ref } : {}) },
    size: statBlockTokenSize(plain.prototypeToken),
    onlyFlagged,
  });
}

/** A new NPC's system data, plain: Draw Steel's defaults. Null when it can't be made. */
function blankSystem(type) {
  try {
    const cls = globalThis.CONFIG?.Actor?.documentClass ?? globalThis.Actor;
    return new cls({ name: '-', type }).system.toObject();
  } catch (err) {
    log.debug('NPC stat block: could not make a blank NPC', err);
    return null;
  }
}

/**
 * Build `target`'s stat block from Chronicle fields: the NPC's own page, a
 * creature page, or the book monster's numbers the page keeps. Mapped the
 * way creature pages are, over a blank NPC, with the page's abilities made
 * into ability items. Throws when it can't be built here.
 */
async function applyFieldsStatBlock(target, { entity, defs, name, ref, onlyFlagged }) {
  const blank = blankSystem(target.type);
  if (!blank) throw new Error('no blank NPC to build on');
  const { update } = creatureUpdate({
    entity: { ...entity, name: '' },
    fields: defs.fields,
    pullKeys: defs.foundry_pull_fields || [],
    choicesFor: (path) => foundry.utils.getProperty(globalThis.CONFIG, path) ?? null,
  });
  const items = desiredAbilities(entity.fields_data, { known: knownAbilityTerms(), flagScope: FLAG_SCOPE }).map((d) => d.data);
  await writeStatBlock(target, {
    system: statBlockSystem(systemFromPaths(blank, update), plainSystem(target)),
    items,
    from: { uuid: null, name, ref },
    onlyFlagged,
  });
}

/** Take away the stat block the page gave: Draw Steel's blank numbers, and none of the items it brought. */
async function clearStatBlock(target) {
  const blank = blankSystem(target.type);
  if (!blank) return;
  await writeStatBlock(target, { system: statBlockSystem(blank, plainSystem(target)), items: [], from: null, onlyFlagged: true });
}

const norm = (s) => String(s ?? '').trim().toLowerCase();

/**
 * A monster in Foundry by name. Without a compendium label, a world NPC
 * first (one no character page made, if there is one), then any compendium;
 * with one, only that compendium. `systemOnly` keeps to the game system's
 * own compendiums, for a monster named after the book.
 * @returns {Promise<Actor|null>}
 */
async function findMonster({ name, pack = '', exceptId = null, systemOnly = false }) {
  const type = npcType();
  const n = norm(name);
  if (!type || !n) return null;
  if (!pack && !systemOnly) {
    const same = (globalThis.game.actors?.contents ?? []).filter((a) => a.type === type && a.id !== exceptId && norm(a.name) === n);
    const found = same.find((a) => !a.getFlag?.(FLAG_SCOPE, 'entityId')) ?? same[0];
    if (found) return found;
  }
  const prefix = `${globalThis.game.system?.id}.`;
  for (const p of globalThis.game.packs ?? []) {
    if (p.documentName !== 'Actor') continue;
    if (pack && (p.metadata?.label ?? p.title) !== pack) continue;
    if (systemOnly && !String(p.collection ?? '').startsWith(prefix)) continue;
    try {
      const index = await p.getIndex({ fields: ['type'] });
      const entry = [...index].find((e) => e.type === type && norm(e.name) === n);
      if (entry) return await p.getDocument(entry._id);
    } catch (err) {
      log.debug(`NPC stat block: could not read the ${p.collection} compendium`, err);
    }
  }
  return null;
}

/** Notices already given this session, so a pull that keeps failing says so once. */
const told = new Set();

function tellOnce(key, level, text) {
  if (told.has(key)) return;
  told.add(key);
  globalThis.ui?.notifications?.[level]?.(text);
}

/** One run at a time per NPC, so a drop and the page's echo of it never interleave. */
const chains = new Map();

function inTurn(actor, work) {
  const prev = chains.get(actor.id) ?? Promise.resolve();
  const run = prev.then(work, work);
  chains.set(actor.id, run);
  run.finally(() => { if (chains.get(actor.id) === run) chains.delete(actor.id); }).catch(() => {});
  return run;
}

/** The Chronicle match of a creature page; null when there is none or it can't be read. */
async function matchOf(api, entityId) {
  try {
    return (await api.get(`/entities/${entityId}/foundry-match`))?.match ?? null;
  } catch {
    return null;
  }
}

/** Where the page's choice lives. */
function choicePath(entityId, systemId) {
  return `/entities/${entityId}/system-state/${systemId}/${FIGHTS_AS_KEY}`;
}

/**
 * The page's choice, the state's `gm` half: `{}` when it has none (Chronicle
 * answers an unsaved key with empty halves). Null when it can't be known: a
 * 404 is a page this key can't read or a Chronicle without the route, and
 * reading that as "no choice" would take a page-given stat block away.
 * Throws on any other failure.
 */
async function readChoice(api, entityId, systemId) {
  try {
    const state = await api.get(choicePath(entityId, systemId));
    return state && typeof state.gm === 'object' ? (state.gm ?? {}) : null;
  } catch (err) {
    if (err?.status === 404) return null;
    throw err;
  }
}

/**
 * What a plan gives: its ref, and how to write it, or the name Foundry lacks.
 * @returns {Promise<{ref: string, name: string, write?: (opts: {onlyFlagged: boolean}) => Promise<void>, missing?: string}>}
 */
async function resolvePlan(actor, page, plan, api, defs) {
  const fa = plan.fightsAs;
  if (plan.kind === 'own') {
    const ref = statBlockRef({ kind: 'own', version: statFingerprint(page.fields_data, defs) });
    return { ref, name: page.name, write: (o) => applyFieldsStatBlock(actor, { entity: page, defs, name: page.name, ref, ...o }) };
  }
  if (plan.kind === 'foundry') {
    const ref = statBlockRef(plan);
    const source = await findMonster({ name: fa.name, pack: fa.pack, exceptId: actor.id });
    return source ? { ref, name: fa.name, write: (o) => applyStatBlock(actor, source, ref, o) } : { ref, name: fa.name, missing: fa.name };
  }
  if (plan.kind === 'book') {
    const ref = statBlockRef({ ...plan, version: fingerprint(fa.stats ?? null) });
    // Draw Steel's own compendium monster, with its ready-made abilities,
    // else the book's numbers the page keeps.
    const source = await findMonster({ name: fa.name, systemOnly: true });
    if (source) return { ref, name: fa.name, write: (o) => applyStatBlock(actor, source, ref, o) };
    if (!fa.stats) return { ref, name: fa.name, missing: fa.name };
    return { ref, name: fa.name, write: (o) => applyFieldsStatBlock(actor, { entity: { fields_data: fa.stats }, defs, name: fa.name, ref, ...o }) };
  }
  // A creature page, as it is now.
  let creature = null;
  try { creature = await api.get(`/entities/${fa.id}`); } catch (err) { if (err?.status !== 404) throw err; }
  if (!creature) return { ref: `page:${fa.id}@gone`, name: fa.name, missing: fa.name };
  const match = await matchOf(api, fa.id);
  if (playsFoundry(match)) {
    const { name, pack = '' } = match.monster;
    const ref = statBlockRef({ ...plan, version: `foundry:${pack}:${name}` });
    const source = await findMonster({ name, pack, exceptId: actor.id });
    return source ? { ref, name: creature.name, write: (o) => applyStatBlock(actor, source, ref, o) } : { ref, name: creature.name, missing: name };
  }
  const ref = statBlockRef({ ...plan, version: statFingerprint(creature.fields_data, defs) });
  return { ref, name: creature.name, write: (o) => applyFieldsStatBlock(actor, { entity: creature, defs, name: creature.name, ref, ...o }) };
}

/** Whether an actor has a stat block of its own making: numbers, abilities or features. */
function handMade(actor) {
  return fights(actor) || count(actor, 'feature') > 0;
}

/**
 * Bring a linked NPC's stat block in line with its Chronicle page: its own
 * numbers when the page has them, else the monster the page says it fights
 * as, else nothing, taking away only what the page gave. A pull that
 * changes nothing writes nothing. A stat block made in Foundry is replaced
 * only on the Director's yes, asked once per change. Active GM only; never
 * throws.
 * @param {Actor} actor - an NPC made for a character page.
 * @param {object} entity - that page (its fields are read when missing).
 * @param {import('./api-client.mjs').ChronicleAPI|null} api
 * @param {{loadDefs?: (api: object) => Promise<object|null>, ask?: boolean}} [deps] - stand-ins for the tests.
 */
export function followNpcPage(actor, entity, api, deps = {}) {
  const game = globalThis.game;
  if (!actor || !entity?.id || !api || !isAnsweringGM(game.user, game.users?.activeGM)) return Promise.resolve();
  if (actor.type !== npcType()) return Promise.resolve();
  return inTurn(actor, () => followNow(actor, entity, api, deps));
}

async function followNow(actor, entity, api, { loadDefs: defsFor = loadDefs } = {}) {
  try {
    let page = entity;
    if (!page.fields_data) page = await api.get(`/entities/${entity.id}`);
    // The actor may have been unlinked or relinked while that was read.
    if (!page || actor.getFlag(FLAG_SCOPE, 'entityId') !== page.id) return;
    const defs = await defsFor(api);
    if (!defs?.fields || !defs.system_id) return;
    const choice = await readChoice(api, page.id, defs.system_id);
    if (choice === null && !hasOwnStatBlock(page.fields_data)) return;
    const applied = actor.getFlag(FLAG_SCOPE, STAT_BLOCK_FROM_FLAG) ?? null;
    const plan = npcStatBlockPlan({ fields: page.fields_data, choice, applied });
    if (plan.kind === 'none') return;
    if (plan.kind === 'clear') { await clearStatBlock(actor); return; }
    const got = await resolvePlan(actor, page, plan, api, defs);
    if (applied?.ref === got.ref) return;
    if (got.missing) {
      tellOnce(`missing|${actor.id}|${got.ref}`, 'warn', f('Missing', { npc: noticeText(actor.name), monster: noticeText(got.missing) }));
      return;
    }
    const byPage = pageMade(applied);
    if (!byPage && handMade(actor)) {
      if (actor.getFlag(FLAG_SCOPE, DECLINED_FLAG) === got.ref) return;
      const answer = await choiceDialog({
        title: t('AskTitle'),
        content: `<p>${escapeHtml(f('AskPage', { npc: actor.name, monster: got.name }))}</p>`,
        buttons: [
          { action: 'yes', label: t('AskYes'), default: true },
          { action: 'no', label: t('AskNo') },
        ],
      });
      // Only a No is remembered; a window closed unanswered asks again on the next change.
      if (answer?.action === 'no') { await actor.update(flagSet(DECLINED_FLAG, got.ref), quiet()); return; }
      if (answer?.action !== 'yes') return;
    }
    // Relinked while that was read or asked: not this page's NPC any more.
    if (actor.getFlag(FLAG_SCOPE, 'entityId') !== page.id) return;
    await got.write({ onlyFlagged: byPage });
  } catch (err) {
    log.warn(`NPC stat block: could not follow the Chronicle page of "${actor?.name}"`, err);
    tellOnce(`failed|${actor?.id}`, 'warn', f('FollowFailed', { npc: noticeText(actor?.name ?? '') }));
  }
}

/**
 * A creature page changed: every NPC fighting as it follows. Their own pages
 * are read again, so each sees the page as it is now.
 * @param {string} creatureId
 * @param {import('./api-client.mjs').ChronicleAPI|null} api
 * @param {object} [deps]
 */
export async function refollowBorrowers(creatureId, api, deps = {}) {
  const game = globalThis.game;
  if (!creatureId || !api || !isAnsweringGM(game.user, game.users?.activeGM)) return;
  const prefix = `page:${creatureId}@`;
  for (const actor of game.actors?.contents ?? []) {
    const ref = actor.getFlag?.(FLAG_SCOPE, STAT_BLOCK_FROM_FLAG)?.ref;
    const pageId = actor.getFlag?.(FLAG_SCOPE, 'entityId');
    if (typeof ref === 'string' && ref.startsWith(prefix) && pageId) followNpcPage(actor, { id: pageId }, api, deps);
  }
}

/**
 * The drop on an NPC made for a character page: the stat block is written
 * here under the ref the page will give, then the choice is saved on the
 * page, so its echo finds it done and every GM's Foundry agrees. When the
 * page can't be told, the stat block stays, as not the page's.
 * @returns {Promise<'done'|'local'|'missing'>}
 */
async function takeOnLinkedNpc(target, source, api, page, defs) {
  const creaturePageId = source.getFlag?.(FLAG_SCOPE, CREATURE_FLAG) || null;
  const packLabel = source.pack ? (globalThis.game.packs?.get(source.pack)?.metadata?.label ?? '') : '';
  const monster = source.system?.monster ?? {};
  const choice = fightsAsFromDrop({
    name: source.name, creaturePageId, packLabel,
    level: monster.level, organization: monster.organization, role: monster.role, ev: source.system?.ev,
  });
  return inTurn(target, async () => {
    const plan = { kind: choice.from, fightsAs: choice };
    let ref;
    if (choice.from === 'foundry') {
      ref = statBlockRef(plan);
      await applyStatBlock(target, source, ref);
    } else {
      const got = await resolvePlan(target, page, plan, api, defs);
      if (got.missing) return 'missing';
      ref = got.ref;
      await got.write({ onlyFlagged: false });
    }
    try {
      await api.put(choicePath(page.id, defs.system_id), { gm: choice });
    } catch (err) {
      log.warn('NPC stat block: could not save the choice on the page', err);
      // Not on the page, so not the page's to take away.
      await target.update(flagSet(STAT_BLOCK_FROM_FLAG, { uuid: source.uuid, name: source.name }), quiet());
      return 'local';
    }
    return 'done';
  });
}

/**
 * Answer a monster dropped on an NPC: say why not, ask before replacing, or
 * copy the stat block. Never throws; a failure is one notice.
 * @param {Actor} target - the NPC whose sheet took the drop.
 * @param {object} data - the drag data.
 * @param {() => import('./api-client.mjs').ChronicleAPI|null} [getApi]
 * @param {{loadDefs?: Function}} [deps] - stand-ins for the tests.
 */
export async function takeStatBlock(target, data, getApi = () => null, deps = {}) {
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
        hasStatBlock: handMade(target),
      },
    });
    const names = { npc: noticeText(target.name), monster: noticeText(source?.name ?? '') };
    if (verdict === 'self') return;
    if (verdict === 'notMonster') { ui.notifications.warn(t('NotMonster')); return; }
    if (verdict === 'creaturePage') { ui.notifications.warn(f('CreaturePage', names)); return; }
    if (verdict === 'empty') { ui.notifications.warn(f('Empty', names)); return; }
    // An NPC made for a character page takes the choice on its page, which
    // can't be told while Chronicle is away, and which keeps a stat block of
    // its own: the Director changes that in Chronicle.
    const pageId = target.getFlag?.(FLAG_SCOPE, 'entityId');
    const api = pageId ? getApi() : null;
    let page = null;
    let defs = null;
    if (api) {
      try {
        page = await api.get(`/entities/${pageId}`);
        defs = await (deps.loadDefs ?? loadDefs)(api);
      } catch (err) {
        log.warn('NPC stat block: could not read the page', err);
      }
    }
    if (page && hasOwnStatBlock(page.fields_data)) { ui.notifications.warn(f('OwnOnPage', names)); return; }
    if (verdict === 'ask') {
      const yes = await confirmDialog({
        title: t('AskTitle'),
        content: `<p>${escapeHtml(f('Ask', { npc: target.name, monster: source.name }))}</p>`,
      });
      if (!yes) return;
    }
    if (!pageId) {
      await applyStatBlock(target, source);
      ui.notifications.info(f('Done', names));
      return;
    }
    const outcome = page && defs?.system_id ? await takeOnLinkedNpc(target, source, api, page, defs) : 'local';
    if (outcome === 'local' && !(page && defs?.system_id)) await inTurn(target, () => applyStatBlock(target, source));
    if (outcome === 'missing') ui.notifications.warn(f('Missing', names));
    else if (outcome === 'local') ui.notifications.warn(f('DoneHereOnly', names));
    else ui.notifications.info(f('DoneOnPage', names));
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
 * @param {() => import('./api-client.mjs').ChronicleAPI|null} [getApi]
 */
export function registerNpcStatBlockDrop(getApi = () => null) {
  globalThis.Hooks?.on?.('dropActorSheetData', (actor, _sheet, data) => {
    if (!isStatBlockDrop(actor, data)) return;
    takeStatBlock(actor, data, getApi);
    return false;
  });
}
