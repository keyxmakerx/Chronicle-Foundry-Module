/**
 * Decides whether a Chronicle map marker, drawing, or token may be written
 * into the shared JournalEntry page flags Foundry syncs to every client
 * with observer access. There is no per-recipient delivery for page flags
 * — anything written there is readable by every observer via ordinary
 * flag/DOM inspection, not just the render path that is supposed to hide
 * it — so restricted data must stay out of the write itself.
 *
 * Markers and drawings share one restriction shape: `visibility`
 * (`everyone`/`dm_only`) plus an optional per-user `visibility_rules`
 * allow/deny list, traveling the wire as a JSON *string* (Chronicle's
 * `Marker.VisibilityRules`/`Drawing.VisibilityRules *string`), not a
 * nested object. Tokens instead carry one GM-only `is_hidden` boolean, no
 * per-user rules. In every case, parse failure or an unrecognized shape
 * (including a JSON array, which is not the `{allowed_users,
 * denied_users}` object the rules are) fails closed — excluded — matching
 * this repo's fail-closed rule for anything security-adjacent.
 *
 * Shadow areas (drawings with `drawing_type: "shadow"`) are Chronicle's way
 * of keeping part of a map secret from players. The module syncs with the
 * owner's key, so it receives everything under a shadow; the player copy
 * must drop it the same way Chronicle's own player views do.
 */

/**
 * True when a marker carries no restriction that would make it unsafe to
 * broadcast to every observer.
 * @param {object} marker
 * @returns {boolean}
 */
export function isMarkerSafeForPlayerFlags(marker) {
  return _isSafeByVisibilityRules(marker);
}

/**
 * True when a drawing carries no restriction that would make it unsafe to
 * broadcast to every observer. Drawings carry the same `visibility`/
 * `visibility_rules` fields as markers, and no `is_visible`/`is_hidden`
 * fields — those belong to layers and tokens respectively, not drawings.
 * @param {object} drawing
 * @returns {boolean}
 */
export function isDrawingSafeForPlayerFlags(drawing) {
  return _isSafeByVisibilityRules(drawing);
}

/**
 * Shared implementation for markers and drawings. Mirrors Chronicle's own
 * default-allow semantics (`VisibilityRules.Allows`): absent rules, or
 * present rules with both lists empty, are unrestricted; a non-empty
 * `allowed_users` or `denied_users` means *some* recipient must be
 * excluded, which a single shared flag write can't express — so the whole
 * item is excluded instead.
 * @param {object} item
 * @returns {boolean}
 * @private
 */
function _isSafeByVisibilityRules(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.visibility === 'dm_only') return false;

  const rules = _parseVisibilityRules(item.visibility_rules);
  if (rules === null) return true; // no rules at all: unrestricted, as today.
  if (rules === undefined) return false; // present but unparseable: fail closed.

  const denied = Array.isArray(rules.denied_users) ? rules.denied_users : [];
  const allowed = Array.isArray(rules.allowed_users) ? rules.allowed_users : [];
  return denied.length === 0 && allowed.length === 0;
}

/**
 * True when a token carries no restriction that would make it unsafe to
 * broadcast to every observer. Tokens have no per-user visibility rules —
 * `is_hidden` is Chronicle's single GM-only flag (`Token.IsHidden`, the
 * same field its own non-owner token listing excludes with `is_hidden =
 * FALSE`) — so anything short of a confirmed `is_hidden === false` fails
 * closed.
 * @param {object} token
 * @returns {boolean}
 */
export function isTokenSafeForPlayerFlags(token) {
  if (!token || typeof token !== 'object') return false;
  return token.is_hidden === false;
}

/**
 * True when a layer row may go to every observer. The owner's key gets the
 * map's GM layer too, which Chronicle leaves out of a player's listing; its
 * name is the GM's, so it fails closed.
 * @param {object} layer
 * @returns {boolean}
 */
export function isLayerSafeForPlayerFlags(layer) {
  if (!layer || typeof layer !== 'object') return false;
  return typeof layer.layer_type === 'string' && layer.layer_type !== 'gm';
}

