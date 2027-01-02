/**
 * Chronicle Sync - Player notebook, jot notes and calendar window
 *
 * Every user (players and GM) gets the notebook (the Satchel's first tab)
 * and the Calendar button in the Chronicle scene controls, and a small "Jot
 * notes" tab in the bottom-right corner; the player can drag the tab and the jot panel anywhere. Each
 * shows a frame of Chronicle's own pages as that player sees them (the
 * Journal, the jots, the campaign calendar), with nothing copied
 * into Foundry documents.
 *
 * The first use opens Chronicle's Allow window; the token it hands back is
 * the player's own (see _notes-grant.mjs for the checks) and is kept in
 * client scope only. Nothing here uses the GM's sync key.
 */

import { FLAG_SCOPE, MODULE_ID } from './constants.mjs';
import { stateBlock } from './_state-block.mjs';
import { getSetting, getUserMappings, setSetting } from './settings.mjs';
import {
  allowUrl,
  BUILD_MODES,
  checkGrantMessage,
  chronicleOrigin,
  embedUrl,
  frameMessage,
  jotTarget,
  PageTracker,
  usableGrant,
  withGrant,
} from './_notes-grant.mjs';
import {
  clampBox,
  panelBesideTab,
  parsePlacement,
  pastThreshold,
  withLocked,
  withPlacement,
} from './_jot-placement.mjs';
import { armRail, railHtml } from './widget-rail.mjs';
import { openSatchel } from './satchel.mjs';
import { calendarWindowSize, windowPlace } from './_calendar-window.mjs';
import { foundryIsDark } from './_screen-tab.mjs';

const { ApplicationV2 } = foundry.applications.api;

const t = (key) => game.i18n.localize(`CHRONICLE.Notebook.${key}`);

const pages = new PageTracker();

/** @type {CalendarWindow|null} */
let calendarWindow = null;

/** @type {FrameHost|null} the jot panel's frame, made on first open */
let jotHost = null;

/** The world's Chronicle details, or null when the GM hasn't set them. */
export function chronicle() {
  const apiUrl = getSetting('apiUrl');
  const campaignId = getSetting('campaignId');
  const apiOrigin = chronicleOrigin(apiUrl);
  if (!apiOrigin || !campaignId) return null;
  return {
    apiUrl,
    campaignId,
    apiOrigin,
    foundryUserId: game.user.id,
    mappings: getUserMappings(),
  };
}

/** Whether the notebook can be offered in this world at all. */
export function notebookAvailable() {
  return !!chronicle();
}

export function storedGrant(ctx) {
  return usableGrant(getSetting('notesGrants'), ctx);
}

async function storeGrant(ctx, grant) {
  const next = withGrant(getSetting('notesGrants'), ctx.foundryUserId, ctx.apiOrigin, grant);
  await game.settings.set(MODULE_ID, 'notesGrants', next);
}

/**
 * Get this player's grant, asking Chronicle for one when there is none.
 * Must start from a click: it may open the Allow window, which browsers
 * only allow in response to one.
 * @param {object} ctx - chronicle()
 * @param {{build?: boolean}} [opts] - ask again so that building is allowed too
 * @returns {Promise<{token: string}|null>}
 */
export function connect(ctx, { build = false } = {}) {
  const have = storedGrant(ctx);
  if (have && !build) return Promise.resolve(have);

  const popup = window.open(
    allowUrl(ctx.apiUrl, ctx.campaignId, window.location.origin, { build }),
    'chronicle-notes-allow',
    'width=480,height=640',
  );
  if (!popup) {
    ui.notifications.warn(t('PopupBlocked'));
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      window.removeEventListener('message', onMessage);
      clearInterval(watch);
      resolve(value);
    };
    const onMessage = (event) => {
      if (event.source !== popup) return;
      const r = checkGrantMessage(event, ctx);
      if (r.kind === 'ignore') return;
      if (r.kind === 'declined') return finish(null);
      if (r.kind === 'refused') {
        ui.notifications.warn(t(`Refused.${r.reason}`), { permanent: true });
        return finish(null);
      }
      storeGrant(ctx, r.grant).then(() => finish(r.grant), () => finish(r.grant));
    };
    // Closing the window without answering is a "not now".
    const watch = setInterval(() => { if (popup.closed) finish(null); }, 500);
    window.addEventListener('message', onMessage);
  });
}

