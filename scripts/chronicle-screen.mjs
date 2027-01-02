/**
 * Chronicle Sync - the Chronicle screen
 *
 * Chronicle's own screen page, shown in Foundry: the GM gets Chronicle's DM
 * Screen and players get the players' screen, and Chronicle decides which
 * from the user the notes grant belongs to. Nothing is redrawn here, so the
 * Foundry screen and the site's never drift apart.
 *
 * It lives in a "Chronicle" tab of Foundry's right-hand sidebar (v13+). Its
 * title row drags out to a window where the page fills the window edge to
 * edge, with its size and place kept per player, and the window goes back to
 * the sidebar from its own title bar. × puts the sidebar back as it was. v12
 * has no sidebar tab API, so there only the window is offered. The frame,
 * grant and Allow flow are the notebook's (FrameHost in player-notebook.mjs),
 * never a second copy.
 *
 * While the one screen (screen-shell.mjs) is on, the tab is that screen's side
 * size instead: it holds a plain box the screen draws in, and the page opens
 * in its window only.
 */

import { setSetting, getSetting } from './settings.mjs';
import { switchScreen } from './screen-switch.mjs';
import { chronicle, connect, FrameHost, storedGrant } from './player-notebook.mjs';
import { calendarWindowSize, windowPlace } from './_calendar-window.mjs';
import { PULL_START, dropPlace, sidebarBefore, tabsWithScreen } from './_screen-tab.mjs';

const { ApplicationV2 } = foundry.applications.api;

const t = (key) => game.i18n.localize(`CHRONICLE.Screen.${key}`);

/** The sidebar tab's name: the Sidebar.TABS key, the CONFIG.ui key and ui[name]. */
export const SCREEN_TAB = 'chronicleScreen';

/** @type {ScreenWindow|null} */
let screenWindow = null;

/**
 * A card asked for before the screen's frame existed (the tab or window is
 * still being made); the next frame to start takes it.
 * @type {{section: string, focus: string}|null}
 */
let pendingCard = null;

/**
 * The one screen's hold on the tab, or null while it is off: what to do when
 * the tab is shown, when the screen is asked for and when the tab is popped out.
 * @type {{shown: () => void, open: (card: object|null) => void, loose: () => void}|null}
 */
let side = null;

/** What the sidebar showed before the screen's tab; × goes back to it. */
let before = { tab: 'chat', folded: false };

function noteSidebar() {
  before = sidebarBefore(globalThis.ui?.sidebar, SCREEN_TAB, before);
}

/** Give the tab to the one screen, or back to Chronicle's page with null. */
export function setSideScreen(next) {
  side = next;
  globalThis.ui?.[SCREEN_TAB]?._dress?.();
}

/** Where the one screen draws its side size, or null without the tab. */
export function sideScreenBox() {
  return side && hasSidebarTab() ? globalThis.ui[SCREEN_TAB]._side ?? null : null;
}

/** Whether the Chronicle tab is the one being looked at, with the sidebar open. */
export function screenTabInSight() {
  const { sidebar } = globalThis.ui ?? {};
  return sidebar?.expanded !== false && sidebar?.tabGroups?.primary === SCREEN_TAB;
}

/** Bring the tab forward for the one screen; false where there is none. */
export function showSideTab() {
  if (!sideScreenBox()) return false;
  const { sidebar } = globalThis.ui;
  noteSidebar();
  if (sidebar.expanded === false) sidebar.expand?.();
  sidebar.changeTab(SCREEN_TAB, 'primary');
  return true;
}

/** Start a screen frame, handing it any card that was asked for. */
function startHost(host) {
  host.start();
  if (pendingCard) {
    host.openSection(pendingCard.section, pendingCard.focus);
    pendingCard = null;
  }
}

/**
 * The screen in its own window. Only Foundry's slim title bar sits above the
 * page: no padding, inner border or second header.
 */
