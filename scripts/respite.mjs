/**
 * Chronicle Sync - the respite, round the fire
 *
 * The Director calls a respite and everyone's screen becomes the camp. With
 * activities on, each player says what their hero does with the day: a
 * crafting project, something the Director offers, their own idea, or rest.
 * At dawn the Director writes what came of it, and Chronicle takes the
 * respite (the same one as on the DM Screen), so the heroes' numbers change
 * there first and reach Foundry with the next sync.
 *
 * The state is a world setting only the active GM's client writes; players
 * ask over the module socket, and the sender the socket names is who is
 * asking. The rules are in _respite.mjs.
 */

import { FLAG_SCOPE } from './constants.mjs';
import { findLinked } from './_link-fence.mjs';
import { makeAskLimiter } from './_quest-relay.mjs';
import { craftRequest, craftingAvailable } from './crafting-relay.mjs';
import { cleanText } from './_montage.mjs';
import * as R from './_respite.mjs';
import { CHANNEL, ask, dateLine, esc, isActiveGM, isHere, leave, onEscape, patch, plays, sharedState } from './moments.mjs';

const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.Respite.${key}`, data) : game.i18n.localize(`CHRONICLE.Respite.${key}`));

const PATH = '/dm-screen/respite';

/** @type {() => import('./api-client.mjs').ChronicleAPI|null} */
let getApi = () => null;

const store = sharedState('respiteState');
const askLimit = makeAskLimiter();

let root = null;
/** Put away on this screen only; dawn, or a new respite, brings it back. */
let hidden = '';
/** The hero whose day this person is choosing, and whether they are writing. */
const draft = { hero: '', own: false, words: '' };
/** Each hero's open crafting projects, read once a respite. */
const projects = new Map();
/** The Director's way back after a rest, for this page only. */
let undo = null;
let busy = false;

const stateNow = () => {
  const s = store.read();
  return R.usable(s) ? s : null;
};
const mayChoose = (user, hero) => (user.isGM ? true : plays(user, hero.actorId));

// ---------------------------------------------------------------- GM side

function onSocket(data, senderId) {
  if (data?.type !== R.RESPITE_PICK || !isActiveGM()) return;
  const user = game.users.get(senderId);
  if (!user || !askLimit(senderId)) return;
  store.change((s) => {
    const hero = R.usable(s) ? s.heroes.find((h) => h.id === data.hero) : null;
    if (!hero || !mayChoose(user, hero)) return null;
    return R.pick(s, hero.id, { kind: data.kind, offer: data.offer, words: data.words });
  }).catch(failed);
}

function failed(err) {
  console.warn('Chronicle Sync | Respite change failed', err);
  ui.notifications?.warn(t('Errors.Change'));
}

function choose(heroId, choice) {
  const data = { type: R.RESPITE_PICK, hero: heroId, ...choice };
  if (isActiveGM()) onSocket(data, game.user.id);
  else if (!game.users.activeGM) { ui.notifications?.warn(t('Errors.NoGM')); return; }
  else game.socket.emit(CHANNEL, data);
  Object.assign(draft, { hero: '', own: false, words: '' });
  render();
}

/** The Director's start: how it looks, and whether heroes choose something to do. */
export async function openRespite() {
  if (!game.user.isGM) return;
  if (stateNow()) { hidden = ''; render(); return; }
  if (!isActiveGM()) { ui.notifications.warn(t('Errors.NotActiveGM')); return; }
  const api = getApi();
  if (!api) { ui.notifications.warn(t('Errors.NotConnected')); return; }
  let view;
  try {
    view = await api.get(PATH);
  } catch (err) {
    console.warn('Chronicle Sync | Respite unavailable', err);
    // Not found: an older Chronicle, or a game system with no respite.
    ui.notifications.warn(err?.status === 404 ? t('Errors.Needs') : t('Errors.Read'));
    return;
  }
  if (!view?.heroes?.length) { ui.notifications.info(t('Errors.NoHeroes')); return; }
  const form = await ask({
    title: t('Form.Title'), icon: 'fa-solid fa-campground', ok: t('Form.Go'),
    content: `<label>${esc(t('Form.When'))}<input type="text" name="when" maxlength="80" value="${esc(dateLine())}"></label>
      <label>${esc(t('Form.Look'))}<select name="look">${R.LOOKS.map((l) => `<option value="${l}">${esc(t(`Look.${l}`))}</option>`).join('')}</select></label>
      <label class="cs-mo-check"><input type="checkbox" name="activities">${esc(t('Form.Activities'))}</label>
      <label>${esc(t('Form.Offers'))}<textarea name="offers" rows="3" placeholder="${esc(t('Form.OffersEg'))}"></textarea></label>
      <p class="hint">${esc(t('Form.Hint'))}</p>`,
    read: (f) => ({ when: f.elements.when.value, look: f.elements.look.value, activities: f.elements.activities.checked || !!f.elements.offers.value.trim(), offers: f.elements.offers.value }),
  });
  if (!form) return;
  undo = null;
  await store.change((s) => (R.usable(s) ? null : R.newRespite(form, view.heroes, (id) => findLinked(game.actors, id, FLAG_SCOPE)))).catch(failed);
}

const pickWords = (p) => (!p ? '' : p.kind === 'rest' ? t('Did.rest') : p.kind === 'project' ? t('Did.project', { name: p.words }) : p.words);

/** Morning: the Director writes what came of the day, then Chronicle rests the party. */
async function breakDawn() {
  const s = stateNow();
  const api = getApi();
  if (!s || s.phase !== 'fire' || busy) return;
  if (!isActiveGM()) { ui.notifications.warn(t('Errors.NotActiveGM')); return; }
  if (!api) { ui.notifications.warn(t('Errors.NotConnected')); return; }
  busy = true;
  try {
    if (s.taking && !(await foundry.applications?.api?.DialogV2?.confirm({
      window: { title: t('Dawn.Title') }, content: `<p>${esc(t('Dawn.Again'))}</p>`, rejectClose: false,
    }).catch(() => false))) return;
    const view = await api.get(PATH);
    const changes = new Map(view.heroes.map((h) => [h.id, h]));
    const form = await ask({
      title: t('Dawn.Title'), icon: 'fa-solid fa-sun', ok: t('Dawn.Go'),
      content: `<fieldset><legend>${esc(t('Dawn.Heroes'))}</legend>${s.heroes.map((h) => `<div class="cs-mo-hero-row">
          <label class="cs-mo-check"><input type="checkbox" name="rest" value="${esc(h.id)}" checked><b>${esc(h.name)}</b></label>
          <span class="hint">${esc((changes.get(h.id)?.changes ?? []).join(' · ') || t('Dawn.Nothing'))}</span>
          ${s.activities ? `<input type="text" name="done-${esc(h.id)}" maxlength="${R.MAX_WORDS}" value="${esc(pickWords(s.picks[h.id]))}" aria-label="${esc(t('Dawn.Did', { hero: h.name }))}">` : ''}</div>`).join('')}</fieldset>
        <label>${esc(t('Dawn.Line'))}<input type="text" name="line" maxlength="${R.MAX_LINE}"></label>
        <label>${esc(t('Dawn.When'))}<input type="text" name="when" maxlength="80"></label>
        ${view.days > 0 ? `<label class="cs-mo-check"><input type="checkbox" name="move" checked>${esc(t(view.days === 1 ? 'Dawn.MoveOne' : 'Dawn.Move', { n: view.days }))}</label>` : ''}
        <p class="hint">${esc(view.has_projects && view.projects > 0 ? t('Dawn.HintProjects', { n: view.projects }) : t('Dawn.Hint'))}</p>`,
      read: (f) => ({
        rest: [...f.querySelectorAll('input[name="rest"]:checked')].map((i) => i.value),
        done: Object.fromEntries(s.heroes.map((h) => [h.id, f.elements[`done-${h.id}`]?.value ?? ''])),
        line: f.elements.line.value, when: f.elements.when.value, move: f.elements.move?.checked === true,
      }),
    });
    if (!form) return;
    if (!form.rest.length) { ui.notifications.warn(t('Errors.NobodyRests')); return; }
    // A hero who joined the party after the fire was lit was never asked about, so they are left out.
    const leaveOut = view.heroes.map((h) => h.id).filter((id) => !form.rest.includes(id));
    // The form may outlive the fire: called off meanwhile, nobody rests.
    if (!(await store.change((cur) => (R.usable(cur) ? R.taking(cur, true) : null)))) { ui.notifications.warn(t('Errors.Over')); return; }
    let res;
    try {
      res = await api.post(PATH, { leave: leaveOut, moveDate: form.move });
    } catch (err) {
      console.warn('Chronicle Sync | Respite not taken', err);
      const not = R.surelyNotTaken(err?.status);
      if (not) await store.change((cur) => R.taking(cur, false)).catch(failed);
      // Otherwise it may have gone through, and a second press would roll the projects twice.
      ui.notifications.error(t(not ? 'Errors.Take' : 'Errors.Unsure'), { permanent: true });
      return;
    }
    undo = Array.isArray(res?.undo) && res.undo.length ? res.undo : null;
    if (res?.failed?.length || res?.warnings?.length) ui.notifications.warn(res.message, { permanent: true });
    const rested = new Set(res?.rested ?? []);
    const gave = R.restGave(form.rest.map((id) => changes.get(id)).filter((h) => h && rested.has(h.name)));
    await store.change((cur) => R.dawn(cur, { when: form.when, line: form.line, done: form.done, rest: gave })).catch(failed);
  } catch (err) {
    console.warn('Chronicle Sync | Respite could not be read', err);
    ui.notifications.warn(t('Errors.Read'));
  } finally {
    busy = false;
  }
}

async function takeUndo() {
  const api = getApi();
  if (!undo || !api || busy) return;
  busy = true;
  try {
    const res = await api.post(`${PATH}/undo`, { undo });
    undo = null;
    ui.notifications.info(res?.message ?? t('Undone'));
    await store.change((s) => (R.usable(s) ? { v: 1 } : null));
  } catch (err) {
    console.warn('Chronicle Sync | Respite undo failed', err);
    ui.notifications.warn(t('Errors.Undo'));
  } finally {
    busy = false;
  }
}

async function finish(asking) {
  if (!isActiveGM()) { ui.notifications.warn(t('Errors.NotActiveGM')); return; }
  if (asking) {
    const DialogV2 = foundry.applications?.api?.DialogV2;
    const sure = await DialogV2?.confirm({ window: { title: t('Stop.Title') }, content: `<p>${esc(t('Stop.Text'))}</p>`, rejectClose: false }).catch(() => false);
    if (!sure) return;
  }
  await store.change(() => ({ v: 1 })).catch(failed);
}

// ---------------------------------------------------------------- Drawing

/** Whose question shows: the hero this person picked, else their first still to choose. */
function asked(s) {
  if (s.phase !== 'fire' || !s.activities) return null;
  const mine = s.heroes.filter((h) => mayChoose(game.user, h));
  const wanted = mine.find((h) => h.id === draft.hero);
  if (wanted) return wanted;
  return game.user.isGM ? null : mine.find((h) => !s.picks[h.id]) ?? null;
}

async function loadProjects(hero) {
  if (projects.has(hero.id)) return;
  projects.set(hero.id, []);
  if (!craftingAvailable()) return;
  try {
    const res = await craftRequest({ action: 'view', characterId: hero.id });
    if (res?.status === 200) projects.set(hero.id, R.openProjects(res.body, hero.id));
  } catch (err) {
    console.debug('Chronicle: projects for the respite unavailable', err?.message);
  }
  if (projects.get(hero.id)?.length) render();
}

function seat(s, h, i) {
  const n = s.heroes.length;
  // An arc round the fire: the ends sit lower than the middle.
  const lift = n < 2 ? 0 : Math.abs((i / (n - 1)) * 2 - 1);
  const p = s.picks[h.id];
  const here = isHere(h.actorId);
  const words = s.phase === 'dawn' ? s.done?.[h.id] || t('Rested')
    : !s.activities ? (here ? t('Resting') : t('Away'))
      : p ? pickWords(p) : here ? t('Choosing') : t('Away');
  const can = s.phase === 'fire' && s.activities && mayChoose(game.user, h);
  const face = `${h.img ? `<img src="${esc(h.img)}" alt="" class="${here || s.phase === 'dawn' ? '' : 'off'}">` : '<span class="cs-mo-noface"><i class="fa-solid fa-user" aria-hidden="true"></i></span>'}
    <span class="cs-mo-plate"><b>${esc(h.name)}</b><span>${esc(words)}</span></span>`;
  return `<div role="listitem" class="cs-rs-seat" style="--lift:${lift.toFixed(2)}">${can
    ? `<button type="button" data-do="hero" data-id="${esc(h.id)}" aria-pressed="${asked(s)?.id === h.id}" aria-label="${esc(t('ChooseFor', { hero: h.name, now: words }))}">${face}</button>` : `<div class="cs-rs-face">${face}</div>`}</div>`;
}

const card = (doing, title, sub, extra = '') => `<button type="button" class="cs-mo-card" data-do="${doing}"${extra}><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</button>`;

function askHtml(s) {
  const h = asked(s);
  if (h) {
    if (draft.own) {
      return `<h2>${esc(t('What', { hero: h.name }))}</h2><div class="cs-rs-own"><input type="text" data-words maxlength="${R.MAX_WORDS}" value="${esc(draft.words)}" placeholder="${esc(t('OwnEg'))}" aria-label="${esc(t('OwnLabel', { hero: h.name }))}">
        <button type="button" class="cs-mo-go" data-do="say">${esc(t('OwnGo'))}</button><button type="button" class="cs-mo-quiet" data-do="unown">${esc(t('Back'))}</button></div>`;
    }
    const cards = [
      ...(projects.get(h.id) ?? []).map((p, i) => card('project', t('Work', { name: p.name }), p.goal ? t('Progress', { n: p.points, of: p.goal }) : '', ` data-n="${i}"`)),
      ...s.offers.map((o, i) => card('offer', o, t('Offered'), ` data-n="${i}"`)),
      card('own', t('Own'), t('OwnSub')),
      card('rest', t('JustRest'), ''),
    ];
    return `<h2>${esc(t('What', { hero: h.name }))}</h2><div class="cs-rs-cards">${cards.join('')}</div>`;
  }
  if (s.phase === 'dawn') {
    const g = s.rest ?? {};
    const full = Array.isArray(g.full) && g.full.length ? t('Full', { what: new Intl.ListFormat(game.i18n.lang, { type: 'conjunction' }).format(g.full.map(String)) }) : '';
    const bank = g.bank ? t(g.bank.n > 0 ? 'Bank' : 'BankSome', { n: g.bank.n, from: g.bank.from, into: g.bank.into }) : '';
    return `<h2>${esc(t('PartyRested'))}</h2>${s.line ? `<p>${esc(s.line)}</p>` : ''}${full || bank ? `<p>${esc([full, bank].filter(Boolean).join(' '))}</p>` : ''}`;
  }
  if (!s.activities) return `<h2>${esc(t('Quiet'))}</h2>`;
  const n = R.chosen(s);
  return `<h2>${esc(n === s.heroes.length ? t('AllChosen') : t('SomeChosen', { n, of: s.heroes.length }))}</h2>${game.user.isGM ? `<p>${esc(t('GMHint'))}</p>` : ''}`;
}

function gmHtml(s) {
  if (!game.user.isGM) return '';
  if (s.phase === 'dawn') {
    return `<button type="button" class="cs-mo-go" data-do="finish">${esc(t('CarryOn'))}</button>${undo ? `<button type="button" class="cs-mo-quiet" data-do="undo">${esc(t('Undo'))}</button>` : ''}`;
  }
  return `<button type="button" class="cs-mo-go" data-do="dawn">${esc(t('Dawn.Button'))}</button><button type="button" class="cs-mo-quiet" data-do="stop">${esc(t('Stop.Button'))}</button>`;
}

const putAway = (s) => hidden === s.phase;

export function render() {
  const s = stateNow();
  document.getElementById('cs-respite-chip')?.remove();
  if (!s) {
    leave(root);
    root = null;
    hidden = '';
    projects.clear();
    Object.assign(draft, { hero: '', own: false, words: '' });
    return;
  }
  if (putAway(s)) {
    leave(root);
    root = null;
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.id = 'cs-respite-chip';
    chip.innerHTML = `<i class="fa-solid fa-campground" aria-hidden="true"></i> ${esc(t('BackToFire'))}`;
    chip.addEventListener('click', () => { hidden = ''; render(); });
    document.body.appendChild(chip);
    return;
  }
  if (!root?.isConnected) {
    root = document.createElement('section');
    root.id = 'cs-respite';
    // A painting stays dark in both of Foundry's themes, and so do its panels.
    root.className = 'cs-mo theme-dark';
    root.setAttribute('aria-label', t('Label'));
    root.addEventListener('click', onClick);
    root.addEventListener('input', (ev) => { if (ev.target.matches('[data-words]')) draft.words = ev.target.value; });
    root.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.matches('[data-words]')) { ev.preventDefault(); say(); } });
    document.body.appendChild(root);
  }
  root.dataset.look = s.look;
  root.dataset.phase = s.phase;
  const h = asked(s);
  if (h) loadProjects(h);
  patch(root, 'back', `<button type="button" data-do="away">${esc(t('BackToMap'))} <i class="fa-solid fa-xmark" aria-hidden="true"></i></button>`);
  patch(root, 'when', esc(s.when));
  patch(root, 'seats', `<div role="list" class="cs-rs-seats" data-n="${s.heroes.length > 6 ? 'many' : 'few'}">${s.heroes.map((x, i) => seat(s, x, i)).join('')}</div>`);
  patch(root, 'ask', askHtml(s));
  patch(root, 'gm', gmHtml(s));
}

function say() {
  const s = stateNow();
  const h = s && asked(s);
  if (!h) return;
  if (!cleanText(draft.words, R.MAX_WORDS)) { root?.querySelector('[data-words]')?.focus(); return; }
  choose(h.id, { kind: 'own', words: draft.words });
}

function onClick(ev) {
  const b = ev.target.closest('[data-do]');
  const s = stateNow();
  if (!b || !s) return;
  const h = asked(s);
  switch (b.dataset.do) {
    case 'away': hidden = s.phase; return render();
    case 'hero': Object.assign(draft, { hero: b.dataset.id, own: false, words: '' }); return render();
    case 'own': draft.own = true; if (h) draft.hero = h.id; render(); root?.querySelector('[data-words]')?.focus(); return;
    case 'unown': draft.own = false; return render();
    case 'say': return say();
    case 'project': return h && choose(h.id, { kind: 'project', words: projects.get(h.id)?.[Number(b.dataset.n)]?.name ?? '' });
    case 'offer': return h && choose(h.id, { kind: 'offer', offer: Number(b.dataset.n) });
    case 'rest': return h && choose(h.id, { kind: 'rest' });
    case 'dawn': return breakDawn();
    case 'undo': return takeUndo();
    case 'finish': return finish(false);
    case 'stop': return finish(true);
  }
}

/** Every client: draw the respite and, on the GM's, take the players' asks. */
export function registerRespite(api) {
  getApi = api;
  game.socket.on(CHANNEL, onSocket);
  Hooks.on('chronicleRespiteChanged', render);
  Hooks.on('userConnected', () => { if (root) render(); });
  onEscape(() => !!root?.isConnected, () => { const s = stateNow(); if (s) { hidden = s.phase; render(); } });
  render();
}