/** How long a loaded screen frame may take to say it is ready. */
export const SCREEN_READY_MS = 6000;

/**
 * One frame of Chronicle's notes pages. It hands the frame the token when
 * the frame says it is ready, and offers a Reconnect button when Chronicle
 * stops accepting the token.
 */
export class FrameHost {
  /**
   * @param {'journal'|'jots'|'calendar'|'screen'|'monster'|'hero'} mode
   * @param {HTMLElement} container
   * @param {{view?: string, title?: string, onMessage?: (data: object) => void, instead?: () => HTMLElement}} [opts] - a
   *   builder's view and title, who hears the builder's own messages, and another way
   *   to offer when Chronicle can't show it here
   */
  constructor(mode, container, { view = '', title = '', onMessage = null, instead = null } = {}) {
    this.mode = mode;
    this.builds = BUILD_MODES.includes(mode);
    this.follows = this.builds || mode === 'screen';
    this.view = view;
    this.title = title;
    this.onMessage = onMessage;
    this.instead = instead;
    /** The token this frame was last given. */
    this.given = '';
    this.container = container;
    this.ctx = chronicle();
    this.frame = null;
    this.entityId = '';
    this.noteId = '';
    this.jotTarget = null;
    this.jotKey = '';
    this.card = null;
    /** A card this frame always stands on, asked for again if the page loads again (screen only). */
    this.home = '';
    this._onMessage = this._onMessage.bind(this);
    window.addEventListener('message', this._onMessage);
    if (this.follows) {
      // The screen and the builders follow the theme of the Foundry box it sits in, and
      // changes when the interface theme does.
      this._theme = new MutationObserver(() => this._postTheme());
      this._theme.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }
  }

  /** Show the frame if this player is connected, otherwise the Connect button. */
  start() {
    this.ctx = chronicle();
    if (!this.ctx) return this._showMessage(t('NotSetUp'), false);
    if (!storedGrant(this.ctx)) return this._showMessage(this._notConnected(), true);
    this._showFrame();
  }

  _notConnected() {
    if (this.builds) return t('BuildNotConnected');
    return t(this.mode === 'screen' ? 'ScreenNotConnected' : 'NotConnected');
  }

  destroy() {
    clearTimeout(this._readyTimer);
    this._theme?.disconnect();
    window.removeEventListener('message', this._onMessage);
    this.container.replaceChildren();
    this.frame = null;
  }

  /** Where a new jot goes changed (jots only); see jotTarget. */
  setJotTarget(target) {
    const key = `${target.entityId}|${target.source}`;
    if (key === this.jotKey) return;
    this.jotKey = key;
    this.jotTarget = target;
    this._post({ type: 'chronicle:jot-target', ...target });
  }

  /** The Chronicle page in view changed (jots only). */
  setPage(entityId) {
    if (entityId === this.entityId) return;
    this.entityId = entityId;
    this._post({ type: 'chronicle:jots-page', entityId });
  }

  /**
   * Open one card on the screen (screen only), such as the Fight or Rules
   * card; focus 'search' puts the cursor in the card's search. Kept until
   * the frame is ready, then sent after the token.
   */
  openSection(section, focus = '') {
    this.card = { section, focus };
    if (this.ready) this._postCard();
  }

  _postCard() {
    // Without a frame (the Connect message is up) the card waits for the next one.
    if (!this.card && this.home) this.card = { section: this.home, focus: '' };
    if (!this.card || !this.frame) return;
    this._post({ type: 'chronicle:screen-open', section: this.card.section, focus: this.card.focus || undefined, alone: !!this.home });
    this.card = null;
  }

  _postTheme() {
    if (!this.follows || !this.ready) return;
    this._post({ type: 'chronicle:theme', dark: foundryIsDark(this.container) });
  }

