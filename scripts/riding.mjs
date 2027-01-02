/**
 * Chronicle Sync - ride a mount.
 *
 * Mount and Dismount buttons on a token. The rider keeps its own token, sits
 * on the mount and is carried when the mount moves; moving the rider on its
 * own climbs it down. The active GM's client does every write, after checking
 * the asker against Foundry's own permissions. The rules are in `_riding.mjs`.
 */

import { FLAG_SCOPE, MODULE_ID, syncOptions } from './constants.mjs';
import { flagRemoval } from './_flag-removal.mjs';
import { sceneGrid } from './_companions.mjs';
import { tellAsker } from './asker-notice.mjs';
import { ABOARD_FLAG } from './_wagon.mjs';
import { noticeText } from './_escape-html.mjs';
import {
  RIDEABLE_FLAG, RIDING_FLAG, RIDE_FOLLOW_OPTION, canRide, dropTarget, dismountPlace, followPlace, footScale, mayMount as mayMountBy, mountedPlace, rideReaction, rideRules, RIDE_CHOICE,
} from './_riding.mjs';

const CHANNEL = `module.${MODULE_ID}`;

/**
 * The table's riding rule, shared with Chronicle's Game & features > Table
 * rules: the GM's sync copies Chronicle's rule in, and a GM's change here is
 * saved back to Chronicle. Every client reads it, so the Mount button a
 * player sees and the GM's check agree.
 */
export const RIDE_RULE_SETTING = 'rideRule';
const MSG = Object.freeze({ MOUNT: 'ride:mount', DISMOUNT: 'ride:dismount' });
const ID = /^[A-Za-z0-9]{16}$/;
const NO_KEY = Object.freeze({
  same: 'No.same', riding: 'No.riding', mount_riding: 'No.mount_riding',
  no_size: 'No.no_size', too_small: 'No.too_small', too_far: 'No.too_far',
});

function t(key, data) {
  return data ? game.i18n.format(`CHRONICLE.Riding.${key}`, data) : game.i18n.localize(`CHRONICLE.Riding.${key}`);
}

export function isActiveGM() {
  return !!game.user?.isGM && game.users?.activeGM?.id === game.user.id;
}

export function gridOf(scene) {
  return sceneGrid(scene.dimensions, scene.grid?.size);
}

function rules() {
  try { return rideRules(game.settings.get(MODULE_ID, RIDE_RULE_SETTING)); } catch { return rideRules(null); }
}

function aboard(tokenDoc) { return !!tokenDoc?.getFlag?.(FLAG_SCOPE, ABOARD_FLAG); }
export function ridingOf(tokenDoc) {
  return tokenDoc?.getFlag?.(FLAG_SCOPE, RIDING_FLAG) ?? null;
}

/**
 * Whether the Director marked this creature as a mount. Read from the world
 * actor, so the mark holds on every token of it, whatever the token's own
 * copy of the actor says.
 */
export function isMarked(tokenDoc) {
  const actor = tokenDoc?.baseActor ?? tokenDoc?.actor;
  return actor?.getFlag?.(FLAG_SCOPE, RIDEABLE_FLAG) === true;
}

/** A token as the riding rules read it. */
export function shape(tokenDoc) {
  return {
    id: tokenDoc.id, x: tokenDoc.x, y: tokenDoc.y, width: tokenDoc.width, height: tokenDoc.height,
    elevation: Number(tokenDoc.elevation) || 0, level: tokenDoc.level ?? null,
    size: tokenDoc.actor?.system?.combat?.size, riding: ridingOf(tokenDoc)?.mount ?? null,
  };
}

/** Whether a user may climb this rider onto this mount (rules in `_riding.mjs`). */
function mayMount(user, rider, mount) {
  return mayMountBy({
    isGM: user.isGM,
    ownsRider: !!rider.actor?.testUserPermission(user, 'OWNER'),
    ownsMount: !!mount.actor?.testUserPermission(user, 'OWNER'),
    mountHidden: !!mount.hidden,
    mountFriendly: mount.disposition === CONST.TOKEN_DISPOSITIONS.FRIENDLY,
  });
}

