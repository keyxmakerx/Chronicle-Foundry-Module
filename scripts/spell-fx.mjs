/**
 * Spell effects on the board (Draw Steel only): when an ability with a
 * spell's reach and an element is used, each client draws that spell between
 * the caster and the target, lit and animated by Chronicle's own effects
 * engine (vendor/chronicle/core.js and score.js, the picture in
 * _spell-fx-shader.mjs). No other module is needed.
 *
 * It runs on every client from the ability's chat card and writes nothing.
 * Only tokens this person can see take part, never a secret token. The spell
 * is drawn on one canvas laid over the board and sized to just the spell,
 * so a quiet board costs nothing. Spells play one at a time; a crowd waits
 * its turn. An ability with several targets plays in full at the first and
 * then just the landing at each of the others; one that fills an area is one
 * picture, and everyone in it rocks. Which spell plays is _spell-fx.mjs. A person turns spells down
 * or off for their own screen in settings; the Motion level turns them down
 * further; a computer without WebGL2 shows none. The comet, the lance, the
 * painted bolt, the blast and the spray (spell-fx-strike.mjs) play on the
 * same canvas; below Full motion they play their stand-in, and on the hit
 * the target rocks the way a hit rocks it. The painted bolt waits a moment for its pictures and plays a
 * comet when they aren't there; the others wait the same moment and then
 * play their code-only version. A weapon ability that plays no spell plays a
 * blow (_spell-fx-blow.mjs) on the same canvas, at Full motion only; its
 * hit-stop, shake and knock-back are drawn, and no token moves. An ability
 * on Chronicle's own list (_spell-fx-named.mjs) plays the look it names. One
 * that none of these draws may play a move (_move-fx.mjs): a leap, a roar, a
 * summons, a villain's shadow. Moves wait in the same line but are drawn in
 * Foundry's own canvas (move-fx.mjs), at Full motion only.
 */

import { MODULE_ID } from './constants.mjs';
import { currentMotion } from './motion.mjs';
import { loadStandalone } from './vendor-chronicle.mjs';
import { EFFECT_LOOKS_FLAG, abilityLookKey } from './_condition-variants.mjs';
import { heroLook } from './_hero-styles.mjs';
import { EFFECT_LOOKS_SETTING } from './condition-looks.mjs';
import { spellShader } from './_spell-fx-shader.mjs';
import SpellStrike from './spell-fx-strike.mjs';
import { spellImpact } from './hit-feel.mjs';
import { BLOWS, BLOW_KEY, BLOW_LENGTH, abilityText, blowClock, blowFor, blowFrame, blowHitAt, blowProgram, blowUniforms, pickBlow } from './_spell-fx-blow.mjs';
import { BLOW_PREFIX, LEVEL1_PREFIX } from './_spell-fx-strike-shader.mjs';
import { ALLY_LOOKS, LEVEL1_CLOCKS, LEVEL1_KEY, LEVEL1_LENGTH, LEVEL1_LOOKS, MOVE_LOOKS, level1Clock, level1For, level1Frame, level1Uniforms, pickLevel1 } from './_spell-fx-level1.mjs';
import { namedLook } from './_spell-fx-named.mjs';
import { FOE_MOVES, FRIEND_MOVES, MOVE_KEY, OWN_MOVES, TRAVEL_MOVES, borrowed, clearSpot, moveFor, pickMove, sunFor, swarmKind, villainAct } from './_move-fx.mjs';
import { playMoveCast } from './move-fx.mjs';
import { CUTTING, OWN_FLAG, lendsAStrike, madeFor, swingLine } from './_own-moves.mjs';
import { ALL_LOOKS, SPELL_KEY, ELEMENTS, LOOKS, PAINTED_LOOKS, STRIKE_ELEMENTS, STRIKE_LENGTH, STRIKE_LOOKS, abilityUuidOf, strikeFallback, strikeProgram, backingScale, cardVisible, damageTypesIn, MATTER_HIT, areaAim, partUniforms, pickSpell, spellFor, spellGeometry, spellLevel, spellScore, standIn, strikeClock, strikeFrame, strikeHitAt, turnFade, turnSpan } from './_spell-fx.mjs';

const CLIENT_SETTING = 'spellEffects';
const LOOK_SETTING = 'spellLook';
const BLOW_SETTING = 'blowLook';
const LEVEL1_SETTING = 'level1Look';
const ENGINE_FILES = ['core.js', 'score.js'];
/** Abilities waiting behind the one playing; a crowd past this drops its oldest. */
const MAX_WAITING = 4;
/** The most targets of one ability that are each shown their own hit. */
const MAX_TURNS = 6;
/** The most enemies one ability shows a hero's drawn swing on. */
const MAX_SWINGS = 2;
/** A spell that has run this long on a stalled frame loop is given up on. */
const GIVE_UP_S = 9;
/** The shared canvas and its graphics context are let go this long after the last spell. */
const IDLE_MS = 10000;
/** How long after a teleport's card its caster may still be moved for the look to follow it. */
const MOVE_WAIT_MS = 10000;
/** How long after one hero hands another a strike the two are still shown striking as one. */
const LENT_MS = 90000;
/** How near the two and their enemy must stand for it, edge to edge in squares. */
const LENT_NEAR = 4;

