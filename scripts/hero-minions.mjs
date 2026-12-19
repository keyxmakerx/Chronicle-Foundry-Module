/**
 * Chronicle Sync - the hero sheet's Minions tab, the Foundry side
 *
 * Reads a Summoner's portfolio, squads and summoned creatures from Draw
 * Steel's own data (the figures and grouping are pure, in _minions-tab.mjs) and
 * hands "call forth" to Draw Steel's own portfolioSummon effect, so the
 * system places the tokens, takes the Essence and keeps the squad Stamina.
 * Nothing here writes a document.
 */

import { log } from './logger.mjs';
import { minionCount, summonerOfActor, visibleMinions } from './_summons.mjs';
import {
  chipsOf, formationName, isSummoner, portfolioCards, squadCards, summonRange, summonedRows,
} from './_minions-tab.mjs';

const t = (key, data) => (data
  ? globalThis.game.i18n.format(`CHRONICLE.HeroSheet.Minions.${key}`, data)
  : globalThis.game.i18n.localize(`CHRONICLE.HeroSheet.Minions.${key}`));

/** What a compendium minion is, by uuid: it never changes while the world is open. */
const minionInfo = new Map();

/** The Call Forth ability's effects of a given type, whatever the collection offers. */
function effectsOf(item, type) {
  const coll = item?.system?.effects;
  const byType = coll?.documentsByType?.[type];
  if (Array.isArray(byType)) return byType;
  const all = coll?.contents ?? (coll?.values ? [...coll.values()] : []);
  return all.filter((e) => e?.type === type);
}

/**
 * The hero's Call Forth: the ability that carries a portfolio summon, and
 * that effect (Draw Steel's own `performSummon`). The portfolio is filed under
 * the ability's dsid.
 * @returns {{item: object, effect: object, key: string}|null}
 */
export function callForthOf(actor) {
  for (const item of actor?.items ?? []) {
    if (item.type !== 'ability') continue;
    const effect = effectsOf(item, 'portfolioSummon')[0];
    if (effect) return { item, effect, key: item.dsid };
  }
  return null;
}

/** The hero's Call Forth portfolio entries, as Draw Steel gathered them. */
export function portfolioOf(actor) {
  const call = callForthOf(actor);
  const lists = actor?.system?._summonPortfolios ?? {};
  return call ? [...(lists[call.key] ?? [])] : [];
}

/** Does this hero get a Minions tab? */
export function hasMinionsTab(actor) {
  if (actor?.type !== 'hero') return false;
  const cls = actor.itemTypes?.class?.[0] ?? actor.system?.class;
  return isSummoner({ classDsid: cls?.dsid ?? null, portfolio: portfolioOf(actor) });
}

/** A compendium minion's name, picture, role and Stamina. */
async function infoOf(uuid) {
  if (minionInfo.has(uuid)) return minionInfo.get(uuid);
  let info = null;
  try {
    const doc = await globalThis.fromUuid(uuid);
    if (doc) {
      info = {
        name: doc.name,
        img: doc.img,
        role: doc.system?.monster?.roleLabel ?? '',
        stamina: doc.system?.stamina?.max ?? null,
      };
    }
  } catch (err) {
    log.warn('Minions tab: could not read a portfolio minion', err);
  }
  minionInfo.set(uuid, info);
  return info;
}

/** The summoner's squads in the current fight: the rows Combat's strip draws, or null when it isn't there. */
async function fightRows(actor) {
  const combat = globalThis.game.combat;
  if (!combat?.combatants?.size || !combat.combatants.some((c) => c.actorId === actor.id)) return null;
  const { unitsOf } = await import('./fight-tab.mjs');
  const unit = unitsOf(combat).find((u) => u.members.some((m) => m.actor?.id === actor.id));
  return unit ? visibleMinions(unit.minions, !!globalThis.game.user?.isGM) : [];
}

/** Tokens on the open scene that this hero summoned, with their own figures. */
function sceneTokens(actor) {
  const scene = globalThis.canvas?.scene ?? globalThis.game.scenes?.viewed ?? null;
  const out = [];
  for (const tok of scene?.tokens ?? []) {
    const a = tok.actor;
    if (!a || a.id === actor.id || summonerOfActor(a) !== actor.id) continue;
    const down = a.statuses?.has?.(globalThis.CONFIG?.specialStatusEffects?.DEFEATED ?? 'dead');
    out.push({
      id: tok.id,
      actorId: tok.actorId ?? a.id,
      name: tok.name ?? a.name,
      img: tok.texture?.src || a.img,
      hidden: !!tok.hidden,
      defeated: !!down,
      stamina: a.system?.stamina ? { value: a.system.stamina.value, max: a.system.stamina.max } : null,
      role: a.system?.monster?.roleLabel ?? '',
    });
  }
  return out;
}

/** Every summoned creature of this hero in the world, to read a role for a squad from. */
function roleFor(actor) {
  const roles = new Map();
  for (const a of globalThis.game.actors ?? []) {
    if (summonerOfActor(a) === actor.id && a.system?.monster?.roleLabel) roles.set(a.name, a.system.monster.roleLabel);
  }
  return (row) => row.role || roles.get(row.members?.[0]?.name) || '';
}

