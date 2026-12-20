/**
 * Chronicle Sync - the Combat tab's markup (pure)
 *
 * Builds the fight tab from a plain view model so it can be tested without
 * Foundry: the header, the band saying whose pick it is, one card per hero
 * with their sheet's live numbers, and one card per Director group. Every
 * word from a document is escaped here. `t(key, data)` is the translator.
 */

import { escapeHtml } from './_escape-html.mjs';
import { trackerCircles } from './_fight-effects.mjs';

const esc = (v) => escapeHtml(String(v ?? ''));
const fxWords = (t) => (key, data) => t(`Effects.${key}`, data);

/** A Stamina bar; winded (half or less) shows in its own colour. */
export function staminaBar(value, max) {
  const m = Math.max(1, Number(max) || 1);
  const v = Number(value) || 0;
  const f = Math.max(0, Math.min(1, v / m));
  const winded = v > 0 && v <= Math.floor(m / 2);
  return `<span class="cs-fbar${winded ? ' is-winded' : ''}"><i style="width:${Math.round(f * 100)}%"></i><em class="half"></em></span>`;
}

/** The hero's sheet numbers, with − and + on the two a player changes mid-fight. */
export function sheetLine(h, t) {
  const s = h.sheet;
  if (!s) return '';
  const adj = (k) => (h.mine
    ? `<button type="button" class="cs-fadj" data-fight="adjust" data-id="${esc(h.id)}" data-k="${k}" data-d="-1" aria-label="${esc(t('OneLess'))}">−</button>`
      + `<button type="button" class="cs-fadj" data-fight="adjust" data-id="${esc(h.id)}" data-k="${k}" data-d="1" aria-label="${esc(t('OneMore'))}">+</button>`
    : '');
  return `<div class="cs-fsheet">`
    + `<span class="r main" data-explain="resource"><b>${esc(s.res)}</b> ${esc(s.resLabel)}${adj('res')}</span>`
    + `<span class="r" data-explain="surges"><b>${esc(s.surges)}</b> ${esc(t(s.surges === 1 ? 'Surge' : 'Surges'))}${adj('surges')}</span>`
    + `<span class="r" data-explain="recoveries"><b>${esc(s.rec)}/${esc(s.recMax)}</b> ${esc(t('Recoveries'))}</span>`
    + `<span class="r" data-explain="victories"><b>${esc(s.vic)}</b> ${esc(t('Victories'))}</span>`
    + `</div>`;
}

/** What sits at the right of a card: Acting, Done, Down, or the button to start. */
function stateCell(c, t) {
  if (c.state === 'acting') return `<span class="cs-fst on">${esc(t('Acting'))}</span>`;
  if (c.state === 'done') return `<span class="cs-fst">${esc(t('Done'))}</span>`;
  if (c.state === 'down') return `<span class="cs-fst">${esc(t('Down'))}</span>`;
  if (c.canGo) return `<button type="button" class="cs-fquiet" data-fight="start" data-id="${esc(c.id)}">${esc(t('Go'))}</button>`;
  if (c.canOverride) return `<button type="button" class="cs-fquiet" data-fight="start" data-id="${esc(c.id)}" data-out="1" title="${esc(t('StartNowHint'))}">${esc(t('StartNow'))}</button>`;
  return `<span class="cs-fst">${esc(t('Ready'))}</span>`;
}

/** One squad's dots: a filled dot per minion standing, a ring per minion down. */
function minionDots(q, t) {
  const dots = Array.from({ length: q.total }, (_, k) => `<i${k < q.standing ? '' : ' class="gone"'}></i>`).join('');
  return `<span class="cs-fmn-dots" role="img" aria-label="${esc(t('MinionsStanding', { n: q.standing, total: q.total }))}">${dots}</span>`;
}

