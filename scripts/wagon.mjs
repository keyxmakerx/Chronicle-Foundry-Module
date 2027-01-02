/**
 * Chronicle Sync - wagons hitched to mounts.
 *
 * The Director places a plain wagon token (Director tools > Place a wagon) or
 * marks any token as a wagon. Dragged up to a creature marked as a mount and
 * let go, it hitches: it turns to face the mount, two shafts and a rope knot
 * are drawn between them, and from then on it trails the mount like a cart.
 * Right-click either token to unhitch, or drag the wagon away. The active
 * GM's client does every write; the geometry is in `_wagon.mjs`.
 */

import { FLAG_SCOPE, MODULE_ID, syncOptions } from './constants.mjs';
import { flagRemoval } from './_flag-removal.mjs';
import { noticeText } from './_escape-html.mjs';
import { gridOf, hudButton, isActiveGM, isMarked, ridingOf, shape } from './riding.mjs';
import {
  ABOARD_FLAG, ABOARD_OPTION, HITCH_FLAG, HITCH_FOLLOW_OPTION, SEATS_SHOWN, WAGON_FLAG, WAGON_SRC, centreOf, inWagon, seatPlace, crossesWall, hitchTarget, shaftLines, startTrail, stillAtMount, trackPlace, trailPlace,
} from './_wagon.mjs';
import { tellAsker } from './asker-notice.mjs';

function t(key, data) {
  return data ? game.i18n.format(`CHRONICLE.Wagon.${key}`, data) : game.i18n.localize(`CHRONICLE.Wagon.${key}`);
}

function isWagon(doc) { return doc?.getFlag?.(FLAG_SCOPE, WAGON_FLAG) === true; }
function hitchOf(doc) { return doc?.getFlag?.(FLAG_SCOPE, HITCH_FLAG) ?? null; }
function wagonShape(doc) { return { ...shape(doc), rotation: Number(doc.rotation) || 0 }; }
function wagonsOf(mount) {
  return mount.parent?.tokens.filter((tk) => isWagon(tk) && hitchOf(tk)?.mount === mount.id) ?? [];
}

/* ---------- Riders in the wagon ---------- */

const CHANNEL = `module.${MODULE_ID}`;
const MSG_OFF = 'wagon:off';
const ID = /^[A-Za-z0-9]{16}$/;

function aboardOf(doc) { return doc?.getFlag?.(FLAG_SCOPE, ABOARD_FLAG) ?? null; }
/** The wagon's riders, in the order they climbed in. */
function ridersOf(wagon) {
  // GM-hidden riders sit last, so they fall on the count rather than take a seat players see.
  return (wagon.parent?.tokens.filter((tk) => aboardOf(tk)?.wagon === wagon.id) ?? [])
    .sort((a, b) => (Number(!!a.hidden) - Number(!!b.hidden)) || ((Number(aboardOf(a).at) || 0) - (Number(aboardOf(b).at) || 0)));
}
/** What a rider looked like before it climbed in. */
function ownLook(flag) {
  const look = { alpha: Number(flag.alpha) || 1, 'texture.scaleX': Number(flag.scaleX) || 1, 'texture.scaleY': Number(flag.scaleY) || 1 };
  if (Number.isFinite(Number(flag.sort))) look.sort = Number(flag.sort);
  return look;
}
/** Tokens that pull, carry or ride something else never climb into a wagon. */
function mayClimbIn(doc) {
  return !isWagon(doc) && !!doc.actor && !isMarked(doc) && !wagonsOf(doc).length && !ridingOf(doc)
    && !doc.parent?.tokens.some((tk) => ridingOf(tk)?.mount === doc.id);
}
/** A player boards a token they own onto a wagon they can see; the GM any token. */
function mayBoard(user, rider, wagon) {
  if (!user) return false;
  if (user.isGM) return true;
  return !wagon.hidden && !!rider.actor?.testUserPermission?.(user, 'OWNER');
}