/**
 * Everything the Minions tab draws.
 * @param {object} actor  the hero
 * @returns {Promise<object>}
 */
export async function minionsContext(actor) {
  const gm = !!globalThis.game.user?.isGM;
  const call = callForthOf(actor);
  const prim = actor.system?.hero?.primary ?? {};
  const essence = Number.isFinite(Number(prim.value)) ? Number(prim.value) : null;
  const words = { each: t('Each'), set: t('For') };
  const entries = portfolioOf(actor);
  const infos = new Map();
  await Promise.all(entries.map(async (e) => {
    const info = await infoOf(e.uuid);
    if (info) infos.set(e.uuid, info);
  }));

  let rows = null;
  try {
    rows = await fightRows(actor);
  } catch (err) {
    log.warn('Minions tab: could not read the fight', err);
  }
  // Minions in the fight's groups, else the ones standing on the scene.
  const inFight = Array.isArray(rows) && rows.length > 0;
  if (!inFight) {
    try {
      rows = summonedRows(sceneTokens(actor), { gm });
    } catch (err) {
      log.warn('Minions tab: could not read the scene', err);
      rows = [];
    }
  }
  // As on the Combat strip: Stamina figures are the Director's and the summoner's player's only.
  const seen = gm || !!actor.isOwner;
  const squads = squadCards(seen ? rows : rows.map((r) => ({ ...r, stamina: null, members: (r.members ?? []).map((m) => ({ ...m, stamina: null })) })), roleFor(actor));
  const standing = minionCount(rows);
  const reason = actor.system?.characteristics?.reason?.value;

  const mayCreate = !!globalThis.game.user?.can?.('ACTOR_CREATE');
  const owner = !!actor.isOwner;
  const cards = portfolioCards(entries, infos, { essence, words }).map((c) => {
    let why = '';
    if (!owner) why = t('NotOwner');
    else if (!call) why = t('NoCallForth');
    else if (!mayCreate) why = t('NoCreate');
    else if (!c.affordable) why = t('NoEssence', { resource: prim.label ?? '' });
    return { ...c, disabled: !!why, why };
  });

  return {
    chips: chipsOf({ formation: formationName(actor.items.map((i) => ({ type: i.type, dsid: i.dsid, name: i.name }))), minions: standing, range: summonRange(reason) }),
    squads,
    inFight,
    portfolio: cards,
    essence,
    resource: prim.label ?? '',
    ownerNote: !owner,
  };
}

/**
 * Call forth one portfolio minion, through Draw Steel's own Call Forth effect
 * (it asks how many, takes the Essence and places the tokens). When its dialog
 * opens, the card's minion is picked in it.
 * @param {object} actor  the hero
 * @param {string} uuid  the minion's compendium uuid
 */
export async function callForth(actor, uuid) {
  const ui = globalThis.ui;
  if (!actor?.isOwner) return null;
  const call = callForthOf(actor);
  if (!call || typeof call.effect.performSummon !== 'function') {
    ui?.notifications?.warn(t('NoCallForth'));
    return null;
  }
  if (!globalThis.game.user?.can?.('ACTOR_CREATE')) {
    ui?.notifications?.warn(t('NoCreate'));
    return null;
  }
  const Hooks = globalThis.Hooks;
  const pick = (app, element) => {
    const select = element?.querySelector?.('select[name="uuid"]');
    if (!select || ![...select.options].some((o) => o.value === uuid)) return;
    select.value = uuid;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const hook = Hooks?.on?.('renderApplicationV2', pick);
  try {
    return await call.effect.performSummon();
  } catch (err) {
    log.warn('Minions tab: Call Forth failed', err);
    ui?.notifications?.error(t('Failed'));
    return null;
  } finally {
    if (hook !== undefined) Hooks.off('renderApplicationV2', hook);
  }
}

/**
 * Redraw an open sheet's Minions part when the squads change: a squad's pool,
 * a combatant joining or leaving, a summoned creature's Stamina or a token
 * placed or removed. Local, a short wait so a burst draws once.
 */
export function registerMinionsRedraw() {
  const Hooks = globalThis.Hooks;
  if (!Hooks?.on) return;
  let timer = null;
  const redraw = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      for (const app of globalThis.foundry?.applications?.instances?.values?.() ?? []) {
        if (!app?.rendered || !app.options?.classes?.includes?.('chronicle-hero-sheet')) continue;
        if (app.constructor.PARTS?.minions && app.element?.querySelector?.('[data-application-part="minions"]')) {
          app.render({ parts: ['minions'] }).catch?.(() => {});
        }
      }
    }, 120);
  };
  const summoned = (actor) => summonerOfActor(actor) !== null;
  for (const name of ['updateCombatantGroup', 'createCombatantGroup', 'deleteCombatantGroup', 'createCombatant', 'deleteCombatant', 'updateCombatant', 'updateCombat', 'deleteCombat', 'createToken', 'deleteToken']) {
    Hooks.on(name, redraw);
  }
  Hooks.on('updateActor', (actor) => { if (summoned(actor)) redraw(); });
}