class ScreenWindow extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: 'chronicle-screen-window',
    classes: ['chronicle-notebook', 'chronicle-screen-window', 'cs-borderless'],
    window: { title: 'CHRONICLE.Screen.Title', icon: 'fa-solid fa-dice-d20', resizable: true },
    position: { width: 760, height: 640 },
    actions: { screenDock: ScreenWindow._onDock, screenTryNew: ScreenWindow._onTryNew },
  };

  constructor(options = {}) {
    // Chronicle's screen is laid out for a browser tab, so a first window
    // gets the calendar's large size; after that the player's own.
    const first = calendarWindowSize(window.innerWidth, window.innerHeight);
    super({ ...options, position: { ...first, ...windowPlace(getSetting('screenWindowPlace')), ...options.position } });
  }

  /** @override Beside Foundry's own ×, the way back to the sidebar. */
  async _renderFrame(options) {
    const frame = await super._renderFrame(options);
    const close = frame.querySelector('[data-action="close"]');
    if (close) {
      const tryNew = document.createElement('button');
      tryNew.type = 'button';
      tryNew.className = 'header-control chronicle-screen-try';
      tryNew.textContent = t('TryNew');
      tryNew.dataset.action = 'screenTryNew';
      tryNew.dataset.tooltip = t('TryNewHint');
      close.before(tryNew);
    }
    if (close && hasSidebarTab()) {
      const dock = document.createElement('button');
      dock.type = 'button';
      dock.className = 'header-control icon fa-solid fa-table-columns';
      dock.dataset.action = 'screenDock';
      dock.dataset.tooltip = t('Dock');
      dock.setAttribute('aria-label', t('Dock'));
      close.before(dock);
    }
    return frame;
  }

  static async _onTryNew() {
    await this.close();
    await switchScreen(true);
  }

  static async _onDock() {
    await this.close();
    await openScreenTab();
  }

  /** @override */
  async _renderHTML() {
    return null;
  }

  /** @override Make the frame once; a re-render must not reload the page. */
  _replaceHTML(_result, content) {
    if (this.host) return;
    const box = document.createElement('div');
    box.className = 'chronicle-notes-host';
    content.replaceChildren(box);
    this.host = new FrameHost('screen', box);
    startHost(this.host);
  }

  /** @override */
  _onClose(options) {
    const { left, top, width, height } = this.position ?? {};
    setSetting('screenWindowPlace', { left, top, width, height }).catch(() => {});
    this.host?.destroy();
    this.host = null;
    super._onClose?.(options);
  }
}

/**
 * Open the screen window, connecting first if needed. Called from a click
 * or a key, which the Allow window needs. Resolves true when it is showing.
 * @param {{section?: string, focus?: string}|null} [card]
 * @param {{left: number, top: number, width: number, height: number}|null} [place] -
 *   where it was dropped; without it, where the player last left it
 * @returns {Promise<boolean>}
 */
export async function openScreenWindow(card = null, place = null) {
  if (!(await readyToShow())) return false;
  if (screenWindow?.rendered) {
    screenWindow.bringToFront?.();
    if (place) screenWindow.setPosition(place);
    if (card?.section) screenWindow.host?.openSection(card.section, card.focus ?? '');
  } else {
    if (card?.section) pendingCard = { section: card.section, focus: card.focus ?? '' };
    screenWindow = new ScreenWindow(place ? { position: place } : {});
    await screenWindow.render({ force: true });
  }
  return true;
}

/** True once this player can see the screen, connecting first if needed. */
async function readyToShow() {
  const ctx = chronicle();
  if (!ctx) {
    ui.notifications.warn(game.i18n.localize('CHRONICLE.Notebook.NotSetUp'));
    return false;
  }
  return Boolean(storedGrant(ctx) || (await connect(ctx)));
}

/** Whether this Foundry has the screen's sidebar tab. */
function hasSidebarTab() {
  return Boolean(globalThis.ui?.[SCREEN_TAB]) && typeof globalThis.ui?.sidebar?.changeTab === 'function';
}

/**
 * Put the sidebar back as it was before the screen: its earlier tab, folded
 * away again if it was folded. The page stays loaded, so it reopens at once.
 */
export function closeScreenTab() {
  const sidebar = globalThis.ui?.sidebar;
  if (!hasSidebarTab()) return;
  const back = globalThis.ui[before.tab] ? before.tab : 'chat';
  const { folded } = before;
  sidebar.changeTab(back, 'primary');
  if (folded) sidebar.collapse?.();
}

/**
 * Drag the tab's title row out of the sidebar to get the window. An outline
 * follows the pointer and the window opens where it is let go; let go over
 * the sidebar, or press Escape, and nothing happens. The page's own frame
 * never moves in the document, since moving a frame reloads it.
 */
