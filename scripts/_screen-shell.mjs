/**
 * Chronicle Sync - the one screen's choices (pure)
 *
 * One screen, for the Director and for players, worn in three sizes: a slim
 * bar (whose turn order slides down in a fight), a side panel that can also
 * stand loose on the map, and the full screen. What each person keeps on it
 * and how it looks is theirs alone, one record per role, because a browser
 * can be the GM's today and a player's tomorrow. These helpers work on plain
 * values: the record, the ids of the panels that are available now, and a few
 * facts about the table. tools/test-screen-shell.mjs pins them.
 */

export const SIZES = Object.freeze(['bar', 'side', 'loose', 'full']);
export const LOOKS = Object.freeze(['quiet', 'glass', 'leather']);
export const FILLS = Object.freeze(['auto', 'template', 'hand']);
/** Each full-screen layout by key; a new one is added here and in LAYOUTS of screen-full.mjs. */
export const FULLS = Object.freeze(['dial', 'horizon', 'leaves']);

/** The ready-made bars, by role. An id that is not available is passed over. */
export const TEMPLATES = Object.freeze({
  gm: Object.freeze([
    Object.freeze({ key: 'table', ids: ['world', 'party', 'trackers', 'cards', 'dice'] }),
    Object.freeze({ key: 'fights', ids: ['hurt', 'trackers', 'rules', 'dice', 'cards'] }),
    Object.freeze({ key: 'exploring', ids: ['world', 'trackers', 'quests', 'mysteries', 'notes'] }),
    Object.freeze({ key: 'talking', ids: ['cast', 'notes', 'reveal', 'quests'] }),
  ]),
  player: Object.freeze([
    Object.freeze({ key: 'hero', ids: ['me', 'abil', 'cards', 'dice'] }),
    Object.freeze({ key: 'exploring', ids: ['me', 'world', 'quest', 'mysteries', 'notes'] }),
    Object.freeze({ key: 'between', ids: ['me', 'craft', 'stash', 'quest', 'shops'] }),
  ]),
});

/** What the side list starts with, in order; the rest waits under More. */
export const LISTS = Object.freeze({
  gm: Object.freeze(['party', 'fight', 'trackers', 'rules', 'reveal', 'notes', 'cards', 'dice', 'askroll', 'tables', 'cast', 'stashes', 'waiting', 'night', 'adventures', 'worldturn', 'mysteries']),
  player: Object.freeze(['fight', 'me', 'abil', 'party', 'cards', 'dice', 'quest', 'notes', 'letters', 'stash', 'craft', 'trk', 'rules', 'shops', 'mysteries', 'cuts']),
});

export const roleOf = (gm) => (gm ? 'gm' : 'player');

const ids = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && /^[a-z][\w:-]{0,80}$/i.test(x)))] : []);
const oneOf = (v, list) => (list.includes(v) ? v : list[0]);
const num = (v) => (Number.isFinite(v) ? Math.round(v) : null);
const spot = (v) => (v && num(v.x) !== null && num(v.y) !== null ? { x: num(v.x), y: num(v.y) } : null);

/** One role's record with every field present, whatever was stored. */
export function cleanScreen(raw, role = 'gm') {
  const r = raw && typeof raw === 'object' ? raw : {};
  const size = oneOf(r.size, SIZES);
  const n = TEMPLATES[role].length;
  return {
    size,
    // Where the full screen goes back to when it is left.
    back: r.back === 'full' ? 'bar' : oneOf(r.back, SIZES),
    folded: !!r.folded,
    look: oneOf(r.look, LOOKS),
    full: oneOf(r.full, FULLS),
    fill: oneOf(r.fill, FILLS),
    template: Number.isInteger(r.template) && r.template >= 0 && r.template < n ? r.template : 0,
    keep: ids(r.keep),
    never: ids(r.never),
    bar: ids(r.bar),
    list: Array.isArray(r.list) ? ids(r.list) : [...LISTS[role]],
    off: ids(r.off),
    // What stands open at the side from the start: who the screen is about.
    open: r.open ? ids(r.open) : role === 'player' ? ['me', 'party'] : ['party'],
    barAt: spot(r.barAt),
    looseAt: spot(r.looseAt),
  };
}

/**
 * What a bar that fills itself shows: what matters right now, in a steady
 * order. What the person added always shows and what they took off never does.
 * @param {{gm: boolean, fight: boolean, hurt: boolean, cards: boolean, waiting: boolean}} now
 */
export function rightNow(role, now = {}) {
  const has = (on, id) => (on ? [id] : []);
  if (role === 'player') {
    return ['me', ...(now.fight ? ['abil', 'rules'] : ['world', 'quest']), ...has(now.cards, 'cards'), 'dice'];
  }
  return ['world', 'trackers', ...has(now.hurt, 'hurt'), ...(now.fight ? ['rules'] : ['fight']), ...has(now.waiting, 'waiting'), ...has(now.cards, 'cards'), 'dice'];
}