async function doMount(scene, rider, mount, user, { dragged = false } = {}) {
  if (!isMarked(mount) || !mayMount(user, rider, mount)) return;
  const ok = canRide(shape(rider), shape(mount), gridOf(scene), rules());
  if (!ok.ok) {
    tellAsker(user, `CHRONICLE.Riding.${NO_KEY[ok.code] ?? 'No.same'}`, { rider: rider.name, mount: mount.name });
    return;
  }
  const place = mountedPlace(shape(mount), { scaleX: rider.texture?.scaleX, scaleY: rider.texture?.scaleY });
  const update = {
    x: place.x, y: place.y, 'texture.scaleX': place.scaleX, 'texture.scaleY': place.scaleY,
    [`flags.${FLAG_SCOPE}.${RIDING_FLAG}`]: place.flag,
  };
  // Drawn above its mount where the Foundry version orders tokens by sort.
  if (typeof mount.sort === 'number') update.sort = mount.sort + 1;
  // Let go on the mount, the rider is already there, so Foundry's animation
  // only shows it shrinking into the seat; from the button it would slide.
  await rider.update(update, syncOptions({ [RIDE_FOLLOW_OPTION]: true, animate: dragged }));
}

async function doDismount(scene, rider, user) {
  const flag = ridingOf(rider);
  if (!flag) return;
  if (!user.isGM && !rider.actor?.testUserPermission(user, 'OWNER')) return;
  const mount = scene.tokens.get(flag.mount);
  const update = onFoot(rider);
  if (mount) {
    const tokens = scene.tokens.contents.map(shape);
    const at = dismountPlace(shape(mount), shape(rider), tokens, gridOf(scene));
    if (at) Object.assign(update, at);
  }
  await rider.update(update, syncOptions({ [RIDE_FOLLOW_OPTION]: true }));
}

function handle(data, user) {
  if (!data || !ID.test(String(data.sceneId ?? '')) || !ID.test(String(data.riderId ?? ''))) return;
  const scene = game.scenes.get(data.sceneId);
  const rider = scene?.tokens.get(data.riderId);
  if (!rider) return;
  const run = data.type === MSG.MOUNT
    ? (ID.test(String(data.mountId ?? '')) && scene.tokens.get(data.mountId) ? doMount(scene, rider, scene.tokens.get(data.mountId), user) : null)
    : doDismount(scene, rider, user);
  run?.catch?.((err) => console.warn('Chronicle Sync | riding', err));
}

function request(data) {
  if (isActiveGM()) return handle(data, game.user);
  if (!game.users.activeGM) {
    ui.notifications?.warn(t('NoGM'));
    return;
  }
  game.socket.emit(CHANNEL, data);
}

/** The update that puts a rider back on foot where it stands. */
function onFoot(rider) {
  const foot = footScale(ridingOf(rider), rider.actor?.system?.combat?.size);
  return { ...flagRemoval(FLAG_SCOPE, RIDING_FLAG), 'texture.scaleX': foot.scaleX, 'texture.scaleY': foot.scaleY };
}

/** The mount moved: carry its riders. The rider moved alone: it climbed down. */
async function onUpdateToken(doc, change, options) {
  if (!isActiveGM()) return;
  const moved = change.x !== undefined || change.y !== undefined;
  const scene = doc.parent;
  if (!moved || !scene) return;
  const tokens = scene.tokens.contents.map((tk) => ({ id: tk.id, x: tk.x, y: tk.y, flag: ridingOf(tk) }));
  const plan = rideReaction({ id: doc.id, x: doc.x, y: doc.y, flag: ridingOf(doc) }, { moved, follow: !!options?.[RIDE_FOLLOW_OPTION] }, tokens);
  if (plan.dismount) await doc.update(onFoot(doc), syncOptions({ [RIDE_FOLLOW_OPTION]: true }));
  const updates = plan.riders.map((id) => {
    const rider = scene.tokens.get(id);
    return { _id: id, ...followPlace(doc, ridingOf(rider)) };
  });
  if (updates.length) await scene.updateEmbeddedDocuments('Token', updates, syncOptions({ [RIDE_FOLLOW_OPTION]: true }));
}

