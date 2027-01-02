/**
 * Chronicle Sync - Chronicle's own 3D dice in Foundry
 *
 * Throws every roll in Foundry chat with Chronicle's dice engine (vendored
 * unchanged under vendor/chronicle/dice/), so a roll looks the same at the
 * table in Foundry as it does in Chronicle: the same sets, the same landing
 * shows, the same crit effects. Each client throws for itself, in its own
 * player's choice: Chronicle's dice (the default) or no 3D dice at all. A
 * failed start is said once.
 *
 * A Chronicle roll is thrown in the dice Chronicle threw it in, with
 * Chronicle's verdict on which dice crit (the GM's relay writes both on the
 * message). A Foundry roll is thrown in the own look of its player's member,
 * else the campaign's (an older Chronicle that can't list members' looks:
 * the one learned from their rolls, else the campaign's); in a Draw
 * Steel world the two d10 crit only on a main action's natural 19 or 20
 * (crit-rule.mjs). A Foundry roll that crits and is shared waits briefly for
 * Chronicle's answer, and is thrown in the dice and crit Chronicle settled.
 *
 * Every failure leaves the roll without its dice, never the chat broken.
 */

import { MODULE_ID } from './constants.mjs';
import { log } from './logger.mjs';
import { loadVendored } from './vendor-chronicle.mjs';
import { memberLookFor, readLook } from './_dice-look.mjs';
import { picksOf, rollFlag, sharedRolls } from './_roll-relay.mjs';
import { messageDieVerdicts } from './crit-rule.mjs';
import {
  DICE_MODES, SRC_ELEMENT_ID, cleanMode, critRolls, defaultMode, engineUrls, groupsFromRolls, readLooks,
  rememberLook, tableFor,
} from './_dice-engine.mjs';

export const MODE_SETTING = 'diceMode';
export const CRITS_SETTING = 'diceCrits';
export const LOOKS_SETTING = 'diceLooks';
/** World setting: members' own looks by Chronicle user id, '' until Chronicle lists them. */
export const MEMBER_LOOKS_SETTING = 'diceMemberLooks';
/** Called when this client's Thrown dice choice changes, so the Dice mat redraws. */
export const DICE_MODE_HOOK = 'chronicleSyncDiceMode';
/** Longest a crit waits for Chronicle's pick before it is thrown without it. */
const PICK_WAIT_MS = 2500;

/** World setting holding the campaign's dice look (set and colour), written by dice-look-sync.mjs. */
export const LOOK_SETTING = 'diceLook';

/** The module's vendor folder from the site root, with Foundry's route prefix. */
function vendorBase() {
  const path = `modules/${MODULE_ID}/vendor/chronicle`;
  const route = foundry.utils?.getRoute ? foundry.utils.getRoute(path) : `/${path}`;
  return route.startsWith('/') ? route : `/${route}`;
}

/** The paths dice.js and the tray stage load the engine from; both must name the same URL. */
export function diceEngineUrls() {
  return engineUrls(vendorBase());
}

/**
 * dice.js reads its library and engine paths from this element before it
 * loads; on Chronicle's own pages the layout writes it.
 */
function writeSrcElement() {
  if (document.getElementById(SRC_ELEMENT_ID)) return;
  const u = diceEngineUrls();
  const el = document.createElement('template');
  el.id = SRC_ELEMENT_ID;
  el.dataset.threeSrc = u.libs.three;
  el.dataset.cannonSrc = u.libs.cannon;
  el.dataset.engineSrc = u.engine;
  document.head.append(el);
}

let loading = null;

function hasWebGL() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

/**
 * Chronicle.dice, loaded once with its engine and libraries. dice.js itself
 * goes on quietly without dice when its files fail, so the engine is
 * imported here first (by the same URL, so the browser keeps one copy) and
 * a failure reaches the caller instead of leaving rolls silently bare.
 */