  /** Show one note (notebook only). */
  openNote(noteId) {
    this.noteId = noteId;
    this._post({ type: 'chronicle:open-note', noteId });
  }

  _showFrame() {
    const frame = document.createElement('iframe');
    frame.className = 'chronicle-notes-frame';
    this.ready = false;
    clearTimeout(this._readyTimer);
    if (this.follows) {
      // A Chronicle older than the page answers its address with a 404,
      // which a frame can't read; a page that loads and never says it is ready
      // is that, so say Chronicle needs updating rather than leave it blank.
      frame.addEventListener('load', () => {
        clearTimeout(this._readyTimer);
        this._readyTimer = setTimeout(() => {
          if (!this.ready && this.frame === frame) this._showMessage(t(this.builds ? 'BuildNeedsUpdate' : 'ScreenNeedsUpdate'), false);
        }, SCREEN_READY_MS);
      });
    }
    frame.src = embedUrl(this.ctx.apiUrl, this.ctx.campaignId, this.mode);
    frame.title = this.title || t({ jots: 'JotsTitle', calendar: 'CalendarTitle', screen: 'ScreenTitle' }[this.mode] || 'Title');
    this.container.replaceChildren(frame);
    this.frame = frame;
  }

  /**
   * Say why there is no page, with the way to put it right. A builder's page
   * stays behind the message, so what was being made is still there after.
   * @param {string} text
   * @param {false|true|'build'} offerConnect - 'build' asks to allow building too
   */
  _showMessage(text, offerConnect) {
    const kept = this.builds && this.ready && offerConnect ? this.frame : null;
    if (kept) kept.style.display = 'none';
    else this.frame = null;
    const box = document.createElement('div');
    box.className = 'chronicle-notes-message';
    const block = stateBlock(offerConnect ? 'plug' : 'book', text);
    box.append(block);
    if (offerConnect) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = t(offerConnect === 'build' ? 'AllowBuilding' : 'Connect');
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const grant = await connect(this.ctx, { build: this.builds });
        btn.disabled = false;
        if (!grant) return;
        if (!kept) return this._showFrame();
        box.remove();
        kept.style.display = '';
        this._giveToken(grant);
      });
      block.append(btn);
    } else if (this.instead) {
      block.append(this.instead());
    }
    this.container.querySelector('.chronicle-notes-message')?.remove();
    if (kept) this.container.append(box);
    else this.container.replaceChildren(box);
  }

  _post(msg) {
    const win = this.frame?.contentWindow;
    if (!win || !this.ctx) return;
    win.postMessage(msg, this.ctx.apiOrigin);
  }

  _onMessage(event) {
    if (!this.ctx) return;
    const d = frameMessage(event, this.frame?.contentWindow, this.ctx.apiOrigin);
    if (!d) return;
    // The GM may have changed the member matching since the window opened.
    this.ctx = chronicle() || this.ctx;
    if (d.type === 'chronicle:embed-ready') {
      this.ready = true;
      clearTimeout(this._readyTimer);
      const grant = storedGrant(this.ctx);
      if (!grant) return this._showMessage(this._notConnected(), true);
      this._giveToken(grant);
      if (this.noteId) this._post({ type: 'chronicle:open-note', noteId: this.noteId });
      if (this.jotTarget) this._post({ type: 'chronicle:jot-target', ...this.jotTarget });
      this._postTheme();
      this._postCard();
    } else if (d.type === 'chronicle:grant-rejected') {
      // Allowing building hands out a new token and ends the old one, so a
      // window opened before then only needs the new one.
      const now = storedGrant(this.ctx);
      if (now && now.token !== this.given) return this._giveToken(now);
      storeGrant(this.ctx, null).catch(() => {});
      this._showMessage(t('Rejected'), true);
    } else if (d.type === 'chronicle:open-note' && typeof d.noteId === 'string' && d.noteId) {
      openNotebook(d.noteId);
    } else if (d.type === 'chronicle:build-needed' && this.builds) {
      this._showMessage(t('BuildNotAllowed'), 'build');
    } else {
      this.onMessage?.(d);
    }
  }

  _giveToken(grant) {
    this.given = grant.token;
    this._post({ type: 'chronicle:notes-token', token: grant.token, entityId: this.entityId, ...(this.view ? { view: this.view } : {}) });
  }

  /** Send a builder's frame one of its own messages. */
  send(msg) {
    if (!this.builds || !this.ready || !this.frame) return false;
    this._post(msg);
    return true;
  }
}

