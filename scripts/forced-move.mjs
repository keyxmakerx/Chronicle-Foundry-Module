/**
 * Chronicle Sync - pushes, pulls and slides on a Foundry scene
 *
 * Reads what an ability's forced movement does at a tier and asks the scene
 * where the creature may land, using the pure rules in `_forced-move.mjs`.
 * Square grids only, as the Combat tab's targeting is. How the choice is shown
 * and played is the Combat tab's; this only answers the rules.
 */
import { forcedDistance, forcedEnds, FORCED_KINDS } from './_forced-move.mjs';

/** A token's top-left square and width in squares, on a square grid. */
function squareOf(token) {
  const size = canvas.grid.size;
  return { i: Math.round(token.x / size), j: Math.round(token.y / size), w: Math.max(1, Math.round(token.width)) };
}

/** The scene as `_forced-move.mjs` asks it: edges, walls, who stands where. */
export function sceneWorld(scene) {
  const size = canvas.grid.size;
  const { sceneX, sceneY, sceneWidth, sceneHeight } = canvas.dimensions;
  const x0 = Math.round(sceneX / size), y0 = Math.round(sceneY / size);
  const cols = Math.floor(sceneWidth / size), rows = Math.floor(sceneHeight / size);
  const centre = (c) => ({ x: (c.i + 0.5) * size, y: (c.j + 0.5) * size });
  const taken = new Map();
  for (const t of scene.tokens) {
    if (t.hidden && !game.user.isGM) continue;
    const at = squareOf(t);
    for (let di = 0; di < at.w; di++) for (let dj = 0; dj < at.w; dj++) {
      taken.set(`${at.i + di},${at.j + dj}`, { id: t.id, type: t.actor?.type === 'object' ? 'object' : 'creature' });
    }
  }
  return {
    inBounds: (c) => c.i >= x0 && c.j >= y0 && c.i < x0 + cols && c.j < y0 + rows,
    wallBetween: (a, b) => !!CONFIG.Canvas.polygonBackends.move.testCollision(centre(a), centre(b), { type: 'move', mode: 'any' }),
    occupant: (c, except) => { const o = taken.get(`${c.i},${c.j}`); return o && o.id !== except ? o : null; },
  };
}

/**
 * Where an ability's push, pull or slide at this tier may put the target.
 * Returns null when the ability has none at this tier or the grid isn't square.
 * @returns {{kind: string, n: number, vertical: boolean, ends: object[]}[]|null}
 */
export function forcedPlan(item, tier, sourceToken, targetToken) {
  if (canvas.grid?.type !== CONST.GRID_TYPES.SQUARE) return null;
  const effects = item.system?.power?.effects?.documentsByType?.forced ?? [];
  const rollData = item.getRollData?.() ?? {};
  const target = targetToken.actor, mover = sourceToken.actor;
  const plans = [];
  for (const effect of effects) {
    const t = effect.forced?.[`tier${tier}`];
    if (!t) continue;
    const distance = Number(globalThis.ds?.utils?.evaluateFormula?.(t.distance, rollData) ?? t.distance) || 0;
    const n = forcedDistance({
      distance,
      stability: target?.system?.combat?.stability,
      ignoresStability: t.properties?.has?.('ignoresImmunity'),
      meleeWeapon: item.system.keywords?.has?.('melee') && item.system.keywords?.has?.('weapon'),
      moverSize: mover?.system?.combat?.size, targetSize: target?.system?.combat?.size,
    });
    const world = sceneWorld(targetToken.parent);
    const source = { ...squareOf(sourceToken), id: sourceToken.id };
    const tgt = { ...squareOf(targetToken), id: targetToken.id, flies: !!target?.system?.movement?.types?.has?.('fly') };
    for (const kind of t.movement ?? []) {
      if (!FORCED_KINDS.has(kind)) continue;
      plans.push({ kind, n, vertical: !!t.properties?.has?.('vertical'), ends: forcedEnds({ kind, n, source, target: tgt, world }) });
    }
  }
  return plans;
}