/** A face chip for each minion; one standing takes the eye to its token. */
function minionChips(q, t) {
  return `<span class="cs-fmn-chips">${q.members.map((m) => (m.down
    ? `<i class="cs-fmn-chip is-down" title="${esc(t('MinionDown', { name: m.name }))}"></i>`
    : `<button type="button" class="cs-fmn-chip${m.peek ? ' is-peek' : ''}" data-fight="minion" data-token="${esc(m.tokenId)}" data-scene="${esc(m.sceneId)}" title="${esc(t('MinionShow', { name: m.name }))}">`
      + `<img src="${esc(m.img)}" alt="${esc(m.name)}"></button>`)).join('')}</span>`;
}

/**
 * The summoner's minions as a folding strip inside its card. Folded it is one
 * line (a caret, how many, a dot per minion by squad); open, each squad shows
 * its name, Stamina and bar with a chip per minion. Stamina only for those
 * who may see it; the rest see dots.
 */
export function minionStrip(m, t) {
  if (!m) return '';
  const label = m.limit ? t('MinionsOf', { n: m.count, max: m.limit }) : t(m.count === 1 ? 'MinionOne' : 'Minions', { n: m.count });
  const sum = m.squads.map((q) => minionDots(q, t)).join('<i class="cs-fmn-sep"></i>');
  const body = `cs-fmn-body-${m.id}`;
  const rows = m.squads.map((q) => {
    const hp = q.stamina ? `<span class="cs-fmn-hp"><b>${esc(q.stamina.value)}</b>/${esc(q.stamina.max)}</span>` : '';
    const l2 = m.seen && q.stamina ? `${minionChips(q, t)}${staminaBar(q.stamina.value, q.stamina.max)}`
      : m.seen ? minionChips(q, t) : minionDots(q, t);
    return `<div class="cs-fmn-sq"><div class="cs-fmn-l1"><span class="cs-fmn-name">${esc(q.name)}</span>${hp}</div><div class="cs-fmn-l2">${l2}</div></div>`;
  }).join('');
  return `<div class="cs-fmn${m.open ? ' is-open' : ''}" data-unit="${esc(m.id)}">`
    + `<button type="button" class="cs-fmn-fold" data-fight="minions" data-id="${esc(m.id)}" aria-expanded="${m.open ? 'true' : 'false'}" aria-controls="${esc(body)}">`
    + `<svg class="cs-fmn-caret" viewBox="0 0 10 10" aria-hidden="true"><path d="M3 2l4 3-4 3"/></svg><span class="cs-fmn-count">${esc(label)}</span>`
    + `<span class="cs-fmn-sum">${sum}</span></button>`
    + `<div class="cs-fmn-body" id="${esc(body)}"${m.open ? '' : ' inert'}><div class="cs-fmn-in">${rows}</div></div></div>`;
}

function heroCard(h, t, canDrag) {
  const cls = ['cs-fcard', h.state === 'acting' ? 'is-acting' : '', ['done', 'down'].includes(h.state) ? 'is-done' : ''].filter(Boolean).join(' ');
  const hand = h.hand ? `<span class="cs-fhand" title="${esc(t('HandUp'))}" aria-label="${esc(t('HandUp'))}">✋</span>` : '';
  const stamina = h.stamina
    ? `<span class="cs-fhp" data-explain="stamina"><b>${esc(h.stamina.value)}</b>/${esc(h.stamina.max)}</span>` : '';
  const bar = h.stamina ? staminaBar(h.stamina.value, h.stamina.max) : '';
  return `<div class="${cls}" data-unit="${esc(h.id)}" data-side="heroes"${canDrag ? ' draggable="true"' : ''}>`
    + (canDrag ? '<span class="cs-fgrip" aria-hidden="true"></span>' : '')
    + `<img class="cs-fface" src="${esc(h.img)}" alt="">`
    + `<div class="cs-fmain"><div class="cs-fname"><b>${esc(h.name)}</b>${hand}${stamina}</div>${bar}${sheetLine(h, t)}`
    + (h.effects?.length ? `<div class="cs-fconds">${trackerCircles(h.effects, fxWords(t))}</div>` : '')
    + minionStrip(h.minions, t)
    + `</div>${stateCell(h, t)}</div>`;
}