let stage = null;
const waiting = [];
let playing = false;
let engineFailed = false;
/** Teleports and travelling moves waiting for their token to move, by token id: where it stood, and the look to play. */
const moves = new Map();
/** Heroes another hero has just handed a strike, by token id: who, and until when. */
const lent = new Map();
/** Strike programs (strikeProgram) this computer can't build; each look plays its fallback (strikeFallback) there from then on. */
const strikeBroken = new Set();
/** How long a cast waits for its pictures on first use: the painted bolt then throws a comet, the rest play without. */
const PICTURE_WAIT_MS = 600;

function setting(key) {
  try { return game.settings.get(MODULE_ID, key); } catch { return undefined; }
}

function safely(fn) {
  try {
    const r = fn();
    if (r?.catch) r.catch((err) => console.warn('Chronicle Sync | spell effect not played', err));
  } catch (err) {
    console.warn('Chronicle Sync | spell effect not played', err);
  }
}

/** Wire the hooks; call once on init. */
export function registerSpellFx() {
  if (globalThis.game?.system?.id !== 'draw-steel') return;
  game.settings.register(MODULE_ID, CLIENT_SETTING, {
    name: 'CHRONICLE.SpellFx.Client.Name',
    hint: 'CHRONICLE.SpellFx.Client.Hint',
    scope: 'client',
    config: true,
    type: String,
    default: 'on',
    choices: { on: 'CHRONICLE.SpellFx.Client.on', low: 'CHRONICLE.SpellFx.Client.low', off: 'CHRONICLE.SpellFx.Client.off' },
  });
  game.settings.register(MODULE_ID, LOOK_SETTING, {
    name: 'CHRONICLE.SpellFx.Look.Name',
    hint: 'CHRONICLE.SpellFx.Look.Hint',
    scope: 'world',
    config: true,
    type: String,
    // Auto keeps each ability's own guess (a comet for a bolt, a lance for a beam).
    default: 'auto',
    choices: Object.fromEntries(['auto', ...ALL_LOOKS].map((l) => [l, `CHRONICLE.SpellFx.Look.${l}`])),
  });
  game.settings.register(MODULE_ID, BLOW_SETTING, {
    name: 'CHRONICLE.SpellFx.Blow.Name',
    hint: 'CHRONICLE.SpellFx.Blow.Hint',
    scope: 'world',
    config: true,
    type: String,
    default: 'auto',
    choices: Object.fromEntries(['auto', ...BLOWS].map((b) => [b, `CHRONICLE.SpellFx.Blow.${b}`])),
  });
  game.settings.register(MODULE_ID, LEVEL1_SETTING, {
    name: 'CHRONICLE.SpellFx.Level1.Name',
    hint: 'CHRONICLE.SpellFx.Level1.Hint',
    scope: 'world',
    config: true,
    type: String,
    default: 'auto',
    choices: Object.fromEntries(['auto', ...LEVEL1_LOOKS].map((l) => [l, `CHRONICLE.SpellFx.Level1.${l}`])),
  });
  Hooks.on('createChatMessage', (message) => safely(() => onMessage(message)));
  Hooks.on('updateToken', (doc, changes) => safely(() => onMoved(doc, changes)));
  Hooks.on('canvasTearDown', () => { waiting.length = 0; moves.clear(); lent.clear(); safely(release); });
}

/** The ability a chat card is about, or null when it is not an ability's card. */
function abilityOf(message) {
  const uuid = abilityUuidOf(message);
  if (!uuid) return null;
  const item = globalThis.fromUuidSync?.(uuid, { strict: false });
  return item?.type === 'ability' && item.actor ? item : null;
}

function tokenOf(doc) {
  const d = typeof doc === 'string' ? globalThis.fromUuidSync?.(doc, { strict: false }) : doc;
  if (!d) return null;
  if (d.object?.center) return d.object;
  if (d.getActiveTokens) return d.getActiveTokens()[0] ?? null;
  return d.center ? d : null;
}

/** The tokens an ability's card names as its targets, or this person's own targets when they used it. */
function targetsOf(message) {
  const found = [];
  for (const part of message?.system?.parts ?? []) {
    if (part?.type !== 'targetResult') continue;
    const t = tokenOf(part.targetUuid ?? part.target);
    if (t && !found.includes(t)) found.push(t);
  }
  if (!found.length && message.author?.id === game.user?.id) for (const t of game.user.targets ?? []) found.push(t);
  return found;
}

const shown = (t) => !!t && t.visible && !t.document?.isSecret;