/** Seat every rider of the wagon as it stands now: the bed's first six, the rest on the count. */
async function seatRiders(wagon) {
  const scene = wagon.parent;
  const riders = ridersOf(wagon);
  if (!riders.length) return;
  const grid = gridOf(scene);
  const updates = riders.map((r, i) => {
    const flag = aboardOf(r);
    const at = seatPlace(wagonShape(wagon), i, riders.length, shape(r), grid, flag.scaleX);
    return {
      _id: r.id, x: at.x, y: at.y, alpha: at.shown ? (Number(flag.alpha) || 1) : 0,
      elevation: Number(wagon.elevation) || 0, sort: (Number(wagon.sort) || 0) + 1,
      ...(wagon.level != null ? { level: wagon.level } : {}),
      'texture.scaleX': Math.sign(Number(flag.scaleX) || 1) * at.scale,
      'texture.scaleY': Math.sign(Number(flag.scaleY) || 1) * at.scale,
    };
  });
  await scene.updateEmbeddedDocuments('Token', updates, syncOptions({ [ABOARD_OPTION]: true, animate: true }));
}

async function board(rider, wagon) {
  if (aboardOf(rider) || !mayClimbIn(rider)) return;
  await rider.update({
    [`flags.${FLAG_SCOPE}.${ABOARD_FLAG}`]: {
      wagon: wagon.id, at: Date.now(), alpha: Number(rider.alpha) || 1, sort: Number(rider.sort) || 0,
      scaleX: Number(rider.texture?.scaleX) || 1, scaleY: Number(rider.texture?.scaleY) || 1,
    },
  }, syncOptions({ [ABOARD_OPTION]: true }));
  await seatRiders(wagon);
}

/** A free square beside the wagon, else its side. */
function besideWagon(wagon, rider) {
  const scene = wagon.parent;
  const grid = gridOf(scene);
  const s = grid.size;
  const c = centreOf(wagonShape(wagon), grid);
  const reach = ((Number(wagon.width) || 2) / 2 + 0.5) * s;
  const taken = scene.tokens.filter((tk) => tk.id !== rider.id && !aboardOf(tk)).map((tk) => centreOf(shape(tk), grid));
  for (const [dx, dy] of [[-1, 0], [1, 0], [-1, -0.6], [1, -0.6], [-1, 0.6], [1, 0.6], [0, 1.2]]) {
    const x = Math.round((c.x + dx * reach) / s - 0.5) * s;
    const y = Math.round((c.y + dy * reach) / s - 0.5) * s;
    if (!taken.some((p) => Math.abs(p.x - (x + s / 2)) < s * 0.6 && Math.abs(p.y - (y + s / 2)) < s * 0.6)) return { x, y };
  }
  return { x: Math.round((c.x - reach) / s) * s, y: Math.round(c.y / s) * s };
}

/** Climb a rider down, where it was let go or beside the wagon, back at its own size. */
async function stepOff(rider, at = null) {
  const flag = aboardOf(rider);
  if (!flag) return;
  const wagon = rider.parent?.tokens.get(flag.wagon);
  const place = at ?? (wagon ? besideWagon(wagon, rider) : {});
  await rider.update({
    ...place, ...flagRemoval(FLAG_SCOPE, ABOARD_FLAG), ...ownLook(flag),
  }, syncOptions({ [ABOARD_OPTION]: true }));
  if (wagon) await seatRiders(wagon);
}

/** Someone who may move the rider, or the GM, lets it off; a player's press goes to the active GM. */
function askStepOff(rider) {
  if (isActiveGM()) return stepOff(rider);
  if (!game.users.activeGM) { ui.notifications?.warn(t('NoGM')); return Promise.resolve(); }
  game.socket.emit(CHANNEL, { type: MSG_OFF, sceneId: rider.parent.id, riderId: rider.id });
  return Promise.resolve();
}

