/**
 * Dropping a piece from "Pieces from Chronicle" on a monster's token, GM only.
 *
 * "Only this one" puts one item on that token's own copy; the monster's page
 * and everyone else of its kind stay as they are, and the piece comes off
 * when the fight it was given in ends. "All" is saved by the maker on the
 * monster's page in Chronicle, and creature sync brings it back; nothing from
 * the drag is written here. The rules are in _build-pieces.mjs.
 */
import { APPLY_OPTION, FLAG_SCOPE, syncOptions } from './constants.mjs';
import {
  bookFile, bookPart, hasPiece, pagePart, pieceChoices, pieceFigures, pieceItem, pieceMessage, piecesToTakeOff,
} from './_build-pieces.mjs';
import { knownAbilityTerms } from './_creature-abilities.mjs';
import { escapeHtml } from './_escape-html.mjs';
import { inPracticeFight } from './_fight-practice.mjs';
import { isAnsweringGM } from './_stash-relay.mjs';
import { CREATURE_FLAG } from './creature-sync.mjs';
import { getSetting } from './settings.mjs';
import { moveTo, overMap, pointerPicture } from './token-hold.mjs';

const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.Build.${key}`, data) : game.i18n.localize(`CHRONICLE.Build.${key}`));

/** @type {() => object|null} */
let getApi = () => null;
/** @type {() => object|null} */
let getCreatures = () => null;
/** The book's lists, read once. */
const books = new Map();
/** The piece in the air: {piece, ghost, rings}. */
let carried = null;
let menu = null;
let toastTimer = null;

const pageOf = (tokenDoc) => tokenDoc?.actor?.getFlag?.(FLAG_SCOPE, CREATURE_FLAG) ?? '';
const kin = (tokenDoc) => canvas.scene.tokens.filter((d) => pageOf(d) === pageOf(tokenDoc));
/** What the monster is called on its page, not the number or nickname on one token. */
const kindName = (tokenDoc) => game.actors.get(tokenDoc.actorId)?.name ?? tokenDoc.name;

// ---- Carrying

/** Where a token stands on the screen, in page pixels. */
function screenBox(token) {
  const b = token.bounds;
  const a = canvas.clientCoordinatesFromCanvas({ x: b.x, y: b.y });
  const z = canvas.clientCoordinatesFromCanvas({ x: b.x + b.width, y: b.y + b.height });
  return { left: a.x, top: a.y, width: z.x - a.x, height: z.y - a.y };
}

function ringOn(token, cls) {
  const ring = document.createElement('div');
  ring.className = `chronicle-build-ring ${cls}`;
  for (const [k, v] of Object.entries(screenBox(token))) ring.style[k] = `${Math.round(v)}px`;
  document.body.append(ring);
  return ring;
}

/** The topmost ringed token under the pointer. */
function ringAt(x, y) {
  if (!carried || !overMap(x, y)) return null;
  return [...carried.rings].reverse().find(({ box }) => x >= box.left && x <= box.left + box.width && y >= box.top && y <= box.top + box.height) ?? null;
}

export function stopCarrying() {
  if (!carried) return;
  carried.ghost.remove();
  for (const { el } of carried.rings) el.remove();
  carried = null;
}

/**
 * One message about a piece from the list's own frame.
 * @param {object} d
 * @param {HTMLIFrameElement} frame
 * @param {(act: string, data: object) => Promise<object>} ask
 */
export function pieceFromFrame(d, frame, ask) {
  const m = pieceMessage(d);
  if (!m || !game.user.isGM) return;
  const r = frame.getBoundingClientRect();
  const scale = frame.clientWidth ? r.width / frame.clientWidth : 1;
  const x = r.left + m.x * scale;
  const y = r.top + m.y * scale;
  if (m.phase === 'plus') {
    const token = canvas.tokens?.controlled?.find((c) => pageOf(c.document));
    if (token) chooseWho(token, m, ask);
    else toast(t('PickFirst'));
    return;
  }
  if (m.phase === 'lift') {
    stopCarrying();
    closeMenu();
    if (!canvas?.ready) return;
    const on = (canvas.tokens?.placeables ?? []).filter((c) => pageOf(c.document) && c.visible !== false)
      .sort((a, b) => (a.document.elevation - b.document.elevation) || (a.document.sort - b.document.sort));
    carried = {
      piece: m, ghost: pointerPicture(m.picture),
      rings: on.map((token) => ({ token, box: screenBox(token), el: ringOn(token, 'is-open') })),
    };
  }
  // Only a piece seen lifted here can be moved or dropped.
  if (!carried || carried.piece.id !== m.id) return;
  if (m.phase === 'cancel') return stopCarrying();
  moveTo(carried.ghost, x, y);
  const at = ringAt(x, y);
  for (const ring of carried.rings) ring.el.classList.toggle('is-hot', ring === at);
  if (m.phase !== 'drop') return;
  const { piece } = carried;
  const map = overMap(x, y);
  stopCarrying();
  if (at) chooseWho(at.token, piece, ask);
  else if (map) toast(t('DropOnToken'));
}

// ---- Who gets it

function closeMenu() {
  menu?.end();
  menu = null;
}

function chooseWho(token, piece, ask) {
  closeMenu();
  const doc = token.document;
  const name = kindName(doc);
  const n = kin(doc).length;
  const practice = inPracticeFight(doc.actor, game.combats ?? [], FLAG_SCOPE, { setUp: true });
  const choices = pieceChoices({ linked: !!doc.actorLink, practice, kin: n });
  if (!choices.length) return toast(t('LinkedPractice', { name }));
  const row = (what, title, note) => `<button type="button" data-who="${what}">${escapeHtml(title)}<small>${escapeHtml(note)}</small></button>`;
  const el = document.createElement('div');
  el.className = 'chronicle-build-menu';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', t('Who', { piece: piece.name }));
  el.innerHTML = `<p>${escapeHtml(t('Who', { piece: piece.name }))}</p>${choices.map((c) => (c === 'one'
    ? row('one', t('OnlyThis'), t(fightOf(doc) ? 'OnlyThisNote' : 'OnlyThisNoFight', { name }))
    : row('all', n > 1 ? t('All', { n }) : t('AllOne', { name }), t('AllNote', { name })))).join('')}`;
  document.body.append(el);
  const at = screenBox(token);
  el.style.left = `${Math.round(Math.max(8, Math.min(at.left + at.width + 12, window.innerWidth - el.offsetWidth - 8)))}px`;
  el.style.top = `${Math.round(Math.max(8, Math.min(at.top - 20, window.innerHeight - el.offsetHeight - 8)))}px`;
  el.addEventListener('click', (ev) => {
    const who = ev.target.closest('[data-who]')?.dataset.who;
    if (!who) return;
    closeMenu();
    (who === 'one' ? giveOne : giveAll)(token, piece, ask).catch((err) => {
      console.warn('Chronicle Sync | Could not give the piece', err);
      toast(t('NotGiven'));
    });
  });
  const away = (ev) => { if (!el.contains(ev.target)) closeMenu(); };
  const key = (ev) => {
    if (ev.key !== 'Escape') return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    closeMenu();
  };
  window.addEventListener('pointerdown', away, true);
  window.addEventListener('keydown', key, true);
  menu = {
    end() {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', key, true);
      el.remove();
    },
  };
  el.querySelector('button').focus({ preventScroll: true });
}

/** The fight this token stands in, or ''. */
function fightOf(tokenDoc) {
  return (game.combats?.contents ?? [...(game.combats ?? [])]).find((c) => c.combatants.some((x) => x.tokenId === tokenDoc.id))?.id ?? '';
}

async function readBook(source) {
  const file = bookFile(source);
  if (!books.has(file)) {
    const reading = getApi().get(`/systems/${getSetting('detectedSystem')}/data/${file}`);
    books.set(file, reading);
    reading.catch(() => books.delete(file));
  }
  return bookPart(await books.get(file), source);
}

/** The piece's own words as Chronicle has them now, or the reason there are none. */
async function readPart(source) {
  if (!getApi()) return { error: 'NotGiven' };
  if (!source.page) {
    const part = await readBook(source);
    return part ? { part } : { error: 'Gone' };
  }
  const page = await getApi().get(`/entities/${encodeURIComponent(source.page)}`);
  return pagePart(page, source, getCreatures()?.hiddenFieldsOf(page) ?? new Set());
}

async function giveOne(token, piece, ask) {
  const doc = token.document;
  const entityId = pageOf(doc);
  if (doc.actorLink || !entityId) return;
  const fit = await ask('fit', { piece: piece.id, entityId });
  if (!fit.ok) return toast(fit.text || t('NotGiven'));
  const figures = pieceFigures(fit.figures);
  const { part, error } = await readPart(piece.from);
  if (error) return toast(t(error, { piece: piece.name }));
  const item = figures && pieceItem(part, piece.from, figures, { known: knownAbilityTerms(), flagScope: FLAG_SCOPE, fight: fightOf(doc) });
  if (!item) return toast(t('NotGiven'));
  const actor = doc.actor;
  if (!actor || !canvas.scene?.tokens.has(doc.id)) return toast(t('TokenGone'));
  if (hasPiece(actor.items, item.name)) return toast(t('HasIt', { name: doc.name, piece: item.name }));
  const [made] = await actor.createEmbeddedDocuments('Item', [item], syncOptions({ [APPLY_OPTION]: true }));
  if (!made) return toast(t('NotGiven'));
  glow([token]);
  toast(t('OneHas', { name: doc.name, piece: item.name }), async () => {
    if (doc.actor?.items.has(made.id)) await doc.actor.deleteEmbeddedDocuments('Item', [made.id], syncOptions({ [APPLY_OPTION]: true }));
    toast(t('PutBack'));
  });
}

async function giveAll(token, piece, ask) {
  const doc = token.document;
  const all = kin(doc).map((d) => d.object).filter(Boolean);
  const name = kindName(doc);
  const gave = await ask('give', { piece: piece.id, entityId: pageOf(doc) });
  if (!gave.ok) return toast(gave.text || t('NotGiven'));
  glow(all);
  const said = all.length > 1 ? t('AllHave', { n: all.length, piece: piece.name }) : t('OneHas', { name, piece: piece.name });
  toast([said, gave.written === true ? t('Written') : '', gave.text].filter(Boolean).join(' '), async () => {
    const back = await ask('undo', { of: gave.key });
    toast(back.ok ? t('PutBack') : back.text || t('NotGiven'));
  });
}

// ---- Telling

function glow(tokens) {
  for (const token of tokens) {
    const ring = ringOn(token, 'is-got');
    setTimeout(() => ring.remove(), 700);
  }
}

/** A line at the top of the map, with Undo when it can be taken back. */
function toast(text, undo = null) {
  clearTimeout(toastTimer);
  document.querySelector('.chronicle-build-toast')?.remove();
  const el = document.createElement('div');
  el.className = 'chronicle-build-toast';
  el.setAttribute('role', 'status');
  const words = document.createElement('span');
  words.textContent = text;
  el.append(words);
  if (undo) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = t('Undo');
    button.addEventListener('click', () => {
      el.remove();
      undo().catch((err) => {
        console.warn('Chronicle Sync | Could not take the piece back', err);
        toast(t('NotGiven'));
      });
    });
    el.append(button);
  }
  document.body.append(el);
  toastTimer = setTimeout(() => el.remove(), undo ? 8000 : 4500);
}

// ---- The fight ends

/** Take given pieces off every token whose fight is over. The answering GM's client only. */
async function takeOff(over) {
  if (!isAnsweringGM(game.user, game.users?.activeGM)) return;
  for (const scene of game.scenes ?? []) {
    for (const doc of scene.tokens) {
      // Read from what is stored, so a token nothing was given to isn't built.
      const ids = doc.actorLink ? [] : piecesToTakeOff(doc.delta?._source?.items, over, FLAG_SCOPE);
      if (!ids.length) continue;
      try {
        const have = ids.filter((id) => doc.actor?.items.has(id));
        if (have.length) await doc.actor.deleteEmbeddedDocuments('Item', have, syncOptions({ [APPLY_OPTION]: true }));
      } catch (err) {
        console.warn('Chronicle Sync | Could not take a given piece off', err);
      }
    }
  }
}

/** @param {{api: () => object|null, creatures: () => object|null}} sources */
export function registerPieceDrop({ api, creatures }) {
  getApi = api;
  getCreatures = creatures;
  Hooks.on('deleteCombat', (combat) => { takeOff((id) => id === combat.id).catch(() => {}); });
  Hooks.on('canvasTearDown', () => { stopCarrying(); closeMenu(); });
  // A fight that ended while no GM was here.
  takeOff((id) => !game.combats?.has(id)).catch(() => {});
}
