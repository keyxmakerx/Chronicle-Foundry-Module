/**
 * Pure helpers for the shop room window: the stand-in for Chronicle's page
 * globals that lets the vendored shop_room.js widget run inside Foundry, and
 * the check on a "show this shop" message before a player's client draws it.
 * Unit-tested by tools/test-shop-room.mjs.
 */

import { _isAllowedImageHost } from './_url-validation.mjs';
import { isPublicJwk } from './_stash-crypto.mjs';
import { escapeHtml } from './_escape-html.mjs';
import { sanitizeStreet, streetEndpoint, MAX_STREET_CHARS } from './_shop-street-data.mjs';

/** Socket message type for showing and hiding a shop room to players. */
export const SHOP_ROOM_MESSAGE = 'shop-room';

/** Chronicle's shop room files under vendor/chronicle/, in load order. The parts packs add to the counter's tables and the long rooms draw with them, so they follow it and precede the widget. */
export const SHOP_ROOM_FILES = [
  'shop_room_icons.js', 'shop_room_paper.js', 'shop_room_counter.js',
  'shop_room_parts_strange.js', 'shop_room_parts_trades.js', 'shop_room_parts_places.js',
  'shop_room_parts_buildings.js', 'shop_room_long.js', 'shop_room_live.js',
  'shop_room_keeper.js', 'shop_room.js',
];

// Limits on a shown shop, well above anything Chronicle saves (its room
// layout is capped at 64 KiB), so a bad message cannot stall a client.
const MAX_GOODS = 500;
const MAX_LAYOUT_CHARS = 128 * 1024;
const MAX_NAME = 200;
const ID_RE = /^[A-Za-z0-9-]{1,64}$/;

/**
 * The endpoints the widget fetches. They are the Chronicle page's own paths,
 * because the widget derives the room's random seed from the room endpoint:
 * the same path means a shop with no saved room is generated exactly as it
 * is on the Chronicle shop page.
 */
export function shopEndpoints(campaignId, shopId) {
  return {
    room: `/campaigns/${campaignId}/armory/shops/${shopId}/room`,
    relations: `/campaigns/${campaignId}/entities/${shopId}/relations`,
    buyers: `/campaigns/${campaignId}/armory/shops/${shopId}/buyers`,
    buy: `/campaigns/${campaignId}/armory/shops/${shopId}/buy`,
  };
}

/**
 * A stand-in for the `Chronicle` page global the widget expects. `register`
 * keeps the widget definition; `apiFetch` answers the widget's reads from
 * data the window already holds, and hands its two buying calls to the
 * window's `onAction(kind, body)`, which answers `{status, body, goods?}`.
 * A shop with no `onAction` has no buyers, so the widget shows no basket.
 *
 * `setRoute(prefix, handler)` hands every call under a path prefix to
 * `handler(url, method, body)`, which answers `{status, body}`; the Crafting
 * tab routes its block's calls this way. `mountWidget` starts a registered
 * widget on an element, as Chronicle's page does for a widget one widget
 * places inside another; for one not loaded here it fires a bubbling
 * `chronicle:missing-widget` event so the host can say where it lives.
 */
export function createChronicleShim() {
  const widgets = new Map();
  const data = new Map();
  const actions = new Map();
  const routes = new Map();
  const answer = (status, body) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
  return {
    widgets,
    escapeHtml,
    register(slug, def) { widgets.set(slug, def); },
    setRoute(prefix, handler) {
      if (handler) routes.set(prefix, handler);
      else routes.delete(prefix);
    },
    mountWidget(el) {
      const slug = el?.getAttribute?.('data-widget') || '';
      const def = widgets.get(slug);
      if (!def) {
        el?.dispatchEvent?.(new CustomEvent('chronicle:missing-widget', { bubbles: true, detail: { widget: slug } }));
        return;
      }
      const cfg = {};
      for (const [k, v] of Object.entries(el.dataset || {})) cfg[k] = v;
      def.init(el, cfg);
      el._chronicleWidget = def;
    },
    destroyWidget(el) {
      const def = el?._chronicleWidget;
      if (def?.destroy) def.destroy(el);
      if (el) el._chronicleWidget = null;
    },
    setShop(campaignId, shopId, room, onAction) {
      const ep = shopEndpoints(campaignId, shopId);
      data.set(ep.room, { layout: room.layout ?? null });
      data.set(ep.relations, room.goods || []);
      if (onAction) {
        actions.set(ep.buyers, (body) => onAction('buyers', body));
        actions.set(ep.buy, (body) => onAction('buy', body));
      } else {
        actions.delete(ep.buyers);
        actions.delete(ep.buy);
      }
    },
    /** The street the shop_street widget reads: one shop's own outside, or with no shop id the whole street. */
    setStreet(campaignId, shopId, view) {
      const url = streetEndpoint(campaignId, shopId);
      if (view) data.set(url, view);
      else data.delete(url);
    },
    async apiFetch(url, opts = {}) {
      const method = (opts.method || 'GET').toUpperCase();
      for (const [prefix, handler] of routes) {
        if (typeof url === 'string' && url.startsWith(prefix)) {
          const res = await handler(url, method, opts.body);
          return answer(res?.status || 502, res?.body ?? {});
        }
      }
      const act = actions.get(url);
      if (act && method === (url.endsWith('/buy') ? 'POST' : 'GET')) {
        const res = await act(opts.body);
        // Fresh stock after a sale, so the widget's reload shows it.
        if (url.endsWith('/buy') && Array.isArray(res?.goods)) data.set(url.replace(/\/armory\/shops\/([^/]+)\/buy$/, '/entities/$1/relations'), res.goods);
        return answer(res?.status || 502, res?.body ?? {});
      }
      // Foundry never saves a room; arranging stays on the Chronicle page.
      if (method !== 'GET') return answer(405, {});
      return data.has(url) ? answer(200, data.get(url)) : answer(404, {});
    },
    /** As Chronicle's own: the answer's body, or an Error that carries its message. */
    async apiAction(url, opts = {}) {
      const res = await this.apiFetch(url, opts);
      const body = await res.json();
      if (!res.ok) throw Object.assign(new Error(body?.message || ''), { status: res.status });
      return body;
    },
  };
}

