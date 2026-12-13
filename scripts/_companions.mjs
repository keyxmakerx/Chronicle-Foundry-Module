/**
 * A hero's companions, as plain rules. A companion is a Chronicle creature
 * whose page owner is the player whose assigned character is the hero, the
 * same tie creature sync uses to put a companion on its hero's turn. Who may
 * bring one out is checked again on the active GM, from Foundry's own
 * permissions, never from what the asking client sent.
 */

import { layoutItems, occupiedCells, pointToCell, cellToPoint } from './_encounter-roster.mjs';

/**
 * A scene's square grid as the placing rules read it: size, the scene
 * rectangle's top-left (padding sits around it) and the cells inside it.
 * Same reading as the Encounters tab's.
 * @param {{size?: number, sceneX?: number, sceneY?: number, sceneWidth?: number, sceneHeight?: number}} d - scene.dimensions
 * @param {number} [gridSize] - scene.grid.size, when dimensions has none
 */
export function sceneGrid(d = {}, gridSize = 100) {
  const size = d.size || gridSize || 100;
  return {
    size,
    originX: d.sceneX ?? 0,
    originY: d.sceneY ?? 0,
    bounds: {
      minI: 0,
      minJ: 0,
      maxI: Math.max(0, Math.floor((d.sceneWidth ?? size) / size) - 1),
      maxJ: Math.max(0, Math.floor((d.sceneHeight ?? size) / size) - 1),
    },
  };
}

/** Module socket message types. */
export const COMPANION_MSG = Object.freeze({ BRING: 'companion:bring', TUCK: 'companion:tuck' });

const ID = /^[A-Za-z0-9]{16}$/;

/** Whether a socket payload is a well-formed companion request. */
export function isCompanionRequest(data) {
  return !!data && (data.type === COMPANION_MSG.BRING || data.type === COMPANION_MSG.TUCK)
    && ID.test(String(data.sceneId ?? '')) && ID.test(String(data.heroTokenId ?? ''))
    && ID.test(String(data.actorId ?? ''));
}

/**
 * The actor ids of a hero's companions.
 * @param {object} p
 * @param {string} p.heroActorId
 * @param {Array<{id: string, creature: boolean, owner: string|null}>} p.actors - owner: the page's Chronicle owner
 * @param {Record<string, string>} p.mappings - Chronicle user id -> Foundry user id
 * @param {Array<{id: string, characterId: string|null}>} p.users
 * @returns {string[]}
 */
export function companionIds({ heroActorId, actors = [], mappings = {}, users = [] }) {
  if (!heroActorId) return [];
  const characterOf = new Map(users.map((u) => [u.id, u.characterId ?? null]));
  return actors
    .filter((a) => a.creature && a.owner && a.id !== heroActorId)
    .filter((a) => characterOf.get(mappings[a.owner]) === heroActorId)
    .map((a) => a.id);
}

/**
 * Whether the asker may bring out or tuck away this companion: a GM always;
 * a player only for a hero and a companion they both own.
 */
export function mayHandle({ senderIsGM, ownsHero, ownsCompanion, isCompanion }) {
  if (!isCompanion) return false;
  return senderIsGM === true || (ownsHero === true && ownsCompanion === true);
}

/**
 * The free square nearest the hero for a companion token, or null.
 * @param {{x: number, y: number, width: number, height: number}} hero
 * @param {{width: number, height: number}} companion - in squares
 * @param {Array<{x: number, y: number, width: number, height: number}>} tokens - the scene's tokens
 * @param {{size: number, originX: number, originY: number, bounds?: object}} grid - from sceneGrid
 */
export function companionPlace(hero, companion, tokens, grid) {
  const h = pointToCell(hero.x + 1, hero.y + 1, grid);
  const { placements } = layoutItems(
    [{ key: 'c', w: companion.width, h: companion.height }],
    { i: h.i + Math.max(1, Math.ceil(hero.width || 1)), j: h.j },
    { occupied: occupiedCells(tokens, grid), bounds: grid.bounds ?? null, radius: 6 },
  );
  return placements.length ? cellToPoint(placements[0].i, placements[0].j, grid) : null;
}