/** The marked mount a token stood on `at` would climb onto for this user, or null. */
function seatFor(doc, at, user) {
  const scene = doc?.parent;
  // A wagon's passenger steps off before it can mount anything.
  if (!scene || ridingOf(doc) || aboard(doc)) return null;
  // A token carrying riders of its own stays a mount, never a rider.
  if (scene.tokens.some((tk) => ridingOf(tk)?.mount === doc.id)) return null;
  const grid = gridOf(scene);
  const me = { ...shape(doc), ...at };
  const house = rules();
  const others = scene.tokens.contents.filter((tk) => tk.id !== doc.id).map((tk) => ({
    ...shape(tk),
    marked: isMarked(tk) && mayMount(user, doc, tk) && canRide(me, shape(tk), grid, house).ok,
  }));
  const target = dropTarget(me, others, grid);
  return target ? scene.tokens.get(target.id) : null;
}

/**
 * A token let go on a marked mount climbs on, as whoever dragged it. Only a
 * pointer drag counts: walking past with the keys, a teleport, an undo or
 * the mount's own carry never seats anyone.
 */
async function onMoveToken(doc, movement, operation, user) {
  if (!isActiveGM() || movement?.method !== 'dragging' || operation?.[RIDE_FOLLOW_OPTION] || !user) return;
  const mount = seatFor(doc, {}, user);
  if (mount) await doMount(doc.parent, doc, mount, user, { dragged: true });
}

/** A mount left the map: its riders are on foot again. */
async function onDeleteToken(doc) {
  if (!isActiveGM() || !doc.parent) return;
  const riders = doc.parent.tokens.filter((tk) => ridingOf(tk)?.mount === doc.id);
  for (const rider of riders) await rider.update(onFoot(rider), syncOptions({ [RIDE_FOLLOW_OPTION]: true }));
}

export function hudButton(col, tag, { icon, label, tooltip, active, onClick }) {
  const el = document.createElement(tag);
  if (tag === 'button') el.type = 'button';
  el.className = `control-icon chronicle-ride-hud${active ? ' active' : ''}`;
  // Foundry draws a tooltip as HTML, so names are escaped there.
  el.dataset.tooltip = tooltip;
  el.setAttribute('aria-label', label);
  el.innerHTML = `<i class="fa-solid ${icon}"></i>`;
  el.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    onClick();
  });
  col.appendChild(el);
}

/** The Director's saddle button: mark or unmark this creature as a mount. */
function markButton(hud, col, tag, tokenDoc) {
  const actor = tokenDoc.baseActor ?? tokenDoc.actor;
  if (!actor) return;
  const on = isMarked(tokenDoc);
  const key = on ? 'Mark.Off' : 'Mark.On';
  hudButton(col, tag, {
    icon: 'fa-horse-head', active: on,
    label: t(key, { name: actor.name }), tooltip: t(key, { name: noticeText(actor.name) }),
    onClick: () => {
      setMark(actor, !on).then(() => hud.render?.()).catch((err) => console.warn('Chronicle Sync | riding', err));
    },
  });
}

/**
 * Mark or unmark a creature. The flag is set here so the table sees it at
 * once; a creature that follows a Chronicle page also keeps the mark there,
 * which is what brings it back after a reconnect.
 */
async function setMark(actor, on) {
  await (on ? actor.setFlag(FLAG_SCOPE, RIDEABLE_FLAG, true) : actor.unsetFlag(FLAG_SCOPE, RIDEABLE_FLAG));
  await game.modules.get(MODULE_ID)?.api?.syncManager?.saveMountMark?.(actor, on);
}

