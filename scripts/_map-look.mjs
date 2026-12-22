/**
 * How a Chronicle map looks, resolved for the module's viewer: the frame
 * around it, the pin shape, size and name display, and each marker's icon.
 *
 * Chronicle stores per-map choices in the map row's `display_settings`
 * (absent means "follow the campaign"); the campaign frame and the icon
 * catalog come from `GET /maps/look`. Everything here is a closed set: a
 * value Chronicle may add later, or anything malformed, falls back to the
 * default rather than reaching the DOM.
 */

/** Chronicle's frames, in its gallery order; the first is the default. */
export const FRAMES = Object.freeze([
  'atlas', 'arcane', 'old', 'modern', 'futuristic', 'gilded',
  'blueprint', 'stone', 'verdant', 'illuminated', 'corkboard', 'terminal',
]);
export const DEFAULT_FRAME = 'atlas';

/** Chronicle's pin shapes, in its settings order; the first is the default. */
export const PIN_STYLES = Object.freeze(['drop', 'seal', 'flag', 'dot', 'shield', 'tack', 'diamond', 'plaque']);
/**
 * Chronicle's pin finishes, in its settings order; the first is the default.
 * Every one but flat is drawn by Chronicle's own map_pin_looks.js, copied
 * into vendor/chronicle/ (see _pin-finish.mjs); flat uses PIN_STYLES.
 */
export const PIN_FINISHES = Object.freeze(['piece', 'enamel', 'medal', 'stamp', 'metal', 'flat']);
const PIN_SIZES = ['s', 'm', 'l'];
/** Chronicle's pin kinds; a map may rename and recolour them, never add one. */
const PIN_KINDS = ['location', 'city', 'town', 'party', 'danger', 'treasure', 'quest', 'note'];
const PIN_LABELS = ['always', 'hover', 'never'];

/** Chronicle's fallback icon for a marker with none, or one it doesn't know. */
export const DEFAULT_MARKER_ICON = 'fa-map-pin';

/**
 * Parse `display_settings` as it arrives: an object, its JSON string, or
 * nothing.
 * @param {*} raw
 * @returns {object}
 * @private
 */
function _parseDisplay(raw) {
  let v = raw;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return {}; }
  }
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function _oneOf(v, allowed, fallback) {
  return allowed.includes(v) ? v : fallback;
}

/**
 * A map's renamed and recoloured pin kinds, only what it changed.
 * @private
 */
function _kinds(raw) {
  const out = {};
  for (const id of PIN_KINDS) {
    const k = raw && typeof raw === 'object' ? raw[id] : null;
    const label = typeof k?.label === 'string'
      ? Array.from(k.label.replace(/\p{Cc}/gu, '').trim()).slice(0, 30).join('').trim() : '';
    const color = typeof k?.color === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(k.color) ? k.color : '';
    if (label || color) out[id] = { ...(label && { label }), ...(color && { color }) };
  }
  return Object.keys(out).length ? { kinds: out } : {};
}

/** The map's grid overlay, when it has one. @private */
function _grid(raw) {
  if (raw?.type !== 'square' && raw?.type !== 'hex') return {};
  const within = (v, lo, hi, fallback) => (Number.isFinite(v) && v > 0 ? Math.min(hi, Math.max(lo, v)) : fallback);
  return { grid: { type: raw.type, size: within(raw.size, 10, 300, 50), strength: within(raw.strength, 5, 80, 30) } };
}

/**
 * Resolve a map's look. Mirrors Chronicle's `ResolveDisplay`: a map's own
 * frame wins, else the campaign's; tint is on unless the map turned it off.
 * @param {*} displaySettings the map row's `display_settings`
 * @param {string} [campaignFrame] from `GET /maps/look`
 * @returns {{ frame: string, tint: boolean, pinFinish: string, pinStyle: string, pinSize: string, pinLabels: string,
 *   kinds?: Object<string, {label?: string, color?: string}>, grid?: {type: string, size: number, strength: number} }}
 */
export function resolveMapLook(displaySettings, campaignFrame) {
  const d = _parseDisplay(displaySettings);
  const frame = d.frame && typeof d.frame === 'object' ? d.frame : {};
  const pins = d.pins && typeof d.pins === 'object' ? d.pins : {};
  const campaign = _oneOf(campaignFrame, FRAMES, DEFAULT_FRAME);
  return {
    frame: _oneOf(frame.style, FRAMES, campaign),
    tint: frame.tint !== false,
    pinFinish: _oneOf(pins.finish, PIN_FINISHES, 'piece'),
    pinStyle: _oneOf(pins.style, PIN_STYLES, 'drop'),
    pinSize: _oneOf(pins.size, PIN_SIZES, 'm'),
    pinLabels: _oneOf(pins.labels, PIN_LABELS, 'hover'),
    ..._kinds(d.kinds),
    ..._grid(d.grid),
  };
}

