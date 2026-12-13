/**
 * Chronicle Sync - Chronicle's own 3D dice in Foundry
 *
 * Throws every roll in Foundry chat with Chronicle's dice engine (vendored
 * unchanged under vendor/chronicle/dice/), so a roll looks the same at the
 * table in Foundry as it does in Chronicle: the same sets, the same landing
 * shows, the same crit effects. Each client throws for itself, in its own
 * player's choice: Chronicle's dice (the default), or Dice So Nice left to
 * do it as before, or no 3D dice at all. Where Dice So Nice is on it stays
 * the default for now, and a failed start says so once and points there.
 *
 * A Chronicle roll is thrown in the dice Chronicle threw it in, with
 * Chronicle's verdict on which dice crit (the GM's relay writes both on the
 * message). A Foundry roll is thrown in its player's Chronicle dice, learned
 * from the rolls they make in Chronicle, else the campaign's; in a Draw
 * Steel world a natural 19 or 20 on the two d10 crits, the rule the Draw
 * Steel package declares to Chronicle.
 *
 * Every failure leaves the roll without its dice, never the chat broken.
 */

import { MODULE_ID } from './constants.mjs';
import { log } from './logger.mjs';
import { loadVendored } from './vendor-chronicle.mjs';
import { LOOK_SETTING } from './dice-so-nice.mjs';
import { readLook } from './_rune-dice.mjs';
import { rollFlag } from './_roll-relay.mjs';
import {
  DICE_MODES, SRC_ELEMENT_ID, cleanMode, defaultMode, drawSteelCrits, engineUrls, groupsFromRolls, readLooks,
  rememberLook, tableFor,
} from './_dice-engine.mjs';

export const MODE_SETTING = 'diceMode';
export const CRITS_SETTING = 'diceCrits';
export const LOOKS_SETTING = 'diceLooks';
/** Called when this client's Thrown dice choice changes, so the Dice mat redraws. */
export const DICE_MODE_HOOK = 'chronicleSyncDiceMode';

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

let startMode = 'chronicle';

export function registerChronicleDiceSettings() {
  startMode = defaultMode(!!game.modules?.get('dice-so-nice')?.active);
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
}

function setting(key, fallback) {
  try {
    return game.settings.get(MODULE_ID, key);
  } catch {
    return fallback;
  }
}

/** This client's Thrown dice choice: chronicle, dice-so-nice or off. */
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
    return { groups: groupsFromRolls(rolls, verdicts), table: tableFor(flag.throw.look, { crits }), rule: undefined };
  }
  const groups = groupsFromRolls(rolls);
  const own = readLooks(setting(LOOKS_SETTING, '{}'))[message.author?.id];
  const look = own ?? readLook(setting(LOOK_SETTING, ''));
  const rule = game.system?.id === 'draw-steel' ? drawSteelCrits : undefined;
  return { groups, table: tableFor(look, { crits }), rule };
}

let warned = false;

/** Once a session: Chronicle's dice couldn't start here, and where to switch. */
function warnOnce(err) {
  log.warn('Chronicle dice: a roll was not thrown', err);
  if (warned) return;
  warned = true;
  ui.notifications?.warn(game.i18n.localize('CHRONICLE.ThrownDice.Failed'));
}

async function throwMessage(message) {
  const { groups, table, rule } = throwPlan(message);
  const dice = await loadChronicleDice();
  const opts = { table, results: groups.map((g) => g.dice.map((d) => d.value)), describe: () => '' };
  if (rule) opts.crits = rule;
  await dice.roll(groups, opts);
}

/** Every client: throw each new roll in chat, and keep Dice So Nice from throwing it too. */
export function registerChronicleDiceHooks() {
  Hooks.on('createChatMessage', (message) => {
    try {
      if (!throwsHere(message)) return;
      throwMessage(message).catch(warnOnce);
    } catch (err) {
      warnOnce(err);
    }
  });
  // Dice So Nice 6 decides in PreProcess; older versions still read the
  // answer from Processed. Saying no in both is the same answer, so 6 sees
  // no change there and warns about nothing.
  const skip = (id, interception) => {
    try {
      // Off means no 3D dice at all; Chronicle's dice throw these themselves.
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