/** The list of everyone aboard, with Step off beside each, from the wagon's token menu. */
async function showAboard(wagon) {
  const riders = ridersOf(wagon).map((r, i) => ({ r, counted: i >= SEATS_SHOWN }))
    .filter(({ r }) => game.user.isGM || r.isOwner || !r.hidden);
  const V2 = foundry.applications?.api?.DialogV2;
  if (!V2 || !riders.length) return;
  const content = `<p>${noticeText(t('AboardCount', { n: riders.length }))}</p>`;
  // Labels are drawn as HTML and a token's name is anyone's text, so it is escaped.
  const buttons = riders.map(({ r, counted }) => ({
    action: r.id,
    label: t(counted ? 'StepOffCounted' : 'StepOffName', { name: noticeText(r.name) }),
    disabled: !(game.user.isGM || r.isOwner),
  }));
  buttons.push({ action: 'close', label: t('Close'), default: true });
  const picked = await V2.wait({ window: { title: t('AboardTitle') }, content, buttons, rejectClose: false });
  const rider = picked && picked !== 'close' ? wagon.parent?.tokens.get(picked) : null;
  if (rider) await askStepOff(rider);
}

/** Only someone who may move both tokens hitches or unhitches them. */
function mayHitch(user, wagon, mount) {
  return !!user && !!wagon?.canUserModify?.(user, 'update') && (!mount || !!mount.canUserModify?.(user, 'update'));
}

/** Turn the wagon to its mount, hitch it, and draw it trailing. */
async function hitch(wagon, mount) {
  if (!isWagon(wagon) || !isMarked(mount)) return;
  const grid = gridOf(wagon.parent);
  const at = trailPlace(wagonShape(wagon), shape(mount), grid);
  const trail = startTrail({ ...wagonShape(wagon), ...at }, shape(mount), grid);
  await wagon.update(
    { ...at, elevation: mount.elevation, [`flags.${FLAG_SCOPE}.${HITCH_FLAG}`]: { mount: mount.id, trail } },
    syncOptions({ [HITCH_FOLLOW_OPTION]: true }),
  );
}

async function unhitch(wagon) {
  if (!hitchOf(wagon)) return;
  await wagon.update(flagRemoval(FLAG_SCOPE, HITCH_FLAG), syncOptions({ [HITCH_FOLLOW_OPTION]: true }));
}

/** The scene's walls as the wagon's path check reads them: a closed wall that stops movement blocks. */
function wallsOf(scene) {
  const none = CONST.WALL_MOVEMENT_TYPES?.NONE ?? 0;
  const open = CONST.WALL_DOOR_STATES?.OPEN ?? 1;
  return scene.walls.contents.map((w) => ({ c: w.c, blocks: w.move !== none && !(w.door > 0 && w.ds === open) }));
}

/**
 * The centres the mount passed through on this move, in order: its waypoints
 * where Foundry reports them, so a bent drag is followed bend by bend, else
 * just where it stopped.
 */
function stepsOf(mount, movement, grid) {
  const size = { width: mount.width, height: mount.height };
  const ways = movement?.passed?.waypoints;
  const pts = Array.isArray(ways) ? ways.filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y)).map((p) => centreOf({ ...size, x: p.x, y: p.y }, grid)) : [];
  pts.push(centreOf(shape(mount), grid));
  return pts;
}

/**
 * Where each of a moved mount's wagons goes. A wagon whose way is blocked by
 * a wall, or whose mount left its floor or height, stops and comes unhitched,
 * and the one who moved the mount is told. Undo of the mount's move puts the
 * wagon back where it stood before.
 */