/**
 * Open the notebook (the Satchel's Notebook tab). The tab offers Connect
 * itself when this player isn't connected yet.
 * @param {string} [noteId] - a note to show
 */
export async function openNotebook(noteId = '') {
  if (!chronicle()) return ui.notifications.warn(t('NotSetUp'));
  await openSatchel('notebook', { noteId });
}

/**
 * The calendar window: Chronicle's own calendar page, as this player sees
 * it, filling a normal Foundry window. Its size and place are each
 * player's own.
 */
class CalendarWindow extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: 'chronicle-calendar-window',
    classes: ['chronicle-notebook', 'chronicle-calendar-window', 'cs-borderless'],
    window: { title: 'CHRONICLE.Notebook.CalendarTitle', icon: 'fa-solid fa-calendar-days', resizable: true },
    position: { width: 760, height: 640 },
  };

  constructor(options = {}) {
    super({ ...options, position: { ...calendarWindowSize(window.innerWidth, window.innerHeight), ...savedWindowPlace() } });
  }

  /** @override */
  async _renderHTML() {
    return null;
  }

  /** @override Make the frame once; a re-render must not reload it. */
  _replaceHTML(_result, content) {
    if (this.host) return;
    const box = document.createElement('div');
    box.className = 'chronicle-notes-host';
    content.replaceChildren(box);
    this.host = new FrameHost('calendar', box);
    this.host.start();
  }

  /** @override */
  _onClose(options) {
    const { left, top, width, height } = this.position ?? {};
    setSetting('calendarWindowPlace', { left, top, width, height }).catch(() => {});
    this.host?.destroy();
    this.host = null;
    super._onClose?.(options);
  }
}

/** The player's last window size and place, kept only when it is sane. */
function savedWindowPlace() {
  return windowPlace(getSetting('calendarWindowPlace'));
}

/**
 * Open the calendar window, connecting first if needed. Called from a
 * click. Resolves true when the window is showing.
 * @returns {Promise<boolean>}
 */
export async function openCalendarWindow() {
  const ctx = chronicle();
  if (!ctx) {
    ui.notifications.warn(t('NotSetUp'));
    return false;
  }
  if (!storedGrant(ctx) && !(await connect(ctx))) return false;

  if (calendarWindow?.rendered) {
    calendarWindow.bringToFront?.();
  } else {
    calendarWindow = new CalendarWindow();
    await calendarWindow.render({ force: true });
  }
  return true;
}

/** Where the player dragged the tab and panel, if anywhere. */
function placement() {
  return parsePlacement(getSetting('jotPlacement'));
}

function savePlacement(part, pos) {
  const next = withPlacement(getSetting('jotPlacement'), part, pos);
  Promise.resolve(game.settings.set(MODULE_ID, 'jotPlacement', next)).catch(() => {});
}

function viewport() {
  return { width: window.innerWidth, height: window.innerHeight };
}

/** Pin a box at a spot, kept fully on screen. */
function moveTo(el, pos) {
  const rect = el.getBoundingClientRect();
  const at = clampBox(pos, { width: rect.width, height: rect.height }, viewport());
  el.style.left = `${at.left}px`;
  el.style.top = `${at.top}px`;
  el.style.right = 'auto';
  el.style.bottom = 'auto';
  return at;
}

/**
 * Let a press on `handle` drag `box` around the screen. A press that barely
 * moves stays a click. Pointer capture alone doesn't stop a frame from
 * another site taking the pointer, so frames ignore it while dragging.
 *
 * The box follows the pointer with no easing: its size is read once at the
 * press, each move writes its spot at most once a frame, and the
 * dragging class turns off any transition the box inherits (a button's
 * eased left and top made it trail the pointer).
 * @returns {() => boolean} whether the last press was a drag (to skip its click)
 */