/**
 * Re-check a look read back from page flags (anyone with write access to
 * the page could have edited it) against the same closed sets.
 * @param {*} look a `resolveMapLook` result, or nothing
 */
export function sanitizeLook(look) {
  const l = look && typeof look === 'object' ? look : {};
  return {
    frame: _oneOf(l.frame, FRAMES, DEFAULT_FRAME),
    tint: l.tint !== false,
    pinFinish: _oneOf(l.pinFinish, PIN_FINISHES, 'piece'),
    pinStyle: _oneOf(l.pinStyle, PIN_STYLES, 'drop'),
    pinSize: _oneOf(l.pinSize, PIN_SIZES, 'm'),
    pinLabels: _oneOf(l.pinLabels, PIN_LABELS, 'hover'),
    ..._kinds(l.kinds),
    ..._grid(l.grid),
  };
}

/**
 * The Font Awesome class to draw for a marker. Chronicle's catalog is the
 * contract (`icons` from `GET /maps/look`); without it, any well-formed
 * `fa-` class is accepted, since Foundry ships the full icon set.
 * @param {*} icon the marker's `icon`
 * @param {Set<string>|null} [catalog] canonical icon ids, when known
 * @returns {string}
 */
export function markerIconClass(icon, catalog = null) {
  if (typeof icon !== 'string' || !/^fa-[a-z0-9-]{1,40}$/.test(icon)) return DEFAULT_MARKER_ICON;
  if (catalog && catalog.size && !catalog.has(icon)) return DEFAULT_MARKER_ICON;
  return icon;
}

/**
 * Normalise the `GET /maps/look` answer into what the sync stores. Returns
 * null for anything that isn't the expected object (an older Chronicle
 * answers 404), so callers keep their defaults.
 * @param {*} resp
 * @returns {{ campaignFrame: string, icons: string[], iconCatalog: {id: string, label: string, category: string}[] }|null}
 */
export function parseMapLook(resp) {
  if (!resp || typeof resp !== 'object' || Array.isArray(resp)) return null;
  const iconCatalog = Array.isArray(resp.icons)
    ? resp.icons
      .filter((i) => typeof i?.id === 'string' && /^fa-[a-z0-9-]{1,40}$/.test(i.id))
      .map((i) => ({
        id: i.id,
        label: _shortText(i.label) || i.id.slice(3),
        category: _shortText(i.category) || 'Other',
      }))
    : [];
  return {
    campaignFrame: _oneOf(resp.campaign_frame, FRAMES, DEFAULT_FRAME),
    icons: iconCatalog.map((i) => i.id),
    iconCatalog,
  };
}

/** A label from Chronicle, trimmed and capped; '' when not a string. */
function _shortText(v) {
  return typeof v === 'string' ? v.trim().slice(0, 40) : '';
}

/**
 * Chronicle's icon catalog grouped for the marker window's picker, in
 * Chronicle's own order (groups by first appearance).
 * @param {{id: string, label: string, category: string}[]} catalog
 * @returns {{category: string, icons: {id: string, label: string}[]}[]}
 */
export function groupIconCatalog(catalog) {
  const groups = new Map();
  for (const i of catalog || []) {
    if (!groups.has(i.category)) groups.set(i.category, []);
    groups.get(i.category).push({ id: i.id, label: i.label });
  }
  return Array.from(groups, ([category, icons]) => ({ category, icons }));
}

/**
 * The picture to show for a map in the sync window: the page's own picture,
 * which for a shadowed map is the stored player copy. A Foundry-relative
 * path is used as is; a full URL only when it is on the Chronicle host.
 * @param {*} src the map page's `src`
 * @param {(url: string) => boolean} isAllowedHost
 * @returns {string} '' when there is nothing safe to show
 */