function onMessage(message) {
  if (!globalThis.canvas?.ready || !FXPossible()) return;
  if (!cardVisible(message, game.user?.id, !!game.user?.isGM)) return;
  const item = abilityOf(message);
  if (!item) return;
  const motion = currentMotion();
  const level = spellLevel(setting(CLIENT_SETTING), motion);
  if (level === 'off') return;
  const base = spellFor({ distanceType: item.system?.distance?.type, damageTypes: damageTypesIn(item.system), name: item.name, keywords: item.system?.keywords });
  const system = item.system?.toObject?.() ?? item.system;
  const text = abilityText(system);
  const guess = level1For({ distanceType: item.system?.distance?.type, keywords: item.system?.keywords, name: item.name, text });

  const caster = tokenOf(message.speaker?.token ? canvas.tokens.get(message.speaker.token) : item.actor);
  if (!shown(caster)) return;
  const targets = targetsOf(message).filter(shown);
  // Help that reaches only its user lands on them.
  if (!targets.length && item.system?.distance?.type === 'self') targets.push(caster);
  const owner = item.actor;
  // Chronicle's list first. Where its look can't play (an ally's look with an
  // enemy as the target, or below Full motion) the ability's own spell or blow does.
  const from = {
    abilityNames: [item.name],
    caster: { looks: owner.getFlag?.(MODULE_ID, EFFECT_LOOKS_FLAG) ?? null, hero: owner.type === 'hero' },
    campaign: setting(EFFECT_LOOKS_SETTING) || null,
  };
  const damageTypes = damageTypesIn(item.system);
  const friend = (t) => t !== caster && t.document?.disposition === caster.document?.disposition;
  const foes = targets.filter((t) => t !== caster && !friend(t)).length;
  const { move: chosen, picked } = pickMove(moveFor({ name: item.name, text, distanceType: item.system?.distance?.type, damageTypes, type: item.system?.type, onAlly: targets.some(friend), keywords: [...(item.system?.keywords ?? [])], foes, rolled: Object.keys(system?.power?.effects ?? {}).length > 0 }), from);
  // Someone who picked the shadow gets the shadow; a villain nobody picked for gets its own three acts.
  const move = chosen === 'shadow' && !picked ? villainAct((owner.itemTypes?.ability ?? []).filter((i) => i.system?.type === 'villain'), item.id, foes) : chosen;
  const moved = () => queueMove(item, move, caster, targets, motion);
  if (picked && moved()) return;
  if (queueOwn(item, caster, targets, motion, from.campaign)) return;
  if (owner.type === 'hero' && lendsAStrike(text)) for (const t of targets.filter(friend)) lent.set(t.id, { by: caster, until: Date.now() + LENT_MS });
  const named = namedLook(item.name, from);
  const isSwarm = foes > 0 && creatureWords(owner).includes('swarm') && creatureWords(owner).includes('animal');
  if (named && queueLevel1(item, named, caster, targets, motion, level)) return;
  // A psionic strike of psychic damage is a mind spike, not the shadow comet its damage type would draw.
  if (guess === 'mind') return named ? undefined : queueLevel1(item, guess, caster, targets, motion, level);
  if (!base) {
    if (isSwarm && !named && !picked && queueMove(item, 'swarm', caster, targets, motion)) return;
    if (queueMob(item, caster, targets, motion, text)) return;
    return queueBlow(item, caster, targets, motion, level) || (!named && queueLevel1(item, guess, caster, targets, motion, level)) || moved();
  }
  // Holy, sonic, acid and poison have no spell of their own, so the move made for them comes first unless someone chose a spell.
  if (borrowed(damageTypes) && !choseSpell(item.name, from) && moved()) return;
  const { shape, element } = base;
  const ownArea = shape === 'ring' || shape === 'aura';
  // A spell aimed at something needs something to aim at; one that fills the space round the caster does not.
  const others = targets.filter((t) => t !== caster);
  if (!others.length && !ownArea) return;

  const spell = pickSpell({ shape, element }, {
    abilityNames: [item.name],
    caster: { looks: owner.getFlag?.(MODULE_ID, EFFECT_LOOKS_FLAG) ?? null, hero: owner.type === 'hero' },
    campaign: setting(EFFECT_LOOKS_SETTING) || null,
    worldLook: setting(LOOK_SETTING),
  });
  const cast = { spell: standIn(spell, motion), caster, level };
  if (spell.shape === 'bolt') queue(others.map((target) => ({ ...cast, target, struck: [target] })));
  else queue([{ ...cast, target: ownArea ? caster : areaAim(spell.shape, caster, others), struck: others }]);
}

/** Whether the campaign or the user picked a spell look for this ability. */
function choseSpell(name, { caster, campaign }) {
  const key = abilityLookKey(name);
  return !!(campaign?.abilities?.[key]?.[SPELL_KEY] || caster?.looks?.[key]?.[SPELL_KEY]);
}

/** What kind of creature this is, in Draw Steel's words: undead, demon, swarm. */
const creatureWords = (actor) => [...(actor?.system?.monster?.keywords ?? [])].map((k) => String(k).toLowerCase());

/** Every token on the map this person can see but these. */
const seenBut = (...not) => (canvas.tokens?.placeables ?? []).filter((t) => shown(t) && !not.includes(t));

/**
 * A move for an ability nothing else draws. One that travels waits for its
 * user's token to be moved, unless its target is already beside them.
 * @returns {boolean} whether it will play
 */