function dragToMove(handle, box, onMoved, canDrag = () => true) {
  let start = null;
  let dragged = false;
  let frame = 0;
  let next = null;
  const paint = () => {
    frame = 0;
    if (!start || !next) return;
    const at = clampBox(next, start.size, viewport());
    box.style.left = `${at.left}px`;
    box.style.top = `${at.top}px`;
    box.style.right = 'auto';
    box.style.bottom = 'auto';
  };
  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || event.target.closest('.chronicle-jot-close, .cs-rail') || !canDrag()) return;
    const rect = box.getBoundingClientRect();
    start = {
      x: event.clientX, y: event.clientY, left: rect.left, top: rect.top, id: event.pointerId,
      size: { width: rect.width, height: rect.height },
    };
    dragged = false;
    handle.setPointerCapture?.(event.pointerId);
  });
  handle.addEventListener('pointermove', (event) => {
    if (!start || event.pointerId !== start.id) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!dragged && !pastThreshold(dx, dy)) return;
    if (!dragged) {
      dragged = true;
      document.body.classList.add('chronicle-jot-dragging');
    }
    next = { left: start.left + dx, top: start.top + dy };
    if (!frame) frame = requestAnimationFrame(paint);
  });
  const end = (event) => {
    if (!start || event.pointerId !== start.id) return;
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    paint();
    start = null;
    next = null;
    handle.releasePointerCapture?.(event.pointerId);
    document.body.classList.remove('chronicle-jot-dragging');
    if (dragged) {
      const rect = box.getBoundingClientRect();
      onMoved({ left: rect.left, top: rect.top });
    }
  };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
  return () => {
    const was = dragged;
    dragged = false;
    return was;
  };
}

/**
 * Put the tab where the player left it, or just left of the right-hand
 * sidebar until they move it; keep a moved panel on screen.
 */
function placeJotTab() {
  const dock = document.getElementById('chronicle-jot-dock');
  if (!dock) return;
  const saved = placement();
  if (saved.tab) {
    moveTo(dock, saved.tab);
  } else {
    const right = document.getElementById('ui-right') || document.getElementById('sidebar');
    const rect = right?.getBoundingClientRect?.();
    const gap = rect && rect.width ? Math.max(8, window.innerWidth - rect.left + 8) : 8;
    document.documentElement.style.setProperty('--chronicle-jot-right', `${gap}px`);
  }
  const panel = document.getElementById('chronicle-jot-panel');
  if (panel && !panel.hidden && saved.panel) moveTo(panel, saved.panel);
}

/** Show the panel where it was left, or beside the tab when never moved. */
function placeJotPanel(panel, tab) {
  const saved = placement().panel;
  if (saved) {
    moveTo(panel, saved);
    return;
  }
  const rect = panel.getBoundingClientRect();
  const at = panelBesideTab(tab.getBoundingClientRect(), { width: rect.width, height: rect.height }, viewport());
  moveTo(panel, at);
}

function closeJots() {
  const panel = document.getElementById('chronicle-jot-panel');
  const tab = document.getElementById('chronicle-jot-tab');
  if (!panel || !tab) return;
  panel.hidden = true;
  tab.setAttribute('aria-expanded', 'false');
}

/** Open or close the jot panel. Called from a click on the tab. */
async function toggleJots() {
  const panel = document.getElementById('chronicle-jot-panel');
  const tab = document.getElementById('chronicle-jot-tab');
  if (!panel || !tab) return;
  if (!panel.hidden) {
    closeJots();
    return;
  }
  const ctx = chronicle();
  if (!ctx) return ui.notifications.warn(t('NotSetUp'));
  if (!storedGrant(ctx) && !(await connect(ctx))) return;
  panel.hidden = false;
  placeJotPanel(panel, tab);
  tab.setAttribute('aria-expanded', 'true');
  if (!jotHost) {
    jotHost = new FrameHost('jots', panel.querySelector('.chronicle-notes-host'));
    jotHost.entityId = pages.current();
    refreshJotTarget();
    jotHost.start();
  } else if (!jotHost.frame) {
    jotHost.start();
  }
}