function foeCard(g, t, gm) {
  const cls = ['cs-fgroup', g.state === 'acting' ? 'is-acting' : '', ['done', 'down'].includes(g.state) ? 'is-done' : '', g.hidden ? 'is-hidden' : ''].filter(Boolean).join(' ');
  const rows = g.members.map((m) => `<div class="cs-frow"><span class="cs-fname"><span>${esc(m.name)}</span>${trackerCircles(m.effects, fxWords(t))}`
    + (gm && m.max ? `<span class="cs-fhp"><b>${esc(m.value)}</b>/${esc(m.max)}</span>` : '')
    + `</span>${gm && m.max ? staminaBar(m.value, m.max) : ''}</div>`).join('');
  const head = `<div class="cs-fghead"><b>${esc(g.name)}</b>${g.hidden ? `<span class="cs-fmuted">${esc(t('HiddenNotInTurns'))}</span>` : stateCell(g, t)}</div>`;
  return `<div class="${cls}" data-unit="${esc(g.id)}" data-side="foes">${head}${rows}${g.minions ? `<div class="cs-frow">${minionStrip(g.minions, t)}</div>` : ''}</div>`;
}

/** The band: whose pick it is, who is acting, or that the round is over. */
export function bandHtml(v, t) {
  const notes = (v.notes ?? []).map((n) => `<div class="cs-fnote">${esc(n)}</div>`).join('');
  if (v.acting) {
    const a = v.acting;
    return `<div class="cs-fband">${notes}<div class="cs-fwho"><b>${esc(a.name)}</b><span>${esc(t(a.mine && !v.gm ? 'YourTurn' : 'TakingTurn'))}</span></div>`
      + (a.gainLine ? `<div class="cs-fgain">${esc(a.gainLine)}</div>` : '')
      + (a.canEnd ? `<div><button type="button" class="cs-fbtn" data-fight="end">${esc(t('EndTurn'))}</button></div>` : '')
      + `</div>`;
  }
  if (v.roundOver) {
    return `<div class="cs-fband"><div class="cs-fwho"><b>${esc(t('EveryoneActed'))}</b></div>`
      + (v.gm ? `<div><button type="button" class="cs-fbtn go" data-fight="round">${esc(t('StartRound', { n: v.round + 1 }))}</button></div>`
        : `<span class="cs-fmuted">${esc(t('NextRoundWhenReady', { n: v.round + 1 }))}</span>`)
      + `</div>`;
  }
  const heroesPick = v.pick === 'heroes';
  const title = t('RoundPick', { n: v.round, pick: t(heroesPick ? 'HeroesPick' : (v.gm ? 'YourPick' : 'DirectorsPick')) });
  let body = '';
  if (heroesPick) {
    const next = v.next ? v.heroes.find((h) => h.id === v.next) : null;
    body += `<span class="cs-fmuted">${esc(t(v.gm ? 'PlayersChoosing' : 'YourSideChooses'))}</span>`;
    if (next) body += `<div class="cs-fnext">${esc(t('NextInOrder', { name: next.name }))}</div>`;
    const actions = [];
    if (next && (v.gm || next.mine)) actions.push(`<button type="button" class="cs-fbtn go" data-fight="start" data-id="${esc(next.id)}">${esc(t('StartName', { name: next.name }))}</button>`);
    const mineReady = v.heroes.filter((h) => h.mine && h.state === 'ready' && !v.gm);
    for (const h of mineReady) actions.push(`<button type="button" class="cs-fquiet" data-fight="hand" data-id="${esc(h.id)}">${esc(t(h.hand ? 'LowerHand' : 'RaiseHand'))}</button>`);
    if (actions.length) body += `<div class="cs-facts">${actions.join('')}</div>`;
  } else if (v.gm) {
    body += `<span class="cs-fmuted">${esc(t('ChooseYours'))}</span>`;
  } else {
    body += `<span class="cs-fmuted">${esc(t('DirectorChoosing'))}</span>`;
  }
  return `<div class="cs-fband">${notes}<div class="cs-fwho"><b>${esc(title)}</b></div>${body}${scoreLine(v, t)}</div>`;
}