function followPlan(mount, movement, user) {
  const scene = mount.parent;
  const grid = gridOf(scene);
  const walls = wallsOf(scene);
  const follow = [];
  const loose = [];
  for (const w of wagonsOf(mount)) {
    const h = hitchOf(w);
    const sameFloor = (Number(w.elevation) || 0) === (Number(mount.elevation) || 0) && (w.level ?? null) === (mount.level ?? null);
    if (!sameFloor) { loose.push(w); continue; }
    const undo = movement?.method === 'undo' && h.back && h.backMount
      && h.backMount.x === mount.x && h.backMount.y === mount.y;
    const at = undo ? { ...h.back, trail: h.backTrail } : trackPlace(wagonShape(w), shape(mount), h.trail, stepsOf(mount, movement, grid), grid);
    const from = centreOf(w, grid);
    const to = centreOf({ ...w, x: at.x, y: at.y }, grid);
    if (!undo && crossesWall(from, to, walls)) { loose.push(w); continue; }
    const back = { x: w.x, y: w.y, rotation: Number(w.rotation) || 0 };
    const origin = movement?.origin ?? null;
    follow.push({
      _id: w.id, x: at.x, y: at.y, rotation: at.rotation,
      [`flags.${FLAG_SCOPE}.${HITCH_FLAG}`]: {
        mount: mount.id, trail: at.trail ?? h.trail ?? null,
        ...(origin ? { back, backTrail: h.trail ?? null, backMount: { x: origin.x, y: origin.y } } : {}),
      },
    });
  }
  if (loose.length && user) tellAsker(user, 'CHRONICLE.Wagon.Stuck', { wagon: loose[0].name, mount: mount.name });
  return { follow, loose };
}

/**
 * The mount moved: its wagons trail it. A hitched wagon moved on its own
 * comes unhitched where it stands, unless it went along with its mount (both
 * dragged together). A wagon let go beside a marked mount hitches to it, on
 * a pointer drag only.
 */
async function onMoveToken(doc, movement, operation, user) {
  if (!isActiveGM() || operation?.[ABOARD_OPTION]) return;
  const scene = doc.parent;
  if (!scene) return;
  const grid = gridOf(scene);
  // However a wagon moved, its riders come along in their seats.
  if (isWagon(doc)) await seatRiders(doc);
  if (operation?.[HITCH_FOLLOW_OPTION]) return;
  const flag = aboardOf(doc);
  if (flag) {
    // A rider dragged within the bed keeps its seat; dragged out, it climbs down there.
    const wagon = scene.tokens.get(flag.wagon);
    if (wagon && inWagon(wagonShape(wagon), centreOf(shape(doc), grid), grid)) return seatRiders(wagon);
    return stepOff(doc, { x: doc.x, y: doc.y });
  }
  if (movement?.method === 'dragging' && mayClimbIn(doc)) {
    const me = shape(doc);
    const at = centreOf(me, grid);
    const wagon = scene.tokens.find((tk) => isWagon(tk) && tk.id !== doc.id && inWagon(wagonShape(tk), at, grid)
      && (Number(tk.elevation) || 0) === me.elevation && (tk.level ?? null) === me.level);
    if (wagon && mayBoard(user, doc, wagon)) return board(doc, wagon);
  }
  if (isWagon(doc)) {
    const h = hitchOf(doc);
    const mount = h ? scene.tokens.get(h.mount) : null;
    if (h) {
      if (!mount || !stillAtMount(wagonShape(doc), shape(mount), grid)) await unhitch(doc);
      return;
    }
    if (movement?.method !== 'dragging') return;
    const others = scene.tokens.contents.map((tk) => ({ ...shape(tk), marked: isMarked(tk) && !isWagon(tk) }));
    const target = hitchTarget(wagonShape(doc), others, grid);
    const near = target ? scene.tokens.get(target.id) : null;
    if (near && mayHitch(user, doc, near)) await hitch(doc, near);
    return;
  }
  if (!wagonsOf(doc).length) return;
  const { follow, loose } = followPlan(doc, movement, user);
  if (follow.length) await scene.updateEmbeddedDocuments('Token', follow, syncOptions({ [HITCH_FOLLOW_OPTION]: true }));
  for (const w of loose) await unhitch(w);
}

/** Every client: a hitch put on or taken off redraws the shafts, which a flag change alone doesn't. */
function onUpdateTokenDrawing(doc, change) {
  if (!foundry.utils.hasProperty(change, `flags.${FLAG_SCOPE}`)) return;
  try {
    if (doc.object) { drawShafts(doc.object); drawCount(doc.object); }
    // A rider climbing in or out changes its wagon's count.
    const w = doc.parent?.tokens.get(aboardOf(doc)?.wagon ?? change?.flags?.[FLAG_SCOPE]?.[ABOARD_FLAG]?.wagon);
    if (w?.object) drawCount(w.object);
    else for (const tk of doc.parent?.tokens ?? []) if (isWagon(tk) && tk.object) drawCount(tk.object);
  } catch (err) { console.debug('Chronicle Sync | wagon shafts', err); }
}

