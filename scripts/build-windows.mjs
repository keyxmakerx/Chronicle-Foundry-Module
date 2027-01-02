/**
 * Chronicle's own builders in Foundry windows: the monster maker (GM), the
 * hero builder (a player), and "Pieces from Chronicle", the maker's list
 * alone, whose lines are dragged onto monsters' tokens (piece-drop.mjs).
 *
 * Each is a frame of Chronicle's page, signed in by the person's own grant
 * (FrameHost in player-notebook.mjs). A grant made before building was
 * offered can't build; the frame then asks to allow it. Chronicle saves and
 * checks everything; what was made comes in through creature and hero sync.
 */
import { FLAG_SCOPE } from './constants.mjs';
import { buildUrl, openAlone } from './_build-buttons.mjs';
import { bringsAll } from './_creature-bring-in.mjs';
import { confirmDialog } from './_dialogs.mjs';
import { escapeHtml, noticeText } from './_escape-html.mjs';
import { CREATURE_FLAG } from './creature-sync.mjs';
import { closeMySeat, tellMySeat } from './hero-party.mjs';
import { pieceFromFrame, stopCarrying } from './piece-drop.mjs';
import { FrameHost } from './player-notebook.mjs';
import { getSetting } from './settings.mjs';
import { holdToken, letGo } from './token-hold.mjs';