/**
 * Check a shop room message before drawing it. Players have no API key, so
 * this message is all they get; it comes over the module socket from another
 * client and is treated as untrusted. Returns a cleaned copy, or null.
 */
export function sanitizeShopRoomMessage(msg, apiUrl) {
  if (!msg || typeof msg !== 'object' || msg.type !== SHOP_ROOM_MESSAGE) return null;
  if (!ID_RE.test(String(msg.shopId || ''))) return null;
  if (msg.action === 'hide') return { action: 'hide', shopId: msg.shopId };
  if (msg.action !== 'show' || !ID_RE.test(String(msg.campaignId || ''))) return null;

  let layout = msg.layout ?? null;
  if (layout !== null) {
    if (typeof layout !== 'object' || Array.isArray(layout)) return null;
    if (JSON.stringify(layout).length > MAX_LAYOUT_CHARS) return null;
  }
  if (!Array.isArray(msg.goods) || msg.goods.length > MAX_GOODS) return null;
  const goods = msg.goods.filter((g) => g && typeof g === 'object' && !Array.isArray(g));

  let image = typeof msg.image === 'string' ? msg.image : '';
  if (image && !(/^https?:/i.test(image) && _isAllowedImageHost(image, apiUrl))) image = '';

  const out = {
    action: 'show',
    campaignId: msg.campaignId,
    shopId: msg.shopId,
    name: String(msg.name || '').slice(0, MAX_NAME) || 'Shop',
    image,
    layout,
    goods,
  };
  // The owner's own picture, as the GM's client signed it: kept only for the
  // picture this layout names and only from the Chronicle host.
  const pic = msg.picture;
  const want = roomPictureId(layout);
  if (want && pic && typeof pic === 'object' && String(pic.id || '').toLowerCase() === want
    && typeof pic.url === 'string' && /^https?:/i.test(pic.url) && _isAllowedImageHost(pic.url, apiUrl)) {
    out.picture = { id: want, url: pic.url };
  }
  const outside = sanitizeStreet(msg.outside);
  if (outside) out.outside = outside;
  return out;
}