/** A mount left the map: its wagons stay where they are, unhitched. */
async function onDeleteToken(doc) {
  if (!isActiveGM() || !doc.parent) return;
  // A deleted wagon leaves nothing on its mount to clear; its riders climb down where they sit.
  // One write, and only for riders still on the map: a rider deleted with its wagon is skipped.
  const down = doc.parent.tokens.filter((tk) => aboardOf(tk)?.wagon === doc.id)
    .map((r) => ({ _id: r.id, ...flagRemoval(FLAG_SCOPE, ABOARD_FLAG), ...ownLook(aboardOf(r)) }));
  if (down.length) await doc.parent.updateEmbeddedDocuments('Token', down, syncOptions({ [ABOARD_OPTION]: true }));
  const left = aboardOf(doc) ? doc.parent.tokens.get(aboardOf(doc).wagon) : null;
  if (left) await seatRiders(left);
  for (const w of wagonsOf(doc)) await unhitch(w);
}

/* ---------- The token HUD ---------- */

function onRenderHud(hud, html) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  const col = root?.querySelector('.col.right');
  const doc = hud?.object?.document;
  const scene = doc?.parent;
  if (!col || !scene) return;
  const tag = col.querySelector('.control-icon')?.tagName === 'BUTTON' ? 'button' : 'div';
  const run = (fn) => () => { hud.close?.(); fn().catch((err) => console.warn('Chronicle Sync | wagon', err)); };
  if (isWagon(doc)) {
    const h = hitchOf(doc);
    const mount = h ? scene.tokens.get(h.mount) : null;
    if (mount && mayHitch(game.user, doc, mount)) {
      hudButton(col, tag, {
        icon: 'fa-link-slash', active: true,
        label: t('Unhitch', { mount: mount.name }), tooltip: t('Unhitch', { mount: noticeText(mount.name) }),
        onClick: run(() => unhitch(doc)),
      });
    } else {
      const others = scene.tokens.contents.map((tk) => ({ ...shape(tk), marked: isMarked(tk) && !isWagon(tk) }));
      const target = hitchTarget(wagonShape(doc), others, gridOf(scene));
      const near = target ? scene.tokens.get(target.id) : null;
      if (near && mayHitch(game.user, doc, near)) {
        hudButton(col, tag, {
          icon: 'fa-link', active: false,
          label: t('Hitch', { mount: near.name }), tooltip: t('Hitch', { mount: noticeText(near.name) }),
          onClick: run(() => hitch(doc, near)),
        });
      }
    }
  }
  for (const w of wagonsOf(doc).filter((x) => mayHitch(game.user, x, doc))) {
    hudButton(col, tag, {
      icon: 'fa-link-slash', active: true,
      label: t('UnhitchWagon', { wagon: w.name }), tooltip: t('UnhitchWagon', { wagon: noticeText(w.name) }),
      onClick: run(() => unhitch(w)),
    });
  }
  if (isWagon(doc) && ridersOf(doc).length) {
    hudButton(col, tag, {
      icon: 'fa-users', active: false,
      label: t('Aboard', { n: ridersOf(doc).length }), tooltip: t('Aboard', { n: ridersOf(doc).length }),
      onClick: () => { hud.close?.(); showAboard(doc).catch((err) => console.warn('Chronicle Sync | wagon', err)); },
    });
  }
  if (aboardOf(doc) && (game.user.isGM || doc.isOwner)) {
    hudButton(col, tag, {
      icon: 'fa-person-walking-arrow-right', active: true, label: t('StepOff'), tooltip: t('StepOff'),
      onClick: () => { hud.close?.(); askStepOff(doc).catch((err) => console.warn('Chronicle Sync | wagon', err)); },
    });
  }
  // Any token without an actor can be used as a wagon, for a table with its own cart art.
  if (game.user.isGM && !hitchOf(doc) && !wagonsOf(doc).length && !ridersOf(doc).length && (!doc.actor || isWagon(doc))) {
    const on = isWagon(doc);
    hudButton(col, tag, {
      icon: 'fa-trailer', active: on,
      label: t(on ? 'NotWagon' : 'UseAsWagon'), tooltip: t(on ? 'NotWagon' : 'UseAsWagon'),
      onClick: run(() => (on ? doc.unsetFlag(FLAG_SCOPE, WAGON_FLAG) : doc.setFlag(FLAG_SCOPE, WAGON_FLAG, true))),
    });
  }
}