const { ApplicationV2 } = foundry.applications.api;
const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.Build.${key}`, data) : game.i18n.localize(`CHRONICLE.Build.${key}`));
/** How long a builder may take over one thing asked of it. */
const ANSWER_MS = 30000;
/** How long another GM's Foundry may take to bring a new monster in. */
const ARRIVE_MS = 20000;

/** @type {() => object|null} */
let creatures = () => null;
/** @type {{monster: BuildWindow|null, hero: BuildWindow|null}} */
const open = { monster: null, hero: null };
let pieces = null;

/** @param {{creatures: () => object|null}} sources */
export function setBuildSources(sources) {
  creatures = sources.creatures;
}

/** A frame that can be asked to do something, and answers once. */
class Asker {
  constructor(host) {
    this.host = host;
    this.waiting = new Map();
  }

  /** @returns {Promise<object>} the builder's answer, always with `ok` */
  ask(act, data = {}) {
    const key = foundry.utils.randomID();
    return new Promise((resolve) => {
      const done = (answer) => {
        clearTimeout(timer);
        this.waiting.delete(key);
        resolve({ ...answer, key });
      };
      const timer = setTimeout(() => done({ ok: false, text: t('NoAnswer') }), ANSWER_MS);
      this.waiting.set(key, done);
      if (!this.host.send({ type: 'chronicle:build-ask', ...data, key, act })) done({ ok: false, text: t('NotReady') });
    });
  }

  heard(d) {
    const done = typeof d.key === 'string' ? this.waiting.get(d.key) : null;
    if (!done) return;
    done({ ...d, ok: d.ok === true, text: typeof d.text === 'string' ? d.text.slice(0, 400) : '' });
  }

  end() {
    for (const done of [...this.waiting.values()]) done({ ok: false, text: t('NoAnswer') });
  }
}

/** The builder's page on Chronicle itself, for when it can't be shown here. */
function insteadButton(kind) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = t('OpenSite');
  button.addEventListener('click', () => {
    const url = buildUrl({
      apiUrl: getSetting('apiUrl'), campaignId: getSetting('campaignId'), kind, creatureTypeId: creatures()?.pageTypeId ?? null,
    });
    if (!url || openAlone(url, (...args) => window.open(...args))) return;
    const link = document.createElement('p');
    link.innerHTML = `${escapeHtml(t('Blocked'))} <a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t('BlockedLink'))}</a>`;
    button.replaceWith(link);
  });
  return button;
}

/** Fits a window the size of the signed picture between the scene controls and the sidebar. */
function roomFor(width, height, top = 14) {
  const right = document.getElementById('ui-right') ?? document.getElementById('sidebar');
  const edge = right?.getBoundingClientRect?.().left || window.innerWidth;
  const w = Math.max(360, Math.min(width, edge - 76));
  return {
    width: w,
    height: Math.max(360, Math.min(height, window.innerHeight - top - 30)),
    left: Math.max(50, Math.round((edge - w) / 2 + 22)),
    top,
  };
}

class FrameWindow extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    classes: ['chronicle-notebook', 'chronicle-build-window', 'cs-borderless'],
    window: { resizable: true, minimizable: true },
  };

  /** @override */
  async _renderHTML() {
    return null;
  }

  /** @override Make the frame once; a re-render must not reload what is being made. */
  _replaceHTML(_result, content) {
    if (this.host) return;
    const box = document.createElement('div');
    box.className = 'chronicle-notes-host';
    content.replaceChildren(box);
    this.host = this.makeHost(box);
    this.asker = new Asker(this.host);
    this.host.start();
  }

  /** @override */
  _onClose(options) {
    this.asker?.end();
    this.host?.destroy();
    this.host = null;
    super._onClose?.(options);
  }
}

class BuildWindow extends FrameWindow {
  constructor(kind) {
    const size = kind === 'hero' ? roomFor(1040, 720, 100) : roomFor(1010, 700);
    super({
      id: `chronicle-build-${kind}`,
      window: { title: t(kind === 'hero' ? 'Hero' : 'Monster'), icon: kind === 'hero' ? 'fa-solid fa-user-plus' : 'fa-solid fa-dragon' },
      position: size,
    });
    this.kind = kind;
    this.dirty = false;
  }

  get title() {
    return this.made ? t('MonsterNamed', { name: this.made.name }) : super.title;
  }

  /** @override The monster's window carries "Put on the map" in its title bar. */
  async _renderFrame(options) {
    const frame = await super._renderFrame(options);
    const close = frame.querySelector('[data-action="close"]');
    if (this.kind !== 'monster' || !close) return frame;
    const word = document.createElement('button');
    word.type = 'button';
    word.className = 'chronicle-build-word';
    word.innerHTML = `<i class="fa-solid fa-location-dot" aria-hidden="true"></i> ${escapeHtml(t('PutOnMap'))}`;
    word.addEventListener('click', (ev) => this.putOnMap({ x: ev.clientX, y: ev.clientY }, word));
    (frame.querySelector('[data-action="toggleControls"]') ?? close).before(word);
    return frame;
  }

  makeHost(box) {
    return new FrameHost(this.kind, box, {
      title: t(this.kind === 'hero' ? 'Hero' : 'Monster'),
      onMessage: (d) => this.heard(d),
      instead: () => insteadButton(this.kind),
    });
  }

  heard(d) {
    if (d.type === 'chronicle:build-answer') this.asker.heard(d);
    else if (d.type === 'chronicle:build-dirty') this.dirty = d.dirty === true;
    else if (d.type === 'chronicle:build-close') this.close({ done: true });
    else if (d.type === 'chronicle:hero-draft' && this.kind === 'hero') tellMySeat(d);
    else if (d.type === 'chronicle:built' && d.kind === this.kind && typeof d.entityId === 'string') this.built(d.entityId, String(d.name ?? '').slice(0, 200));
  }

  built(entityId, name) {
    this.dirty = false;
    if (this.kind === 'hero') {
      closeMySeat({ made: true });
      ui.notifications.info(t(game.users?.activeGM ? 'HeroMade' : 'HeroMadeNoGM', { name: noticeText(name) }));
      this.close({ done: true });
      return;
    }
    const first = this.made?.entityId !== entityId;
    this.made = { entityId, name };
    this._updateFrame?.({ window: { title: this.title } });
    if (first && !this.placing && !bringsAll(getSetting('creatureBringIn'))) ui.notifications.info(t('SavedUsed'));
  }

  /** Save, bring the monster in, and hang its token on the pointer. */
  async putOnMap(at, button) {
    if (!canvas?.ready || !canvas.scene) return ui.notifications.warn(t('NoScene'));
    button.disabled = true;
    this.placing = true;
    try {
      const saved = await this.asker.ask('save');
      if (!saved.ok || typeof saved.entityId !== 'string') return ui.notifications.warn(noticeText(saved.text || t('NotSaved')));
      const actor = await arrived(saved.entityId);
      if (!actor) return ui.notifications.warn(t(creatures()?.pageTypeId ? 'NotArrived' : 'SyncOff'));
      await this.minimize();
      holdToken(actor, at, () => { if (this.rendered) this.maximize(); });
    } finally {
      this.placing = false;
      button.disabled = false;
    }
  }

  /** @override Unsaved work is only thrown away on purpose. A hero being made is kept by the builder itself. */
  async close(options = {}) {
    if (this.dirty && !options.done && this.rendered
      && !(await confirmDialog({ title: t('LeaveTitle'), content: `<p>${escapeHtml(t('LeaveAsk'))}</p>`, defaultYes: false }))) return this;
    this.dirty = false;
    return super.close(options);
  }

  /** @override */
  _onClose(options) {
    open[this.kind] = null;
    if (this.kind === 'hero') closeMySeat();
    else letGo();
    super._onClose(options);
  }
}

/** The actor creature sync makes for a page, asked for or waited for. */
async function arrived(entityId) {
  const find = () => game.actors.find((a) => a.getFlag(FLAG_SCOPE, CREATURE_FLAG) === entityId) ?? null;
  const sync = creatures();
  if (sync?.canMakeActors) return await sync.ensureActor(entityId);
  if (!sync?.pageTypeId) return null;
  // Another GM's Foundry brings monsters in; the page reaches it by itself.
  const until = Date.now() + ARRIVE_MS;
  while (!find() && Date.now() < until) await new Promise((r) => setTimeout(r, 400));
  return find();
}

/** Open a builder, or bring the open one forward. @param {'monster'|'hero'} kind */
export async function openBuilder(kind) {
  const now = open[kind];
  if (now?.rendered) {
    if (now.minimized) await now.maximize();
    now.bringToFront?.();
    return;
  }
  open[kind] = new BuildWindow(kind);
  await open[kind].render({ force: true });
}

// ---- Pieces from Chronicle

class PiecesWindow extends FrameWindow {
  constructor(entityId, position) {
    super({
      id: 'chronicle-build-pieces',
      window: { title: t('PiecesTitle'), icon: 'fa-solid fa-puzzle-piece' },
      position,
    });
    this.entityId = entityId;
  }

  makeHost(box) {
    const host = new FrameHost('monster', box, {
      view: 'pieces',
      title: t('PiecesTitle'),
      instead: () => insteadButton('monster'),
      onMessage: (d) => {
        if (d.type === 'chronicle:build-answer') this.asker.heard(d);
        else if (d.type === 'chronicle:piece' && this.host?.frame) pieceFromFrame(d, this.host.frame, (act, data) => this.ask(act, data));
      },
    });
    host.entityId = this.entityId;
    return host;
  }

  ask(act, data) {
    return this.asker ? this.asker.ask(act, data) : Promise.resolve({ ok: false, text: t('PiecesClosed') });
  }

  /** The list marks what fits this monster. */
  async pointAt(entityId) {
    if (!entityId || entityId === this.entityId || !this.host) return;
    this.entityId = entityId;
    this.host.entityId = entityId;
    if (this.host.ready) await this.ask('for', { entityId });
  }

  /** @override */
  _onClose(options) {
    pieces = null;
    stopCarrying();
    for (const word of document.querySelectorAll('.chronicle-pieces-word')) word.setAttribute('aria-pressed', 'false');
    super._onClose(options);
  }
}

/** The list stands beside the sheet it was opened from, on whichever side has room. */
function besideSheet(app) {
  const width = 372;
  const box = app?.element?.getBoundingClientRect?.();
  const height = Math.max(360, Math.min(700, window.innerHeight - 42));
  if (!box?.width) return { width, height, left: 62, top: 14 };
  const top = Math.max(0, Math.min(box.top, window.innerHeight - height));
  const tall = Math.max(height, Math.min(box.height, window.innerHeight - top));
  const right = box.right + 2;
  const left = right + width <= window.innerWidth ? right : Math.max(0, box.left - width - 2);
  return { width, height: tall, left, top };
}

async function togglePieces(app, entityId) {
  if (pieces?.rendered) {
    if (pieces.entityId === entityId) { await pieces.close(); return; }
    await pieces.pointAt(entityId);
    pieces.bringToFront?.();
  } else {
    pieces = new PiecesWindow(entityId, besideSheet(app));
    await pieces.render({ force: true });
  }
  for (const word of document.querySelectorAll('.chronicle-pieces-word')) word.setAttribute('aria-pressed', String(word.dataset.entity === entityId));
}

/** "Pieces" in the title bar of a Chronicle monster's sheet, for the GM. */
function onSheet(app, html) {
  if (!game.user.isGM || game.system?.id !== 'draw-steel') return;
  const actor = app?.actor ?? app?.document;
  const entityId = actor?.getFlag?.(FLAG_SCOPE, CREATURE_FLAG);
  const root = html instanceof HTMLElement ? html : html?.[0];
  const header = app?.window?.header ?? root?.querySelector?.('.window-header') ?? root?.closest?.('.app')?.querySelector('.window-header');
  header?.querySelector('.chronicle-pieces-word')?.remove();
  if (!entityId || !header || !creatures()?.pageTypeId) return;
  const word = document.createElement('button');
  word.type = 'button';
  word.className = 'chronicle-build-word chronicle-pieces-word';
  word.dataset.entity = entityId;
  word.setAttribute('aria-pressed', String(!!pieces?.rendered && pieces.entityId === entityId));
  word.innerHTML = `<i class="fa-solid fa-puzzle-piece" aria-hidden="true"></i> ${escapeHtml(t('Pieces'))}`;
  word.addEventListener('click', (ev) => {
    ev.preventDefault();
    togglePieces(app, entityId).catch((err) => console.warn('Chronicle Sync | Could not open the pieces', err));
  });
  const before = header.querySelector('[data-action="toggleControls"], [data-action="close"], .close');
  if (before) before.before(word);
  else header.append(word);
}

export function registerPieces() {
  Hooks.on('renderActorSheet', onSheet);
  Hooks.on('renderActorSheetV2', onSheet);
  Hooks.on('controlToken', (token, on) => {
    if (on && pieces?.rendered) pieces.pointAt(token?.actor?.getFlag?.(FLAG_SCOPE, CREATURE_FLAG) ?? '');
  });
}
