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

import { FLAG_SCOPE, syncOptions } from './constants.mjs';
import { flagRemoval } from './_flag-removal.mjs';
import { noticeText } from './_escape-html.mjs';
import { gridOf, hudButton, isActiveGM, isMarked, shape } from './riding.mjs';
import {
  HITCH_FLAG, HITCH_FOLLOW_OPTION, WAGON_FLAG, WAGON_SRC, hitchTarget, shaftLines, trailPlace,
} from './_wagon.mjs';

function t(key, data) {
  return data ? game.i18n.format(`CHRONICLE.Wagon.${key}`, data) : game.i18n.localize(`CHRONICLE.Wagon.${key}`);
}

function isWagon(doc) { return doc?.getFlag?.(FLAG_SCOPE, WAGON_FLAG) === true; }
function hitchOf(doc) { return doc?.getFlag?.(FLAG_SCOPE, HITCH_FLAG) ?? null; }
function wagonShape(doc) { return { ...shape(doc), rotation: Number(doc.rotation) || 0 }; }
function wagonsOf(mount) {
  return mount.parent?.tokens.filter((tk) => isWagon(tk) && hitchOf(tk)?.mount === mount.id) ?? [];
}

/** Turn the wagon to its mount, hitch it, and draw it trailing. */
async function hitch(wagon, mount) {
  if (!isActiveGM() || !isWagon(wagon) || !isMarked(mount)) return;
  const at = trailPlace(wagonShape(wagon), shape(mount), gridOf(wagon.parent));
  await wagon.update(
    { ...at, [`flags.${FLAG_SCOPE}.${HITCH_FLAG}`]: { mount: mount.id } },
    syncOptions({ [HITCH_FOLLOW_OPTION]: true }),
  );
}

async function unhitch(wagon) {
  if (!isActiveGM() || !hitchOf(wagon)) return;
  await wagon.update(flagRemoval(FLAG_SCOPE, HITCH_FLAG), syncOptions({ [HITCH_FOLLOW_OPTION]: true }));
}

/**
 * The mount moved: its wagons trail it. A hitched wagon moved on its own was
 * pulled away, so it comes unhitched where it stands.
 */
async function onUpdateToken(doc, change, options) {
  if (!isActiveGM() || options?.[HITCH_FOLLOW_OPTION]) return;
  if (change.x === undefined && change.y === undefined) return;
  if (isWagon(doc) && hitchOf(doc)) return unhitch(doc);
  const wagons = wagonsOf(doc);
  if (!wagons.length) return;
  const grid = gridOf(doc.parent);
  const updates = wagons.map((w) => ({ _id: w.id, ...trailPlace(wagonShape(w), shape(doc), grid) }));
  await doc.parent.updateEmbeddedDocuments('Token', updates, syncOptions({ [HITCH_FOLLOW_OPTION]: true }));
}

/** A wagon let go beside a marked mount hitches to it; only a pointer drag counts. */
async function onMoveToken(doc, movement, operation) {
  if (!isActiveGM() || movement?.method !== 'dragging' || operation?.[HITCH_FOLLOW_OPTION]) return;
  if (!isWagon(doc) || hitchOf(doc)) return;
  const scene = doc.parent;
  const others = scene.tokens.contents.map((tk) => ({ ...shape(tk), marked: isMarked(tk) && !isWagon(tk) }));
  const target = hitchTarget(wagonShape(doc), others, gridOf(scene));
  if (target) await hitch(doc, scene.tokens.get(target.id));
}

/** A mount left the map: its wagons stay where they are, unhitched. */
async function onDeleteToken(doc) {
  if (!isActiveGM() || !doc.parent) return;
  for (const w of wagonsOf(doc)) await unhitch(w);
}

/* ---------- The token HUD ---------- */

function onRenderHud(hud, html) {
  if (!game.user.isGM) return;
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
    if (mount) {
      hudButton(col, tag, {
        icon: 'fa-link-slash', active: true,
        label: t('Unhitch', { mount: mount.name }), tooltip: t('Unhitch', { mount: noticeText(mount.name) }),
        onClick: run(() => unhitch(doc)),
      });
    } else {
      const others = scene.tokens.contents.map((tk) => ({ ...shape(tk), marked: isMarked(tk) && !isWagon(tk) }));
      const target = hitchTarget(wagonShape(doc), others, gridOf(scene));
      const near = target ? scene.tokens.get(target.id) : null;
      if (near) {
        hudButton(col, tag, {
          icon: 'fa-link', active: false,
          label: t('Hitch', { mount: near.name }), tooltip: t('Hitch', { mount: noticeText(near.name) }),
          onClick: run(() => hitch(doc, near)),
        });
      }
    }
  }
  for (const w of wagonsOf(doc)) {
    hudButton(col, tag, {
      icon: 'fa-link-slash', active: true,
      label: t('UnhitchWagon', { wagon: w.name }), tooltip: t('UnhitchWagon', { wagon: noticeText(w.name) }),
      onClick: run(() => unhitch(w)),
    });
  }
  // Any token can be used as a wagon, for a table with its own cart art.
  if (!hitchOf(doc) && !wagonsOf(doc).length && !doc.actor?.system?.combat?.size) {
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
const WOOD = 0x6b5138;
const DARK = 0x2d2218;
const ROPE = 0xc9b48a;

/** Draw, in the wagon's own space, the shafts to its mount as both stand right now. */
function drawShafts(token) {
  const doc = token.document;
  const h = !token.isPreview && isWagon(doc) ? hitchOf(doc) : null;
  const mount = h ? canvas.tokens?.get(h.mount) : null;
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

function onRefreshToken(token) {
  try {
    if (isWagon(token.document)) drawShafts(token);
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
  Hooks.on('updateToken', (doc, change, options) => {
    onUpdateToken(doc, change, options).catch((err) => console.warn('Chronicle Sync | wagon', err));
  });
  Hooks.on('moveToken', (doc, movement, operation) => {
    onMoveToken(doc, movement, operation).catch((err) => console.warn('Chronicle Sync | wagon', err));
  });
  Hooks.on('deleteToken', (doc) => {
    onDeleteToken(doc).catch((err) => console.warn('Chronicle Sync | wagon', err));
  });
}