function queueMove(item, move, caster, targets, motion) {
  if (!move || motion !== 'full') return false;
  const others = targets.filter((t) => t !== caster);
  const cast = { move, caster, targets: others };
  const grid = canvas.grid?.size ?? 100;
  if (TRAVEL_MOVES.includes(move)) {
    const near = others.find((t) => gapBetween(caster, t) < 0.6);
    if (near && move !== 'burrow') {
      // A charge that has already arrived is seen stepping back to ram; a leap goes straight up.
      const g = Math.atan2(caster.center.y - near.center.y, caster.center.x - near.center.x), back = move === 'charge' ? grid : 0;
      queue([{ ...cast, from: { x: caster.center.x + Math.cos(g) * back, y: caster.center.y + Math.sin(g) * back } }]);
    } else {
      moves.set(caster.id, { from: { x: caster.center.x, y: caster.center.y }, cast, until: Date.now() + MOVE_WAIT_MS });
    }
    return true;
  }
  if (move === 'guard') {
    const ally = others.find((t) => t.document?.disposition === caster.document?.disposition);
    if (!ally) return false;
    const foes = seenBut(caster, ally).filter((t) => t.document?.disposition !== caster.document?.disposition && gapBetween(ally, t) < 3);
    const foe = foes.reduce((a, b) => (a && gapBetween(ally, a) <= gapBetween(ally, b) ? a : b), null);
    queue([{ ...cast, targets: [ally], foe }]);
    return true;
  }
  if (move === 'rise') {
    const squares = (t) => ({ x: t.center.x / grid, y: t.center.y / grid, r: tokenSize(t) * 0.46 });
    const spot = clearSpot(squares(caster), seenBut(caster).map(squares));
    cast.spot = { x: spot.x * grid, y: spot.y * grid };
  }
  // The glass comes down on an enemy, never on a friend it heals.
  if (move === 'window') cast.targets = others.filter((t) => t.document?.disposition !== caster.document?.disposition);
  const friendly = (t) => t.document?.disposition === caster.document?.disposition;
  if (FOE_MOVES.includes(move)) cast.targets = others.filter((t) => !friendly(t));
  if (FRIEND_MOVES.includes(move)) cast.targets = others.filter(friendly);
  if (move === 'cups' || move === 'sundial') {
    // Drawn on whoever it happens to, who may be the friend it was given to.
    const who = targets.includes(caster) ? caster : others.find(friendly) ?? caster;
    Object.assign(cast, { caster: who, targets: [] });
    if (move === 'cups') cast.vanish = /\binvisible\b|\bhidden\b|\bhides?\b/i.test(abilityText(item.system?.toObject?.() ?? item.system));
  }
  const enemies = () => seenBut(caster).filter((t) => !friendly(t));
  if (move === 'plan') cast.foes = enemies();
  if (move === 'aside' || move === 'sundial') {
    const nearest = enemies().reduce((a, b) => (a && gapBetween(cast.caster, a) <= gapBetween(cast.caster, b) ? a : b), null);
    if (move === 'aside') { cast.targets = others.filter((t) => !friendly(t)); cast.foe = nearest; }
    else if (nearest) cast.way = Math.atan2(nearest.center.y - cast.caster.center.y, nearest.center.x - cast.caster.center.x);
  }
  if (move === 'answer') {
    // The card may name only who strikes back; the one struck is then the enemy nearest them, if it is close.
    cast.caster = others.find(friendly) ?? caster;
    const nearest = enemies().filter((t) => gapBetween(cast.caster, t) < 3).reduce((a, b) => (a && gapBetween(cast.caster, a) <= gapBetween(cast.caster, b) ? a : b), null);
    if (!cast.targets.length && nearest) cast.targets = [nearest];
  }
  if (move === 'swarm') cast.kind = swarmKind(item.name, item.actor.name);
  if (/^sun\d$/.test(move)) Object.assign(cast, { sun: sunFor(creatureWords(item.actor)), all: seenBut(caster) });
  if (move === 'shadow' || move === 'sun1') cast.words = item.name;
  else if (!cast.targets.length && !OWN_MOVES.includes(move)) return false;
  queue([cast]);
  return true;
}

/** A squad of minions striking one target: each takes its own cut, instead of one token doing it for all. */
function queueMob(item, caster, targets, motion, text) {
  if (motion !== 'full' || targets.length !== 1 || targets[0] === caster || !item.actor.system?.isMinion) return false;
  if (!blowFor({ distanceType: item.system?.distance?.type, keywords: item.system?.keywords, name: item.name, text, near: true })) return false;
  const ids = new Set([...(caster.document?.combatant?.group?.system?.minions ?? [])].map((m) => m.token?.id ?? m.tokenId).filter(Boolean));
  const squad = seenBut(caster, targets[0]).filter((t) => ids.has(t.document?.id) && gapBetween(t, targets[0]) < 1.6);
  if (!squad.length || gapBetween(caster, targets[0]) >= 1.6) return false;
  queue([{ move: 'mob', caster, targets, squad: squad.slice(0, 7) }]);
  return true;
}

/** Wait behind whatever is playing: one ability's casts, one for each target it shows. */
function queue(casts) {
  if (!casts.length) return;
  waiting.push(casts.slice(0, MAX_TURNS));
  while (waiting.length > MAX_WAITING) waiting.shift();
  if (!playing) next();
}

/** How far apart two tokens' edges are, in grid squares. */
function gapBetween(a, b) {
  const grid = canvas.grid?.size ?? 100;
  return Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y) / grid - (tokenSize(a) + tokenSize(b)) / 2;
}

/** The style and shape the ability's owner plays an effect of this look in. */
function heroLookOf(item, look) {
  const owner = item.actor;
  return heroLook({
    name: item.name,
    look,
    campaign: setting(EFFECT_LOOKS_SETTING) || null,
    picks: owner.getFlag?.(MODULE_ID, EFFECT_LOOKS_FLAG) ?? null,
    hero: owner.type === 'hero',
  });
}