const MEDIA_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The media id of the owner's own picture in a saved room layout
 * (layout.counter.theme.picture.id, as Chronicle's counter reads it), or ''.
 */
export function roomPictureId(layout) {
  const id = layout?.counter?.theme?.picture?.id;
  return typeof id === 'string' && MEDIA_ID.test(id) ? id.toLowerCase() : '';
}

/**
 * Open rooms listening for their shop's wares to change. The vendored widget
 * calls `listen` through `ShopRoom.live` while its room is open, and expects
 * a stop function back; the window calls `notify` when it has new goods for
 * a shop, and learns whether any open room took them, so it redraws only
 * when none did (a redraw would empty the shopper's basket).
 */
export function createLiveRooms() {
  const rooms = new Map();
  return {
    listen(campaignId, shopId, onChange) {
      if (typeof onChange !== 'function' || !shopId) return () => {};
      const key = String(shopId);
      if (!rooms.has(key)) rooms.set(key, new Set());
      rooms.get(key).add(onChange);
      return () => {
        const set = rooms.get(key);
        if (!set) return;
        set.delete(onChange);
        if (!set.size) rooms.delete(key);
      };
    },
    notify(shopId) {
      const set = rooms.get(String(shopId));
      if (!set || !set.size) return false;
      for (const fn of [...set]) {
        try { fn(); } catch (err) { console.warn('Chronicle: a shop room could not take new wares', err); }
      }
      return true;
    },
  };
}

// Limits on a basket, the same as Chronicle's buy route.
const MAX_BASKET_LINES = 50;
const MAX_LINE_QTY = 99;
const MAX_REPLY_CHARS = 64 * 1024;
// An "open" answer carries the whole room: its layout plus every good.
export const MAX_ROOM_REPLY_CHARS = MAX_LAYOUT_CHARS + 384 * 1024;

/**
 * Check a player's buying request before the GM's client acts on it. The
 * request names only a shop, a character and goods with quantities; who is
 * buying comes from the socket's own sender, never from the message, and
 * prices always come from Chronicle. The request carries the public half of
 * a one-off key, so the answer (which shows a character's coins) can be
 * encrypted to the asking client alone. Returns a cleaned copy, or null.
 */
export function sanitizeShopBuyRequest(msg) {
  if (!msg || typeof msg !== 'object' || msg.type !== SHOP_ROOM_MESSAGE) return null;
  if (!['buyers', 'buy', 'open', 'street'].includes(msg.action)) return null;
  if (!ID_RE.test(String(msg.requestId || '')) || !isPublicJwk(msg.publicKey)) return null;
  // The street is every shop, so it names none.
  if (msg.action === 'street') return { action: 'street', requestId: msg.requestId, shopId: '', publicKey: msg.publicKey };
  if (!ID_RE.test(String(msg.shopId || ''))) return null;
  const out = { action: msg.action, requestId: msg.requestId, shopId: msg.shopId, publicKey: msg.publicKey };
  if (msg.action === 'buyers' || msg.action === 'open') return out;

  const b = msg.body;
  if (!b || typeof b !== 'object' || !ID_RE.test(String(b.buyerEntityId || ''))) return null;
  if (!Array.isArray(b.items) || b.items.length < 1 || b.items.length > MAX_BASKET_LINES) return null;
  const items = [];
  for (const it of b.items) {
    const relationId = Number(it?.relationId);
    const quantity = Number(it?.quantity);
    if (!Number.isInteger(relationId) || relationId <= 0) return null;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_LINE_QTY) return null;
    items.push({ relationId, quantity });
  }
  out.body = { buyerEntityId: b.buyerEntityId, items };
  return out;
}

/**
 * Check the GM's answer to a buying request, once decrypted, before the
 * player's widget reads it. Returns `{requestId, toUserId, status, body,
 * goods?}`, or null.
 */
export function sanitizeShopBuyReply(msg, maxChars = MAX_REPLY_CHARS) {
  if (!msg || typeof msg !== 'object' || msg.type !== SHOP_ROOM_MESSAGE || msg.action !== 'reply') return null;
  if (!ID_RE.test(String(msg.requestId || '')) || typeof msg.toUserId !== 'string') return null;
  const status = Number(msg.status);
  if (!Number.isInteger(status) || status < 200 || status > 599) return null;
  if (!msg.body || typeof msg.body !== 'object' || Array.isArray(msg.body)) return null;
  if (JSON.stringify(msg.body).length > Math.min(maxChars, MAX_STREET_CHARS)) return null;
  const out = { requestId: msg.requestId, toUserId: msg.toUserId, status, body: msg.body };
  if (msg.goods !== undefined) {
    if (!Array.isArray(msg.goods) || msg.goods.length > MAX_GOODS) return null;
    out.goods = msg.goods.filter((g) => g && typeof g === 'object' && !Array.isArray(g));
  }
  return out;
}

/**
 * The GM's chat line for one sale: who bought what, where, and what it cost.
 * Plain text; the caller escapes it.
 *
 * `moneyLeft` is the character's money in the sheet's own field, not the
 * listing's coin, so it is labelled from the sheet: the purse text when
 * Chronicle sent one, gp when the sheet's money field is gp, and for a sale
 * with no `spent` (Draw Steel's Wealth, which is never charged) as Wealth. A
 * single-field sheet with another key is charged in the listing's coin, so
 * that coin labels it. `format(key, data)` resolves the CHRONICLE.ShopRoom
 * sale strings.
 */
export function describeSale({ who, character, shop, items, goods, result, moneyKey, format }) {
  const names = new Map((goods || []).map((g) => [String(g.id), g.targetEntityName || g.metadata?.custom_name || 'item']));
  const list = (items || []).map((it) => `${it.quantity}× ${names.get(String(it.relationId)) || 'item'}`).join(', ');
  const cost = result?.spent != null ? ` for ${result.spent} ${result.currency || ''}`.trimEnd() : '';
  let left = '';
  if (result?.purseLeft) {
    left = ` ${format('SaleLeft', { character, amount: result.purseLeft })}`;
  } else if (result?.moneyLeft != null) {
    if (result.spent == null) {
      left = ` ${format('SaleWealth', { character, amount: result.moneyLeft })}`;
    } else {
      const coin = moneyKey === 'gp' ? 'gp' : (result.currency || '');
      left = ` ${format('SaleLeft', { character, amount: `${result.moneyLeft} ${coin}`.trimEnd() })}`;
    }
  }
  if (left && result?.change) left += ` ${format('SaleChange', { change: result.change })}`;
  const by = who && who !== character ? ` (${who})` : '';
  return `${character}${by} bought ${list || 'goods'} at ${shop}${cost}.${left}`;
}
