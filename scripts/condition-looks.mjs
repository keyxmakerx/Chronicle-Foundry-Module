/**
 * Draw Steel conditions shown on the token as what they are: each token
 * with a looked condition gets one picture, drawn with the 2D canvas
 * (scripts/_condition-looks-draw.mjs) and shown as a sprite over the
 * token on the interface layer. The ground part is drawn round the token's
 * circle, so it reads as lying under the token.
 *
 * Every client draws from the actor's statuses, which Draw Steel already
 * sends, so nothing is written. Only tokens this person can see get a look,
 * never a secret token. Weakened greys the token's own picture with a colour
 * filter, taken off again when it leaves. The lasting motion rests after eight seconds
 * without input and the frame loop stops, as every looping animation in
 * Chronicle does; Calm and Off hold each look still.
 */

import { FLAG_SCOPE, MODULE_ID } from './constants.mjs';
import { inPracticeFight } from './_fight-practice.mjs';
import { currentMotion } from './motion.mjs';
import { HALF, R, drawConditions, tokenDrain, tokenOffset } from './_condition-looks-draw.mjs';
import { IDLE_S, awayFrom, conditionFrame, drainMatrix, endingOf, hasLeft, lookedStatuses, nextPace, statusChanges, swingFear } from './_condition-looks.mjs';
import { RESTRAINED_VARIANTS } from './_restrained-looks.mjs';
import { EFFECT_LOOKS_FLAG, VARIANT_LOOKS, abilityKind, pickLook } from './_condition-variants.mjs';

/** token id → { token, conds: { k: { t0, tOff, end } }, last: [k], fear, canvas, ctx, sprite } */
const shown = new Map();
/** effect id → 'save' while a passed save is removing it, so its statuses break off. */
const saved = new Map();
let pace = 1, lt = 0, lastInput = 0, last = 0, ticking = false;

const now = () => performance.now() / 1000;
const RESTRAINED_SETTING = 'restrainedLook';

/** The world setting holding the campaign's effect looks, which the GM's sync copies from Chronicle. */
export const EFFECT_LOOKS_SETTING = 'effectLooks';

/** Chronicle's live message that the campaign's effect looks were saved; it carries only the campaign id. */
export const EFFECT_LOOKS_WS = 'effect_looks.changed';

function setting(key) {
  try { return game.settings.get(MODULE_ID, key); } catch { return undefined; }
}

/**
 * The look condition k shows on this actor: from the effect that put it on,
 * the ability it came from and whoever used it (_condition-variants.mjs).
 */
function originOf(actor, k) {
  const eff = [...(actor?.appliedEffects ?? actor?.effects ?? [])].find((e) => e.statuses?.has?.(k) && !e.disabled);
  const origin = eff?.origin ? globalThis.fromUuidSync?.(eff.origin, { strict: false }) : null;
  // An effect from an ability names the ability's item; its owner used it.
  const caster = origin?.documentName === 'Actor' ? origin : origin?.parent?.documentName === 'Actor' ? origin.parent : null;
  return { eff, origin, caster };
}

function lookOf(actor, k) {
  const { eff, origin, caster } = originOf(actor, k);
  return pickLook(k, {
    abilityNames: [origin?.documentName === 'Actor' ? null : origin?.name, eff?.name],
    kind: origin?.type === 'ability' ? abilityKind(origin.system?.keywords) : '',
    caster: caster ? { looks: caster.getFlag?.(MODULE_ID, EFFECT_LOOKS_FLAG) ?? null, hero: caster.type === 'hero' } : null,
    campaign: setting(EFFECT_LOOKS_SETTING) || null,
    fallback: k === 'restrained' ? setting(RESTRAINED_SETTING) : undefined,
  });
}