function onRenderHud(hud, html) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  const col = root?.querySelector('.col.right');
  const tokenDoc = hud?.object?.document;
  const scene = tokenDoc?.parent;
  if (!col || !tokenDoc?.actor || !scene) return;
  col.querySelectorAll('.chronicle-ride-hud').forEach((el) => el.remove());
  const tag = col.querySelector('.control-icon')?.tagName === 'BUTTON' ? 'button' : 'div';
  const base = { sceneId: scene.id };
  const riders = [tokenDoc, ...scene.tokens.filter((tk) => ridingOf(tk)?.mount === tokenDoc.id)]
    .filter((tk) => ridingOf(tk) && (game.user.isGM || tk.isOwner));
  for (const rider of riders) {
    hudButton(col, tag, {
      icon: 'fa-person-walking-arrow-right', active: true,
      label: t('Dismount', { rider: rider.name }), tooltip: t('Dismount', { rider: noticeText(rider.name) }),
      onClick: () => { hud.close?.(); request({ ...base, type: MSG.DISMOUNT, riderId: rider.id }); },
    });
  }
  if (game.user.isGM) markButton(hud, col, tag, tokenDoc);
  if (ridingOf(tokenDoc) || aboard(tokenDoc) || !(game.user.isGM || tokenDoc.isOwner)) return;
  const grid = gridOf(scene);
  const me = shape(tokenDoc);
  const house = rules();
  for (const mount of scene.tokens) {
    if (!isMarked(mount) || !mayMount(game.user, tokenDoc, mount) || !canRide(me, shape(mount), grid, house).ok) continue;
    hudButton(col, tag, {
      icon: 'fa-horse', active: false,
      label: t('Mount', { mount: mount.name }), tooltip: t('Mount', { mount: noticeText(mount.name) }),
      onClick: () => { hud.close?.(); request({ ...base, type: MSG.MOUNT, riderId: tokenDoc.id, mountId: mount.id }); },
    });
  }
}

/* ---------- On the map: the saddle mark and the seat that opens on a drag ---------- */

const BADGE = Symbol('chronicleSaddle');
const SEAT = Symbol('chronicleSeat');
const GOLD = 0xd9c39a;
const DARK = 0x1b1712;
/** The mount showing an open seat for the token being dragged, if any. */
let seatOn = null;

/** Fill a shape in either drawing style Foundry's PIXI may speak. */
function shapeOn(g, draw, fill, alpha = 1, line = null) {
  if (typeof g.beginFill === 'function') {
    if (line) g.lineStyle(line.width, line.color, line.alpha ?? 1); else g.lineStyle(0);
    g.beginFill(fill, alpha); draw(g, 'v7'); g.endFill();
  } else {
    draw(g, 'v8'); if (fill !== null) g.fill({ color: fill, alpha });
    if (line) g.stroke({ width: line.width, color: line.color, alpha: line.alpha ?? 1 });
  }
}

function circle(x, y, r) { return (g, v) => (v === 'v7' ? g.drawCircle(x, y, r) : g.circle(x, y, r)); }
function ellipse(x, y, rx, ry) { return (g, v) => (v === 'v7' ? g.drawEllipse(x, y, rx, ry) : g.ellipse(x, y, rx, ry)); }

/** A small saddle seen from above, on a dark disc: the mark everyone sees on a mount. */
function saddleBadge() {
  const g = new PIXI.Graphics();
  shapeOn(g, circle(0, 0, 10), DARK, 0.9, { width: 1.5, color: GOLD });
  shapeOn(g, ellipse(0, 1.5, 5, 3.6), GOLD);
  shapeOn(g, ellipse(0, 2.2, 2.6, 1.7), DARK);
  shapeOn(g, circle(0, -4, 1.8), GOLD);
  g.eventMode = 'none';
  return g;
}

/** The open seat: a soft ring round the mount and a lit seat on its back. */
function seatMark(w, h) {
  const g = new PIXI.Graphics();
  const r = Math.min(w, h) / 2;
  shapeOn(g, circle(w / 2, h / 2, r + 3), null, 0, { width: 3, color: GOLD, alpha: 0.9 });
  shapeOn(g, ellipse(w / 2, h * 0.42, r * 0.34, r * 0.24), GOLD, 0.35, { width: 2, color: GOLD, alpha: 0.9 });
  g.eventMode = 'none';
  return g;
}