/**
 * A weapon ability with no spell: its blow, struck at each target. It
 * holds still on the hit and shakes, so it plays at Full motion only; below
 * that the hit's own flash is the whole of it.
 */
function queueBlow(item, caster, targets, motion, level) {
  const system = item.system?.toObject?.() ?? item.system;
  const text = abilityText(system);
  const owner = item.actor;
  const guessAt = (target) => blowFor({ distanceType: item.system?.distance?.type, keywords: item.system?.keywords, name: item.name, text, near: target ? gapBetween(caster, target) < 0.6 : true });
  if (!guessAt(targets[0])) return false;
  if (motion !== 'full') return true;
  const casts = [], swings = [], chosen = directed(item.name, setting(EFFECT_LOOKS_SETTING));
  let together = null;
  const own = owner.type === 'hero' ? swingLine(owner.getFlag?.(MODULE_ID, OWN_FLAG)?.swing) : null;
  for (const target of targets) {
    if (target === caster) continue;
    const blow = pickBlow(guessAt(target), {
      abilityNames: [item.name],
      caster: { looks: owner.getFlag?.(MODULE_ID, EFFECT_LOOKS_FLAG) ?? null, hero: owner.type === 'hero' },
      campaign: setting(EFFECT_LOOKS_SETTING) || null,
      worldBlow: setting(BLOW_SETTING),
    });
    if (!blow) continue;
    // One blow a cast, each its own turn in the line.
    const near = gapBetween(caster, target) < 1.6, pair = near && !casts.length && !together && friendFor(caster, target);
    if (pair) { together = { move: 'together', caster, targets: [target], friend: pair, words: `${pair.document?.name ?? ''} + ${caster.document?.name ?? ''}` }; continue; }
    if (own && near && CUTTING.includes(blow) && !chosen) { swings.push({ move: 'swing', caster, targets: [target], swing: own }); continue; }
    casts.push({ blow, ...heroLookOf(item, blow), caster, target, level });
  }
  if (together) queue([together]);
  for (const swing of swings.slice(0, MAX_SWINGS)) queue([swing]);
  queue(casts);
  return true;
}

/** The hero who has just handed this one a strike, if both and the enemy are close enough to show it; used up by one blow. */
function friendFor(caster, target) {
  const was = lent.get(caster.id);
  lent.delete(caster.id);
  return was && Date.now() < was.until && shown(was.by) && !was.by.destroyed && gapBetween(caster, was.by) < LENT_NEAR && gapBetween(target, was.by) < LENT_NEAR ? was.by : null;
}

/** A move the hero's player built for this ability, unless the Director picked a look for it. */
function queueOwn(item, caster, targets, motion, campaign) {
  if (motion !== 'full' || item.actor.type !== 'hero' || directed(item.name, campaign)) return false;
  const made = madeFor(item.actor.getFlag?.(MODULE_ID, OWN_FLAG), item.name), target = targets.find((t) => t !== caster && gapBetween(caster, t) < 1.6);
  if (!made || !target) return false;
  queue([{ move: 'made', caster, targets: [target], made }]);
  return true;
}

/** Whether the Director picked any look for this ability in Chronicle. */
function directed(name, campaign) {
  const looks = campaign?.abilities?.[abilityLookKey(name)];
  return [SPELL_KEY, BLOW_KEY, LEVEL1_KEY, MOVE_KEY].some((k) => !!looks?.[k]);
}

/**
 * Play something that isn't from an ability's card, behind whatever is
 * playing: how an enemy goes, a shown blow landing. At Full motion only, and
 * only while this person has spell effects on.
 */
export function queueShown(cast) {
  const motion = currentMotion();
  if (motion !== 'full' || spellLevel(setting(CLIENT_SETTING), motion) === 'off' || !globalThis.canvas?.ready || !shown(cast.caster)) return false;
  queue([cast]);
  return true;
}

/**
 * A level 1 look (mend, rally, judge, mind) for an ability no spell or blow
 * draws, landed on each target of the right side. Like a blow it plays at
 * Full motion only. An ally's look needs a token of the caster's own side,
 * the caster included; the rest need another side's. A teleport (ash) needs
 * no target: it is played when the caster's token moves.
 */
function queueLevel1(item, guess, caster, targets, motion, level) {
  if (!guess || motion !== 'full') return false;
  const owner = item.actor;
  const look = pickLevel1(guess, {
    abilityNames: [item.name],
    caster: { looks: owner.getFlag?.(MODULE_ID, EFFECT_LOOKS_FLAG) ?? null, hero: owner.type === 'hero' },
    campaign: setting(EFFECT_LOOKS_SETTING) || null,
    worldLook: setting(LEVEL1_SETTING),
  });
  if (!look) return false;
  // A teleport follows its caster: the card doesn't say where it lands, so wait for the token to move.
  if (MOVE_LOOKS.includes(look)) {
    moves.set(caster.id, { from: { x: caster.center.x, y: caster.center.y }, look, ...heroLookOf(item, look), level, until: Date.now() + MOVE_WAIT_MS });
    return true;
  }
  const ally = ALLY_LOOKS.includes(look);
  const fits = targets.filter((t) => ally === (t.document?.disposition === caster.document?.disposition));
  if (!fits.length) return false;
  const hero = heroLookOf(item, look);
  queue(fits.map((target) => ({ level1: look, ...hero, caster, target, level })));
  return true;
}

