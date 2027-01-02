/**
 * Chronicle Sync - the night's picture
 *
 * The Director ends the night, and each screen freezes into a picture of the
 * map as that person last saw it. The next session opens from the same
 * picture, with where the party is, one line of what happened and the heroes
 * arriving, until the Director begins.
 *
 * Each client takes and keeps its own picture, in its own browser only, so a
 * map one person could see never reaches another. The words are a world
 * setting everyone reads. The rules are in _night.mjs.
 */

import * as N from './_night.mjs';
import { ask, dateLine, esc, isActiveGM, isHere, leave, onEscape, partyActors, patch, sharedState } from './moments.mjs';

const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.Night.${key}`, data) : game.i18n.localize(`CHRONICLE.Night.${key}`));

const store = sharedState('nightState');

/** Fired with the game night's name when the Director keeps playing from the picture. */
export const NIGHT_RESUMED = 'chronicleNightResumed';

let root = null;
/** The night this person put away on this page; the Director's button brings it back. */
let closedId = '';
/** The night that ended while this page was open. */
let liveId = '';
/** The picture on show: {id, url}. */
let picture = null;

// ---------------------------------------------------------------- The picture

const DB = 'chronicle-sync-night';
const place = () => `${game.world?.id ?? ''}:${game.user.id}`;

/** One read or write of this browser's own store; null when it has none. */
function withStore(mode, fn) {
  return new Promise((resolve) => {
    let open;
    try { open = indexedDB.open(DB, 1); } catch { resolve(null); return; }
    open.onupgradeneeded = () => open.result.createObjectStore('pictures');
    open.onerror = () => resolve(null);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('pictures', mode);
        const req = fn(tx.objectStore('pictures'));
        tx.oncomplete = () => { db.close(); resolve(req?.result ?? null); };
        tx.onabort = tx.onerror = () => { db.close(); resolve(null); };
      } catch { db.close(); resolve(null); }
    };
  });
}

/** What this screen's map shows now, as this person sees it. */
async function takePicture() {
  const app = canvas?.app;
  const view = app?.canvas ?? app?.view;
  if (!canvas?.ready || !view?.width) return null;
  const size = N.pictureSize(view.width, view.height);
  if (!size) return null;
  const copy = document.createElement('canvas');
  Object.assign(copy, size);
  // Drawn and copied in one go: the browser clears the map's own buffer after each frame.
  app.renderer.render(app.stage);
  copy.getContext('2d').drawImage(view, 0, 0, size.width, size.height);
  return new Promise((resolve) => copy.toBlob(resolve, 'image/webp', 0.85));
}

function showPicture(id, blob) {
  if (picture?.url) URL.revokeObjectURL(picture.url);
  picture = { id, url: blob ? URL.createObjectURL(blob) : '' };
}

async function keepPicture(id) {
  let blob = null;
  try { blob = await takePicture(); } catch (err) { console.warn('Chronicle Sync | The map could not be pictured', err); }
  showPicture(id, blob);
  // The newest night replaces the last one, also when it has no picture.
  await withStore('readwrite', (s) => (blob ? s.put({ id, blob }, place()) : s.delete(place())));
}

async function findPicture(id) {
  const kept = await withStore('readonly', (s) => s.get(place()));
  showPicture(id, kept?.id === id && kept.blob instanceof Blob ? kept.blob : null);
}

function forgetPicture() {
  if (picture?.url) URL.revokeObjectURL(picture.url);
  picture = null;
  withStore('readwrite', (s) => s.delete(place()));
}

// ---------------------------------------------------------------- The Director

/** The Director's button: end the night, or, with one still closed, go back to its picture. */
export async function openNight() {
  if (!game.user.isGM) return;
  const s = store.read();
  if (s?.open && s.opens !== false) { closedId = ''; draw(); return; }
  if (!isActiveGM()) { ui.notifications.warn(t('Errors.NotActiveGM')); return; }
  const form = await ask({
    title: t('End.Title'), icon: 'fa-solid fa-moon', ok: t('End.Go'),
    content: `<label>${esc(t('End.Number'))}<input type="number" name="n" min="1" max="9999" value="${N.nextNumber(s)}"></label>
      <label>${esc(t('End.When'))}<input type="text" name="when" maxlength="80" value="${esc(dateLine())}"></label>
      <label>${esc(t('End.Where'))}<input type="text" name="title" maxlength="${N.MAX_TITLE}" required placeholder="${esc(t('End.WhereEg'))}"></label>
      <label>${esc(t('End.Line'))}<input type="text" name="line" maxlength="${N.MAX_LINE}" placeholder="${esc(t('End.LineEg'))}"></label>
      <label class="cs-mo-check"><input type="checkbox" name="opens"${s?.opens === false ? '' : ' checked'}>${esc(t('End.Opens'))}</label>
      <p class="hint">${esc(t('End.Hint'))}</p>`,
    read: (f) => ({ n: f.elements.n.value, when: f.elements.when.value, title: f.elements.title.value, line: f.elements.line.value, opens: f.elements.opens.checked }),
  });
  if (!form) return;
  if (!N.endNight({ ...form, id: 'x' })) { ui.notifications.warn(t('Errors.NoTitle')); return; }
  await showNight(form);
}

/**
 * Freeze everyone's map into the night's picture with these words; true when
 * it shows. A night already on show stays as it is.
 * @param {{n: number, when: string, title: string, line: string, opens: boolean, night?: string}} words
 */
export async function showNight(words) {
  if (!isActiveGM()) return false;
  let shows = false;
  await store.change((s) => {
    if (s?.open && s.opens !== false) { shows = true; return null; }
    const next = N.endNight({ ...words, id: foundry.utils.randomID() });
    shows = !!next;
    return next;
  }).catch((err) => { shows = false; failed(err); });
  return shows;
}

/** Whether a night's picture is still up, so the Director can go back to it. */
export const nightUp = () => { const s = store.read(); return !!s?.open && s.opens !== false; };

/** Whether the picture on show is this game night's. */
export const nightShowing = (night) => { const s = store.read(); return !!s?.open && s.night === night; };

/** Whether the next session opens from the picture, as it was last chosen. */
export const opensNext = () => store.read()?.opens !== false;

/** Take away this game night's picture, if it is the one on show. */
export function resumeNight(night) {
  if (isActiveGM()) store.change((s) => (s?.open && s.night === night ? N.beginNight(s) : null)).catch(failed);
}

function failed(err) {
  console.warn('Chronicle Sync | The night could not be saved', err);
  ui.notifications?.warn(t('Errors.Change'));
}

function begin() {
  if (!isActiveGM()) { ui.notifications.warn(t('Errors.NotActiveGM')); return; }
  // Only "Keep playing after all" takes the end back; the next session's Begin leaves the played night played.
  const was = store.read();
  const resumed = liveId === was?.id ? was?.night : '';
  store.change((s) => (s?.open ? N.beginNight(s) : null)).then((ok) => { if (ok && resumed) Hooks.callAll(NIGHT_RESUMED, resumed); }).catch(failed);
}

// ---------------------------------------------------------------- Drawing

function clear() {
  document.body.classList.remove('cs-night-on');
  leave(root);
  root = null;
}

function draw() {
  const s = store.read();
  const mode = N.screenFor(s, { live: liveId === s?.id, closedId });
  if (!mode) { clear(); return; }
  if (!root?.isConnected) {
    root = document.createElement('section');
    root.id = 'cs-night';
    root.className = 'cs-mo theme-dark';
    root.setAttribute('aria-label', t('Label'));
    root.addEventListener('click', onClick);
    document.body.appendChild(root);
    document.body.classList.add('cs-night-on');
  }
  const mine = picture?.id === s.id ? picture.url : '';
  // Plain dark while the picture is looked for; the painting only when there is none.
  root.classList.toggle('cs-nt-bare', picture?.id === s.id && !mine);
  patch(root, 'back', `<button type="button" data-do="away">${esc(t(mode === 'end' ? 'BackToMap' : 'GoToMap'))} <i class="fa-solid fa-xmark" aria-hidden="true"></i></button>`);
  patch(root, 'pic', mine ? `<img class="cs-nt-blur" src="${mine}" alt=""><img class="cs-nt-map" src="${mine}" alt="${esc(t('MapAlt'))}">` : '');
  const cap = [mode === 'end' ? (s.n ? t('EndsN', { n: s.n }) : t('Ends')) : t('LeftOff'), s.when].filter(Boolean).join(' · ');
  const seats = partyActors().filter((a) => game.user.isGM || a.testUserPermission(game.user, 'LIMITED'))
    .map((a) => { const here = isHere(a.id); return `<li class="${here ? '' : 'off'}"><img src="${esc(a.img)}" alt=""><span>${esc(a.name)}</span>${here ? '' : `<span class="cs-mo-sr">${esc(t('NotHere'))}</span>`}</li>`; }).join('');
  patch(root, 'words', `<div class="cs-mo-cap">${esc(cap)}</div><h2>${esc(s.title)}</h2>${mode === 'end'
    ? `<p>${esc(t(mine ? 'Stops' : 'GoodNight'))}</p><button type="button" class="cs-mo-quiet" data-do="logout">${esc(t('LogOut'))}</button>${game.user.isGM ? `<button type="button" class="cs-mo-quiet" data-do="begin">${esc(t('KeepPlaying'))}</button>` : ''}`
    : `${s.line ? `<p>${esc(s.line)}</p>` : ''}${seats ? `<ul class="cs-nt-heroes">${seats}</ul>` : ''}${game.user.isGM ? `<button type="button" class="cs-mo-go" data-do="begin">${esc(t('Begin'))}</button>` : ''}`}`);
}

function putAway() {
  closedId = store.read()?.id ?? '';
  draw();
}

function onClick(ev) {
  switch (ev.target.closest('[data-do]')?.dataset.do) {
    case 'away': return putAway();
    case 'begin': return begin();
    case 'logout': return game.logOut();
  }
}

/** Another client's change: the night ended here and now, or it began. */
async function onChanged() {
  const s = store.read();
  if (s?.open && s.id) {
    if (liveId === s.id) return;
    liveId = s.id;
    await keepPicture(s.id);
  } else {
    liveId = '';
    clear();
    forgetPicture();
    return;
  }
  draw();
}

/** Open on the last night's picture, over a map that may already show what the Director has made ready. */
async function openOnPicture() {
  const s = store.read();
  if (!s?.open || s.opens === false || picture) return;
  draw();
  await findPicture(s.id);
  if (store.read()?.id === s.id) draw();
}

/** Call at `init`: the cover goes up before Foundry draws the first map. */
export function coverMapEarly() {
  Hooks.once('canvasInit', () => { openOnPicture().catch((err) => console.warn('Chronicle Sync | The night could not open', err)); });
}

/** Every client, at `ready`. */
export function registerNight() {
  Hooks.on('chronicleNightChanged', onChanged);
  Hooks.on('userConnected', () => { if (root) draw(); });
  onEscape(() => !!root?.isConnected, putAway);
  // With the map switched off in Foundry's settings there was no early call.
  return root ? Promise.resolve() : openOnPicture();
}
