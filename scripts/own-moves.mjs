/**
 * The window where a player makes their hero's own moves: draw the line their
 * blade follows, and build a move for one ability out of how it starts, how
 * it hits and what it leaves. Opened from the hero's token menu. What it
 * saves is a flag on the hero (_own-moves.mjs checks it again when it is
 * read); spell-fx.mjs plays it.
 */

import { FLAG_SCOPE } from './constants.mjs';
import { escapeHtml as esc } from './_escape-html.mjs';
import { OWN_FLAG, PARTS, SAY_LENGTH, changeOwn, madeFor, swingLine } from './_own-moves.mjs';
import { queueShown } from './spell-fx.mjs';
import { log } from './logger.mjs';

const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.OwnMoves.${key}`, data) : game.i18n.localize(`CHRONICLE.OwnMoves.${key}`));
/** The drawing pad's side in pixels, and how many of them one square is. */
const PAD = 300, SQUARE = 100;

const ownOf = (actor) => actor.getFlag(FLAG_SCOPE, OWN_FLAG) ?? {};
async function save(actor, change) {
  const next = changeOwn(ownOf(actor), change);
  // Foundry merges a flag's objects, so a part taken away has to be cleared first.
  await actor.unsetFlag(FLAG_SCOPE, OWN_FLAG);
  await actor.setFlag(FLAG_SCOPE, OWN_FLAG, next);
}

/** Abilities that reach someone beside the hero: a built move steps up to its target. */
function abilitiesOf(actor) {
  return actor.items.filter((i) => i.type === 'ability' && /melee/i.test(String(i.system?.distance?.type ?? ''))).sort((a, b) => a.name.localeCompare(b.name));
}

function content(actor) {
  const list = abilitiesOf(actor), pick = (k) => `<fieldset><legend>${esc(t(`Part.${k}`))}</legend>${PARTS[k].map((v, i) => `<label><input type="radio" name="${k}" value="${v}"${i ? '' : ' checked'}><span>${esc(t(`${k}.${v}`))}</span></label>`).join('')}</fieldset>`;
  return `<div class="cs-ownmoves"><section><h3>${esc(t('Swing'))}</h3><p>${esc(t('SwingHint'))}</p>
    <canvas class="cs-swingpad" width="${PAD}" height="${PAD}" role="img" aria-label="${esc(t('SwingHint'))}"></canvas>
    <div class="cs-aimacts"><button type="button" class="cs-fbtn" data-own="try">${esc(t('Try'))}</button><button type="button" class="cs-fquiet" data-own="clear">${esc(t('Clear'))}</button></div></section>
    <section><h3>${esc(t('Build'))}</h3><p>${esc(t('BuildHint'))}</p>${list.length ? `<label class="cs-ownfor"><span>${esc(t('For'))}</span><select name="ability">${list.map((i) => `<option value="${esc(i.name)}">${esc(i.name)}</option>`).join('')}</select></label>
    ${Object.keys(PARTS).map(pick).join('')}
    <label class="cs-ownfor"><span>${esc(t('Say'))}</span><input type="text" name="say" maxlength="${SAY_LENGTH}" placeholder="${esc(t('SayHint'))}"></label>
    <div class="cs-aimacts"><button type="button" class="cs-fbtn go" data-own="keep">${esc(t('Keep'))}</button><button type="button" class="cs-fbtn" data-own="tryMade">${esc(t('Try'))}</button><button type="button" class="cs-fquiet" data-own="drop">${esc(t('Drop'))}</button></div>` : `<p>${esc(t('NoAbilities'))}</p>`}
    <p class="cs-ownsaid" role="status"></p></section></div>`;
}

/** Draw the pad: the enemy in the middle, the hero to the left, and the line. */
function drawPad(pad, line) {
  const g = pad.getContext('2d'), c = PAD / 2, css = getComputedStyle(pad), ink = css.color;
  g.clearRect(0, 0, PAD, PAD);
  g.strokeStyle = ink; g.globalAlpha = 0.35; g.lineWidth = 2;
  g.beginPath(); g.arc(c, c, SQUARE * 0.46, 0, 7); g.stroke();
  g.setLineDash([5, 5]); g.beginPath(); g.arc(c - SQUARE, c, SQUARE * 0.46, 0, 7); g.stroke(); g.setLineDash([]);
  g.globalAlpha = 0.7; g.fillStyle = ink; g.font = `12px ${css.fontFamily}`; g.textAlign = 'center';
  g.fillText(t('Enemy'), c, c + 4); g.fillText(t('You'), c - SQUARE, c + 4);
  if (!line || line.length < 2) return;
  g.globalAlpha = 1; g.strokeStyle = css.getPropertyValue('--cs-accent') || ink; g.lineCap = g.lineJoin = 'round';
  // Thin where the cut starts, broad where it ends, so its direction reads.
  for (let i = 1; i < line.length; i++) { g.lineWidth = 2 + (6 * i) / line.length; g.beginPath(); g.moveTo(c + line[i - 1][0] * SQUARE, c + line[i - 1][1] * SQUARE); g.lineTo(c + line[i][0] * SQUARE, c + line[i][1] * SQUARE); g.stroke(); }
}

/** The nearest other token seen, for trying a move out. */
function someone(actor) {
  const caster = actor.getActiveTokens()[0];
  const others = (canvas.tokens?.placeables ?? []).filter((x) => x !== caster && x.visible && !x.document.isSecret);
  const far = (x) => Math.hypot(x.center.x - caster.center.x, x.center.y - caster.center.y);
  return caster && others.length ? { caster, target: others.reduce((a, b) => (far(a) <= far(b) ? a : b)) } : null;
}

function wire(actor, root) {
  const pad = root.querySelector('.cs-swingpad'), said = root.querySelector('.cs-ownsaid'), q = (s) => root.querySelector(s);
  let line = swingLine(ownOf(actor).swing), raw = null;
  const say = (text) => { said.textContent = text; };
  const keep = (change, done) => save(actor, change).then(() => say(done)).catch((err) => { log.warn('Own moves: not saved', err); say(t('NotSaved')); });
  const at = (ev) => { const r = pad.getBoundingClientRect(); return [((ev.clientX - r.left) / r.width * PAD - PAD / 2) / SQUARE, ((ev.clientY - r.top) / r.height * PAD - PAD / 2) / SQUARE]; };
  drawPad(pad, line);
  pad.addEventListener('pointerdown', (ev) => { ev.preventDefault(); pad.setPointerCapture(ev.pointerId); raw = [at(ev)]; });
  pad.addEventListener('pointermove', (ev) => { if (raw && raw.length < 1500) { raw.push(at(ev)); drawPad(pad, raw); } });
  const up = () => {
    if (!raw) return;
    const next = swingLine(raw);
    raw = null;
    if (next) { line = next; keep({ swing: line }, t('SwingKept')); } else say(t('TooShort'));
    drawPad(pad, line);
  };
  pad.addEventListener('pointerup', up);
  pad.addEventListener('pointercancel', () => { raw = null; drawPad(pad, line); });
  const built = () => ({ ...Object.fromEntries(Object.keys(PARTS).map((k) => [k, q(`input[name="${k}"]:checked`)?.value])), say: q('[name="say"]')?.value ?? '' });
  const load = () => {
    const made = madeFor(ownOf(actor), q('[name="ability"]')?.value);
    for (const k of Object.keys(PARTS)) { const r = q(`input[name="${k}"][value="${made?.[k] ?? PARTS[k][0]}"]`); if (r) r.checked = true; }
    if (q('[name="say"]')) q('[name="say"]').value = made?.say ?? '';
    const drop = q('[data-own="drop"]');
    if (drop) drop.hidden = !made;
  };
  q('[name="ability"]')?.addEventListener('change', () => { load(); say(''); });
  load();
  const tryOut = (cast) => {
    const pair = someone(actor);
    if (!pair) return say(t('NoOne'));
    if (!queueShown({ ...cast, caster: pair.caster, targets: [pair.target] })) say(t('NeedsFull'));
  };
  root.addEventListener('click', async (ev) => {
    const what = ev.target.closest('[data-own]')?.dataset.own, ability = q('[name="ability"]')?.value;
    if (what === 'try') { if (line) tryOut({ move: 'swing', swing: line }); else say(t('DrawFirst')); }
    if (what === 'clear') { line = null; drawPad(pad, null); await keep({ swing: null }, t('SwingCleared')); }
    if (what === 'tryMade') tryOut({ move: 'made', made: built() });
    if (what === 'keep') { await keep({ ability, made: built() }, t('Kept', { name: ability })); load(); }
    if (what === 'drop') { await keep({ ability, made: null }, t('Dropped', { name: ability })); load(); }
  });
}

/** Open the window for a hero this person plays. */
export function openOwnMoves(actor) {
  const DialogV2 = foundry.applications?.api?.DialogV2;
  if (!DialogV2 || !actor?.isOwner || actor.type !== 'hero') return;
  const dialog = new DialogV2({
    id: `chronicle-own-moves-${actor.id}`,
    window: { title: t('Title', { name: actor.name }), icon: 'fa-solid fa-pen-nib' },
    position: { width: 660 },
    content: content(actor),
    buttons: [{ action: 'done', label: t('Done'), default: true }],
  });
  dialog.render({ force: true }).then(() => wire(actor, dialog.element.querySelector('.cs-ownmoves'))).catch((err) => log.warn('Own moves: the window did not open', err));
}

function onRenderHud(hud, html) {
  const root = html instanceof HTMLElement ? html : html?.[0], col = root?.querySelector('.col.right'), actor = hud?.object?.actor;
  if (!col || actor?.type !== 'hero' || !actor.isOwner) return;
  col.querySelectorAll('.chronicle-own-hud').forEach((el) => el.remove());
  const tag = col.querySelector('.control-icon')?.tagName === 'BUTTON' ? 'button' : 'div', el = document.createElement(tag);
  if (tag === 'button') el.type = 'button';
  el.className = 'control-icon chronicle-own-hud';
  el.dataset.tooltip = t('Open');
  el.setAttribute('aria-label', t('Open'));
  el.innerHTML = '<i class="fa-solid fa-pen-nib"></i>';
  el.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); hud.close?.(); openOwnMoves(actor); });
  col.appendChild(el);
}

/** Wire it; call once at ready. */
export function registerOwnMoves() {
  if (game.system?.id !== 'draw-steel') return;
  Hooks.on('renderTokenHUD', onRenderHud);
}