export function loadChronicleDice() {
  loading = loading || (async () => {
    if (!hasWebGL()) throw new Error('no WebGL in this browser');
    writeSrcElement();
    const shim = await loadVendored(['dice.js']);
    if (typeof shim.dice?.roll !== 'function') throw new Error('Chronicle dice did not register');
    const u = diceEngineUrls();
    const engine = await import(u.engine);
    engine.configure(u.libs);
    await engine.libs();
    return shim.dice;
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

/**
 * Starts the tray stage's engine from the module's copy. The stage takes
 * the first paths it is given, so this runs before any tray is made.
 * @param {{ready: Function}} stage - Chronicle.diceTrayStage
 */
export function readyTrayStage(stage) {
  writeSrcElement();
  return stage.ready(diceEngineUrls());
}

const startMode = defaultMode();

export function registerChronicleDiceSettings() {
  game.settings.register(MODULE_ID, MODE_SETTING, {
    name: 'CHRONICLE.ThrownDice.Mode.Name',
    hint: 'CHRONICLE.ThrownDice.Mode.Hint',
    scope: 'client',
    config: true,
    type: String,
    default: startMode,
    choices: Object.fromEntries(DICE_MODES.map((m) => [m, `CHRONICLE.ThrownDice.Mode.${m}`])),
    onChange: () => Hooks.callAll(DICE_MODE_HOOK),
  });
  game.settings.register(MODULE_ID, CRITS_SETTING, {
    name: 'CHRONICLE.ThrownDice.Crits.Name',
    hint: 'CHRONICLE.ThrownDice.Crits.Hint',
    scope: 'client',
    config: true,
    type: Boolean,
    default: true,
  });
  // Each player's Chronicle dice, by Foundry user. Not secret: it is the
  // look everyone at the table already sees on their rolls.
  game.settings.register(MODULE_ID, LOOKS_SETTING, {
    scope: 'world',
    config: false,
    type: String,
    default: '{}',
  });
  // Members' own picks, as every screen at the table already shows them.
  game.settings.register(MODULE_ID, MEMBER_LOOKS_SETTING, {
    scope: 'world',
    config: false,
    type: String,
    default: '',
  });
  // The campaign's own pick, the fallback for a roller with no look of theirs.
  // Not secret: every player's Chronicle table already shows it.
  game.settings.register(MODULE_ID, LOOK_SETTING, {
    scope: 'world',
    config: false,
    type: String,
    default: '',
  });
  // A mode no longer offered (Dice So Nice) is saved back as what it now means,
  // so the settings list shows the choice actually in use.
  const stored = setting(MODE_SETTING, startMode);
  if (!DICE_MODES.includes(stored)) {
    Promise.resolve(game.settings.set(MODULE_ID, MODE_SETTING, cleanMode(stored, startMode))).catch(() => {});
  }
}

function setting(key, fallback) {
  try {
    return game.settings.get(MODULE_ID, key);
  } catch {
    return fallback;
  }
}

/** This client's Thrown dice choice: chronicle or off. */
export function diceMode() {
  return cleanMode(setting(MODE_SETTING, startMode), startMode);
}

/** Whether this client throws this message itself. */
function throwsHere(message) {
  if (diceMode() !== 'chronicle' || !message?.isRoll) return false;
  // A whisper or blind roll this player can't read is not thrown, so its dice can't give it away.
  if (message.isContentVisible === false) return false;
  return !!groupsFromRolls(message.rolls?.map((r) => r.toJSON?.() ?? r));
}

/** The dice look and crits a message is thrown with. */
function throwPlan(message) {
  const rolls = message.rolls.map((r) => r.toJSON?.() ?? r);
  const crits = !!setting(CRITS_SETTING, true);
  const flag = rollFlag(message);
  if (flag?.origin === 'chronicle' && flag.throw) {
    const verdicts = Array.isArray(flag.throw.crits) ? flag.throw.crits : [];
    return { groups: groupsFromRolls(rolls, verdicts), table: tableFor(flag.throw.look, { crits }) };
  }
  const picks = picksOf(message);
  const groups = groupsFromRolls(rolls, verdictsOf(rolls), picks);
  // Chronicle's own answer for this roll beats anything remembered here.
  const picked = critRolls(rolls, verdictsOf(rolls)).map((i) => picks[i]).find(Boolean) ?? Object.values(picks)[0];
  const look = picked ?? ownLook(message.author?.id) ?? readLook(setting(LOOK_SETTING, ''));
  return { groups, table: tableFor(look, { crits }) };
}

/** A Foundry user's own dice, or nothing when the campaign's apply. */
function ownLook(userId) {
  const member = memberLookFor(setting(MEMBER_LOOKS_SETTING, ''), setting('userMappings', '{}'), userId);
  return member === undefined ? readLooks(setting(LOOKS_SETTING, '{}'))[userId] : member;
}

/** In Draw Steel the ability decides which roll crits (a main action's natural 19 or 20), not the dice alone. */
function verdictsOf(rolls) {
  return game.system?.id === 'draw-steel' ? messageDieVerdicts(rolls) : undefined;
}

/** The rolls of a message whose crit Chronicle is about to pick. */
function awaitedRolls(message) {
  // No stored campaign look means this Chronicle has never answered for rolls.
  if (rollFlag(message) || !setting(CRITS_SETTING, true) || !setting(LOOK_SETTING, '') || !game.users?.activeGM) return [];
  const rolls = message.rolls.map((r) => r.toJSON?.() ?? r);
  const crits = critRolls(rolls, verdictsOf(rolls));
  if (!crits.length) return [];
  const shared = sharedRolls(message, {
    isGM: (id) => !!game.users.get(id)?.isGM,
    foundryUserId: message.author?.id,
  });
  return crits.filter((i) => shared.includes(i));
}

/**
 * Resolves once the GM's client has written Chronicle's pick for these rolls
 * on the message, or after PICK_WAIT_MS: offline, the dice still fly.
 */
function waitForPicks(message, indexes) {
  const has = (m) => indexes.every((i) => picksOf(m)[i]);
  if (has(message)) return Promise.resolve();
  return new Promise((resolve) => {
    let hook = null;
    let timer = null;
    const done = () => {
      clearTimeout(timer);
      Hooks.off('updateChatMessage', hook);
      resolve();
    };
    hook = Hooks.on('updateChatMessage', (m) => { if (m.id === message.id && has(m)) done(); });
    timer = setTimeout(done, PICK_WAIT_MS);
  });
}

let warned = false;

/** Once a session: Chronicle's dice couldn't start here; rolls still show in chat. */
function warnOnce(err) {
  log.warn('Chronicle dice: a roll was not thrown', err);
  if (warned) return;
  warned = true;
  ui.notifications?.warn(game.i18n.localize('CHRONICLE.ThrownDice.Failed'));
}

/** Throw one message here; `load` is how Chronicle.dice is got. */
export async function throwMessage(message, load = loadChronicleDice) {
  const waiting = awaitedRolls(message);
  if (waiting.length) await waitForPicks(message, waiting);
  const { groups, table } = throwPlan(message);
  const dice = await load();
  const opts = { table, results: groups.map((g) => g.dice.map((d) => d.value)), describe: () => '' };
  await dice.roll(groups, opts);
}

/** Every client: throw each new roll in chat. */
export function registerChronicleDiceHooks() {
  Hooks.on('createChatMessage', (message) => {
    try {
      if (!throwsHere(message)) return;
      throwMessage(message).catch(warnOnce);
    } catch (err) {
      warnOnce(err);
    }
  });
  // Dice So Nice is not part of this module, but a world may still have it
  // installed: it must not throw a second set of dice. It skips every roll we
  // throw, and every roll under Off. Version 6 decides in PreProcess, older
  // ones read Processed; saying no in both is the same answer.
  const skip = (id, interception) => {
    try {
      if (!interception) return;
      if (diceMode() === 'off' || throwsHere(game.messages?.get(id))) interception.willTrigger3DRoll = false;
    } catch (err) {
      log.warn('Chronicle dice: could not tell Dice So Nice to skip a roll', err);
    }
  };
  Hooks.on('diceSoNiceMessagePreProcess', skip);
  Hooks.on('diceSoNiceMessageProcessed', skip);
}

/**
 * The active GM keeps each player's Chronicle dice, from the rolls they make
 * in Chronicle, so their Foundry rolls are thrown in the same dice.
 * @param {string|null} foundryUserId
 * @param {*} rollerDice - the roll's `rollerDice`
 */
export async function learnRollerLook(foundryUserId, rollerDice) {
  if (!foundryUserId || !rollerDice || !game.user?.isGM || !game.users?.activeGM?.isSelf) return;
  const next = rememberLook(setting(LOOKS_SETTING, '{}'), foundryUserId, rollerDice);
  if (!next) return;
  try {
    await game.settings.set(MODULE_ID, LOOKS_SETTING, JSON.stringify(next));
  } catch (err) {
    log.warn('Chronicle dice: could not save a player\'s dice', err);
  }
}
