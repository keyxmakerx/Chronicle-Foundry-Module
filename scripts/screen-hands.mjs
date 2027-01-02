/**
 * Chronicle Sync - a raised hand
 *
 * A player raises a hand at any time, in a fight or out of one. It is kept on
 * their own user (a flag each player may write for themselves), so every
 * client sees it without asking the GM's, and it is gone when they leave. In
 * a fight it is also their hero's hand in the turn order, and the two are
 * kept together: the turn starting lowers both. A small hand rises on the
 * hero's token for everyone; the Director's screen shows who, with Go ahead
 * and Lower it. Nothing is written to an actor, a token or a scene.
 *
 * A hand raised in Chronicle is the same hand: the active GM's client keeps
 * the two in step (_screen-hands.mjs). A player who is in Chronicle and not
 * in this world is shown to the Director by name.
 */

import { FLAG_SCOPE } from './constants.mjs';
import { currentMotion } from './motion.mjs';
import { handsUp } from './_screen-shell.mjs';
import { HAND_STROKES } from './_screen-icons.mjs';
import { getSetting, getUserMappings } from './settings.mjs';
import { HAND_WS, cleanHands, handFromChronicle, handsForChronicle } from './_screen-hands.mjs';
import { isAnsweringGM } from './_stash-relay.mjs';
import { ask, fightOf, ownsUnit, unitsOf } from './fight-tab.mjs';
import { screenFight } from './turn-ribbon.mjs';
import { screenTabInSight } from './chronicle-screen.mjs';
import { SCREEN_FLAG } from './screen-switch.mjs';

/** Fired on every client when a hand goes up or down: ({risen: actorId|''}). */
export const HANDS_HOOK = 'chronicleHandsChanged';
const FLAG = 'hand';
const RISE_MS = 1500;
/** The badge's own size on the map, as a share of the token's width. */
const SHARE = 0.38;