/** Wire the hooks; call once on init. */
export function registerConditionLooks() {
  // The looks are drawn for Draw Steel's conditions and its sources of fear.
  if (globalThis.game?.system?.id !== 'draw-steel') return;
  game.settings.register(MODULE_ID, EFFECT_LOOKS_SETTING, { scope: 'world', config: false, type: Object, default: {} });
  // A new copy from Chronicle shows on tokens already wearing a look.
  Hooks.on('updateSetting', (doc) => {
    if (doc?.key === `${MODULE_ID}.${EFFECT_LOOKS_SETTING}`) safely(redrawAll);
  });
  game.settings.register(MODULE_ID, RESTRAINED_SETTING, {
    name: 'CHRONICLE.ConditionLooks.Restrained.Name',
    hint: 'CHRONICLE.ConditionLooks.Restrained.Hint',
    scope: 'world',
    config: true,
    type: String,
    default: 'manacles',
    choices: Object.fromEntries(RESTRAINED_VARIANTS.map((v) => [v, `CHRONICLE.ConditionLooks.Restrained.${v}`])),
  });
  for (const ev of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart']) {
    globalThis.addEventListener?.(ev, () => { lastInput = now(); kick(); }, { passive: true });
  }
  Hooks.on('canvasReady', () => safely(() => { clearAll(); for (const t of canvas.tokens?.placeables ?? []) sync(t, { loading: true }); kick(); }));
  Hooks.on('canvasTearDown', () => safely(clearAll));
  Hooks.on('updateActiveEffect', (effect, changed) => {
    if (endingOf(changed) === 'save') saved.set(effect.id, now());
    later(() => syncActor(effect.target ?? effect.parent, effect));
  });
  for (const hook of ['createActiveEffect', 'deleteActiveEffect']) Hooks.on(hook, (effect) => later(() => syncActor(effect.target ?? effect.parent, effect)));
  Hooks.on('updateActor', (actor, changed) => {
    // Its page's own looks changed: looks it caused are picked again.
    if (changed?.flags?.[MODULE_ID] && EFFECT_LOOKS_FLAG in changed.flags[MODULE_ID]) safely(redrawAll);
    later(() => syncActor(actor));
  });
  // Foundry has just placed the picture again, so any offset of ours is gone: put it back.
  Hooks.on('refreshToken', (token) => safely(() => {
    const s = shown.get(token.id);
    if (!s) return;
    s.applied = { x: 0, y: 0 };
    if (s.off && (s.off.x || s.off.y)) shiftMesh(s, s.off);
    place(s, s.spriteOff);
    // A token that comes back into view, or a rebuilt picture, needs its grey again.
    if (s.drainK && s.token.visible && !s.token.document?.isSecret) drain(s, s.drainK);
    kick();
  }));
  Hooks.on('deleteToken', (doc) => safely(() => drop(doc.id)));
}

/** Pick every shown look again, after the campaign's choices changed. */
function redrawAll() {
  for (const s of shown.values()) for (const k of Object.keys(s.conds)) s.conds[k].variant = lookOf(s.token.actor, k);
  kick();
}

function safely(fn) {
  try { fn(); } catch (err) { console.warn('Chronicle Sync | condition look not shown', err); }
}
function later(fn) { globalThis.setTimeout(() => safely(fn), 0); }

function syncActor(actor, effect) {
  if (!actor?.getActiveTokens || !globalThis.canvas?.ready) return;
  const end = effect && saved.has(effect.id) ? 'save' : 'time';
  for (const token of actor.getActiveTokens()) sync(token, { end, effect });
  if (effect) saved.delete(effect.id);
  kick();
}

/** Bring one token's looks in line with its actor's statuses. */
function sync(token, { loading = false, end = 'time', effect = null } = {}) {
  // Players are shown nothing of a practice fight: its creatures keep the looks they had.
  if (!game.user?.isGM && inPracticeFight(token.actor, game.combats ?? [], FLAG_SCOPE)) return;
  const want = lookedStatuses(token.actor?.statuses);
  let s = shown.get(token.id);
  if (!s && !want.length) return;
  if (!s) { s = { token, conds: {}, last: [], fear: {} }; shown.set(token.id, s); }
  s.token = token;
  const t = now(), { started, ended } = statusChanges(s.last, want);
  for (const k of started) s.conds[k] = { t0: loading ? t - 99 : t, tOff: null, end: 'time', variant: lookOf(token.actor, k) };
  // Only the statuses the saved effect carried break off; others fade.
  for (const k of ended) if (s.conds[k]) { s.conds[k].tOff = t; s.conds[k].end = effect?.statuses?.has?.(k) ? end : 'time'; }
  s.last = want;
}