function FXPossible() {
  return !engineFailed && globalThis.WebGL2RenderingContext;
}

async function next() {
  const casts = waiting.shift();
  if (!casts) return;
  playing = true;
  try {
    if (casts[0].move) {
      try { await playMoveCast(casts[0]); } catch (err) { console.warn('Chronicle Sync | move not played', err); }
      return;
    }
    let s;
    try {
      s = await ensureStage();
    } catch (err) {
      // A computer that can't start the engine shows no spells, and doesn't try each time.
      engineFailed = true;
      waiting.length = 0;
      console.warn('Chronicle Sync | spell effects unavailable on this computer', err);
      return;
    }
    // One spell that throws is only that spell.
    for (const [i, cast] of casts.entries()) {
      if (!canvas.ready) break;
      try { await play({ ...cast, turn: [i, casts.length] }, s); } catch (err) { console.warn('Chronicle Sync | spell effect not played', err); s.canvas.style.display = 'none'; }
      s.canvas.style.opacity = '';
    }
  } finally {
    playing = false;
    if (waiting.length) next(); else scheduleRelease();
  }
}

/** Load the engine and make the shared canvas, once. */
async function ensureStage() {
  if (stage) { clearTimeout(stage.idle); return stage; }
  await loadStandalone(ENGINE_FILES);
  const FX = globalThis.FX;
  if (!FX?.can?.()) throw new Error('no WebGL2');
  const canvas = document.createElement('canvas');
  canvas.id = 'chronicle-spell-fx';
  // The soft glow can reach the canvas edge as a faint box; feathering the
  // edge hides where the canvas ends.
  const feather = (dir) => `linear-gradient(to ${dir}, transparent, #000 48px, #000 calc(100% - 48px), transparent)`;
  canvas.style.cssText = `position:fixed;pointer-events:none;display:none;mask-image:${feather('right')},${feather('bottom')};mask-composite:intersect;-webkit-mask-composite:source-in;`;
  (document.getElementById('board') ?? document.body).insertAdjacentElement(document.getElementById('board') ? 'afterend' : 'beforeend', canvas);
  try {
    const fx = new FX(canvas, { alpha: true });
    if (!fx.float) throw new Error('no float targets');
    stage = { canvas, fx, prog: fx.prog(spellShader(FX.NOISE)), hdr: null, size: '', scores: new Map(), idle: 0 };
  } catch (err) {
    canvas.remove();
    throw err;
  }
  return stage;
}

function freeTarget(gl, t) {
  if (!t) return;
  gl.deleteTexture(t.tex);
  gl.deleteFramebuffer(t.fbo);
}

/** Make the picture's buffers the size of this spell's canvas. */
function resize(s, w, h) {
  const key = `${w}x${h}`;
  if (s.size === key) return;
  const gl = s.fx.gl;
  freeTarget(gl, s.hdr);
  for (const m of s.fx._bloom?.mips ?? []) freeTarget(gl, m);
  s.fx._bloom = null;
  s.canvas.width = w;
  s.canvas.height = h;
  s.hdr = s.fx.target(w, h);
  s.size = key;
}

function scoreFor(s, shape, look) {
  const key = `${shape}:${look}`;
  if (!s.scores.has(key)) s.scores.set(key, new globalThis.FXScore(spellScore(shape, look)));
  return s.scores.get(key);
}

function view() {
  return { w: globalThis.innerWidth, h: globalThis.innerHeight };
}

/** Start a cast's clock for its turn: its first moment, and a check that fades it out and says when it is over. */
function turnOf(cast, s, hitAt, length) {
  const [from, to] = turnSpan(hitAt, length, ...(cast.turn ?? [0, 1]));
  return {
    from,
    over(t) {
      if (t >= to || t > GIVE_UP_S) return true;
      if (to < length) s.canvas.style.opacity = String(turnFade(t, to));
      return false;
    },
  };
}

function geometry(cast, scale, rect) {
  const m = canvas.stage.worldTransform;
  return spellGeometry({
    gridSize: canvas.grid?.size ?? 100,
    caster: cast.caster.center,
    target: cast.target.center,
    stage: { a: m.a, d: m.d, tx: m.tx, ty: m.ty },
    view: view(),
    scale,
    rect,
  });
}

