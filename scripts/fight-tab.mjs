/**
 * Chronicle Sync - Chronicle's own Combat tab (Draw Steel)
 *
 * Takes over Foundry's Combat tab under Draw Steel, after the system has put
 * its own tracker there: between fights it offers a sudden fight, the fights
 * planned in Chronicle (the Encounters pane) and practice; before round 1 it
 * settles who goes first; in the fight it is the whole tab. Turns follow the
 * rules in _fight-turns.mjs and run through the system's own turn steps (a
 * turn starts when a combatant's initiative drops, which is where the system
 * pays the heroic resource), so nothing here adds resource itself.
 *
 * Players' writes to the fight go to the answering GM over the module socket
 * and are checked there against who owns what, one at a time; the record of
 * the fight (who went first, the agreed order, raised hands) is a flag on the
 * Combat, which players can read. A practice fight's snapshot is Director
 * knowledge (monsters' Stamina, Malice), so it stays in the GM's own client
 * setting. The world setting `fightTab` (off by default) decides whether the
 * tab is taken over at all; while it is off the system's tracker is never
 * replaced, and the ribbon and flourishes stay away too.
 */

import { APPLY_OPTION, FLAG_SCOPE, MODULE_ID, syncOptions } from './constants.mjs';
import { SOCKET_CHANNEL } from './stash-sync.mjs';
import { isAnsweringGM } from './_stash-relay.mjs';
import { log } from './logger.mjs';
import {
  afterStart, armedNow, entryOf, interjects, mayArm, moveInOrder, newRound, nextUp, normalFight,
  outOfTurnFor, pickSide, playerMayStart, roundOver, sideOf, toggleHand,
} from './_fight-turns.mjs';
import { liveHtml } from './_fight-view.mjs';
import { minionCount, splitMinions, stripOpen, stripStamp, visibleMinions } from './_summons.mjs';
import { drawerView, featuresForFight } from './_malice-features.mjs';
import { escapeHtml } from './_escape-html.mjs';
import { EncountersPane } from './encounters.mjs';
import { toggleExplain } from './fight-explain.mjs';
import {
  automaticStatus, circlesOf, effectEndFor, ENDINGS, expiryFor, mayAddOn, mayChangeEffect,
} from './_fight-effects.mjs';
import { effectRestorePlan, inPracticeFight, isPractice, practiceMessage } from './_fight-practice.mjs';