function armPull(head, tabEl) {
  let pull = null;
  const end = () => {
    pull?.ghost?.remove();
    pull = null;
    window.removeEventListener('keydown', onKey, true);
  };
  const onKey = (ev) => {
    if (ev.key !== 'Escape') return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    end();
  };
  const overSidebar = (ev) => {
    const r = tabEl.getBoundingClientRect();
    return ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
  };
  head.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || ev.target.closest('button')) return;
    const box = tabEl.getBoundingClientRect();
    const saved = windowPlace(getSetting('screenWindowPlace'));
    pull = {
      x: ev.clientX,
      y: ev.clientY,
      grip: { x: ev.clientX - box.left, y: ev.clientY - box.top },
      // The size last left, else the panel's own, so it comes out as it was seen.
      size: {
        width: saved.width ?? Math.max(360, box.width),
        height: saved.height ?? Math.min(720, Math.max(320, box.height)),
      },
      ghost: null,
    };
    head.setPointerCapture(ev.pointerId);
  });
  head.addEventListener('pointermove', (ev) => {
    if (!pull) return;
    if (!pull.ghost) {
      if (Math.hypot(ev.clientX - pull.x, ev.clientY - pull.y) < PULL_START) return;
      pull.ghost = document.createElement('div');
      pull.ghost.className = 'chronicle-screen-ghost';
      pull.ghost.textContent = head.querySelector('h2')?.textContent ?? '';
      document.body.append(pull.ghost);
      window.addEventListener('keydown', onKey, true);
    }
    const at = dropPlace({ x: ev.clientX, y: ev.clientY }, pull.grip, pull.size, { width: window.innerWidth, height: window.innerHeight });
    for (const k of ['left', 'top', 'width', 'height']) pull.ghost.style[k] = `${at[k]}px`;
    pull.ghost.classList.toggle('over-home', overSidebar(ev));
  });
  head.addEventListener('pointerup', (ev) => {
    if (!pull) return;
    const { ghost, grip, size } = pull;
    end();
    if (!ghost || overSidebar(ev)) return;
    const place = dropPlace({ x: ev.clientX, y: ev.clientY }, grip, size, { width: window.innerWidth, height: window.innerHeight });
    popOut(place);
  });
  head.addEventListener('pointercancel', end);
}

/** Open the window and give the sidebar back to what it showed before. */
async function popOut(place = null) {
  if (await openScreenWindow(null, place)) closeScreenTab();
}

/**
 * Open the screen where the signed layout puts it: the Chronicle tab of the
 * right-hand sidebar, expanding the sidebar if it is folded away. Where
 * there is no such tab (v12, or the tab failed to register) the window opens
 * instead. Called from a click or a key, which the Allow window needs.
 *
 * @param {{section?: string, focus?: string}} [card] - a card to open on the
 *   screen (the Fight or Rules card), and 'search' to put the cursor in its search
 * @returns {Promise<boolean>} whether the screen is showing
 */
export async function openScreenTab(card = null) {
  if (side) { side.open(card); return true; }
  const tab = globalThis.ui?.[SCREEN_TAB];
  const sidebar = globalThis.ui?.sidebar;
  // Already out on the table: come forward there, never a second copy.
  if (screenWindow?.rendered) return openScreenWindow(card);
  if (!tab || typeof sidebar?.changeTab !== 'function') return openScreenWindow(card);
  if (!(await readyToShow())) return false;
  noteSidebar();
  try {
    if (sidebar.expanded === false) sidebar.expand?.();
    if (card?.section) pendingCard = { section: card.section, focus: card.focus ?? '' };
    sidebar.changeTab(SCREEN_TAB, 'primary');
    tab._start?.();
    return true;
  } catch (err) {
    console.warn('Chronicle Sync | The Chronicle tab could not be opened; using the window', err);
    return openScreenWindow(card);
  }
}

/**
 * The sidebar tab's class, made only where Foundry has the sidebar tab base
 * class (v13+), since extending an undefined base would break loading on v12.
 */
