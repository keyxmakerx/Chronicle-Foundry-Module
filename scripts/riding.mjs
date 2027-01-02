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
import { noticeText } from './_escape-html.mjs';
import {
  RIDING_FLAG, RIDE_FOLLOW_OPTION, canRide, dismountPlace, followPlace, footScale, mayMount as mayMountBy, mountedPlace, rideReaction, rideRules, RIDE_CHOICE,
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

function isActiveGM() {
  return !!game.user?.isGM && game.users?.activeGM?.id === game.user.id;
}

function gridOf(scene) {
  return sceneGrid(scene.dimensions, scene.grid?.size);
}

function rules() {
  try { return rideRules(game.settings.get(MODULE_ID, RIDE_RULE_SETTING)); } catch { return rideRules(null); }
}

function ridingOf(tokenDoc) {
  return tokenDoc?.getFlag?.(FLAG_SCOPE, RIDING_FLAG) ?? null;
}

/** A token as the riding rules read it. */
function shape(tokenDoc) {
  return {
    id: tokenDoc.id, x: tokenDoc.x, y: tokenDoc.y, width: tokenDoc.width, height: tokenDoc.height,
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

async function doMount(scene, rider, mount, user) {
  if (!mayMount(user, rider, mount)) return;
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
  await rider.update(update, syncOptions({ [RIDE_FOLLOW_OPTION]: true, animate: false }));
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

/** A mount left the map: its riders are on foot again. */
async function onDeleteToken(doc) {
  if (!isActiveGM() || !doc.parent) return;
  const riders = doc.parent.tokens.filter((tk) => ridingOf(tk)?.mount === doc.id);
  for (const rider of riders) await rider.update(onFoot(rider), syncOptions({ [RIDE_FOLLOW_OPTION]: true }));
}

function hudButton(col, tag, { icon, label, tooltip, active, onClick }) {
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
  if (ridingOf(tokenDoc) || !(game.user.isGM || tokenDoc.isOwner)) return;
  const grid = gridOf(scene);
  const me = shape(tokenDoc);
  const house = rules();
  for (const mount of scene.tokens) {
    if (!mayMount(game.user, tokenDoc, mount) || !canRide(me, shape(mount), grid, house).ok) continue;
    hudButton(col, tag, {
      icon: 'fa-horse', active: false,
      label: t('Mount', { mount: mount.name }), tooltip: t('Mount', { mount: noticeText(mount.name) }),
      onClick: () => { hud.close?.(); request({ ...base, type: MSG.MOUNT, riderId: tokenDoc.id, mountId: mount.id }); },
    });
  }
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