function drop(id) {
  const s = shown.get(id);
  if (!s) return;
  settle(s);
  try { drain(s, 0); } catch { /* the picture is already gone */ }
  s.sprite?.destroy({ texture: true, baseTexture: true });
  shown.delete(id);
}
function clearAll() { stop(); for (const id of [...shown.keys()]) drop(id); }

/**
 * The token's centre as it is drawn now, following a move in progress:
 * the picture's own position, less the offset this file last put on it.
 */
function centreOf(token, s = shown.get(token.id)) {
  const m = token.mesh?.position, a = s?.applied ?? { x: 0, y: 0 };
  if (m && Number.isFinite(m.x)) return { x: m.x - a.x, y: m.y - a.y };
  return token.center ?? { x: (token.x ?? 0) + (token.w ?? 0) / 2, y: (token.y ?? 0) + (token.h ?? 0) / 2 };
}

/** The centre of the token that frightened this actor, when it is on this scene. */
function fearSource(token) {
  const uuid = token.actor?.system?.statuses?.frightened?.sources?.values?.().next().value;
  const actor = uuid ? globalThis.fromUuidSync?.(uuid, { strict: false }) : null;
  // A source this person can't see gives no direction, so the shadow never points at a hidden monster.
  const other = actor?.getActiveTokens?.()?.find((o) => o.visible && !o.document?.isSecret);
  return other ? centreOf(other) : null;
}

/**
 * The spectral restraint's caster, as the centre of its token relative to
 * this one, in look units. A caster this person can't see gives no thread.
 */
function casterOffset(s) {
  const actor = originOf(s.token.actor, 'restrained').caster;
  const other = actor?.getActiveTokens?.()?.find((o) => o.visible && !o.document?.isSecret && o.id !== s.token.id);
  if (!other) return null;
  const a = centreOf(s.token, s), b = centreOf(other);
  const scale = Math.max(s.token.w, s.token.h) / 2 / R;
  return { x: (b.x - a.x) / scale, y: (b.y - a.y) / scale };
}

function ensureSprite(s) {
  const layer = canvas.interface;
  const S = globalThis.PIXI;
  if (!layer || !S?.Sprite) return false;
  const scale = Math.max(s.token.w, s.token.h) / 2 / R;
  const res = Math.min(2, globalThis.devicePixelRatio || 1);
  const px = Math.ceil(HALF * 2 * scale * res);
  if (!s.canvas || s.canvas.width !== px) {
    s.sprite?.destroy({ texture: true, baseTexture: true });
    s.canvas = document.createElement('canvas');
    s.canvas.width = s.canvas.height = px;
    s.ctx = s.canvas.getContext('2d');
    s.sprite = new S.Sprite(S.Texture.from(s.canvas));
    s.sprite.anchor.set(0.5);
    s.sprite.width = s.sprite.height = HALF * 2 * scale;
    s.unit = px / (HALF * 2);
    layer.addChild(s.sprite);
  }
  return true;
}

function place(s, off) {
  if (!s.sprite) return;
  off = off ?? { x: 0, y: 0 };
  const c = centreOf(s.token);
  s.sprite.position.set(c.x + off.x, c.y + off.y);
  s.sprite.visible = !!s.token.visible && !s.token.document?.isSecret;
}

/** Move the token's picture by the look's offset (look units); Foundry places it again from the token on its next refresh. */
function shiftMesh(s, off) {
  const mesh = s.token.mesh;
  if (!mesh?.position) return;
  const c = centreOf(s.token, s), scale = Math.max(s.token.w, s.token.h) / 2 / R;
  const applied = { x: off.x * scale, y: off.y * scale };
  mesh.position.set(c.x + applied.x, c.y + applied.y);
  s.applied = applied;
}