function makeScreenTab(Base) {
  return class ChronicleScreenTab extends Base {
    static tabName = SCREEN_TAB;

    static DEFAULT_OPTIONS = {
      classes: ['chronicle-screen-tab'],
    };

    /** @override */
    async _renderHTML() {
      return null;
    }

    /** @override The frame is made once; Foundry re-renders tabs freely. */
    _replaceHTML(_result, content) {
      if (this._box) return;
      // A slim title row: whose screen this is, a pop-out to the window and a ×.
      // The row itself drags out (armPull).
      const head = document.createElement('header');
      head.className = 'chronicle-screen-tab-head';
      const title = document.createElement('h2');
      title.textContent = t(game.user?.isGM ? 'TabTitleGM' : 'TabTitlePlayer');
      title.dataset.tooltip = t('Pull');
      const button = (icon, label, run) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chronicle-screen-tab-btn';
        b.dataset.tooltip = label;
        b.setAttribute('aria-label', label);
        b.innerHTML = `<i class="fa-solid ${icon}" inert></i>`;
        b.addEventListener('click', run);
        return b;
      };
      const tryNew = document.createElement('button');
      tryNew.type = 'button';
      tryNew.className = 'chronicle-screen-try';
      tryNew.textContent = t('TryNew');
      tryNew.dataset.tooltip = t('TryNewHint');
      tryNew.addEventListener('click', () => { switchScreen(true); });
      head.append(
        title,
        tryNew,
        button('fa-arrow-up-right-from-square', t('PopOut'), () => { popOut(); }),
        button('fa-xmark', t('Close'), () => { closeScreenTab(); }),
      );
      armPull(head, content);
      const box = document.createElement('div');
      box.className = 'chronicle-notes-host';
      const own = document.createElement('div');
      own.className = 'chronicle-screen-side';
      content.replaceChildren(head, box, own);
      this._head = head;
      this._box = box;
      this._side = own;
      this._dress();
    }

    /** Show the one screen's box, or Chronicle's page with its title row. */
    _dress() {
      if (!this._box) return;
      this._head.hidden = !!side;
      this._box.hidden = !!side;
      this._side.hidden = !side;
      if (side) { this.host?.destroy(); this.host = null; } else if (this.active) this._start();
    }

    /** @override */
    _onRender(context, options) {
      super._onRender?.(context, options);
      if (this.active) this._start();
    }

    /** @override The page loads when the tab is first opened, not for every user at start-up. */
    _onActivate() {
      super._onActivate?.();
      this._start();
    }

    _start() {
      if (!this._box) return;
      if (side) { side.shown(); return; }
      if (this.host?.frame) {
        // Already showing: a card asked for now goes straight to it.
        if (pendingCard) {
          this.host.openSection(pendingCard.section, pendingCard.focus);
          pendingCard = null;
        }
        return;
      }
      if (!this.host) this.host = new FrameHost('screen', this._box);
      startHost(this.host);
    }

    /**
     * @override Foundry's own pop-out would put the page inside a second
     * framed box; the screen window draws it edge to edge and remembers its
     * place instead.
     */
    async renderPopout() {
      if (side) side.loose(); else await openScreenWindow();
      return this;
    }

    /** @override */
    _onClose(options) {
      this.host?.destroy();
      this.host = null;
      this._box = null;
      this._side = null;
      super._onClose?.(options);
    }
  };
}

/**
 * Add the Chronicle tab to Foundry's sidebar. Must run at init: Foundry makes
 * ui[name] from CONFIG.ui for each Sidebar.TABS entry when it builds the UI,
 * after init. Every user gets the tab; until the world is connected it says
 * so, and until this player has pressed Allow it offers Connect.
 * @returns {boolean} whether this Foundry has a sidebar tab API
 */
export function registerScreenTab() {
  const sidebar = foundry.applications?.sidebar;
  if (!sidebar?.Sidebar?.TABS || !sidebar.AbstractSidebarTab || !globalThis.CONFIG?.ui) return false;
  try {
    CONFIG.ui[SCREEN_TAB] = makeScreenTab(sidebar.AbstractSidebarTab);
    const entry = { icon: 'fa-solid fa-book-open', tooltip: 'CHRONICLE.Screen.TabTooltip' };
    try {
      sidebar.Sidebar.TABS = tabsWithScreen(sidebar.Sidebar.TABS, SCREEN_TAB, entry);
    } catch {
      // A Foundry whose TABS can't be replaced still gets the tab, at the end.
      sidebar.Sidebar.TABS[SCREEN_TAB] = entry;
    }
    // Seen before Foundry acts on the press, so × knows what to go back to.
    const note = (ev) => {
      if (ev.target?.closest?.(`#sidebar [data-tab="${SCREEN_TAB}"]`)) noteSidebar();
    };
    document.addEventListener('pointerdown', note, true);
    document.addEventListener('keydown', note, true);
    return true;
  } catch (err) {
    // A missing tab must never stop the module loading; the window still works.
    delete CONFIG.ui[SCREEN_TAB];
    delete sidebar.Sidebar.TABS[SCREEN_TAB];
    console.warn('Chronicle Sync | The Chronicle sidebar tab could not be added', err);
    return false;
  }
}