/** Hero tokens for everyone, and Malice for the Director. */
export function scoreLine(v, t) {
  const parts = [];
  if (v.tokens != null) parts.push(`<span data-explain="tokens">${esc(t('HeroTokens', { n: v.tokens }))}</span>`);
  if (v.gm && v.malice != null) {
    const words = v.maliceNext != null ? t('MaliceNext', { n: v.malice, next: v.maliceNext }) : t('Malice', { n: v.malice });
    parts.push(`<span data-explain="malice">${esc(words)}</span>`);
  }
  const line = parts.length ? `<div class="cs-fscore">${parts.join(' · ')}</div>` : '';
  return line + maliceFoldHtml(v, t);
}

/**
 * The Director's Malice features folded into the turn panel, read only: one
 * fold per feature the current Malice covers (groups first, then Basic), the
 * rest only counted. Players get nothing.
 */
export function maliceFoldHtml(v, t) {
  if (!v.gm || !v.maliceFeatures?.length) return '';
  const open = new Set(v.maliceOpen ?? []);
  const rows = v.maliceFeatures.flatMap((s) => s.items).filter((f) => !f.dim);
  const later = v.maliceFeatures.reduce((n, s) => n + s.items.filter((f) => f.dim).length, 0);
  const head = rows.length ? `<div class="cs-fmhead">${esc(t('MaliceNow', { n: rows.length }))}</div>` : '';
  const list = rows.map((f) => `<details class="cs-fmrow" data-feature="${esc(f.name)}"${open.has(f.name) ? ' open' : ''}>`
    + `<summary><b>${esc(f.name)}</b>${f.cost ? `<span class="cs-fmcost">${esc(f.cost)}</span>` : ''}</summary>`
    + f.lines.map((l) => `<p>${esc(l)}</p>`).join('') + `</details>`).join('');
  const more = later ? `<div class="cs-fmlater">${esc(t(later === 1 ? 'MaliceMoreOne' : 'MaliceMoreMany', { n: later }))}</div>` : '';
  return head || list || more ? `<div class="cs-fmalice">${head}${list}${more}</div>` : '';
}

/** Heroes who may take their turn now that another hero's has ended. */
export function goNextHtml(v, t) {
  const list = v.goNext ?? [];
  if (!list.length) return '';
  return `<div class="cs-fgonext">${list.map((g) => `<span class="cs-fgo"><img class="cs-fface sm" src="${esc(g.img)}" alt="">`
    + `<span><b>${esc(t('CanGoNext', { name: g.name }))}</b><small>${esc(g.why)}</small></span>`
    + `<button type="button" class="cs-fbtn go" data-fight="gonext" data-id="${esc(g.id)}">${esc(t('GoNext'))}</button></span>`).join('')}</div>`;
}

/** The whole live fight. */
export function liveHtml(v, t) {
  const head = `<header class="cs-fhead"><div><b>${esc(v.title)}</b><small>${esc(t('Round', { n: v.round }))}</small></div>`
    + `<span class="cs-fheadacts"><button type="button" class="cs-fq" data-fight="explain" title="${esc(t('ExplainHint'))}" aria-label="${esc(t('ExplainHint'))}">?</button>`
    + (v.gm ? `<button type="button" class="cs-fquiet" data-fight="endfight">${esc(t(v.practice ? 'EndPractice' : 'EndFight'))}</button>` : '')
    + `</span></header>`;
  const heroes = v.heroes.map((h) => heroCard(h, t, v.gm || h.mine)).join('');
  const foes = v.foes.map((g) => foeCard(g, t, v.gm)).join('');
  return `${head}${bandHtml(v, t)}${goNextHtml(v, t)}`
    + `<div class="cs-flist"><section class="cs-fside heroes"><div class="cs-ftab">${esc(t('Heroes'))}</div>${heroes}</section>`
    + `<section class="cs-fside foes"><div class="cs-ftab">${esc(t('Director'))}</div>${foes}</section></div>`;
}