/** Grey the token's own picture by k (0..1); at 0 the filter comes off so the token is exactly as Foundry drew it. */
function drain(s, k) {
  s.drainK = k;
  const mesh = s.token?.mesh;
  if (!mesh) return;
  const list = (mesh.filters ?? []).filter((f) => f !== s.drainFilter);
  if (k <= 0.001) { if (s.drainFilter && mesh.filters?.includes(s.drainFilter)) mesh.filters = list; return; }
  const CMF = globalThis.PIXI?.ColorMatrixFilter ?? globalThis.PIXI?.filters?.ColorMatrixFilter;
  if (!CMF) return;
  s.drainFilter ??= new CMF();
  s.drainFilter.matrix = drainMatrix(k);
  if (!mesh.filters?.includes(s.drainFilter)) mesh.filters = [...list, s.drainFilter];
}

function drawOne(s, t, motion) {
  const frames = [];
  let fear = null, weak = null;
  for (const k of Object.keys(s.conds)) {
    const st = s.conds[k];
    if (hasLeft(k, st, t, motion)) { delete s.conds[k]; continue; }
    const p = conditionFrame(k, st, t, lt, motion, frames.length);
    if (k === 'frightened') {
      const dir = swingFear(s.fear, awayFrom(fearSource(s.token), centreOf(s.token)), t, motion);
      p.ux = dir.ux; p.uy = dir.uy; fear = p;
    }
    if (k === 'weakened') weak = p;
    if (st.variant) { p.variant = st.variant; p.look = VARIANT_LOOKS[k]?.[st.variant]; }
    if (k === 'restrained' && st.variant === 'spectral') { const src = casterOffset(s); if (src) p.src = src; }
    frames.push(p);
  }
  if (!frames.length) { drop(s.token.id); return false; }
  if (!ensureSprite(s)) return false;
  // A token this person can't see is neither drawn nor uploaded.
  if (!s.token.visible || s.token.document?.isSecret) { s.sprite.visible = false; const k = s.drainK; drain(s, 0); s.drainK = k; return false; }
  const c = s.ctx, u = s.unit;
  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, s.canvas.width, s.canvas.height);
  c.setTransform(u, 0, 0, u, HALF * u, HALF * u);
  drawConditions(c, frames);
  const tex = s.sprite.texture;
  if (tex?.source?.update) tex.source.update(); else tex?.baseTexture?.update?.();
  drain(s, tokenDrain(weak));
  const off = fear ? tokenOffset(fear) : { x: 0, y: 0 };
  const scale = Math.max(s.token.w, s.token.h) / 2 / R;
  s.off = off; s.spriteOff = { x: off.x * scale, y: off.y * scale };
  if (off.x || off.y) { shiftMesh(s, off); s.shifted = true; } else settle(s);
  place(s, s.spriteOff);
  return frames.some((p) => !p.still && (p.a < 1 || p.l > 0 || pace > 0));
}

function frame() {
  const t = now();
  // Thirty drawings a second is plenty for these looks and halves the uploads.
  if (t - last < 1 / 31) return;
  const dt = Math.min(0.05, t - last); last = t;
  const motion = currentMotion();
  pace = nextPace(pace, t - lastInput > IDLE_S, dt);
  lt += dt * pace;
  let busy = false;
  for (const s of [...shown.values()]) {
    try { busy = drawOne(s, t, motion) || busy; } catch (err) { console.warn('Chronicle Sync | condition look not shown', err); drop(s.token?.id); }
  }
  // Keep going while anything arrives, leaves or still moves; otherwise the loop stops until the next input or change.
  const beats = [...shown.values()].some((s) => Object.values(s.conds).some((st) => t - st.t0 < 1.5 || st.tOff != null));
  if (!(busy || beats)) stop();
}

function kick() {
  if (ticking || !shown.size || !globalThis.canvas?.app?.ticker) return;
  ticking = true; last = now();
  canvas.app.ticker.add(frame);
}
function stop() {
  if (!ticking) return;
  ticking = false;
  canvas.app?.ticker?.remove(frame);
  for (const s of shown.values()) settle(s);
}

/** Give a shifted token back to Foundry, which places its picture from the token again. */
function settle(s) {
  s.off = null; s.spriteOff = null;
  if (!s.shifted) return;
  s.shifted = false;
  s.token.renderFlags?.set?.({ refreshPosition: true });
}