const FIGHT_FLAG = 'fight';
const MSG_ASK = 'fight:ask';
const DS = 'draw-steel';

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Fight.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Fight.${key}`));

/** Is Chronicle running the Combat tab in this world? */
export function fightTabOn() {
  if (game.system?.id !== DS) return false;
  try {
    return game.settings.get(MODULE_ID, 'fightTab') !== false && game.combats?.isDefaultInitiativeMode !== false;
  } catch {
    return false;
  }
}

// ---- Reading the fight -----------------------------------------------------

export function fightOf(combat) {
  return normalFight(combat?.getFlag?.(FLAG_SCOPE, FIGHT_FLAG));
}

/** The first non-GM owner of an actor counts it as player-owned. */
function playerOwned(actor) {
  return !!actor && game.users.some((u) => !u.isGM && actor.testUserPermission?.(u, 'OWNER'));
}

/**
 * Each turn-taker once: a combatant group (a squad, or a hero and companion)
 * acts as one; anything else acts on its own. Minions a summoner in this
 * fight summoned are not turn-takers: they ride on the summoner's unit as
 * `minions` (see _summons.mjs).
 */
export function unitsOf(combat) {
  const out = [];
  const seenGroups = new Set();
  for (const c of combat.combatants) {
    const group = c.group ?? null;
    if (group) {
      if (seenGroups.has(group.id)) continue;
      seenGroups.add(group.id);
      const members = group.members ? [...group.members] : combat.combatants.filter((x) => x.group?.id === group.id);
      const lead = members.find((m) => m.actor?.type === 'hero') ?? members[0];
      out.push({
        id: group.id, kind: 'group', doc: group, members, lead,
        side: sideOfCombatant(lead),
        left: Math.max(0, Number(group.initiative) || 0), max: 1,
        hidden: members.every((m) => m.hidden),
        down: members.length > 0 && members.every((m) => m.defeated),
      });
      continue;
    }
    out.push({
      id: c.id, kind: 'combatant', doc: c, members: [c], lead: c,
      side: sideOfCombatant(c),
      left: Math.max(0, Number(c.initiative) || 0),
      max: Math.max(1, Number(c.actor?.system?.combat?.turns) || 1),
      hidden: !!c.hidden,
      down: !!c.defeated,
    });
  }
  return splitMinions(out);
}

// ---- Minion strips ---------------------------------------------------------------------

/**
 * Whether each strip is held open or shut by this person's click, by combat
 * and unit. Local to this browser and never written to a document.
 * @type {Map<string, {open: boolean, stamp: string}>}
 */
const stripPins = new Map();
/** Whether each strip was open when last drawn, so a change can play. */
const stripShown = new Map();

const stripKey = (combat, unitId) => `${combat.id}:${unitId}`;

/** The minion this person is pointing at on the map, and whose strip that opens (local, never written). */
let peek = null;

/** The minions of a unit as this person may see them. */
export function minionsFor(unit) {
  return visibleMinions(unit?.minions, !!game.user?.isGM);
}

/** The strip of minions on a unit's card, or null when none stand. */
function stripView(combat, unit, fight, acting, mine) {
  const squads = minionsFor(unit);
  const count = minionCount(squads);
  if (!count) return null;
  const gm = !!game.user?.isGM;
  const stamp = stripStamp(combat.round, fight.taken, unit.id);
  const pin = stripPins.get(stripKey(combat, unit.id));
  const seen = gm || mine;
  return {
    id: unit.id,
    key: stripKey(combat, unit.id),
    count,
    // Draw Steel's rules data gives no cap on how many a summoner may have.
    limit: null,
    open: stripOpen({ acting: acting?.id === unit.id, pin, stamp, peek: peek?.key === stripKey(combat, unit.id) }),
    stamp,
    seen,
    squads: squads.map((r) => ({
      id: r.id, name: r.name, standing: r.standing, total: r.total,
      stamina: seen ? r.stamina : null,
      members: r.members.map((m) => ({ id: m.id, name: m.name, img: m.img, tokenId: m.tokenId, sceneId: m.sceneId, down: m.defeated, peek: peek?.key === stripKey(combat, unit.id) && peek.tokenId === m.tokenId })),
    })),
  };
}

/**
 * Open a summoner's strip because one of its minions is pointed at on the map
 * (or let go, with no token). A click's hold still wins. Only the strip on
 * screen is touched; a redraw reads the same state.
 */
export function peekStrip(combat, unitId, tokenId) {
  const was = peek;
  peek = unitId && tokenId ? { key: stripKey(combat, unitId), tokenId } : null;
  const root = ui.combat?.element?.querySelector?.('.cs-fight');
  if (!root || (!was && !peek)) return;
  for (const chip of root.querySelectorAll('.cs-fmn-chip.is-peek')) chip.classList.remove('is-peek');
  if (peek) {
    const chip = [...root.querySelectorAll(`.cs-fmn[data-unit="${CSS.escape(unitId)}"] .cs-fmn-chip[data-token]`)].find((c) => c.dataset.token === tokenId);
    chip?.classList.add('is-peek');
  }
  // Fold what was opened by pointing only; the rest keep to their own state.
  const keys = new Set([was?.key, peek?.key].filter(Boolean));
  const fight = fightOf(combat);
  const acting = actingUnit(combat, unitsOf(combat));
  for (const key of keys) {
    const id = key.slice(combat.id.length + 1);
    const strip = root.querySelector(`.cs-fmn[data-unit="${CSS.escape(id)}"]`);
    if (!strip) continue;
    const open = stripOpen({ acting: acting?.id === id, pin: stripPins.get(key), stamp: stripStamp(combat.round, fight.taken, id), peek: peek?.key === key });
    setStrip(strip, open);
    stripShown.set(key, open);
  }
}

/** Hold a unit's strip open or shut until the summoner's next turn starts. */
function pinStrip(combat, unitId, open) {
  const fight = fightOf(combat);
  stripPins.set(stripKey(combat, unitId), { open, stamp: stripStamp(combat.round, fight.taken, unitId) });
}

/** Pan to a minion's token and mark it for a moment, on this screen only. */
function showMinion(tokenId, sceneId) {
  if (!canvas?.ready || canvas.scene?.id !== sceneId) return;
  const token = canvas.tokens?.get(tokenId);
  if (!token || !token.visible) return;
  const reduce = !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  canvas.animatePan({ x: token.center.x, y: token.center.y, duration: reduce ? 0 : 400 });
  // Hover is Foundry's own local highlight: nothing is selected or sent.
  token.hover = true;
  token.renderFlags?.set?.({ refreshState: true });
  setTimeout(() => {
    token.hover = false;
    token.renderFlags?.set?.({ refreshState: true });
  }, 1600);
}

function sideOfCombatant(c) {
  const actor = c?.actor;
  const friendly = (c?.token?.disposition ?? actor?.prototypeToken?.disposition) === CONST.TOKEN_DISPOSITIONS.FRIENDLY;
  return sideOf({ type: actor?.type, friendly, playerOwned: playerOwned(actor) });
}

/** The units that count for turns (see entryOf: hidden ones have not joined, downed ones are out). */
export function turnEntries(units) {
  return units.map(entryOf).filter(Boolean);
}

/** A unit's name as this user may see it: a hidden one is not named to players. */
function unitName(unit, gm) {
  if (!unit) return '';
  if (unit.hidden && !gm) return t('Unseen');
  return unit.kind === 'group' ? (unit.doc.name || unit.lead?.name || '') : (unit.lead?.name ?? '');
}

export function actingUnit(combat, units) {
  const cur = combat.combatant;
  if (!cur || combat.turn == null) return null;
  return units.find((u) => u.members.includes(cur)) ?? null;
}

export function ownsUnit(user, unit) {
  if (!user || !unit) return false;
  if (user.isGM) return true;
  return unit.side === 'heroes' && unit.members.some((m) => m.actor?.testUserPermission?.(user, 'OWNER'));
}

/** The first triggered ability on the actor that lets it go when a turn ends. */
export function interjectAbility(actor) {
  for (const item of actor?.items ?? []) {
    if (item.type !== 'ability') continue;
    if (interjects({ type: item.system?.type, trigger: item.system?.trigger })) return item;
  }
  return null;
}

/** Heroes who may go straight after the hero whose turn just ended. */
function goNextList(combat, units, fight) {
  if (actingUnit(combat, units)) return [];
  const ended = fight.taken[fight.taken.length - 1];
  const endedUnit = units.find((u) => u.id === ended);
  if (!endedUnit || endedUnit.side !== 'heroes') return [];
  const out = [];
  for (const u of units) {
    if (u.id === ended || u.side !== 'heroes' || u.left <= 0 || u.hidden || u.down) continue;
    const ability = interjectAbility(u.lead?.actor);
    if (ability) out.push({ unit: u, ability });
  }
  return out;
}

// ---- The view model ----------------------------------------------------------

/** A hero's numbers a fight turns on, or null for anything that is not a Draw Steel hero. */
export function heroSheet(actor) {
  const s = actor?.system;
  if (actor?.type !== 'hero' || !s?.hero) return null;
  return {
    res: s.hero.primary?.value ?? 0,
    resLabel: s.hero.primary?.label || t('Resource'),
    surges: s.hero.surges ?? 0,
    rec: s.recoveries?.value ?? 0,
    recMax: s.recoveries?.max ?? 0,
    vic: s.hero.victories ?? 0,
  };
}

function stamina(actor) {
  const st = actor?.system?.stamina;
  return st && Number.isFinite(Number(st.max)) ? { value: st.value ?? 0, max: st.max } : null;
}

// ---- Practice is the Director's alone -------------------------------------------------

/** Is a chat message part of a practice fight: marked, or spoken by a creature in one? */
export function practiceChat(message) {
  if (practiceMessage(message, FLAG_SCOPE)) return true;
  let actor = null;
  try { actor = message?.speakerActor ?? ChatMessage.getSpeakerActor?.(message?.speaker) ?? null; } catch { actor = null; }
  return !!actor && inPracticeFight(actor, game.combats ?? [], FLAG_SCOPE, { setUp: true });
}

/**
 * The system hands a "save ends" save to the hero's player at the end of the
 * hero's turn, which would open its dialog on their screen. In practice the
 * Director rolls it, as the system does when no player is online.
 */
function holdPracticeSaves() {
  const manager = globalThis.ds?.applications?.apps?.SavingThrowManager;
  if (!game.user?.isGM || typeof manager?.delegateSavingThrow !== 'function' || manager._csPractice) return;
  const original = manager.delegateSavingThrow;
  manager.delegateSavingThrow = async function delegateSavingThrow(effect, ...rest) {
    const actor = effect?.target ?? effect?.parent;
    if (actor && inPracticeFight(actor, game.combats ?? [], FLAG_SCOPE)) {
      const message = await effect.system.rollSave();
      return !!message?.rolls?.[0]?.product;
    }
    return original.call(this, effect, ...rest);
  };
  manager._csPractice = true;
}

// ---- Effects ------------------------------------------------------------------

/** CONFIG.statusEffects as a list, with names in this person's language. */
export function statusList() {
  return Object.values(CONFIG.statusEffects ?? {}).filter((s) => s?.id)
    .map((s) => ({ id: s.id, name: game.i18n.localize(s.name ?? s.id), img: s.img ?? '', order: s.order, hud: s.hud }));
}

/** The statuses a person can put on from the picker: the system's conditions first. */
export function pickableStatuses() {
  return statusList().filter((s) => !automaticStatus(s))
    .sort((a, b) => (a.order ?? 3) - (b.order ?? 3) || a.name.localeCompare(b.name));
}

/** The actor an effect came from: its origin is the actor, or an item on it. */
export function sourceActor(effect) {
  if (!effect?.origin) return null;
  let doc = null;
  try { doc = fromUuidSync(effect.origin); } catch { return null; }
  if (!doc) return null;
  return doc.documentName === 'Actor' ? doc : (doc.actor ?? (doc.parent?.documentName === 'Actor' ? doc.parent : null));
}

/**
 * The circles for one creature in this fight. Who caused an effect is named
 * only when this person may see them: a hidden combatant stays unnamed.
 */
export function circlesFor(actor, combat) {
  const gm = !!game.user?.isGM;
  const plain = [];
  for (const e of actor?.temporaryEffects ?? []) {
    if (e.disabled || e.isSuppressed) continue;
    const src = sourceActor(e);
    const srcIn = src ? combat?.combatants?.find((c) => c.actor === src || c.actor?.id === src.id) : null;
    // Players see the name only of a creature shown in this fight.
    const by = src && src !== actor && (gm ? true : (srcIn && !srcIn.hidden)) ? (srcIn?.name || src.name) : '';
    plain.push({ id: e.id, name: e.name, img: e.img, statuses: e.statuses, expiry: e.duration?.expiry, by });
  }
  return circlesOf(plain, statusList());
}

export function buildView(combat) {
  const user = game.user;
  const gm = !!user?.isGM;
  const fight = fightOf(combat);
  const units = unitsOf(combat);
  const entries = turnEntries(units);
  const acting = actingUnit(combat, units);
  const pick = acting ? null : pickSide(entries, fight);
  const next = acting ? null : nextUp(entries, fight);
  const over = !acting && roundOver(entries);

  const stateOf = (u) => {
    if (acting?.id === u.id) return 'acting';
    if (u.down) return 'down';
    if (u.left <= 0) return 'done';
    return 'ready';
  };
  const heroOrder = [...fight.order.heroes, ...units.filter((u) => u.side === 'heroes').map((u) => u.id)];
  const heroUnits = units.filter((u) => u.side === 'heroes' && (gm || !u.hidden))
    .sort((a, b) => heroOrder.indexOf(a.id) - heroOrder.indexOf(b.id));

  const heroes = heroUnits.map((u) => {
    const actor = u.lead?.actor;
    const mine = ownsUnit(user, u);
    const state = stateOf(u);
    const canPick = !acting && state === 'ready' && pick === 'heroes';
    return {
      id: u.id,
      name: unitName(u, gm),
      img: u.lead?.img || actor?.img || '',
      mine,
      hand: fight.hands.includes(u.id),
      stamina: mine ? stamina(actor) : null,
      sheet: heroSheet(actor) ? { ...heroSheet(actor) } : null,
      effects: circlesFor(actor, combat),
      state,
      minions: stripView(combat, u, fight, acting, mine),
      canGo: mine && canPick,
      canOverride: gm && !acting && state === 'ready' && !canPick,
    };
  });
  for (const h of heroes) if (!h.mine && h.sheet) h.sheet = null;

  const foes = units.filter((u) => u.side === 'foes' && (gm || !u.hidden)).map((u) => ({
    id: u.id,
    name: unitName(u, gm),
    hidden: u.hidden,
    state: stateOf(u),
    canGo: gm && !acting && stateOf(u) === 'ready' && pick === 'foes',
    canOverride: gm && !acting && stateOf(u) === 'ready' && pick !== 'foes',
    minions: stripView(combat, u, fight, acting, ownsUnit(user, u)),
    members: u.members.filter((m) => !m.defeated && (gm || !m.hidden)).map((m) => ({
      name: m.name, value: m.actor?.system?.stamina?.value ?? 0, max: m.actor?.system?.stamina?.max ?? 0,
      effects: circlesFor(m.actor, combat),
    })),
  }));

  const goNext = goNextList(combat, units, fight)
    .filter(({ unit }) => ownsUnit(user, unit))
    .map(({ unit, ability }) => ({ id: unit.id, name: unit.lead?.name ?? '', img: unit.lead?.img ?? '', why: ability.name }));

  const notes = [];
  if (fight.practice) notes.push(t('PracticeNote'));

  if (fight.armed) {
    const armedUnit = units.find((u) => u.id === fight.armed.id);
    const after = units.find((u) => u.id === fight.armed.after);
    if (armedUnit && after && (gm || ownsUnit(user, armedUnit))) {
      notes.push(t('ArmedNote', { name: armedUnit.lead?.name ?? '', after: after.lead?.name ?? '' }));
    }
  }

  return {
    gm,
    practice: !!fight.practice,
    title: combat.name || t('Fight'),
    round: combat.round,
    pick,
    next,
    roundOver: over,
    acting: acting ? {
      id: acting.id,
      name: unitName(acting, gm),
      mine: ownsUnit(user, acting),
      canEnd: ownsUnit(user, acting),
    } : null,
    heroes,
    foes,
    goNext,
    notes,
    tokens: game.actors?.heroTokens?.value ?? null,
    malice: game.actors?.malice?.value ?? null,
    maliceNext: gm ? maliceNextRound(combat) : null,
    maliceOpen: gm ? openFeatures : null,
    maliceFeatures: gm ? maliceFeaturesView(combat) : null,
  };
}

// ---- Malice features (Director only, read only) ------------------------------

const FEATURES_PATH = '/systems/drawsteel/data/malice-features.json';
const FEATURES_CACHE_MS = 30_000;
const FEATURES_RETRY_MS = 600_000;
let getChronicleApi = () => null;
// Names of the feature folds the Director has opened; the tab redraws often.
const openFeatures = new Set();
let featuresRead = null;
let featuresLoading = false;

/** Read the features with the GM's key, at most once in 30 s; a failure leaves nothing to show. */
function loadMaliceFeatures() {
  if (!game.user?.isGM) return;
  if (featuresLoading || (featuresRead && Date.now() - featuresRead.at < FEATURES_CACHE_MS)) return;
  const api = getChronicleApi();
  if (!api?.get) return;
  featuresLoading = true;
  api.get(FEATURES_PATH)
    .then((raw) => (Array.isArray(raw) ? raw : (Array.isArray(raw?.data) ? raw.data : [])))
    .catch(() => null)
    .then((read) => {
      // A failed read (an older Chronicle has no route) waits ten minutes, not 30 s.
      const list = read ?? [];
      const at = read ? Date.now() : Date.now() + FEATURES_RETRY_MS - FEATURES_CACHE_MS;
      const changed = JSON.stringify(list) !== JSON.stringify(featuresRead?.list ?? []);
      featuresRead = { at, list };
      featuresLoading = false;
      if (changed && fightTabOn()) ui.combat?.render();
    });
}

/** The folds' sections for the foes in this fight, or null when there is nothing to show. */
function maliceFeaturesView(combat) {
  if (!game.user?.isGM) return null;
  loadMaliceFeatures();
  if (!featuresRead?.list.length) return null;
  const creatures = combat.combatants
    .filter((c) => c.actor && c.actor.type !== 'hero' && c.actor.system?.monster)
    .map((c) => ({ keywords: [...(c.actor.system.monster.keywords ?? [])], level: c.actor.system.monster.level }));
  const sections = featuresForFight(featuresRead.list, creatures, game.actors?.malice?.value ?? null);
  return drawerView(sections, { basic: t('MaliceBasic'), cost: (n) => t('MaliceCost', { n }) });
}

/**
 * The Malice the next round brings, as the system adds it: the new round's
 * number plus each living player-owned hero in the fight.
 */
function maliceNextRound(combat) {
  const alive = combat.combatants.filter((c) => c.actor?.type === 'hero' && c.hasPlayerOwner && !c.actor.statuses?.has?.('dead')).length;
  return (Number(combat.round) || 0) + 1 + alive;
}

// ---- Writing the fight (answering GM only) ---------------------------------------

async function setFight(combat, fight) {
  await combat.setFlag(FLAG_SCOPE, FIGHT_FLAG, fight);
}

/** Start a unit's turn through the system's own step: its initiative drops by one. */
async function startTurn(combat, unitId, { outOfTurn = false } = {}) {
  const units = unitsOf(combat);
  const u = units.find((x) => x.id === unitId);
  if (!u || u.left <= 0) return;
  if (u.kind === 'group') {
    const first = u.members.find((m) => Number(m.initiative) > 0) ?? u.members[0];
    const turn = combat.turns.findIndex((c) => c === first);
    await u.doc.update({ initiative: u.left - 1 });
    if (turn >= 0) await combat.update({ turn }, { direction: 1 });
  } else {
    await u.doc.update({ initiative: u.left - 1 });
    const turn = combat.turns.findIndex((c) => c === u.doc);
    if (turn >= 0) await combat.update({ turn }, { direction: 1 });
  }
  await setFight(combat, afterStart(fightOf(combat), unitId, { outOfTurn }));
}

async function endTurn(combat) {
  const units = unitsOf(combat);
  const was = actingUnit(combat, units);
  await combat.endTurn();
  if (!was) return;
  const fresh = unitsOf(combat);
  const armed = armedNow(turnEntries(fresh), fightOf(combat), was.id);
  if (armed) await startTurn(combat, armed, { outOfTurn: true });
}

async function nextRound(combat) {
  await combat.nextRound();
  await setFight(combat, newRound(fightOf(combat)));
}

/** Can this user start this unit now? The GM always can; a player by the rules in playerMayStart. */
function mayStart(user, combat, unitId) {
  if (user?.isGM) return true;
  const units = unitsOf(combat);
  const u = units.find((x) => x.id === unitId);
  if (!u || u.down) return false;
  const fight = fightOf(combat);
  return playerMayStart({
    owns: ownsUnit(user, u),
    side: u.side,
    left: u.left,
    someoneActing: !!actingUnit(combat, units),
    pick: pickSide(turnEntries(units), fight),
    canGoNext: goNextList(combat, units, fight).some((g) => g.unit.id === unitId),
  });
}

// Asks are answered one at a time: each reads the fight, then writes it, and
// two at once would both read the same record and one write would be lost.
let answering = Promise.resolve();
function answerInTurn(ask, user) {
  const run = answering.then(() => answer(ask, user));
  answering = run.catch(() => {});
  return run;
}

/** Carry out one ask, after checking who sent it. */
async function answer(ask, user) {
  if (!fightTabOn()) return;
  const combat = game.combats.get(ask.combatId);
  if (!combat || !user) return;
  const units = unitsOf(combat);
  const unit = units.find((u) => u.id === ask.id);
  switch (ask.op) {
    case 'start': {
      const ok = mayStart(user, combat, ask.id);
      if (!ok) return;
      await startTurn(combat, ask.id, { outOfTurn: outOfTurnFor(ok, user.isGM, ask.out) });
      return;
    }
    case 'gonext': {
      if (mayStart(user, combat, ask.id) !== 'out' && !user.isGM) return;
      await startTurn(combat, ask.id, { outOfTurn: true });
      return;
    }
    case 'end': {
      const acting = actingUnit(combat, units);
      if (!acting || !ownsUnit(user, acting)) return;
      await endTurn(combat);
      return;
    }
    case 'hand': {
      if (!unit || !ownsUnit(user, unit)) return;
      const f = fightOf(combat);
      await setFight(combat, { ...f, hands: toggleHand(f.hands, unit.id) });
      return;
    }
    case 'order': {
      if (!unit || unit.side !== 'heroes' || !ownsUnit(user, unit)) return;
      const f = fightOf(combat);
      const ids = units.filter((u) => u.side === 'heroes').map((u) => u.id);
      const base = [...f.order.heroes.filter((x) => ids.includes(x)), ...ids.filter((x) => !f.order.heroes.includes(x))];
      const before = ids.includes(ask.before) ? ask.before : null;
      await setFight(combat, { ...f, order: { ...f.order, heroes: moveInOrder(base, unit.id, before) } });
      return;
    }
    case 'arm': {
      // Set ahead: go straight after a named hero, with an ability that allows it.
      const after = units.find((u) => u.id === ask.after);
      if (!unit || !mayArm(
        { id: unit.id, owns: ownsUnit(user, unit), side: unit.side, hasAbility: !!interjectAbility(unit.lead?.actor) },
        after && !after.down ? { id: after.id, side: after.side, left: after.left } : null,
      )) return;
      await setFight(combat, { ...fightOf(combat), armed: { id: unit.id, after: after.id } });
      return;
    }
    case 'disarm': {
      const f = fightOf(combat);
      const armedUnit = units.find((u) => u.id === f.armed?.id);
      if (!f.armed || !ownsUnit(user, armedUnit)) return;
      await setFight(combat, { ...f, armed: null });
      return;
    }
    case 'round':
      if (user.isGM) await nextRound(combat);
      return;
    case 'fxon':
      await effectOn(combat, units, unit, user, ask);
      return;
    case 'fxoff':
    case 'fxend':
      await effectChange(combat, user, ask);
      return;
    default:
  }
}

/**
 * Put an effect on one creature of a unit, the way the system's own toggle
 * does (so its ending and start are the system's), naming who caused it:
 * whoever is acting, when this person may act for them.
 */
async function effectOn(combat, units, unit, user, ask) {
  if (!unit || !mayAddOn({ gm: user.isGM, ownsTarget: ownsUnit(user, unit), side: unit.side })) return;
  const member = unit.members.find((m) => m.id === ask.member) ?? (unit.members.length === 1 ? unit.members[0] : null);
  const actor = member?.actor;
  const status = pickableStatuses().find((s) => s.id === ask.status);
  if (!actor || !status || !ENDINGS.includes(ask.end)) return;
  const acting = actingUnit(combat, units);
  const by = acting && ownsUnit(user, acting) ? acting.lead?.actor : null;
  const had = actor.effects.find((e) => e.statuses?.size === 1 && e.statuses.has(status.id));
  if (had) {
    await setEnding(had, ask.end, member);
    return;
  }
  const made = await actor.toggleStatusEffect(status.id, { active: true, effectEnd: effectEndFor(ask.end) });
  if (by && by !== actor && made?.documentName === 'ActiveEffect') await made.update({ origin: by.uuid });
}

async function setEnding(effect, end, member) {
  const update = { 'duration.expiry': expiryFor(end) ?? '' };
  const start = end === 'none' ? null : CONFIG.ActiveEffect.documentClass?.getEffectStart?.();
  if (start) update.start = { ...start, combatant: member?.id ?? null };
  await effect.update(update);
}

/** Take an effect off, or change how it ends, after checking who asked. */
async function effectChange(combat, user, ask) {
  const member = combat.combatants.get(ask.member);
  const effect = member?.actor?.effects?.get(ask.effect);
  if (!effect) return;
  // Players never reach a creature they cannot see in the fight.
  if (!user.isGM && (member.hidden || member.defeated)) return;
  const may = mayChangeEffect({
    gm: user.isGM,
    ownsTarget: !!member.actor.testUserPermission?.(user, 'OWNER'),
    ownsSource: !!sourceActor(effect)?.testUserPermission?.(user, 'OWNER'),
  });
  if (!may) return;
  if (ask.op === 'fxoff') await effect.delete();
  else if (ENDINGS.includes(ask.end)) await setEnding(effect, ask.end, member);
}

/** Ask the answering GM to do something to the fight; the GM's own asks run here. */
export async function ask(combat, op, data = {}) {
  const msg = { type: MSG_ASK, combatId: combat.id, op, ...data };
  if (isAnsweringGM(game.user, game.users?.activeGM)) {
    try { await answerInTurn(msg, game.user); } catch (err) { log.warn('Fight: could not carry that out', err); ui.notifications?.error(t('Failed')); }
    return;
  }
  if (!game.users?.activeGM) { ui.notifications?.warn(t('NoGM')); return; }
  game.socket.emit(SOCKET_CHANNEL, msg);
}

/** Listen for players' asks. Called once at ready on every client. */
export function registerFightSocket() {
  // With the tab off, nothing listens: no player ask can reach the fight.
  if (!fightTabOn()) return;
  game.socket.on(SOCKET_CHANNEL, (data, senderId) => {
    if (data?.type !== MSG_ASK || typeof data.op !== 'string' || typeof data.combatId !== 'string') return;
    if (!isAnsweringGM(game.user, game.users?.activeGM)) return;
    const user = game.users.get(senderId);
    answerInTurn(data, user).catch((err) => log.warn('Fight: could not carry out a player ask', err));
  });
  // The tab shows sheet numbers, Malice and hero tokens: redraw when those move.
  const redraw = foundry.utils.debounce(() => { if (fightTabOn()) ui.combat?.render(); }, 80);
  Hooks.on('updateActor', (actor) => { if (game.combat?.combatants?.some((c) => c.actor === actor)) redraw(); });
  Hooks.on('updateSetting', (setting) => { if ([`${DS}.malice`, `${DS}.heroTokens`].includes(setting?.key)) redraw(); });
  Hooks.on('createActiveEffect', redraw);
  Hooks.on('updateActiveEffect', redraw);
  // A squad's pooled Stamina lives on its group, not on an actor.
  Hooks.on('updateCombatantGroup', redraw);
  // A message spoken by a creature in a practice fight (its rolls, ability
  // cards, saves), and the practice's d10 for who goes first, is whispered to
  // Directors and marked, on whichever client makes it, so players never see
  // it and nothing of it reaches Chronicle.
  Hooks.on('preCreateChatMessage', (message, _data, options, userId) => {
    if (userId !== game.user?.id || options?.chronicleSync || !practiceChat(message)) return;
    const gms = game.users.filter((u) => u.isGM).map((u) => u.id);
    message.updateSource({ whisper: gms, blind: false, flags: { [FLAG_SCOPE]: { practice: true } } });
  });
  holdPracticeSaves();
  Hooks.on('deleteActiveEffect', redraw);
}

// ---- Between fights and before round 1 -----------------------------------------

/** Everyone in sight on the current scene joins a fight that starts now (or a practice one). */
async function suddenFight({ practice = false } = {}) {
  const scene = canvas?.scene;
  if (!scene) return;
  const tokens = scene.tokens.filter((d) => !d.hidden && d.actor);
  if (!tokens.length) { ui.notifications?.warn(t('NobodyInSight')); return; }
  const combat = await getDocumentClass('Combat').create({ scene: scene.id, active: true });
  await combat.createEmbeddedDocuments('Combatant', tokens.map((d) => ({ tokenId: d.id, sceneId: scene.id, actorId: d.actorId, hidden: false })));
  if (practice) await setFight(combat, { ...fightOf(combat), practice: true });
}

/**
 * Who goes first: a d10 for the table, heroes on the party's lowest threshold
 * or higher, as the system's own roll counts it (10 with no heroes in).
 */
async function rollFirst(combat) {
  const roll = await new Roll('1d10').evaluate();
  const heroes = combat.combatants.filter((c) => c.actor?.type === 'hero').map((c) => c.actor);
  const threshold = heroes.reduce((n, a) => Math.min(n, Number(a.system?.combat?.initiativeThreshold) || 10), 10);
  const first = roll.total >= threshold ? 'heroes' : 'foes';
  const flags = isPractice(combat, FLAG_SCOPE) ? { [FLAG_SCOPE]: { practice: true } } : undefined;
  await roll.toMessage({ flavor: t(first === 'heroes' ? 'RolledHeroes' : 'RolledDirector'), flags }, { messageMode: 'public' });
  await setFight(combat, { ...fightOf(combat), first });
}

const SNAP_SETTING = 'practiceSnapshots';

function snapshots() {
  try { return { ...(game.settings.get(MODULE_ID, SNAP_SETTING) ?? {}) }; } catch { return {}; }
}

async function keepSnapshot(combatId, snap) {
  const all = snapshots();
  if (snap) all[combatId] = snap; else delete all[combatId];
  // Snapshots of fights that no longer exist go too.
  for (const id of Object.keys(all)) if (!game.combats.get(id)) delete all[id];
  await game.settings.set(MODULE_ID, SNAP_SETTING, all);
}

/** What a practice fight puts back when it ends. */
function practiceSnapshot(combat) {
  const actors = {};
  for (const c of combat.combatants) {
    const a = c.actor;
    if (!a || actors[a.uuid]) continue;
    const s = a.system ?? {};
    actors[a.uuid] = {
      stamina: s.stamina?.value ?? null,
      temporary: s.stamina?.temporary ?? null,
      recoveries: s.recoveries?.value ?? null,
      resource: s.hero?.primary?.value ?? null,
      surges: s.hero?.surges ?? null,
      victories: s.hero?.victories ?? null,
      effects: a.effects.map((e) => e.toObject()),
    };
  }
  return { actors, tokens: game.actors?.heroTokens?.value ?? null, malice: game.actors?.malice?.value ?? null };
}

async function restorePractice(snap) {
  for (const [uuid, v] of Object.entries(snap?.actors ?? {})) {
    const a = await fromUuid(uuid);
    if (!a) continue;
    const update = {};
    if (v.stamina != null) update['system.stamina.value'] = v.stamina;
    if (v.temporary != null) update['system.stamina.temporary'] = v.temporary;
    if (v.recoveries != null) update['system.recoveries.value'] = v.recoveries;
    if (v.resource != null) update['system.hero.primary.value'] = v.resource;
    if (v.surges != null) update['system.hero.surges'] = v.surges;
    if (v.victories != null) update['system.hero.victories'] = v.victories;
    // Back to what Chronicle already has, so nothing is pushed.
    if (Object.keys(update).length) await a.update(update, syncOptions({ [APPLY_OPTION]: true }));
    // Effects go back too: gained ones go, lost ones return, changed ones get their ending back.
    if (Array.isArray(v.effects)) {
      const plan = effectRestorePlan(v.effects, a.effects.map((e) => ({ id: e.id, duration: e._source?.duration, start: e._source?.start, disabled: e._source?.disabled })));
      const opts = syncOptions({ [APPLY_OPTION]: true });
      if (plan.remove.length) await a.deleteEmbeddedDocuments('ActiveEffect', plan.remove, opts);
      if (plan.add.length) await a.createEmbeddedDocuments('ActiveEffect', plan.add, { ...opts, keepId: true });
      if (plan.reset.length) await a.updateEmbeddedDocuments('ActiveEffect', plan.reset, opts);
    }
  }
  if (snap?.tokens != null) await game.settings.set(DS, 'heroTokens', { value: snap.tokens });
  if (snap?.malice != null) await game.settings.set(DS, 'malice', { value: snap.malice });
}

/** Begin round 1; a practice fight first notes what it will put back. */
async function beginFight(combat) {
  const f = fightOf(combat);
  if (!f.first) return;
  if (f.practice) await keepSnapshot(combat.id, practiceSnapshot(combat));
  await combat.startCombat();
}

/** End the fight for everyone, once the Director has said yes. */
export async function endFight(combat) {
  const practice = fightOf(combat).practice && combat.started;
  // Only the browser that began a practice holds what to put back; ending
  // it anywhere else would leave the sheets as the practice left them.
  if (practice && !snapshots()[combat.id]) {
    ui.notifications?.warn(t('PracticeNoSnapshot'), { permanent: true });
    return;
  }
  const ok = await foundry.applications.api.DialogV2.confirm({
    window: { title: t(practice ? 'EndPractice' : 'EndFight') },
    content: `<p>${escapeHtml(t(practice ? 'EndPracticeAsk' : 'EndFightAsk'))}</p>`,
  });
  if (!ok) return;
  if (practice) {
    await restorePractice(snapshots()[combat.id]);
    // Back to before round 1, so deleting it is not the end of an encounter:
    // the system then resets no Malice and asks for no Victories.
    await combat.update({ round: 0, turn: null });
    await keepSnapshot(combat.id, null);
  }
  await combat.delete();
  if (practice) ui.notifications?.info(t('PracticeOver'));
}

function prepHtml(combat) {
  const f = fightOf(combat);
  const units = unitsOf(combat);
  const heroes = units.filter((u) => u.side === 'heroes').length;
  const foes = units.filter((u) => u.side === 'foes');
  const shown = foes.filter((u) => !u.hidden).length;
  const firstWords = f.first ? t(f.first === 'heroes' ? 'HeroesFirst' : 'DirectorFirst') : t('NotDecided');
  return `<header class="cs-fhead"><div><b>${escapeHtml(combat.name || t('Fight'))}</b><small>${escapeHtml(t(f.practice ? 'PracticeSub' : 'BeforeRound1'))}</small></div>`
    + `<button type="button" class="cs-fquiet" data-fight="endfight">${escapeHtml(t('Cancel'))}</button></header>`
    + `<div class="cs-fband"><div class="cs-fchecks">`
    + `<div class="ok">${escapeHtml(t('HeroesIn', { n: heroes }))}</div>`
    + `<div class="ok">${escapeHtml(t('FoesIn', { n: foes.length, shown }))}</div>`
    + `<div class="${f.first ? 'ok' : 'no'}">${escapeHtml(t('WhoFirst', { who: firstWords }))}</div></div>`
    + `<div class="cs-facts"><button type="button" class="cs-fbtn" data-fight="rollfirst">${escapeHtml(t('RollFirst'))}</button>`
    + `<button type="button" class="cs-fquiet" data-fight="first" data-side="heroes">${escapeHtml(t('HeroesFirst'))}</button>`
    + `<button type="button" class="cs-fquiet" data-fight="first" data-side="foes">${escapeHtml(t('DirectorFirst'))}</button></div>`
    + `<label class="cs-fswitch"><input type="checkbox" data-fight="practice"${f.practice ? ' checked' : ''}> ${escapeHtml(t('PracticeSwitch'))}</label>`
    + `</div><div class="cs-ffoot"><button type="button" class="cs-fbtn go" data-fight="begin"${f.first ? '' : ' disabled'}>${escapeHtml(t('Begin'))}</button></div>`;
}

// ---- The tab --------------------------------------------------------------------

/** Draw the tab's body into `root` for the tab's viewed combat. */
function draw(app, root) {
  const gm = !!game.user?.isGM;
  // A practice fight is the Director's alone: players see no fight at all.
  const combat = !gm && isPractice(app.viewed, FLAG_SCOPE) ? null : app.viewed;
  app._csEncounters?.destroy?.();
  app._csEncounters = null;
  if (!combat) {
    if (!gm) { root.innerHTML = `<header class="cs-fhead"><div><b>${escapeHtml(t('Combat'))}</b></div></header><p class="cs-fmuted cs-fpad">${escapeHtml(t('NoFight'))}</p>`; return; }
    root.innerHTML = `<header class="cs-fhead"><div><b>${escapeHtml(t('Combat'))}</b></div></header>`
      + `<div class="cs-fidle"><button type="button" class="cs-fbtn go wide" data-fight="sudden">${escapeHtml(t('SuddenFight'))}</button>`
      + `<p class="cs-fmuted">${escapeHtml(t('SuddenHint'))}</p>`
      + `<button type="button" class="cs-fbtn wide" data-fight="practice">${escapeHtml(t('PracticeFight'))}</button>`
      + `<p class="cs-fmuted">${escapeHtml(t('PracticeHint'))}</p><div class="cs-ftab">${escapeHtml(t('Planned'))}</div>`
      // The Encounters pane brings its own look from Table tools' styles.
      + `<div class="cs-fplanned chronicle-dm-screen"><div class="dms" data-fight-planned></div></div></div>`;
    const pane = new EncountersPane(app._csGetApi ?? (() => null));
    pane.mount(root.querySelector('[data-fight-planned]'));
    app._csEncounters = pane;
    return;
  }
  if (!combat.started) {
    root.innerHTML = gm ? prepHtml(combat)
      : `<header class="cs-fhead"><div><b>${escapeHtml(combat.name || t('Fight'))}</b></div></header><p class="cs-fmuted cs-fpad">${escapeHtml(t('AboutToStart'))}</p>`;
    return;
  }
  const view = buildView(combat);
  root.innerHTML = liveHtml(view, t);
  playStrips(root, combat, view);
}

/**
 * A strip that opened or folded since it was last drawn (its summoner's turn
 * started or ended) is drawn in its old state first and then flipped, so it
 * moves instead of jumping.
 */
function playStrips(root, combat, view) {
  const live = new Set();
  for (const card of [...view.heroes, ...view.foes]) {
    const m = card.minions;
    if (!m) continue;
    live.add(m.key);
    const was = stripShown.get(m.key);
    stripShown.set(m.key, m.open);
    if (was === undefined || was === m.open) continue;
    const strip = root.querySelector(`.cs-fmn[data-unit="${CSS.escape(m.id)}"]`);
    if (!strip) continue;
    setStrip(strip, was);
    requestAnimationFrame(() => requestAnimationFrame(() => setStrip(strip, m.open)));
  }
  for (const key of [...stripShown.keys()]) if (key.startsWith(`${combat.id}:`) && !live.has(key)) stripShown.delete(key);
}

async function onClick(app, ev) {
  const b = ev.target.closest?.('[data-fight]');
  if (!b || b.disabled || b.tagName === 'INPUT') return;
  const op = b.dataset.fight;
  const combat = app.viewed;
  try {
    switch (op) {
      case 'sudden': await suddenFight(); break;
      case 'practice': await suddenFight({ practice: true }); break;
      case 'explain': toggleExplain(); break;
      case 'rollfirst': if (combat) await rollFirst(combat); break;
      case 'first': if (combat) await setFight(combat, { ...fightOf(combat), first: b.dataset.side }); break;
      case 'begin': if (combat) await beginFight(combat); break;
      case 'endfight': if (combat) await endFight(combat); break;
      case 'minions': foldMinions(app, combat, b); break;
      case 'minion': showMinion(b.dataset.token, b.dataset.scene); break;
      case 'adjust': await adjust(combat, b.dataset.id, b.dataset.k, Number(b.dataset.d)); break;
      case 'start': case 'gonext': case 'end': case 'hand': case 'round':
        if (combat) await ask(combat, op, { id: b.dataset.id, out: b.dataset.out === '1' });
        break;
      default:
    }
  } catch (err) {
    log.warn('Fight: a click failed', err);
    ui.notifications?.error(t('Failed'));
  }
}

/** A click on the strip's line: flip it here, and keep it so until the summoner's next turn. */
function foldMinions(app, combat, button) {
  if (!combat) return;
  const open = button.getAttribute('aria-expanded') !== 'true';
  pinStrip(combat, button.dataset.id, open);
  setStrip(button.closest('.cs-fmn'), open);
  stripShown.set(stripKey(combat, button.dataset.id), open);
}

/** Put a strip in the open or folded state; the stylesheet plays the move. */
function setStrip(strip, open) {
  if (!strip) return;
  strip.classList.toggle('is-open', open);
  strip.querySelector('.cs-fmn-fold')?.setAttribute('aria-expanded', String(open));
  const body = strip.querySelector('.cs-fmn-body');
  if (body) body.inert = !open;
}

/** The Director gives or takes back a hero token, or adds or spends Malice. */
export async function adjustPool(pool, d) {
  if (!game.user?.isGM || !Number.isFinite(d)) return;
  const key = pool === 'malice' ? 'malice' : 'heroTokens';
  const now = Number(game.actors?.[key]?.value);
  if (!Number.isFinite(now)) return;
  await game.settings.set(DS, key, { value: Math.max(0, now + d) });
}

/** The fight the Combat tab is on, started or not. */
const viewedFight = () => globalThis.ui?.combat?.viewed ?? game.combats?.viewed ?? game.combats?.active ?? null;

/**
 * What the Combat tab shows before a fight starts (sudden, practice, the
 * planned ones, and getting one ready), drawn into `root` with its own
 * clicks, for the one screen. Draw it again when a fight changes.
 * @returns {{draw: () => void, destroy: () => void}}
 */
export function mountFightSetup(root, getApi) {
  const app = { get viewed() { return viewedFight(); }, _csGetApi: getApi, _csEncounters: null };
  const click = (ev) => onClick(app, ev);
  const change = (ev) => onChange(app, ev);
  root.classList.add('cs-fight');
  root.addEventListener('click', click);
  root.addEventListener('change', change);
  const redraw = () => draw(app, root);
  redraw();
  return {
    draw: redraw,
    destroy() {
      root.removeEventListener('click', click);
      root.removeEventListener('change', change);
      app._csEncounters?.destroy?.();
      app._csEncounters = null;
    },
  };
}

/** − and + on a hero's own numbers write straight to their sheet, which they own. */
export async function adjust(combat, unitId, key, d) {
  if (!combat || !Number.isFinite(d)) return;
  const u = unitsOf(combat).find((x) => x.id === unitId);
  const actor = u?.lead?.actor;
  if (!actor?.isOwner || actor.type !== 'hero') return;
  if (key === 'res') {
    // The system's own path keeps the class minimum and its veto hook.
    await actor.system.updateResource?.(d);
  } else if (key === 'surges') {
    await actor.update({ 'system.hero.surges': Math.max(0, (actor.system.hero.surges ?? 0) + d) });
  }
}

async function onChange(app, ev) {
  const box = ev.target.closest?.('input[data-fight="practice"]');
  const combat = app.viewed;
  if (!box || !combat || !game.user?.isGM) return;
  await setFight(combat, { ...fightOf(combat), practice: box.checked });
}

function wireDrag(app, root) {
  let dragging = null;
  root.addEventListener('dragstart', (ev) => {
    const card = ev.target.closest?.('.cs-fcard[draggable="true"]');
    if (!card) return;
    dragging = card.dataset.unit;
    card.classList.add('is-dragging');
    ev.dataTransfer?.setData('text/plain', dragging);
  });
  root.addEventListener('dragend', (ev) => {
    ev.target.closest?.('.cs-fcard')?.classList.remove('is-dragging');
    root.querySelectorAll('.drop-above').forEach((n) => n.classList.remove('drop-above'));
    dragging = null;
  });
  root.addEventListener('dragover', (ev) => {
    const card = ev.target.closest?.('.cs-fcard[data-side="heroes"]');
    if (!dragging || !card) return;
    ev.preventDefault();
    root.querySelectorAll('.drop-above').forEach((n) => n.classList.remove('drop-above'));
    if (card.dataset.unit !== dragging) card.classList.add('drop-above');
  });
  root.addEventListener('drop', (ev) => {
    const card = ev.target.closest?.('.cs-fcard[data-side="heroes"]');
    if (!dragging || !card || !app.viewed) return;
    ev.preventDefault();
    const id = dragging;
    dragging = null;
    if (card.dataset.unit !== id) ask(app.viewed, 'order', { id, before: card.dataset.unit });
  });
}

/**
 * Put Chronicle's tab in place of the system's. Called at init, after the
 * Draw Steel system has registered its tracker.
 * @param {() => import('./api-client.mjs').ChronicleAPI|null} getApi
 */
export function registerFightTab(getApi) {
  if (game.system?.id !== DS) return;
  getChronicleApi = getApi;
  game.settings.register(MODULE_ID, 'fightTab', {
    name: 'CHRONICLE.Fight.SettingName',
    hint: 'CHRONICLE.Fight.SettingHint',
    scope: 'world',
    config: true,
    type: Boolean,
    // Off until the takeover has been walked in a real world; while off,
    // Foundry's tracker is left exactly as the system made it.
    default: false,
    requiresReload: true,
  });
  // Practice snapshots, by combat id, kept only in the Director's browser.
  game.settings.register(MODULE_ID, SNAP_SETTING, {
    scope: 'client', config: false, type: Object, default: {},
  });
  if (!fightTabOn()) return;
  const Base = CONFIG.ui.combat;
  if (!Base) return;
  class ChronicleFightTab extends Base {
    static PARTS = {
      ...Base.PARTS,
      chronicle: { template: `modules/${MODULE_ID}/templates/fight-tab.hbs`, scrollable: [''] },
    };

    _configureRenderParts(options) {
      const parts = super._configureRenderParts(options);
      if (!fightTabOn()) {
        delete parts.chronicle;
        return parts;
      }
      return { chronicle: { ...this.constructor.PARTS.chronicle } };
    }

    async _onRender(context, options) {
      await super._onRender(context, options);
      if (!fightTabOn()) return;
      const root = this.element.querySelector('.cs-fight');
      if (!root) return;
      this._csGetApi = getApi;
      draw(this, root);
      if (!root.dataset.wired) {
        root.dataset.wired = '1';
        root.addEventListener('click', (ev) => onClick(this, ev));
        root.addEventListener('change', (ev) => onChange(this, ev));
        // toggle does not bubble, so it is caught on the way down.
        root.addEventListener('toggle', (ev) => {
          const name = ev.target?.dataset?.feature;
          if (name == null) return;
          if (ev.target.open) openFeatures.add(name); else openFeatures.delete(name);
        }, true);
        wireDrag(this, root);
      }
    }

    _onClose(options) {
      this._csEncounters?.destroy?.();
      this._csEncounters = null;
      super._onClose?.(options);
    }
  }
  CONFIG.ui.combat = ChronicleFightTab;
}