async function play(cast, s) {
  if (cast.blow) return playBlow(cast, s);
  if (cast.level1) return playLevel1(cast, s);
  let chosen = cast.spell.look;
  while (STRIKE_LOOKS.includes(chosen) && strikeBroken.has(strikeProgram(chosen, cast.spell.element))) chosen = strikeFallback(chosen);
  if (chosen !== cast.spell.look) cast = { ...cast, spell: { ...cast.spell, look: chosen } };
  if (STRIKE_LOOKS.includes(chosen)) return playStrike(cast, s);
  const { spell, level } = cast;
  const first = geometry(cast, 1);
  const { width, height, left, top } = first.rect;
  if (width < 8 || height < 8) return;
  const scale = backingScale(width, height, globalThis.devicePixelRatio || 1, level);
  const w = Math.max(2, Math.round(width * scale)), h = Math.max(2, Math.round(height * scale));
  resize(s, w, h);
  Object.assign(s.canvas.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, display: 'block' });

  const player = new globalThis.FXPlayer();
  player.play(scoreFor(s, spell.shape, spell.look), {});
  const el = ELEMENTS.indexOf(spell.element), look = LOOKS.indexOf(spell.look);
  const rect = first.rect;
  const turn = turnOf(cast, s, MATTER_HIT, GIVE_UP_S);
  let last = performance.now(), t = turn.from;
  if (t) player.step(t);

  await new Promise((resolve) => {
    const frame = (now) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now; t += dt;
      // The token may have moved or the board been panned: put the spell back where they are.
      if (!canvas.ready || turn.over(t)) return resolve();
      const geo = geometry(cast, scale, rect);
      const u = partUniforms(player.step(dt));
      Object.assign(u, { t, res: [s.hdr.w, s.hdr.h], uOrg: geo.org, uPpu: geo.ppu, A: [0, 0], B: geo.B, BP: geo.B, AP: spell.shape === 'aura' ? [0, 0] : geo.B, look, el });
      s.fx.draw(s.prog, s.hdr, u);
      s.fx.finish(s.hdr, { alpha: true, t, bloom: 0.12, vig: 0, grain: 0, fringe: 0 });
      if (!player.busy()) return resolve();
      globalThis.requestAnimationFrame(frame);
    };
    globalThis.requestAnimationFrame((now) => { last = now; frame(now); });
  });
  s.canvas.style.display = 'none';
}

/** A token's radius over half a grid square: 1 for a one-square token. */
function tokenSize(token) {
  const grid = canvas.grid?.size ?? 100;
  return Math.max(token.w ?? grid, token.h ?? grid) / grid;
}

/** A strike look: its own clock and picture, on the same canvas and placed the same way. */
async function playStrike(cast, s) {
  const { spell, level } = cast;
  const program = strikeProgram(spell.look, spell.element);
  const first = geometry(cast, 1);
  const { width, height, left, top } = first.rect;
  if (width < 8 || height < 8) return;
  const scale = backingScale(width, height, globalThis.devicePixelRatio || 1, level);
  const w = Math.max(2, Math.round(width * scale)), h = Math.max(2, Math.round(height * scale));
  resize(s, w, h);
  try {
    s.strike ??= new SpellStrike(s.fx, globalThis.FX.NOISE);
    s.strike.prepare(program);
  } catch (err) {
    strikeBroken.add(program);
    console.warn(`Chronicle Sync | spell look ${program} unavailable on this computer; playing ${strikeFallback(spell.look)}`, err);
    return play(cast, s);
  }
  // The painted bolt never plays without its pictures: missing, broken or slow files throw a comet this time.
  // Every other look draws its code-only version instead.
  const pictures = await s.strike.whenPicturesReady(program, PICTURE_WAIT_MS);
  if (!pictures && PAINTED_LOOKS.includes(spell.look)) {
    return play({ ...cast, spell: { ...spell, look: strikeFallback(spell.look) } }, s);
  }
  Object.assign(s.canvas.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, display: 'block' });

  const el = STRIKE_ELEMENTS[spell.element];
  const radii = { caster: tokenSize(cast.caster), target: tokenSize(cast.target) };
  const hitAt = strikeHitAt(spell.look);
  const seed = 1 + Math.random() * 40;
  const rect = first.rect;
  const turn = turnOf(cast, s, hitAt, STRIKE_LENGTH);
  let last = performance.now(), t = turn.from, struck = false;

  await new Promise((resolve) => {
    const frame = (now) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now; t += dt;
      if (!canvas.ready || turn.over(t)) return resolve();
      try {
        // The token may have moved or the board been panned: put the spell back where they are.
        const geo = geometry(cast, scale, rect);
        s.strike.draw(program, { ...strikeFrame(geo, s.hdr.h, radii), t: strikeClock(spell.look, t), rt: t, seed, el, res: [s.hdr.w, s.hdr.h] }, s.hdr);
      } catch (err) {
        // A frame that throws ends this spell, never the queue behind it.
        console.warn('Chronicle Sync | spell effect not played', err);
        return resolve();
      }
      if (!struck && t >= hitAt) {
        struck = true;
        // Everyone it reaches rocks back as a hit rocks them; no token itself moves.
        for (const token of cast.struck ?? []) safely(() => spellImpact(token, cast.caster.center));
      }
      globalThis.requestAnimationFrame(frame);
    };
    globalThis.requestAnimationFrame((now) => { last = now; frame(now); });
  });
  s.canvas.style.display = 'none';
}

/**
 * A weapon blow: the strike player's picture and sprite passes with the
 * blow's own clock. Its pictures get a moment to load on first use; without
 * them it draws its code-only marks. A computer that can't build a blow
 * shows none of that blow from then on.
 */