/** The ids on the bar, in order, of those available now. */
export function onBar(screen, role, now, available) {
  const all = new Set(available);
  const list = screen.fill === 'auto'
    ? [...rightNow(role, now), ...screen.keep].filter((id) => !screen.never.includes(id))
    : screen.fill === 'template' ? TEMPLATES[role][screen.template].ids : screen.bar;
  return [...new Set(list)].filter((id) => all.has(id));
}

/** A change to a template bar makes it the person's own; the rest keep their mode. */
function owned(screen, shown) {
  return screen.fill === 'template' ? { ...screen, fill: 'hand', bar: [...shown] } : screen;
}

/** Put a piece on the bar. `shown` is what the bar holds now. */
export function addPiece(screen, id, shown) {
  const s = owned(screen, shown);
  if (s.fill === 'auto') return { ...s, keep: [...s.keep.filter((x) => x !== id), id], never: s.never.filter((x) => x !== id) };
  return { ...s, bar: [...s.bar.filter((x) => x !== id), id] };
}

/** Take a piece off the bar; on a bar that fills itself it stays off. */
export function removePiece(screen, id, shown) {
  const s = owned(screen, shown);
  if (s.fill === 'auto') return { ...s, never: [...s.never.filter((x) => x !== id), id], keep: s.keep.filter((x) => x !== id) };
  return { ...s, bar: s.bar.filter((x) => x !== id) };
}

/** Choose how the bar fills; going by hand starts from what it shows. */
export function setFill(screen, fill, shown) {
  if (!FILLS.includes(fill) || fill === screen.fill) return screen;
  return fill === 'hand' ? { ...screen, fill, bar: [...shown] } : { ...screen, fill };
}

/** Choose a template: it is the bar, or what a bar by hand starts again from. */
export function setTemplate(screen, role, n) {
  const tpl = TEMPLATES[role][n];
  if (!tpl) return screen;
  return screen.fill === 'hand' ? { ...screen, bar: [...tpl.ids] } : { ...screen, fill: 'template', template: n };
}

/** `list` with `id` standing where `over` stands now. */
export function moveTo(list, id, over) {
  const to = list.indexOf(over);
  if (to < 0 || !list.includes(id) || id === over) return list;
  const rest = list.filter((x) => x !== id);
  return [...rest.slice(0, to), id, ...rest.slice(to)];
}

/** The side list now: the fight comes first while one runs, and never while editing. */
export function sideList(screen, { fight = false, edit = false, available = [] } = {}) {
  const list = screen.list.filter((id) => available.includes(id));
  return fight && !edit && list.includes('fight') ? ['fight', ...list.filter((id) => id !== 'fight')] : list;
}

/** What is available but not in the side list, in the order offered. */
export function restOf(screen, available) {
  return available.filter((id) => !screen.list.includes(id));
}

/**
 * How many pieces fit: all of them, or as many as leave room for "+N".
 * @param {number[]} widths
 * @param {number} room
 * @param {number} more - the width of the "+N" piece
 */
export function fitCount(widths, room, more) {
  const sum = (n) => widths.slice(0, n).reduce((a, b) => a + b, 0);
  if (sum(widths.length) <= room) return widths.length;
  let n = widths.length;
  while (n > 0 && sum(n) + more > room) n -= 1;
  return n;
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(Math.max(lo, hi), v));

/** Where a panel hangs from the bar: under it, or above it when there is no room below. */
export function hangAt({ bar, anchor, width, height, view, left = 0, right = view.width }) {
  const below = view.height - (bar.top + bar.height);
  const up = below < Math.min(height, 260) && bar.top > below;
  return {
    up,
    x: Math.round(clamp(anchor.left, left + 6, right - width - 6)),
    y: Math.round(up ? bar.top + 1 : bar.top + bar.height - 1),
    max: Math.round(Math.max(160, (up ? bar.top : below) - 12)),
  };
}

/**
 * Where a line of the side list folds its panel out: over the map on the side
 * with room, level with its line but always whole on the screen.
 */
export function leafAt({ panel, rowTop, width, height, view, left = 0 }) {
  const before = panel.left - width >= left;
  return {
    side: before ? 'left' : 'right',
    x: Math.round(before ? panel.left - width + 1 : Math.min(panel.left + panel.width - 1, view.width - width)),
    y: Math.round(clamp(rowTop - 8, 8, view.height - height - 8)),
    max: Math.round(view.height - 16),
  };
}

/**
 * Where something asked of a player stands while another panel is open: beside
 * that panel, on the side with more room, or low in the middle when neither
 * side has any.
 */
export function asideAt({ panel, width, height, view, left = 0, right = view.width }) {
  const before = panel.left - left;
  const after = right - (panel.left + panel.width);
  if (Math.max(before, after) >= width + 16) {
    return {
      x: Math.round(after >= before ? panel.left + panel.width + 8 : panel.left - width - 8),
      y: Math.round(clamp(panel.top, 8, view.height - height - 8)),
    };
  }
  return { x: Math.round(clamp((left + right - width) / 2, left + 8, right - width - 8)), y: Math.round(Math.max(8, view.height - height - 24)) };
}