/* ---------- On the map: the shafts and the knot ---------- */

const SHAFTS = Symbol('chronicleShafts');
const COUNT = Symbol('chronicleWagonCount');
const WOOD = 0x6b5138;
const DARK = 0x2d2218;
const ROPE = 0xc9b48a;

/** Draw, in the wagon's own space, the shafts to its mount as both stand right now. */
function drawShafts(token) {
  const doc = token.document;
  const h = !token.isPreview && isWagon(doc) ? hitchOf(doc) : null;
  // A mount this viewer can't see draws no shafts, so they never point at it.
  const seen = h ? canvas.tokens?.get(h.mount) : null;
  const mount = seen?.visible ? seen : null;
  if (!mount) {
    if (token[SHAFTS] && !token[SHAFTS].destroyed) token[SHAFTS].destroy();
    token[SHAFTS] = null;
    return;
  }
  let g = token[SHAFTS];
  if (!g || g.destroyed) { g = token[SHAFTS] = token.addChildAt(new PIXI.Graphics(), 0); g.eventMode = 'none'; }
  g.clear();
  const wc = { x: token.x + token.w / 2, y: token.y + token.h / 2 };
  const mc = { x: mount.x + mount.w / 2, y: mount.y + mount.h / 2 };
  const rotation = token.mesh?.angle ?? doc.rotation;
  const { shafts, knot } = shaftLines(wc, rotation, { w: token.w, h: token.h }, mc, Math.min(mount.w, mount.h) / 2);
  const local = (x, y) => [x - token.x, y - token.y];
  const v7 = typeof g.lineStyle === 'function';
  for (const [width, color] of [[Math.max(4, token.w * 0.055), DARK], [Math.max(2.5, token.w * 0.035), WOOD]]) {
    for (const [x1, y1, x2, y2] of shafts) {
      const [a, b] = local(x1, y1);
      const [c, d] = local(x2, y2);
      if (v7) { g.lineStyle(width, color, 1); g.moveTo(a, b); g.lineTo(c, d); } else { g.moveTo(a, b).lineTo(c, d).stroke({ width, color, cap: 'round' }); }
    }
  }
  const [kx, ky] = local(knot.x, knot.y);
  const kr = Math.max(4, token.w * 0.04);
  if (v7) { g.lineStyle(1.5, DARK, 1); g.beginFill(ROPE); g.drawCircle(kx, ky, kr); g.endFill(); } else { g.circle(kx, ky, kr).fill({ color: ROPE }).stroke({ width: 1.5, color: DARK }); }
}

/** The "+2" on the back of a wagon carrying more riders than its bed shows. */
function drawCount(token) {
  const seen = isWagon(token.document) && !token.isPreview
    ? ridersOf(token.document).filter((r) => game.user.isGM || !r.hidden || r.isOwner).length : 0;
  const extra = seen - SEATS_SHOWN;
  if (extra <= 0) {
    if (token[COUNT] && !token[COUNT].destroyed) token[COUNT].destroy();
    token[COUNT] = null;
    return;
  }
  let c = token[COUNT];
  if (!c || c.destroyed) {
    c = token[COUNT] = token.addChild(new PIXI.Container());
    c.eventMode = 'none';
    c.addChild(new PIXI.Graphics());
    c.addChild(new PIXI.Text('', { fontFamily: 'Signika, sans-serif', fontSize: 14, fontWeight: '600', fill: 0xf2e6c9 }));
  }
  const [g, label] = c.children;
  label.text = `+${extra}`;
  const w = Math.max(30, label.width + 14);
  g.clear();
  if (typeof g.beginFill === 'function') { g.lineStyle(1, 0xc9a45a, 1); g.beginFill(0x0c0a08, 0.88); g.drawRoundedRect(-w / 2, -11, w, 22, 11); g.endFill(); } else { g.roundRect(-w / 2, -11, w, 22, 11).fill({ color: 0x0c0a08, alpha: 0.88 }).stroke({ width: 1, color: 0xc9a45a }); }
  label.anchor?.set?.(0.5);
  const doc = token.document;
  const r = ((token.mesh?.angle ?? doc.rotation) || 0) * Math.PI / 180;
  const back = token.h * 0.52;
  c.position.set(token.w / 2 - Math.sin(r) * back, token.h / 2 + Math.cos(r) * back);
}