async function playBlow(cast, s) {
  const { blow, level, style } = cast;
  const program = blowProgram(blow, cast.shape);
  const look = `${BLOW_PREFIX}${program}`;
  if (strikeBroken.has(look)) return;
  const first = geometry(cast, 1);
  const { width, height, left, top } = first.rect;
  if (width < 8 || height < 8) return;
  const scale = backingScale(width, height, globalThis.devicePixelRatio || 1, level);
  const w = Math.max(2, Math.round(width * scale)), h = Math.max(2, Math.round(height * scale));
  resize(s, w, h);
  try {
    s.strike ??= new SpellStrike(s.fx, globalThis.FX.NOISE);
    s.strike.prepare(look);
  } catch (err) {
    strikeBroken.add(look);
    console.warn(`Chronicle Sync | weapon blow ${blow} unavailable on this computer`, err);
    return;
  }
  await s.strike.whenPicturesReady(look, PICTURE_WAIT_MS);
  Object.assign(s.canvas.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, display: 'block' });

  const radii = { caster: tokenSize(cast.caster), target: tokenSize(cast.target) };
  const seed = 1 + Math.random() * 40;
  const rect = first.rect;
  const turn = turnOf(cast, s, blowHitAt(program), BLOW_LENGTH);
  let last = performance.now(), t = turn.from;

  await new Promise((resolve) => {
    const frame = (now) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now; t += dt;
      if (!canvas.ready || turn.over(t)) return resolve();
      try {
        // The tokens may have moved or the board been panned: put the blow back where they are.
        const frameAt = blowFrame(geometry(cast, scale, rect), s.hdr.h, radii, blow);
        s.strike.draw(look, { ...blowUniforms(frameAt, blowClock(program, t), style), rt: t, seed, el: 0, res: [s.hdr.w, s.hdr.h] }, s.hdr);
      } catch (err) {
        console.warn('Chronicle Sync | weapon blow not played', err);
        return resolve();
      }
      globalThis.requestAnimationFrame(frame);
    };
    globalThis.requestAnimationFrame((now) => { last = now; frame(now); });
  });
  s.canvas.style.display = 'none';
}

/** The caster of a waiting teleport or travelling move has moved: play it from where it stood to where it landed. */
function onMoved(doc, changes) {
  const m = moves.get(doc.id);
  if (!m) return;
  if (Date.now() > m.until) { moves.delete(doc.id); return; }
  if (changes?.x === undefined && changes?.y === undefined) return;
  moves.delete(doc.id);
  const grid = canvas.grid?.size ?? 100;
  const w = (doc.width ?? 1) * grid, h = (doc.height ?? 1) * grid;
  const to = { x: doc.x + w / 2, y: doc.y + h / 2 };
  if (Math.hypot(to.x - m.from.x, to.y - m.from.y) < grid * 0.75) return;
  if (m.cast) {
    if (shown(m.cast.caster)) queue([{ ...m.cast, from: m.from, to, targets: m.cast.targets.filter(shown) }]);
    return;
  }
  queue([{ level1: m.look, style: m.style, shape: m.shape, caster: { center: m.from, w, h }, target: { center: to, w, h }, level: m.level }]);
}

/** A level 1 look: the blow player's passes with the look's own clock. */
async function playLevel1(cast, s) {
  const { level1, level, style, shape } = cast;
  const look = `${LEVEL1_PREFIX}${level1}`;
  if (strikeBroken.has(look)) return;
  const first = geometry(cast, 1);
  const { width, height, left, top } = first.rect;
  if (width < 8 || height < 8) return;
  const scale = backingScale(width, height, globalThis.devicePixelRatio || 1, level);
  const w = Math.max(2, Math.round(width * scale)), h = Math.max(2, Math.round(height * scale));
  resize(s, w, h);
  try {
    s.strike ??= new SpellStrike(s.fx, globalThis.FX.NOISE);
    s.strike.prepare(look);
  } catch (err) {
    strikeBroken.add(look);
    console.warn(`Chronicle Sync | ability look ${level1} unavailable on this computer`, err);
    return;
  }
  await s.strike.whenPicturesReady(look, PICTURE_WAIT_MS);
  Object.assign(s.canvas.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, display: 'block' });

  const radii = { caster: tokenSize(cast.caster), target: tokenSize(cast.target) };
  const seed = 1 + Math.random() * 40;
  const rect = first.rect;
  const turn = turnOf(cast, s, LEVEL1_CLOCKS[level1].hit, LEVEL1_LENGTH);
  let last = performance.now(), t = turn.from;

  await new Promise((resolve) => {
    const frame = (now) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now; t += dt;
      if (!canvas.ready || turn.over(t)) return resolve();
      try {
        // The tokens may have moved or the board been panned: put the look back where they are.
        const frameAt = level1Frame(geometry(cast, scale, rect), s.hdr.h, radii);
        s.strike.draw(look, { ...level1Uniforms(frameAt, level1Clock(level1, t), { look: level1, style, shape }), rt: t, seed, el: 0, res: [s.hdr.w, s.hdr.h] }, s.hdr);
      } catch (err) {
        console.warn('Chronicle Sync | ability look not played', err);
        return resolve();
      }
      globalThis.requestAnimationFrame(frame);
    };
    globalThis.requestAnimationFrame((now) => { last = now; frame(now); });
  });
  s.canvas.style.display = 'none';
}

function scheduleRelease() {
  if (!stage) return;
  clearTimeout(stage.idle);
  stage.idle = globalThis.setTimeout(() => safely(release), IDLE_MS);
}

/** Let go of the canvas and its graphics context. */
function release() {
  if (!stage || playing) return;
  clearTimeout(stage.idle);
  const gl = stage.fx.gl;
  freeTarget(gl, stage.hdr);
  for (const m of stage.fx._bloom?.mips ?? []) freeTarget(gl, m);
  stage.strike?.free();
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  stage.canvas.remove();
  stage = null;
}