const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.Table.Screen.Hand.${key}`, data) : game.i18n.localize(`CHRONICLE.Table.Screen.Hand.${key}`));

/** The hero a player's hand belongs to: their chosen character, else the one hero they own. */
export function heroOf(user) {
  if (user?.character) return user.character;
  const own = (game.actors?.contents ?? []).filter((a) => a.type !== 'npc' && a.hasPlayerOwner && a.testUserPermission?.(user, 'OWNER'));
  return own.find((a) => a.type === 'hero') ?? (own.length === 1 ? own[0] : null);
}

/** Members with a hand up in Chronicle who are not in this world now, for the Director. @type {Map<string, {member: string, name: string, heroId: string, at: number}>} */
const away = new Map();
let tellChronicle = async () => {};

const flagOf = (user) => user?.getFlag?.(FLAG_SCOPE, FLAG) ?? null;

/** Heroes whose hand is up in the running fight, with their unit. */
function fightHands() {
  const combat = screenFight();
  if (!combat) return [];
  const { hands } = fightOf(combat);
  return unitsOf(combat).filter((u) => hands.includes(u.id) && u.lead?.actor && !u.hidden)
    .map((u) => ({ combat, unit: u, actorId: u.lead.actor.id }));
}

/** Everyone with a hand up, oldest first: {key, userId, actorId, name, img}. */
export function raisedHands() {
  const users = (game.users?.contents ?? [...(game.users ?? [])]).map((u) => ({
    id: u.id, name: u.name, active: !!u.active, gm: !!u.isGM, at: Number(flagOf(u)?.at) || null, actorId: flagOf(u)?.at ? (heroOf(u)?.id ?? null) : null,
  }));
  return handsUp(users, fightHands().map((h) => h.actorId)).map((h) => {
    const actor = h.actorId ? game.actors?.get(h.actorId) : null;
    const user = h.userId ? game.users.get(h.userId) : null;
    return { ...h, name: actor?.name ?? user?.name ?? '', img: actor?.img ?? user?.avatar ?? '' };
  }).concat([...away.values()].map((m) => {
    const actor = m.heroId ? game.actors?.find((a) => a.getFlag?.(FLAG_SCOPE, 'entityId') === m.heroId) : null;
    const user = game.users?.get(getUserMappings()[m.member] ?? '');
    return { key: `c:${m.member}`, userId: null, actorId: actor?.id ?? null, name: actor?.name ?? (m.name || user?.name || ''), img: actor?.img ?? user?.avatar ?? 'icons/svg/mystery-man.svg' };
  }));
}

/** Whether this person's own hand is up. */
export const myHandUp = () => !!flagOf(game.user)?.at;

/** Whether a Director here would see a hand go up: one with the new screen, or the turn order in a fight. */
export const handIsSeen = () => !!myUnit() || [...(game.users ?? [])].some((u) => u.isGM && u.active && u.getFlag?.(FLAG_SCOPE, SCREEN_FLAG));

/** This person's hero in the running fight, when it still has a turn to wait for. */
function myUnit(user = game.user) {
  const combat = screenFight();
  const unit = combat ? unitsOf(combat).find((u) => u.side === 'heroes' && !u.down && u.left > 0 && ownsUnit(user, u)) : null;
  return unit ? { combat, unit, up: fightOf(combat).hands.includes(unit.id) } : null;
}

/** Raise or lower this player's own hand, and their hero's in the fight. */
export async function raiseMyHand(on = !myHandUp()) {
  if (game.user.isGM) return;
  const mine = myUnit();
  if (on) await game.user.setFlag(FLAG_SCOPE, FLAG, { at: Date.now() });
  else await game.user.setFlag(FLAG_SCOPE, FLAG, { at: 0 });
  if (mine && mine.up !== on) await ask(mine.combat, 'hand', { id: mine.unit.id });
}

/**
 * The Director answers a hand: it comes down, and with `go` the player is
 * told to go ahead.
 * @param {string} key - from raisedHands
 */
export async function answerHand(key, { go = false } = {}) {
  if (!game.user.isGM) return;
  const h = raisedHands().find((x) => x.key === key);
  if (!h) return;
  if (key.startsWith('c:')) { await tellChronicle({ member: key.slice(2), up: false, go }); return; }
  const user = h.userId ? game.users.get(h.userId) : (game.users?.contents ?? []).find((u) => u.active && !u.isGM && heroOf(u)?.id === h.actorId);
  if (user) await user.setFlag(FLAG_SCOPE, FLAG, { at: 0, go: go ? Date.now() : 0 });
  const inFight = fightHands().find((f) => f.actorId === h.actorId);
  if (inFight) await ask(inFight.combat, 'hand', { id: inFight.unit.id });
}

// ---- On the map ----------------------------------------------------------------

let layer = null;
/** Token id -> {sprite, since}. */
const badges = new Map();
let texture = null;
let ticking = false;
const now = () => globalThis.performance?.now?.() ?? Date.now();

/** The badge's picture: a cream disc with the hand's strokes, drawn once. */
function badgeTexture() {
  if (texture && !texture.destroyed) return texture;
  const S = 128;
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const g = cv.getContext('2d');
  g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 9; g.shadowOffsetY = 4;
  g.fillStyle = '#f3e8cf'; g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 12, 0, Math.PI * 2); g.fill();
  g.shadowColor = 'transparent';
  g.translate(S / 2 - 34, S / 2 - 34); g.scale(68 / 24, 68 / 24);
  g.strokeStyle = '#2a1d0e'; g.lineWidth = 2.2; g.lineCap = 'round'; g.lineJoin = 'round';
  for (const d of HAND_STROKES) g.stroke(new Path2D(d));
  texture = PIXI.Texture.from(cv);
  return texture;
}

/** Where the rise stands at `k` (0 to 1): up past its place, back, then one wave. */
export function risePose(k, motion) {
  if (motion === 'off' || k >= 1) return { y: 0, scale: 1, turn: 0, alpha: 1 };
  if (motion === 'calm') return { y: 0, scale: 1, turn: 0, alpha: Math.min(1, k * 5) };
  const ease = (x) => 1 - (1 - x) ** 3;
  if (k < 0.26) { const e = ease(k / 0.26); return { y: 1 - 1.28 * e, scale: 0.5 + 0.58 * e, turn: 0, alpha: e }; }
  if (k < 0.4) { const e = ease((k - 0.26) / 0.14); return { y: -0.28 * (1 - e), scale: 1.08 - 0.08 * e, turn: 0, alpha: 1 }; }
  const w = (k - 0.4) / 0.6;
  return { y: 0, scale: 1, turn: -Math.sin(w * Math.PI * 3) * 0.26 * (1 - w), alpha: 1 };
}

function place(id) {
  const b = badges.get(id);
  const token = canvas.tokens?.get(id);
  if (!b || !token) return true;
  b.sprite.visible = !!token.visible && (!token.document?.hidden || game.user.isGM);
  const k = (now() - b.since) / RISE_MS;
  const p = risePose(k, currentMotion());
  const size = Math.max(28, token.w * SHARE);
  const m = token.mesh?.position;
  const c = m && Number.isFinite(m.x) ? m : { x: token.x + token.w / 2, y: token.y + token.h / 2 };
  b.sprite.width = size * p.scale; b.sprite.height = size * p.scale;
  b.sprite.position.set(c.x + token.w * 0.36, c.y - token.h * 0.36 + size * p.y);
  b.sprite.rotation = p.turn;
  b.sprite.alpha = p.alpha;
  return k >= 1;
}

function tick() {
  let busy = false;
  for (const id of badges.keys()) if (!place(id)) busy = true;
  if (!busy) { ticking = false; canvas.app?.ticker?.remove(tick); }
}

function drop(id) {
  const b = badges.get(id);
  if (b && !b.sprite.destroyed) b.sprite.destroy();
  badges.delete(id);
}

/** Bring the map's badges in line with whose hands are up. */
function drawBadges(risen = '') {
  if (!canvas?.ready || !globalThis.PIXI?.Sprite) return;
  if (!layer || layer.destroyed) {
    if (!canvas.interface) return;
    layer = new PIXI.Container();
    layer.eventMode = 'none';
    canvas.interface.addChild(layer);
  }
  const up = new Set(raisedHands().map((h) => h.actorId).filter(Boolean));
  const tokens = (canvas.tokens?.placeables ?? []).filter((k) => up.has(k.document?.actorId));
  const want = new Set(tokens.map((k) => k.id));
  for (const id of [...badges.keys()]) if (!want.has(id)) drop(id);
  for (const token of tokens) {
    if (!badges.has(token.id)) {
      const sprite = new PIXI.Sprite(badgeTexture());
      sprite.anchor.set(0.5);
      layer.addChild(sprite);
      badges.set(token.id, { sprite, since: token.document.actorId === risen ? now() : -RISE_MS });
    }
    place(token.id);
  }
  if (!ticking && badges.size && canvas.app?.ticker) { ticking = true; canvas.app.ticker.add(tick); }
}

function teardown() {
  for (const id of [...badges.keys()]) drop(id);
  if (ticking) { ticking = false; canvas.app?.ticker?.remove(tick); }
  layer?.destroy({ children: true });
  layer = null;
}

// ---- Listening -----------------------------------------------------------------

function safely(fn) {
  try { fn(); } catch (err) { console.warn('Chronicle Sync | a raised hand was not shown', err); }
}

/** Whether this person can see the one screen right now, whatever its size. */
function screenInSight() {
  if (!getSetting('screenOn')) return false;
  const el = document.querySelector('.scr-bar, .scr-pill, .scr-side, .scr-full');
  return !!el && (!el.closest('.chronicle-screen-side') || screenTabInSight());
}

// ---- With Chronicle -------------------------------------------------------------

/** Whose hands are up in this world, by user. */
const usersUp = () => new Set(raisedHands().filter((h) => !h.key.startsWith('c:'))
  .map((h) => h.userId ?? (game.users?.contents ?? []).find((u) => u.active && !u.isGM && heroOf(u)?.id === h.actorId)?.id).filter(Boolean));

/** One hand in Chronicle and here, kept by the GM's client that answers for the others. */
function keepWithChronicle(life, getApi, look) {
  const api = getApi();
  if (!api) return;
  const inCharge = () => isAnsweringGM(game.user, game.users?.activeGM);
  const isHere = (id) => !!game.users.get(id)?.active;
  /** A Chronicle from before the raised hand has no such page; it is not asked again. */
  let missing = false;
  const call = async (run, path) => {
    if (missing) return null;
    try { return await run(); } catch (err) {
      if (err?.status === 404 && !/hands\/./.test(path)) missing = true;
      if (err?.status === 404 || err?.status === 403) api.dropLastErrorLogEntry?.({ path, status: err.status });
      console.debug('Chronicle Sync | a raised hand did not reach Chronicle', err?.message);
      return null;
    }
  };
  const list = async () => cleanHands(await call(() => api.get('/dm-screen/hands'), '/dm-screen/hands'));
  tellChronicle = async ({ member, up, go }) => {
    const path = `/dm-screen/hands/${encodeURIComponent(member)}`;
    await call(() => api.put(path, { up, go }), path);
  };

  const hear = async (said) => {
    const d = handFromChronicle(said, { mappings: getUserMappings(), isHere, isUp: (id) => usersUp().has(id) });
    if (!d) return;
    if (d.act === 'show') {
      const row = (await list()).find((h) => h.member === d.member);
      if (row) away.set(d.member, row);
    } else if (d.act === 'hide') away.delete(d.member);
    else if (inCharge()) {
      if (d.act === 'raise') await game.users.get(d.user)?.setFlag(FLAG_SCOPE, FLAG, { at: Date.now() });
      else {
        const h = raisedHands().find((x) => x.userId === d.user);
        if (h) await answerHand(h.key, { go: d.go }); else if (d.go) await game.users.get(d.user)?.setFlag(FLAG_SCOPE, FLAG, { at: 0, go: Date.now() });
      }
    }
    look();
  };
  const read = async () => { for (const h of await list()) await hear({ userId: h.member, up: true }); };

  let was = usersUp();
  life.hook(HANDS_HOOK, () => {
    const now = usersUp();
    const say = handsForChronicle(was, now, { mappings: getUserMappings(), isHere, wentAt: (id) => Number(flagOf(game.users.get(id))?.go) || 0 });
    was = now;
    if (inCharge()) for (const s of say) tellChronicle(s);
  });
  const onMessage = (msg) => { if (msg?.type === HAND_WS) hear(msg.payload).catch((err) => console.debug('Chronicle Sync | a raised hand was not taken in', err?.message)); };
  const onState = (state) => { if (state === 'connected') read().catch(() => {}); };
  api.on('*', onMessage);
  api.onStateChange(onState);
  life.atEnd(() => { api.off('*', onMessage); api.offStateChange(onState); tellChronicle = async () => {}; });
  if (api.state === 'connected') onState('connected');
}

/** Wire the raised hands while this person has the new screen. */
export function registerHands(life, getApi) {
  let was = new Set(raisedHands().map((h) => h.key));
  let wasActors = new Set(raisedHands().map((h) => h.actorId));
  const look = () => safely(() => {
    const list = raisedHands();
    const fresh = list.find((h) => !was.has(h.key) && !(h.actorId && wasActors.has(h.actorId)));
    const changed = list.length !== was.size || list.some((h) => !was.has(h.key));
    was = new Set(list.map((h) => h.key));
    wasActors = new Set(list.map((h) => h.actorId));
    drawBadges(fresh?.actorId ?? '');
    if (!changed) return;
    Hooks.callAll(HANDS_HOOK, { risen: fresh?.key ?? '' });
    // With the screen off, or at the side behind the chat, nothing else would say so.
    if (fresh && game.user.isGM && !screenInSight()) ui.notifications?.info(t('IsUp', { name: fresh.name }));
  });
  if (game.user.isGM) keepWithChronicle(life, getApi, look);
  // A hand left up when this player last closed Foundry is long answered.
  if (!game.user.isGM && myHandUp()) game.user.setFlag(FLAG_SCOPE, FLAG, { at: 0 }).catch(() => {});

  life.hook('updateUser', (user, change) => {
    const flag = change?.flags?.[FLAG_SCOPE]?.[FLAG];
    if (!flag) return;
    if (flag.go && user.id === game.user.id) ui.notifications?.info(t('GoAheadToYou'));
    look();
  });
  life.hook('userConnected', look);
  // The turn starting takes the hand down in the fight; this player's own follows it.
  let myFightHand = !!myUnit()?.up;
  const onFight = () => {
    if (!game.user.isGM) {
      const mine = myUnit();
      const up = !!mine?.up;
      if (myFightHand && !up && myHandUp()) game.user.setFlag(FLAG_SCOPE, FLAG, { at: 0 }).catch(() => {});
      myFightHand = up;
    }
    look();
  };
  for (const hook of ['updateCombat', 'deleteCombat', 'updateCombatant']) life.hook(hook, () => safely(onFight));
  life.hook('canvasReady', () => safely(() => { teardown(); drawBadges(); }));
  life.hook('canvasTearDown', () => safely(teardown));
  life.hook('createToken', () => safely(() => drawBadges()));
  life.hook('deleteToken', () => safely(() => drawBadges()));
  life.hook('refreshToken', (token) => safely(() => { if (badges.has(token.id)) place(token.id); }));
  safely(() => drawBadges());
  life.atEnd(() => {
    teardown();
    away.clear();
    if (!game.user.isGM && myHandUp()) raiseMyHand(false).catch(() => {});
  });
}