/**
 * Parse the wire-format `visibility_rules` value into an object.
 * @param {*} raw
 * @returns {object|null|undefined} the parsed object, `null` when there is
 *   no restriction data at all, or `undefined` when `raw` is present but
 *   not a recognizable shape (caller fails closed on `undefined`). A JSON
 *   array — wire string or already-parsed — is not the `{allowed_users,
 *   denied_users}` shape and counts as unrecognized, not as an object.
 * @private
 */
function _parseVisibilityRules(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (Array.isArray(raw)) return undefined;
  if (typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return undefined;
  try {
    const parsed = JSON.parse(raw);
    if (parsed === null) return null; // JSON null means no rules, as Chronicle reads it.
    if (typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

/** Chronicle's drawing type for an area whose contents players must not get. */
export const SHADOW_DRAWING_TYPE = 'shadow';

/**
 * Parse a drawing's `points` (an array of `{x, y}` on the wire, or its JSON
 * string). Returns null for anything that is not an array of finite pairs.
 * @param {*} raw
 * @returns {{x: number, y: number}[]|null}
 * @private
 */
function _parsePoints(raw) {
  let pts = raw;
  if (typeof pts === 'string') {
    try { pts = JSON.parse(pts); } catch { return null; }
  }
  if (!Array.isArray(pts)) return null;
  const out = [];
  for (const p of pts) {
    const x = p?.x;
    const y = p?.y;
    if (typeof x !== 'number' || typeof y !== 'number' ||
        !Number.isFinite(x) || !Number.isFinite(y)) return null;
    out.push({ x, y });
  }
  return out;
}

/**
 * The boxes of every shadow drawing, in map percentages, corners ordered.
 * Mirrors Chronicle: a shadow is exactly two corners; anything else is not
 * an area (Chronicle refuses to store it).
 * @param {object[]} drawings
 * @returns {{minX: number, minY: number, maxX: number, maxY: number}[]}
 */
export function shadowAreasOf(drawings) {
  const areas = [];
  for (const d of drawings || []) {
    if (d?.drawing_type !== SHADOW_DRAWING_TYPE) continue;
    const pts = _parsePoints(d.points);
    if (!pts || pts.length !== 2) continue;
    areas.push({
      minX: Math.min(pts[0].x, pts[1].x),
      minY: Math.min(pts[0].y, pts[1].y),
      maxX: Math.max(pts[0].x, pts[1].x),
      maxY: Math.max(pts[0].y, pts[1].y),
    });
  }
  return areas;
}

/**
 * Is (x, y) under any shadow? Edges count as inside, so a pin on the
 * border is not left showing.
 * @private
 */
function _pointInAnyShadow(areas, x, y) {
  return areas.some((a) => x >= a.minX && x <= a.maxX && y >= a.minY && y <= a.maxY);
}

/**
 * True when a marker sits under a shadow. A marker with no usable position
 * is treated as hidden whenever any shadow exists (fail closed).
 * @param {object} marker
 * @param {object[]} areas from `shadowAreasOf`
 * @returns {boolean}
 */
export function isMarkerUnderShadow(marker, areas) {
  if (!areas.length) return false;
  const x = Number(marker?.x);
  const y = Number(marker?.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return true;
  return _pointInAnyShadow(areas, x, y);
}

/**
 * True when a non-shadow drawing lies wholly under shadows. One that only
 * touches a shadow stays, as on Chronicle, because hiding it would also hide
 * the part players may see. Unparseable points count as hidden.
 * @param {object} drawing
 * @param {object[]} areas from `shadowAreasOf`
 * @returns {boolean}
 */
export function isDrawingUnderShadow(drawing, areas) {
  if (!areas.length || drawing?.drawing_type === SHADOW_DRAWING_TYPE) return false;
  const pts = _parsePoints(drawing?.points);
  if (!pts) return true;
  if (pts.length === 0) return false;
  return pts.every((p) => _pointInAnyShadow(areas, p.x, p.y));
}

/**
 * The ids of a map's "gm" layers: what sits on one is the Director's, whatever
 * the item's own visibility says. `null` when the layer list is unknown, which
 * callers treat as "any layered item may be on a gm layer".
 * @param {*} layers
 * @returns {Set<string>|null}
 */
export function gmLayerIdsOf(layers) {
  if (!Array.isArray(layers)) return null;
  return new Set(layers.filter((l) => l?.layer_type === 'gm' && l.id != null).map((l) => String(l.id)));
}

/** True when the item sits on a gm layer, or on a layer that cannot be ruled out. */
function _onGmLayer(item, gmLayerIds) {
  const layer = item?.layer_id;
  if (layer === null || layer === undefined || layer === '') return false;
  return !(gmLayerIds instanceof Set) || gmLayerIds.has(String(layer));
}

/** Query and answer header that make Chronicle filter a map list for players. */
export const PLAYERS_AUDIENCE_QUERY = 'audience=players';
export const PLAYERS_AUDIENCE_HEADER = 'X-Chronicle-Audience';

/**
 * True when a list answer says Chronicle filtered it for players. An older
 * Chronicle ignores the query and answers the key's own (Director) view with
 * no such header, so the header, not a 200, is what proves the filter ran.
 * @param {{get?: function(string): (string|null)}|null} headers
 * @returns {boolean}
 */
export function isPlayersAudienceAnswer(headers) {
  return headers?.get?.(PLAYERS_AUDIENCE_HEADER) === 'players';
}

/**
 * Chronicle hides pins, drawings and tokens in unexplored hexes from players,
 * but the explored hexes are not on the key-authenticated API. The module can
 * only rely on that fog through a list Chronicle itself filtered for players;
 * for a list it did not (older Chronicle, or the fetch failed) a hex map, or
 * one not known to be square or gridless, gets nothing with a position.
 * @param {{hexGrid?: boolean}|null} meta the map's page meta
 * @param {boolean} [playersFiltered] the list came back filtered for players
 * @returns {boolean}
 */
export function hexFogUnreadable(meta, playersFiltered = false) {
  return !playersFiltered && meta?.hexGrid !== false;
}

/**
 * A pin's link to a page, kept only when players can open that page. The
 * owner's key gets the page's name and icon whatever its visibility, and
 * those would otherwise travel in the flags every player reads. Never
 * mutates the input.
 * @private
 */
function _withSafeLink(marker, pageVisible) {
  const id = marker?.entity_id;
  const linked = id !== null && id !== undefined && id !== '';
  const verified = linked && typeof pageVisible === 'function' && pageVisible(String(id)) === true;
  if (verified) return marker;
  if (!linked && !marker.entity_name && !marker.entity_icon) return marker;
  const { entity_id: _id, entity_name: _name, entity_icon: _icon, ...rest } = marker;
  return rest;
}

/**
 * The subset of a map's markers and drawings that may go into the page
 * flags every Foundry player can read: visibility rules first, then shadow
 * areas, gm layers and hex fog. Shadow drawings themselves stay out too,
 * since the viewer cannot draw them for players yet and their position alone
 * tells where the secret is. TODO(#118): pass them through once the viewer
 * draws the smoke. Kept pins lose the link fields of a page players cannot
 * open.
 * @param {object[]} markers
 * @param {object[]} drawings the map's full drawing list (GM view)
 * @param {object} [opts]
 * @param {Set<string>|null} [opts.gmLayerIds] from `gmLayerIdsOf`; absent or
 *   null means unknown, so layered drawings are left out
 * @param {object[]} [opts.areaDrawings] where the shadow areas are read from,
 *   when `drawings` is a list Chronicle already filtered (default: `drawings`)
 * @param {(entityId: string) => boolean} [opts.pageVisible] whether players can
 *   open a page; absent means no link is kept
 * @param {boolean} [opts.fogUnreadable] the hex fog cannot be read: nothing
 *   with a position is kept
 * @returns {{ markers: object[], drawings: object[] }}
 */
export function playerSafeMapItems(markers, drawings, { gmLayerIds = null, pageVisible, fogUnreadable = false, areaDrawings } = {}) {
  if (fogUnreadable) return { markers: [], drawings: [] };
  const areas = shadowAreasOf(areaDrawings ?? drawings);
  return {
    markers: (markers || []).filter(
      (m) => isMarkerSafeForPlayerFlags(m) && !isMarkerUnderShadow(m, areas)
    ).map((m) => _withSafeLink(m, pageVisible)),
    drawings: (drawings || []).filter(
      (d) => d?.drawing_type !== SHADOW_DRAWING_TYPE &&
        isDrawingSafeForPlayerFlags(d) && !isDrawingUnderShadow(d, areas) && !_onGmLayer(d, gmLayerIds)
    ),
  };
}

/**
 * Everything that goes into the player copy of a map's flags. Each list comes
 * from Chronicle's players answer when there is one (`players[kind]` an array:
 * hex fog, shadows and per-user rules already applied by Chronicle) and from
 * the Director's list otherwise; the module's own filters run on either. A
 * list with no players answer on a hex map is left empty, since the fog cannot
 * be applied here.
 * @param {{markers: object[], drawings: object[], tokens: object[], layers: object[]}} gm
 * @param {{markers?: object[]|null, drawings?: object[]|null, tokens?: object[]|null, layers?: object[]|null}|null} players
 * @param {{meta?: object|null, gmLayerIds?: Set<string>|null, pageVisible?: function(string): boolean}} [opts]
 * @returns {{markers: object[], drawings: object[], tokens: object[], layers: object[]}}
 */
export function playerFlagItems(gm, players, { meta = null, gmLayerIds = null, pageVisible } = {}) {
  const p = players || {};
  const pick = (kind) => (Array.isArray(p[kind]) ? p[kind] : (gm?.[kind] || []));
  const unreadable = (kind) => hexFogUnreadable(meta, Array.isArray(p[kind]));
  const base = { gmLayerIds, pageVisible };
  return {
    markers: playerSafeMapItems(pick('markers'), gm?.drawings || [], { ...base, fogUnreadable: unreadable('markers') }).markers,
    drawings: playerSafeMapItems([], pick('drawings'), {
      ...base, fogUnreadable: unreadable('drawings'), areaDrawings: gm?.drawings || [],
    }).drawings,
    tokens: playerSafeTokens(pick('tokens'), { gmLayerIds, fogUnreadable: unreadable('tokens') }),
    layers: pick('layers').filter(isLayerSafeForPlayerFlags),
  };
}

/**
 * The tokens that may go into the player copy: not hidden, not on a gm layer
 * (an unknown layer list rules out any layered token), and none at all where
 * the hex fog cannot be read.
 * @param {object[]} tokens
 * @param {{gmLayerIds?: Set<string>|null, fogUnreadable?: boolean}} [opts]
 * @returns {object[]}
 */
export function playerSafeTokens(tokens, { gmLayerIds = null, fogUnreadable = false } = {}) {
  if (fogUnreadable) return [];
  return (tokens || []).filter((t) => isTokenSafeForPlayerFlags(t) && !_onGmLayer(t, gmLayerIds));
}

/**
 * Render-time check for one marker in the map viewer. Player clients only
 * ever hold the filtered flag copy, so this is a second line, not the
 * first: `dm_only` is GM-only, and per-user rules (a JSON string on the
 * wire) are honored against the player's mapped Chronicle user id.
 * Unparseable rules hide the marker from players.
 * @param {object} marker
 * @param {boolean} isGM
 * @param {string|null} chronicleUserId
 * @returns {boolean}
 */
export function userCanSeeMarker(marker, isGM, chronicleUserId) {
  if (!marker || typeof marker !== 'object') return false;
  if (marker.visibility === 'dm_only') return isGM;
  if (isGM) return true;

  const rules = _parseVisibilityRules(marker.visibility_rules);
  if (rules === null) return true;
  if (rules === undefined) return false;

  const denied = Array.isArray(rules.denied_users) ? rules.denied_users : [];
  if (chronicleUserId && denied.includes(chronicleUserId)) return false;

  const allowed = Array.isArray(rules.allowed_users) ? rules.allowed_users : [];
  if (allowed.length > 0) {
    return chronicleUserId ? allowed.includes(chronicleUserId) : false;
  }
  return true;
}

/**
 * Which page-flag lists a refresh may overwrite. A list whose fetch failed is
 * unknown, not empty, so its stored player copy stays as it was. Markers also
 * need the drawings (shadow areas hide pins), so they are rewritten only when
 * both arrived.
 * @param {{ markers?: boolean, drawings?: boolean, tokens?: boolean, layers?: boolean }} known
 *   true for each list that was fetched (default true)
 * @returns {{ markers: boolean, drawings: boolean, tokens: boolean, layers: boolean }}
 */
export function flagListsToWrite(known = {}) {
  const k = (name) => known[name] !== false;
  return {
    markers: k('markers') && k('drawings'),
    drawings: k('drawings'),
    tokens: k('tokens'),
    layers: k('layers'),
  };
}