function onRefreshToken(token) {
  try {
    // A player's own hero riding on the count shows faintly to them alone, so they can still pick it to step off.
    const doc = token.document;
    if (aboardOf(doc) && Number(doc.alpha) === 0 && doc.isOwner && !game.user.isGM && token.mesh) token.mesh.alpha = 0.35;
    if (isWagon(token.document)) { drawShafts(token); drawCount(token); }
    // A moving mount drags its wagons' shafts along between their own refreshes.
    for (const w of wagonsOf(token.document)) { const wt = canvas.tokens?.get(w.id); if (wt) drawShafts(wt); }
  } catch (err) {
    // Shafts that can't be drawn are left off; the hitch still holds.
    console.debug('Chronicle Sync | wagon shafts', err);
  }
}

/* ---------- Placing a wagon ---------- */

/** Put a plain wagon in the middle of the view, ready to hitch. */
export async function placeWagon() {
  const scene = canvas.scene;
  if (!game.user.isGM || !scene) return;
  try {
    const s = scene.grid?.size ?? 100;
    const view = canvas.stage?.pivot ?? { x: s * 5, y: s * 5 };
    const x = Math.round((view.x - s) / s) * s;
    const y = Math.round((view.y - s * 1.5) / s) * s;
    await scene.createEmbeddedDocuments('Token', [{
      name: t('Name'), x, y, width: 2, height: 3, texture: { src: WAGON_SRC },
      disposition: CONST.TOKEN_DISPOSITIONS.NEUTRAL, lockRotation: false,
      // On the floor being looked at, where a multi-level scene has floors.
      ...(canvas.level?.id ? { level: canvas.level.id } : {}),
      flags: { [FLAG_SCOPE]: { [WAGON_FLAG]: true } },
    }]);
  } catch (err) {
    console.warn('Chronicle Sync | wagon', err);
    ui.notifications?.warn(t('NotPlaced'));
  }
}

/** Hooks for every client. */
export function registerWagons() {
  Hooks.on('renderTokenHUD', onRenderHud);
  Hooks.on('refreshToken', onRefreshToken);
  Hooks.on('updateToken', onUpdateTokenDrawing);
  Hooks.on('moveToken', (doc, movement, operation, user) => {
    onMoveToken(doc, movement, operation, user).catch((err) => console.warn('Chronicle Sync | wagon', err));
  });
  Hooks.on('deleteToken', (doc) => {
    onDeleteToken(doc).catch((err) => console.warn('Chronicle Sync | wagon', err));
  });
  game.socket.on(CHANNEL, (data, senderId) => {
    if (data?.type !== MSG_OFF || !isActiveGM() || !ID.test(String(data.sceneId ?? '')) || !ID.test(String(data.riderId ?? ''))) return;
    // The asker comes from Foundry's socket layer, never from the payload.
    const user = game.users.get(senderId);
    const rider = game.scenes.get(data.sceneId)?.tokens.get(data.riderId);
    if (!user || !rider || !(user.isGM || rider.actor?.testUserPermission?.(user, 'OWNER'))) return;
    stepOff(rider).catch((err) => console.warn('Chronicle Sync | wagon', err));
  });
}