/** The jot tab's rail: lock and ×, no shrink (the tab is already an icon). */
function drawJotRail(dock) {
  const locked = placement().locked;
  dock.classList.toggle('is-locked', locked);
  dock.querySelector('.cs-rail')?.remove();
  dock.insertAdjacentHTML('beforeend', railHtml({ label: t('JotsTitle'), locked, lock: 'cs-jot-lock', away: 'cs-jot-away' }));
  armRail(dock);
}

function onJotRailClick(ev) {
  const dock = ev.currentTarget;
  if (ev.target.closest('.cs-jot-lock')) {
    const next = withLocked(getSetting('jotPlacement'), !placement().locked);
    Promise.resolve(game.settings.set(MODULE_ID, 'jotPlacement', next))
      .then(() => {
        drawJotRail(dock);
        dock.querySelector('.cs-jot-lock')?.focus();
      })
      .catch(() => {});
    return;
  }
  if (ev.target.closest('.cs-jot-away')) {
    // Loaded on use: the drawer module imports this one.
    import('./widget-drawer.mjs').then((m) => m.putAwayWidget('jot')).catch((err) => {
      console.debug('Chronicle: putting the jot tab away failed', err?.message);
    });
  }
}

function buildJotTab() {
  if (document.getElementById('chronicle-jot-tab')) return;

  const panel = document.createElement('section');
  panel.id = 'chronicle-jot-panel';
  panel.className = 'chronicle-jot-panel';
  panel.hidden = true;
  panel.setAttribute('aria-label', t('JotsTitle'));

  // A slim bar to drag the panel by; the frame below already shows the
  // "Jot notes" title, so this bar only carries a grip and the X.
  const header = document.createElement('header');
  header.className = 'chronicle-jot-header';
  header.title = t('DragToMove');
  const grip = document.createElement('i');
  grip.className = 'fa-solid fa-grip-lines chronicle-jot-grip';
  grip.setAttribute('aria-hidden', 'true');
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'chronicle-jot-close';
  close.setAttribute('aria-label', t('Close'));
  close.title = t('Close');
  const closeIcon = document.createElement('i');
  closeIcon.className = 'fa-solid fa-xmark';
  closeIcon.setAttribute('aria-hidden', 'true');
  close.append(closeIcon);
  close.addEventListener('click', closeJots);
  header.append(grip, close);

  const host = document.createElement('div');
  host.className = 'chronicle-notes-host';
  panel.append(header, host);
  dragToMove(header, panel, (pos) => savePlacement('panel', pos));

  const tab = document.createElement('button');
  tab.type = 'button';
  tab.id = 'chronicle-jot-tab';
  tab.className = 'chronicle-jot-tab';
  tab.title = `${t('JotsTitle')}. ${t('TabHint')}`;
  tab.setAttribute('aria-label', t('JotsTitle'));
  tab.setAttribute('aria-expanded', 'false');
  tab.setAttribute('aria-controls', panel.id);
  const icon = document.createElement('i');
  icon.className = 'fa-solid fa-pen';
  icon.setAttribute('aria-hidden', 'true');
  // An icon alone, so it sits anywhere on the table without covering it.
  tab.append(icon);
  // The tab and its rail (lock and ×) share one dock, so the rail moves with the tab.
  const dock = document.createElement('div');
  dock.id = 'chronicle-jot-dock';
  dock.className = 'chronicle-jot-dock';
  dock.append(tab);
  drawJotRail(dock);
  dock.addEventListener('click', onJotRailClick);
  const wasDrag = dragToMove(tab, dock, (pos) => savePlacement('tab', pos), () => !placement().locked);
  tab.addEventListener('click', () => {
    if (wasDrag()) return;
    toggleJots();
  });

  document.body.append(panel, dock);
  placeJotTab();
}