/** Where an ask stands on the map by itself: in the top right, and clear of the turn order floating there. */
export function askSpot({ ribbon, width, height, view, right = view.width }) {
  const x = Math.round(right - width - 8);
  const y = 60;
  const over = ribbon && ribbon.left < x + width && ribbon.right > x && ribbon.top < y + height + 8 && ribbon.bottom > y - 8;
  if (!over) return { x, y };
  const below = ribbon.bottom + 8;
  return { x, y: Math.round(below + height + 8 <= view.height ? below : Math.max(8, ribbon.top - height - 8)) };
}

/**
 * The faces round the dial: whoever acts stands at the top, and the rest
 * follow clockwise. Out of a fight the heroes sit across the upper half.
 * @returns {{x: number, y: number}[]} offsets from the centre, in radii
 */
export function dialSpots(n, at = -1) {
  if (!n) return [];
  if (at < 0) {
    const arc = Math.min(200, 50 * (n - 1));
    return Array.from({ length: n }, (_, i) => point(n === 1 ? -90 : -90 - arc / 2 + (arc * i) / (n - 1)));
  }
  return Array.from({ length: n }, (_, i) => point(-90 + ((i - at) * 360) / n));
}

function point(deg) {
  const a = (deg * Math.PI) / 180;
  return { x: Math.cos(a), y: Math.sin(a) };
}

/** Half Stamina or less, and still up: what the bar calls hurt. */
export function isHurt(stamina) {
  const max = Number(stamina?.max) || 0;
  const v = Number(stamina?.value);
  return max > 0 && Number.isFinite(v) && v <= Math.floor(max / 2);
}

/** The one most hurt, as a share of their Stamina, or null. */
export function mostHurt(people) {
  const hurt = people.filter((p) => isHurt(p.stamina));
  return hurt.sort((a, b) => a.stamina.value / a.stamina.max - b.stamina.value / b.stamina.max)[0] ?? null;
}

/**
 * Who has a hand up: everyone who raised theirs, oldest first, then anyone who
 * raised it only in the fight's order.
 * @param {{id: string, name: string, active: boolean, gm: boolean, at: number|null, actorId: string|null}[]} users
 * @param {string[]} fightActors - actors whose hand is up in the running fight
 */
export function handsUp(users, fightActors = []) {
  const up = users.filter((u) => u.active && !u.gm && Number.isFinite(u.at) && u.at > 0).sort((a, b) => a.at - b.at);
  const seen = new Set(up.map((u) => u.actorId).filter(Boolean));
  return [
    ...up.map((u) => ({ key: `u:${u.id}`, userId: u.id, actorId: u.actorId })),
    ...fightActors.filter((id) => !seen.has(id)).map((id) => ({ key: `a:${id}`, userId: null, actorId: id })),
  ];
}

// ---- What the full screen holds ---------------------------------------------------

/** The full screen's corner that swaps between several panels. */
export const SWAP = Object.freeze(['rules', 'cards', 'dice', 'notes']);

const gmFull = {
  dial: (f) => (f ? [['acting', 'fight'], ['swap', 'trackers']] : [['fight', 'trackers', 'reveal'], ['swap']]),
  horizon: (f, tab) => ({
    play: [['cards'], ['dice']],
    world: [['quests'], ['worldturn'], ['mysteries'], ['cast', 'stashes']],
  }[tab] ?? (f ? [['acting'], ['fight', 'trackers'], ['rules'], ['party']] : [['fight', 'trackers'], ['reveal'], ['rules'], ['waiting', 'cast']])),
  leaves: (f) => (f ? [['fight', 'trackers'], ['acting', 'party'], ['swap']] : [['fight', 'trackers', 'reveal'], ['party'], ['swap']]),
};
const playerFull = {
  dial: (f) => (f ? [['turn', 'me'], ['swap', 'party']] : [['me', 'abil'], ['swap', 'quest']]),
  horizon: (f, tab) => ({
    play: [['cards'], ['dice']],
    world: [['quest', 'letters'], ['stash', 'craft'], ['mysteries', 'shops'], ['cuts']],
  }[tab] ?? (f ? [['turn'], ['party', 'trk'], ['rules']] : [['abil'], ['quest', 'mysteries'], ['notes', 'trk'], ['rules']])),
  leaves: (f) => (f ? [['me', 'abil'], ['turn', 'party'], ['swap']] : [['me', 'abil'], ['party', 'quest', 'trk'], ['swap']]),
};

/**
 * The full screen's columns: for each, the panels it holds, of those
 * available and not taken off. `swap` is the corner that changes.
 * @returns {string[][]}
 */
export function fullColumns(screen, role, { fight = false, tab = 'now', available = [] } = {}) {
  const cols = (role === 'gm' ? gmFull : playerFull)[screen.full](fight, tab);
  return cols.map((ids) => ids.filter((id) => !screen.off.includes(id) && (id === 'swap' || available.includes(id))));
}

/** The swapping corner's tabs: the usual ones, with whatever else was picked from More. */
export function swapTabs(available, picked = '') {
  const base = SWAP.filter((id) => available.includes(id));
  return picked && !base.includes(picked) && available.includes(picked) ? [...base, picked] : base;
}
