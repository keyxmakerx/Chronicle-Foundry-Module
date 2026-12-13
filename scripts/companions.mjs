/**
 * Chronicle Sync - bring a hero's companion onto the map.
 *
 * A button on the hero's token brings each companion out beside the hero and
 * tucks it away again. The active GM's client makes and removes the token, so
 * a player needs no right to create tokens; it checks the asker against
 * Foundry's own permissions first. Which actors are companions, who may ask
 * and where the token lands are in `_companions.mjs`.
 */

import { FLAG_SCOPE, MODULE_ID, syncOptions } from './constants.mjs';
import { getUserMappings } from './settings.mjs';
import { noticeText } from './_escape-html.mjs';
import { CREATURE_FLAG } from './creature-sync.mjs';
import { COMPANION_MSG, companionIds, companionPlace, isCompanionRequest, mayHandle } from './_companions.mjs';

const CHANNEL = `module.${MODULE_ID}`;

/** Creature sync's actor flag holding the page's Chronicle owner. */
const OWNER_FLAG = 'creatureOwnerUserId';

function t(key, data) {
  return data ? game.i18n.format(`CHRONICLE.Companions.${key}`, data) : game.i18n.localize(`CHRONICLE.Companions.${key}`);
}

function isActiveGM() {
  return !!game.user?.isGM && game.users?.activeGM?.id === game.user.id;
}

/** A hero's companion actors in this world. */
export function companionsOf(heroActor) {
  if (!heroActor) return [];
  const ids = companionIds({
    heroActorId: heroActor.id,
    actors: game.actors.contents.map((a) => ({
      id: a.id,
      creature: !!a.getFlag(FLAG_SCOPE, CREATURE_FLAG),
      owner: a.getFlag(FLAG_SCOPE, OWNER_FLAG) ?? null,
    })),
    mappings: getUserMappings(),
    users: game.users.contents.map((u) => ({ id: u.id, characterId: u.character?.id ?? null })),
  });
  return ids.map((id) => game.actors.get(id)).filter(Boolean);
}

function gridOf(scene) {
  const g = scene.grid;
  return { size: g.size, originX: 0, originY: 0 };
}

/**
 * Bring out or tuck away. Runs on the active GM's client.
 * @param {{type: string, sceneId: string, heroTokenId: string, actorId: string}} data
 * @param {User} user - the asker
 */
async function handle(data, user) {
  const scene = game.scenes.get(data.sceneId);
  const hero = scene?.tokens.get(data.heroTokenId);
  const companion = game.actors.get(data.actorId);
  if (!hero?.actor || !companion) return;
  const allowed = mayHandle({
    senderIsGM: user.isGM,
    ownsHero: hero.actor.testUserPermission(user, 'OWNER'),
    ownsCompanion: companion.testUserPermission(user, 'OWNER'),
    isCompanion: companionsOf(hero.actor).some((a) => a.id === companion.id),
  });
  if (!allowed) return;
  const placed = scene.tokens.filter((tk) => tk.actorId === companion.id);
  if (data.type === COMPANION_MSG.TUCK) {
    if (placed.length) await scene.deleteEmbeddedDocuments('Token', placed.map((tk) => tk.id), syncOptions());
    return;
  }
  if (placed.length) return;
  const proto = companion.prototypeToken;
  const others = scene.tokens.contents.map((tk) => ({ x: tk.x, y: tk.y, width: tk.width, height: tk.height }));
  const at = companionPlace(hero, { width: proto.width, height: proto.height }, others, gridOf(scene));
  if (!at) {
    ui.notifications?.warn(t('NoRoom', { name: noticeText(companion.name) }));
    return;
  }
  const doc = await companion.getTokenDocument({ x: at.x, y: at.y });
  await scene.createEmbeddedDocuments('Token', [doc.toObject()], syncOptions());
}

/** Ask the active GM's client, or do it here when this is that client. */
function request(type, tokenDoc, actor) {
  const data = { type, sceneId: tokenDoc.parent?.id, heroTokenId: tokenDoc.id, actorId: actor.id };
  if (!isCompanionRequest(data)) return;
  if (isActiveGM()) {
    handle(data, game.user).catch((err) => console.warn('Chronicle Sync | companion', err));
    return;
  }
  if (!game.users.activeGM) {
    ui.notifications?.warn(t('NoGM'));
    return;
  }
  game.socket.emit(CHANNEL, data);
}

function onRenderHud(hud, html) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  const col = root?.querySelector('.col.right');
  const tokenDoc = hud?.object?.document;
  if (!col || !tokenDoc?.actor) return;
  col.querySelectorAll('.chronicle-companion-hud').forEach((el) => el.remove());
  const tag = col.querySelector('.control-icon')?.tagName === 'BUTTON' ? 'button' : 'div';
  for (const actor of companionsOf(tokenDoc.actor)) {
    if (!actor.isOwner) continue;
    const out = tokenDoc.parent?.tokens.some((tk) => tk.actorId === actor.id);
    const key = out ? 'TuckAway' : 'BringOut';
    const label = t(key, { name: actor.name });
    const el = document.createElement(tag);
    if (tag === 'button') el.type = 'button';
    el.className = `control-icon chronicle-companion-hud${out ? ' active' : ''}`;
    // Foundry draws a tooltip as HTML, so the name is escaped there.
    el.dataset.tooltip = t(key, { name: noticeText(actor.name) });
    el.setAttribute('aria-label', label);
    el.innerHTML = '<i class="fa-solid fa-paw"></i>';
    el.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      hud.close?.();
      request(out ? COMPANION_MSG.TUCK : COMPANION_MSG.BRING, tokenDoc, actor);
    });
    col.appendChild(el);
  }
}

/** Hooks for every client. */
export function registerCompanions() {
  Hooks.on('renderTokenHUD', onRenderHud);
  game.socket.on(CHANNEL, (data, senderId) => {
    if (!isCompanionRequest(data) || !isActiveGM()) return;
    // The asker comes from Foundry's socket layer, never from the payload.
    const user = game.users.get(senderId);
    if (!user) return;
    handle(data, user).catch((err) => console.warn('Chronicle Sync | companion', err));
  });
}