/** The Chronicle entity a sheet shows, if it is linked to one. */
function sheetEntity(app) {
  const doc = app?.document ?? app?.object;
  if (!doc?.getFlag) return '';
  const own = doc.getFlag(FLAG_SCOPE, 'entityId');
  if (own) return own;
  // A journal page belongs to its journal's Chronicle page.
  return doc.parent?.getFlag?.(FLAG_SCOPE, 'entityId') ?? '';
}

function appKey(app) {
  return String(app?.id ?? app?.appId ?? '');
}

function onSheetRender(app) {
  pages.opened(appKey(app), sheetEntity(app));
  jotHost?.setPage(pages.current());
  refreshJotTarget();
}

function onSheetClose(app) {
  pages.closed(appKey(app));
  jotHost?.setPage(pages.current());
  refreshJotTarget();
}

/** The token this player selected last, while it is still selected. */
let lastToken = null;

const pageOf = (doc) => doc?.getFlag?.(FLAG_SCOPE, 'entityId') ?? '';

function onControlToken(token, controlled) {
  if (controlled) lastToken = token;
  else if (lastToken === token) lastToken = canvas?.tokens?.controlled?.at?.(-1) ?? null;
  refreshJotTarget();
}

let jotTargetQueued = false;

/**
 * Tell the jot window what is in front of this player now. Switching tokens
 * releases one and controls the next in the same turn, so the answer is
 * worked out once, after both.
 */
function refreshJotTarget() {
  if (jotTargetQueued) return;
  jotTargetQueued = true;
  queueMicrotask(() => {
    jotTargetQueued = false;
    sendJotTarget();
  });
}

function sendJotTarget() {
  if (!jotHost) return;
  const token = lastToken?.controlled ? lastToken : canvas?.tokens?.controlled?.at?.(-1);
  jotHost.setJotTarget(jotTarget({
    sheet: pages.current(),
    token: pageOf(token?.actor),
    scene: pageOf(canvas?.scene?.journal),
    hero: pageOf(game.user?.character),
  }));
}

/** Hook fired when the jot tab is switched on or off, or moved from the widgets drawer. */
export const JOT_TAB_HOOK = 'chronicleJotTabChanged';

/**
 * Show or remove the jot tab as this person's setting says, in its saved spot.
 * The widgets drawer can switch it off; it is on unless they did.
 */
export function refreshJotTab() {
  if (!notebookAvailable()) return;
  if (getSetting('jotTab') === false) {
    closeJots();
    document.getElementById('chronicle-jot-dock')?.remove();
    document.getElementById('chronicle-jot-panel')?.remove();
    jotHost?.destroy();
    jotHost = null;
    return;
  }
  buildJotTab();
  placeJotTab();
}

/**
 * Add the jot tab and follow which Chronicle page is open. Called once at
 * ready, for every user, when the world is connected to Chronicle.
 */
export function registerPlayerNotebook() {
  if (!notebookAvailable()) return;
  refreshJotTab();
  Hooks.on(JOT_TAB_HOOK, refreshJotTab);
  window.addEventListener('resize', placeJotTab);
  Hooks.on('collapseSidebar', () => requestAnimationFrame(placeJotTab));
  Hooks.on('renderSidebar', () => requestAnimationFrame(placeJotTab));
  // Hooks fire for every class a sheet inherits from, so these two pairs
  // cover all actor, item and journal sheets in v12 (V1) and v13+ (V2).
  // Where a new jot goes follows the selected token, the scene and the
  // player's hero, as well as the open sheet.
  Hooks.on('controlToken', onControlToken);
  Hooks.on('canvasReady', () => { lastToken = null; refreshJotTarget(); });
  Hooks.on('updateScene', (scene, change) => { if (scene === canvas?.scene && 'journal' in change) refreshJotTarget(); });
  Hooks.on('updateUser', (user, change) => { if (user === game.user && 'character' in change) refreshJotTarget(); });
  for (const cls of ['DocumentSheet', 'DocumentSheetV2']) {
    Hooks.on(`render${cls}`, onSheetRender);
    Hooks.on(`close${cls}`, onSheetClose);
  }
}
