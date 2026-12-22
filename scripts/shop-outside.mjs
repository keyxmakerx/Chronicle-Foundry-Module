/**
 * Chronicle Sync - Shops from the outside
 *
 * Draws Chronicle's painted buildings with its own shop_street widget,
 * vendored unchanged: one shop's building in the shop window, or the whole
 * street (`shop-street-window.mjs`). The data comes from Chronicle on the
 * GM's client and from the GM's client on a player's.
 */

import { MODULE_ID } from './constants.mjs';
import { getSetting } from './settings.mjs';
import { calendarView } from './calendar-bar.mjs';
import { skyCalendar } from './_sky-clock.mjs';
import { loadVendored, loadVendoredStyles } from './vendor-chronicle.mjs';
import { sanitizeStreet, shopSky, withPageLinks, SHOP_STREET_FILES } from './_shop-street-data.mjs';

const ART = `modules/${MODULE_ID}/vendor/chronicle/shop_art/`;

let load = null;
/** An older Chronicle has no street to read; asked once a session, not at every shop. */
let missing = false;

/** Point Chronicle's painters at the module's copies of their pictures, and at the module's calendar. */
export function hostShopArt() {
  const g = globalThis;
  if (g.ShopFrontPainted) g.ShopFrontPainted.base = `${ART}front/`;
  if (g.ShopRoomLive) g.ShopRoomLive.base = ART;
  if (g.ShopRoomCounter) {
    g.ShopRoomCounter.artBase = `${ART}room/`;
    g.ShopRoomCounter.liveSky = async () => skyNow();
  }
  if (g.ChronicleShopStreet) g.ChronicleShopStreet.skySource = skyNow;
}

function skyNow() {
  try {
    return shopSky(skyCalendar(calendarView()), globalThis.SkyWorld, globalThis.SkyLooks);
  } catch (err) {
    console.debug('Chronicle: the shops could not read the calendar', err?.message);
    return null;
  }
}

/** Load the street widget once; resolves to the page's Chronicle stand-in. */
export function loadShopStreet() {
  load = load || Promise.all([loadVendored(SHOP_STREET_FILES), loadVendoredStyles(['shop_street.css'])]).then(([shim]) => {
    if (!shim.widgets.get('shop_street')) throw new Error('shop street widget did not register');
    hostShopArt();
    return shim;
  });
  load.catch(() => { load = null; });
  return load;
}

/**
 * GM side: read the street from Chronicle, or one shop's outside. Null when
 * there is none to show: an older Chronicle, or a shop that isn't on it.
 * @param {import('./api-client.mjs').ChronicleAPI} api
 * @param {{shopId?: string, players?: boolean}} [opts] - players: only what every player may see
 */
export async function fetchStreet(api, { shopId = '', players = false } = {}) {
  if (missing) return null;
  const q = new URLSearchParams();
  if (players) q.set('audience', 'players');
  if (shopId) q.set('shop', shopId);
  const path = `/armory/shops/street${q.size ? `?${q}` : ''}`;
  try {
    return sanitizeStreet(await api.get(path), { allowEmpty: !shopId });
  } catch (err) {
    if (err?.status !== 404) throw err;
    missing = true;
    api.dropLastErrorLogEntry?.({ path: /\/armory\/shops\/street/, status: 404 });
    return null;
  }
}

/** Lift a window whose street has just been drawn, if that took it off the bottom of the screen. */
export function keepOnScreen(app) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const el = app.element;
    if (!el?.isConnected) return;
    const { top, bottom } = el.getBoundingClientRect();
    if (bottom > window.innerHeight - 8) app.setPosition({ top: Math.max(8, top - (bottom - window.innerHeight + 8)) });
  }));
}

/**
 * Draw a street into `host`. With `shopId` it is that shop's building alone,
 * and pressing it sends the widget's own `shop:enter`; any other shop pressed
 * goes to `onShop(id, name)`. The widget would follow the shop's address and
 * take Foundry's page away, so those presses never reach it.
 * @returns {Promise<() => void>} takes the drawing away again
 */
export async function mountStreet(host, { campaignId, shopId = '', view, onShop }) {
  const shim = await loadShopStreet();
  shim.setStreet(campaignId, shopId, withPageLinks(view, getSetting('apiUrl'), campaignId));
  const el = document.createElement('section');
  // The widget's signs for a dark page; these windows are dark in every theme.
  host.classList.add('dark');
  el.dataset.campaignId = campaignId;
  if (shopId) {
    el.dataset.shop = shopId;
    el.hidden = true;
  }
  el.addEventListener('click', (e) => {
    const link = e.target.closest('a[data-front]');
    if (!link) return;
    // A press meant for a new tab opens the shop's page on Chronicle.
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const id = link.dataset.front;
    if (id === shopId) return;
    e.preventDefault();
    e.stopPropagation();
    onShop?.(id, view.shops.find((s) => s.id === id)?.name || '');
  }, true);
  host.replaceChildren(el);
  const def = shim.widgets.get('shop_street');
  def.init(el);
  return () => {
    def.destroy(el);
    el.remove();
  };
}
