/**
 * Pure helpers for the painted shops: which of Chronicle's files draw them,
 * the check on a street before it is drawn, what players are sent of one
 * shop's outside, and the calendar's hour and weather for the scene behind.
 * Unit-tested by tools/test-shop-street.mjs.
 */

/** Chronicle's street widget and what it draws with, in load order. shop_room_live.js draws the sky and weather for the long rooms too. */
export const SHOP_STREET_FILES = [
  'sky_world.js', 'sky_looks.js', 'shop_facades.js', 'shop_storefront_architecture.js',
  'shop_storefront.js', 'shop_front_painted.js', 'shop_room_live.js', 'shop_street.js',
];

/** Chronicle lists at most 300 shops and caps a storefront at 6 KiB; these sit well above that. */
const MAX_SHOPS = 500;
const MAX_FRONT_CHARS = 16 * 1024;
export const MAX_STREET_CHARS = 4 * 1024 * 1024;
const ID_RE = /^[A-Za-z0-9-]{1,64}$/;
const WORD_RE = /^[a-z]{1,20}$/;

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v) => String(v ?? '').slice(0, 200);
const word = (v) => (typeof v === 'string' && WORD_RE.test(v) ? v : '');
const id = (v) => (ID_RE.test(String(v ?? '')) ? String(v) : '');

/** The address the vendored street widget reads, for one shop or for them all. */
export function streetEndpoint(campaignId, shopId = '') {
  const base = `/campaigns/${encodeURIComponent(campaignId)}/armory/shops/street`;
  return shopId ? `${base}?shop=${encodeURIComponent(shopId)}` : base;
}

function cleanFront(raw) {
  if (!isObject(raw) || JSON.stringify(raw).length > MAX_FRONT_CHARS) return {};
  const front = { ...raw };
  if (front.dealer !== undefined) {
    const d = front.dealer;
    if (isObject(d)) front.dealer = { figure: word(d.figure) || 'pedlar', when: word(d.when) || 'always', ...(id(d.by) ? { by: id(d.by) } : {}) };
    else delete front.dealer;
  }
  return front;
}

function cleanLook(raw) {
  if (!isObject(raw)) return null;
  const look = { follow: raw.follow !== false };
  for (const k of ['place', 'weather', 'hour']) if (word(raw[k])) look[k] = raw[k];
  return look;
}

/**
 * A street from Chronicle or from the GM's client, cut to what the widget
 * draws. Null when it isn't one, or when it holds no shop. A shop keeps no
 * address: `withPageLinks` gives it one on the client that shows it.
 */
export function sanitizeStreet(raw, { allowEmpty = false } = {}) {
  if (!isObject(raw) || !Array.isArray(raw.shops)) return null;
  const shops = [];
  for (const s of raw.shops.slice(0, MAX_SHOPS)) {
    if (!isObject(s) || !id(s.id)) continue;
    shops.push({ id: id(s.id), name: text(s.name) || 'Shop', townId: id(s.townId), townName: text(s.townName), url: '', front: cleanFront(s.front) });
  }
  if (!shops.length && !allowEmpty) return null;
  const looks = {};
  for (const town of new Set(shops.map((s) => s.townId))) {
    const look = isObject(raw.looks) && Object.hasOwn(raw.looks, town) ? cleanLook(raw.looks[town]) : null;
    if (look) looks[town] = look;
  }
  return { open: raw.open !== false, truncated: raw.truncated === true || raw.shops.length > MAX_SHOPS, shops, looks };
}

/**
 * What players are sent of a shop the GM shows them: that shop's own
 * building and the scene behind it. The GM's copy can hold what players may
 * not see (the town's name, a dealer beside it, the shop a dealer stands by),
 * and none of that is needed to draw the one building.
 */
export function outsideForPlayers(view, shopId) {
  const shop = view?.shops?.find((s) => s.id === shopId);
  if (!shop) return null;
  const front = { ...shop.front };
  if (front.dealer) front.dealer = { figure: front.dealer.figure, when: front.dealer.when };
  const look = view.looks?.[shop.townId || ''];
  return {
    open: view.open, truncated: false,
    shops: [{ id: shop.id, name: shop.name, townId: '', townName: '', url: '', front }],
    looks: look ? { '': { ...look } } : {},
  };
}

/** Give each shop its Chronicle page's address, for a click meant for a new tab. */
export function withPageLinks(view, apiUrl, campaignId) {
  const base = String(apiUrl || '').replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) return view;
  return { ...view, shops: view.shops.map((s) => ({ ...s, url: `${base}/campaigns/${encodeURIComponent(campaignId)}/entities/${s.id}` })) };
}

/**
 * The hour, weather and day of the module's calendar in the words the street
 * and the long rooms use, or null with no calendar. `cal` is `skyCalendar`'s
 * answer; `world` and `looks` are Chronicle's SkyWorld and SkyLooks. The sun
 * heights are the ones shop_street.js reads Chronicle's own calendar with.
 */
export function shopSky(cal, world, looks) {
  if (!cal || !world?.makeSkym) return null;
  const hour = world.hour24(cal, cal.current_hour || 0, cal.current_minute || 0);
  const alt = world.makeSkym(cal).sun(cal.current_year, cal.current_month, cal.current_day, hour).alt / (world.D2R || Math.PI / 180);
  return {
    like: cal.weather && looks?.spec ? String(looks.spec(cal.weather).like || '') : '',
    hour: alt > 4 ? 'day' : alt > -14 ? 'dusk' : 'night',
    day: [cal.current_year, cal.current_month, cal.current_day].join('-'),
  };
}