function dropChild(token, key) {
  const c = token?.[key];
  if (c && !c.destroyed) c.destroy();
  if (token) token[key] = null;
}

/** Keep a token's saddle mark in step with its actor's flag. */
function drawBadge(token) {
  if (token.isPreview || !isMarked(token.document)) return dropChild(token, BADGE);
  let b = token[BADGE];
  if (!b || b.destroyed) b = token[BADGE] = token.addChild(saddleBadge());
  const r = Math.max(8, Math.min(token.w, token.h) * 0.1);
  b.scale.set(r / 10);
  b.position.set(token.w - r, token.h - r);
}

/**
 * Open the seat on the marked mount under a dragged token, and close the last
 * one. The same check as the drop, so a seat only opens where letting go works.
 */
function showSeat(preview) {
  const doc = preview.document;
  const target = doc && (game.user.isGM || doc.isOwner) ? seatFor(doc, { x: preview.x, y: preview.y }, game.user) : null;
  const mount = target ? canvas.tokens?.get(target.id) : null;
  if (seatOn && seatOn !== mount) { dropChild(seatOn, SEAT); seatOn = null; }
  if (mount && (!mount[SEAT] || mount[SEAT].destroyed)) { mount[SEAT] = mount.addChildAt(seatMark(mount.w, mount.h), 0); seatOn = mount; }
}

function onRefreshToken(token) {
  try {
    if (token.isPreview) showSeat(token);
    else drawBadge(token);
  } catch (err) {
    // A mark that can't be drawn is left off; riding still works without it.
    console.debug('Chronicle Sync | riding mark', err);
  }
}

function onDestroyToken(token) {
  if (token?.isPreview && seatOn) { dropChild(seatOn, SEAT); seatOn = null; }
}

/** Redraw a creature's tokens once its mark changes. */
function onUpdateActor(actor, change) {
  if (!foundry.utils.hasProperty(change, `flags.${FLAG_SCOPE}`)) return;
  for (const token of actor.getActiveTokens?.() ?? []) onRefreshToken(token);
}

/** Hooks for every client. */
export function registerRiding() {
  game.settings.register(MODULE_ID, RIDE_RULE_SETTING, {
    name: 'CHRONICLE.Riding.Rule.Name',
    hint: 'CHRONICLE.Riding.Rule.Hint',
    scope: 'world',
    config: true,
    type: String,
    choices: { [RIDE_CHOICE.BOOK]: 'CHRONICLE.Riding.Rule.Book', [RIDE_CHOICE.SAME]: 'CHRONICLE.Riding.Rule.Same' },
    default: RIDE_CHOICE.BOOK,
    // Fires on every client; only the active GM's sync saves it to Chronicle,
    // and it skips a value that came from Chronicle in the first place. Not
    // awaited: the sync's own set runs inside the step this save queues after.
    onChange: (value) => { game.modules.get(MODULE_ID)?.api?.syncManager?.saveRideRule?.(value)?.catch?.(() => {}); },
  });
  Hooks.on('renderTokenHUD', onRenderHud);
  Hooks.on('moveToken', (doc, movement, operation, user) => {
    onMoveToken(doc, movement, operation, user).catch((err) => console.warn('Chronicle Sync | riding', err));
  });
  Hooks.on('refreshToken', onRefreshToken);
  Hooks.on('destroyToken', onDestroyToken);
  Hooks.on('updateActor', onUpdateActor);
  Hooks.on('updateToken', (doc, change, options) => {
    onUpdateToken(doc, change, options).catch((err) => console.warn('Chronicle Sync | riding', err));
  });
  Hooks.on('deleteToken', (doc) => {
    onDeleteToken(doc).catch((err) => console.warn('Chronicle Sync | riding', err));
  });
  game.socket.on(CHANNEL, (data, senderId) => {
    if ((data?.type !== MSG.MOUNT && data?.type !== MSG.DISMOUNT) || !isActiveGM()) return;
    // The asker comes from Foundry's socket layer, never from the payload.
    const user = game.users.get(senderId);
    if (user) handle(data, user);
  });
}