export function mapThumbSrc(src, isAllowedHost) {
  if (typeof src !== 'string' || !src) return '';
  if (/^https?:\/\//i.test(src)) return isAllowedHost(src) ? src : '';
  // Any other scheme, a protocol-relative URL, or a step up out of Foundry's
  // data folder is not a stored picture.
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//') || src.split(/[\\/]/).includes('..')) return '';
  return src;
}

/* ------------------------------------------------------------------
   Pin shapes: the same SVGs Chronicle draws around a marker's icon.
   Metrics are per shape because each one's map point is elsewhere.
   ------------------------------------------------------------------ */

const PIN_SCALE = { s: 0.75, m: 1, l: 1.35 };
// cx, cy: where the icon sits in the 30x38 box; fs: icon size; ax, ay: the
// map point (the tip of a drop, the foot of a flag, the middle of a dot or
// a diamond).
const PIN_SHAPE = {
  drop: { cx: 15, cy: 15, fs: 12, ax: 15, ay: 37 },
  seal: { cx: 15, cy: 22, fs: 12, ax: 15, ay: 37 },
  flag: { cx: 17, cy: 11, fs: 8, ax: 8, ay: 37 },
  dot: { cx: 15, cy: 19, fs: 11, ax: 15, ay: 19 },
  shield: { cx: 15, cy: 15, fs: 11, ax: 15, ay: 37 },
  tack: { cx: 15, cy: 11, fs: 10, ax: 15, ay: 37 },
  diamond: { cx: 15, cy: 19, fs: 10, ax: 15, ay: 19 },
  plaque: { cx: 15, cy: 15, fs: 12, ax: 15, ay: 37 },
};

/**
 * Box size, anchor and icon placement for a pin, in CSS pixels.
 * @param {string} style
 * @param {string} size
 */
export function pinMetrics(style, size) {
  const k = PIN_SCALE[size] || 1;
  const sh = PIN_SHAPE[style] || PIN_SHAPE.drop;
  return {
    w: 30 * k, h: 38 * k, ax: sh.ax * k, ay: sh.ay * k,
    icoX: sh.cx * k, icoY: sh.cy * k, icoSize: sh.fs * k,
  };
}

/**
 * The pin shape as SVG markup. `color` must already be a validated hex
 * colour (the viewer's `_safeColor`); a hidden pin gets a dashed outline.
 * @param {string} style
 * @param {string} color
 * @param {boolean} dashed
 * @returns {string}
 */
export function pinShapeSvg(style, color, dashed) {
  const c = /^#[0-9a-fA-F]{3,8}$/.test(color) ? color : '#0d9488';
  const dash = dashed ? ' stroke-dasharray="3 2"' : '';
  const open = '<svg viewBox="0 0 30 38" aria-hidden="true">';
  if (style === 'seal') return `${open}<path d="M15 34v4" stroke="${c}" stroke-width="2"/><circle cx="15" cy="22" r="12" fill="${c}" stroke="#fff" stroke-width="2"${dash}/><circle cx="15" cy="22" r="8" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="1.2"/></svg>`;
  if (style === 'flag') return `${open}<path d="M8 37V4" stroke="#3b2f1e" stroke-width="2.4"/><path d="M9 5h17l-4 6 4 6H9z" fill="${c}" stroke="#fff" stroke-width="1.5"${dash}/></svg>`;
  if (style === 'dot') return `${open}<circle cx="15" cy="19" r="10" fill="${c}" stroke="#fff" stroke-width="2.5"${dash}/></svg>`;
  if (style === 'shield') return `${open}<path d="M3 4h24v13c0 9.5-6.5 15.5-12 20-5.5-4.5-12-10.5-12-20z" fill="${c}" stroke="#fff" stroke-width="2" stroke-linejoin="round"${dash}/><path d="M6.5 7.5h17v9.5c0 7-4.5 11.5-8.5 15-4-3.5-8.5-8-8.5-15z" fill="none" stroke="rgba(255,255,255,.5)" stroke-width="1.1"/></svg>`;
  if (style === 'tack') return `${open}<path d="M15 20v17" stroke="#4b5563" stroke-width="2.2" stroke-linecap="round"/><circle cx="15" cy="11" r="10" fill="${c}" stroke="#fff" stroke-width="2"${dash}/><path d="M8.5 8a7.5 7.5 0 016-4.2" fill="none" stroke="rgba(255,255,255,.6)" stroke-width="1.6" stroke-linecap="round"/></svg>`;
  if (style === 'diamond') return `${open}<path d="M15 6l13 13-13 13L2 19z" fill="${c}" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"${dash}/></svg>`;
  if (style === 'plaque') return `${open}<path d="M7 3h16a4 4 0 014 4v16a4 4 0 01-4 4h-3.5L15 37l-4.5-10H7a4 4 0 01-4-4V7a4 4 0 014-4z" fill="${c}" stroke="#fff" stroke-width="2" stroke-linejoin="round"${dash}/></svg>`;
  return `${open}<path d="M15 37s-12-12.5-12-22a12 12 0 0124 0c0 9.5-12 22-12 22z" fill="${c}" stroke="#fff" stroke-width="2"${dash}/></svg>`;
}

/** A map name as whole characters, so a letter outside the basic plane is never cut in half. */
function _titleChars(title) {
  return Array.from(String(title || '').trim());
}

/** The frame's title-plate initial (the wax seal on Old, the painted letter on Illuminated). */
export function frameInitial(title) {
  const ch = _titleChars(title)[0];
  return ch ? ch.toUpperCase() : 'M';
}

/** The map's name after its first letter, which Illuminated paints large beside it. */
export function frameRest(title) {
  return _titleChars(title).slice(1).join('');
}
