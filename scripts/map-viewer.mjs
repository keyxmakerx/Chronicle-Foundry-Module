/**
 * Chronicle Sync - Interactive Map Viewer Journal Page
 *
 * Custom JournalEntryPage sheet for image-type pages that renders both
 * local journal-flag pins and Chronicle map data (markers, drawings,
 * tokens, fog, layers) on one SVG/DOM surface. Local pins
 * (`flags.chronicle-sync.pins`) never sync to Chronicle; Chronicle markers
 * come from MapSync via `flags.chronicle-sync.chronicleMarkers` (a
 * player-safe subset written by the GM client) plus GM-only memory data.
 *
 * Security: `visibility=dm_only` markers and the whole fog overlay never
 * render for non-GMs — they're absent from the flag data, and GM-only
 * memory supplies them only on the GM client. Per-user `visibility_rules`
 * are honored against the mapped Chronicle user id (`userCanSeeMarker`).
 *
 * Drawings, tokens, fog, and layers are read-only; markers stay editable
 * (with a visibility=dm_only checkbox) for GMs.
 *
 * Extends v13/v14 `JournalEntryPageSheet` with `HandlebarsApplicationMixin`
 * — the AppV1 `JournalPageSheet` base is dead in v14 (its wrapper template
 * no longer exists on disk; an AppV1 subclass throws `ENOENT` at render).
 */

import { FLAG_SCOPE, MODULE_ID } from './constants.mjs';
import { PIN_ICONS } from './map-sync.mjs';
import { getUserMappings } from './settings.mjs';
import { _isAllowedImageHost, _describeRejection } from './_url-validation.mjs';
import { confirmDialog } from './_dialogs.mjs';
import { copyIdOf } from './_inline-pictures.mjs';
import { userCanSeeMarker } from './_map-flag-filter.mjs';
import { socketPinNote, splitPins } from './_local-pins.mjs';
import { pagePins, savePagePins, moveUnsharedPinsOut } from './local-pins.mjs';
import {
  sanitizeLook, markerIconClass, pinMetrics, pinShapeSvg, frameInitial, frameRest, groupIconCatalog,
  mapThumbSrc,
} from './_map-look.mjs';
import { drawingSheets, isDrawingForViewer } from './_map-drawings.mjs';
import { linkedMapPage, pinCardHtml } from './_map-pin-card.mjs';
import { startMotionRest } from './_map-motion-rest.mjs';
import { loadPinLooks, finishedPin } from './_pin-finish.mjs';

/* ============================================================
   Constants
   ============================================================ */

const SOCKET_CHANNEL = `module.${MODULE_ID}`;
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 4;
const ZOOM_STEP = 0.15;

/**
 * Extended pin types for the local-pin viewer. Inherits the 5 canonical
 * categories from PIN_ICONS and adds a text-only label type. Local pins
 * use these icons; Chronicle markers reuse the same five canonical
 * categories (text is local-only).
 */
const VIEWER_PIN_TYPES = {
  ...PIN_ICONS,
  text: { icon: 'icons/svg/scroll.svg', color: '#e2e8f0', faIcon: 'fa-font' },
};

/** Chronicle marker pin categories: every kind in PIN_ICONS. */
const CHRONICLE_MARKER_CATEGORIES = Object.keys(PIN_ICONS);

/** Chronicle marker visibility values. */
const VISIBILITY_VALUES = ['everyone', 'dm_only'];

/* ============================================================
   Helpers
   ============================================================ */

/**
 * Locate the running MapSync module instance, if any. Returns null on
 * non-GM clients (where SyncManager.start exits early), or before the
 * module is ready.
 * @returns {object|null}
 */
function _getMapSync() {
  const mod = game.modules.get(MODULE_ID);
  const syncManager = mod?.api?.syncManager;
  if (!syncManager?._modules) return null;
  return syncManager._modules.find((m) => m.constructor?.name === 'MapSync') || null;
}

/**
 * Find the Chronicle user id mapped to the current Foundry user.
 * Reads from world settings, so it works on both GM and player clients.
 * @returns {string|null}
 */
function _currentChronicleUserId() {
  const mappings = getUserMappings();
  for (const [chronicleId, foundryId] of Object.entries(mappings || {})) {
    if (foundryId === game.user.id) return chronicleId;
  }
  return null;
}

/** Cap a hex color to the standard `#RRGGBB[AA]` shape; strips dangerous chars. */
function _safeColor(value, fallback = '#888888') {
  if (typeof value !== 'string') return fallback;
  const m = value.match(/^#([0-9a-fA-F]{3,8})$/);
  return m ? `#${m[1]}` : fallback;
}

/** A pin kind's name and colour as this map shows it (renamed or recoloured in Chronicle). */
function _kindLook(look, kind) {
  return {
    label: look?.kinds?.[kind]?.label || game.i18n.localize(`CHRONICLE.MapViewer.PinTypes.${kind}`),
    color: look?.kinds?.[kind]?.color || PIN_ICONS[kind].color,
  };
}

/* ============================================================
   Base classes (v13/v14 ApplicationV2 namespace)
   ============================================================ */

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const _JournalEntryPageSheet =
  foundry.applications?.sheets?.journal?.JournalEntryPageSheet;

/* ============================================================
   MapViewerSheet — Custom JournalEntryPageSheet for image pages
   ============================================================ */

/**
 * Interactive map viewer rendered inside a JournalEntryPage. Supports
 * pan/zoom, local-pin placement, Chronicle marker rendering with
 * visibility filtering, and read-only overlays for Chronicle drawings,
 * tokens, fog, and layers.
 *
 * Extends the v13/v14 ApplicationV2-based `JournalEntryPageSheet` so it
 * integrates cleanly with `JournalEntrySheet`'s page rendering pipeline.
 */
export class MapViewerSheet extends HandlebarsApplicationMixin(_JournalEntryPageSheet) {

  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ['chronicle-map-viewer-sheet'],
    // Toolbar buttons with `data-action="..."` route here. Method names
    // (strings) are resolved against the instance at click time — this
    // avoids the subtle static-method binding timing seen with class-name
    // references inside a static initializer.
    actions: {
      'place-chronicle-marker': '_onActionPlaceMarker',
      'resync-this-map':        '_onActionResyncMap',
      'zoom-in':                '_onActionZoomIn',
      'zoom-out':               '_onActionZoomOut',
      'zoom-reset':             '_onActionZoomReset',
      'fit-view':               '_onActionFitView',
      'toggle-labels':          '_onActionToggleLabels',
    },
  };

  /** @override */
  static PARTS = {
    content: {
      template: 'modules/chronicle-sync/templates/map-viewer.hbs',
      templates: ['modules/chronicle-sync/templates/map-frame-ornaments.hbs'],
    },
  };

  constructor(options = {}) {
    super(options);

    // View state (not persisted — resets on re-open).
    this._zoom = 1;
    this._panX = 0;
    this._panY = 0;
    /**
     * Name display chosen with the viewer's label button, overriding the
     * map's own setting (`look.pinLabels`) for this view; null follows it.
     * @type {'always'|'never'|null}
     */
    this._labelMode = null;
    /** @type {string|null} Active placement tool: a pin-type key or 'chronicle-marker'. */
    this._activeTool = null;
    this._isPanning = false;
    this._panStart = null;

    // Pin drag state (local pins; Chronicle markers are not draggable).
    this._draggingPin = null;
    this._dragMoved = false;
    this._dragStartPos = null;

    // DOM references resolved on each render (cleared in `_preRender`).
    this._viewer = null;
    this._viewport = null;
    this._container = null;
    this._pinLayer = null;
    this._markerLayer = null;

    // Bound handlers — created once so add/remove pairs reference the
    // same function. `_onRender` attaches `mousemove`/`mouseup` on
    // `document`; `_onClose` detaches them.
    this._boundSocketHandler = this._onSocketMessage.bind(this);
    this._boundDataChangedHandler = this._onChronicleDataChanged.bind(this);
    this._boundDocMouseMove = this._handleDocMouseMove.bind(this);
    this._boundDocMouseUp = this._handleDocMouseUp.bind(this);

    /** Tracks whether document-level + hook-level listeners are attached. */
    this._globalListenersAttached = false;
  }

  /* ----------------------------------------------------------
     Data
     ---------------------------------------------------------- */

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext?.(options) ?? {};

    const mapId = this.document.getFlag(FLAG_SCOPE, 'mapId') || null;
    const isGM = game.user.isGM;
    const userChronicleId = _currentChronicleUserId();

    // ----- Local pins -----
    // An unshared pin an older version left in the page flags moves out of
    // them: every player can read those.
    if (isGM) {
      try {
        await moveUnsharedPinsOut(this.document);
      } catch (err) {
        console.warn('Chronicle MapViewer: could not move unshared pins out of the page', err);
      }
    }
    const localPins = pagePins(this.document, isGM).map((pin) => {
      const style = VIEWER_PIN_TYPES[pin.type] || VIEWER_PIN_TYPES.note;
      return {
        ...pin,
        faIcon: style.faIcon,
        color: style.color,
        kind: 'local',
        sharedLabel: pin.shared === false
          ? game.i18n.localize('CHRONICLE.MapViewer.LocalPinGmOnly')
          : game.i18n.localize('CHRONICLE.MapViewer.LocalPinShared'),
      };
    });

    // ----- Chronicle map data -----
    const mapSync = _getMapSync();
    const mapData = mapSync && mapId
      ? mapSync.getMapData(this.document)
      : this._readChronicleFromFlags();

    const meta = mapData?.meta || null;
    const layersById = new Map(
      (mapData?.layers || []).map((l) => [l.id, l])
    );

    // Visibility-filter markers; render-time enforcement of dm_only and rules.
    const filteredMarkers = (mapData?.markers || []).filter(
      (m) => userCanSeeMarker(m, isGM, userChronicleId)
    );

    // The map's look as Chronicle draws it; the GM's sync resolves it into
    // the page meta so players never need the campaign settings.
    const look = sanitizeLook(meta?.look);
    const labelMode = this._labelMode ?? look.pinLabels;
    const pinLooks = await loadPinLooks();

    const chronicleMarkers = filteredMarkers.map((m) => {
      const category = CHRONICLE_MARKER_CATEGORIES.includes(m.pin_category)
        ? m.pin_category : 'note';
      const color = _safeColor(m.color, _kindLook(look, category).color);
      const audience = m.visibility === 'dm_only'
        ? game.i18n.localize('CHRONICLE.MapViewer.MarkerAudienceDm')
        : game.i18n.localize('CHRONICLE.MapViewer.MarkerAudienceEveryone');
      const faIcon = markerIconClass(m.icon);
      const drawn = finishedPin(pinLooks, look, faIcon, color, m.visibility === 'dm_only');
      return {
        id: m.id,
        x: Number(m.x) || 0,
        y: Number(m.y) || 0,
        label: m.name || '',
        description: m.description || '',
        linkedMapId: m.linked_map_id || null,
        category,
        faIcon,
        color,
        // Markup built only from closed sets and a validated colour.
        shapeSvg: new Handlebars.SafeString(drawn.svg),
        pin: drawn.pin,
        visibility: m.visibility || 'everyone',
        isDmOnly: m.visibility === 'dm_only',
        audienceLabel: audience,
        entityId: m.entity_id || null,
      };
    });

    const drawings = (mapData?.drawings || [])
      .filter((d) => isDrawingForViewer(d, isGM))
      .map((d) => ({ d, order: layersById.get(d.layer_id)?.sort_order ?? 0 }))
      .sort((a, b) => a.order - b.order)
      .map((x) => x.d);
    // Drawn after render, when the map's size on screen is known.
    this._drawData = { drawings, meta, grid: look.grid || null, isGM };

    const tokens = (mapData?.tokens || []).map((t) => this._prepareToken(t, layersById));
    tokens.sort((a, b) => (a._layerOrder ?? 0) - (b._layerOrder ?? 0));

    const fog = isGM ? mapData?.fog || null : null;

    const pinTypes = {};
    for (const [key, val] of Object.entries(VIEWER_PIN_TYPES)) {
      pinTypes[key] = {
        ...val,
        label: game.i18n.localize(`CHRONICLE.MapViewer.PinTypes.${key}`),
      };
    }

    const src = mapId
      ? this._mapImageSrc(meta) || this.document.src
      : this.document.src;
    // A map with no picture is a blank sheet of the map's own shape.
    const sheet = mapId && !src
      ? { w: Number(meta?.image_width) || 1000, h: Number(meta?.image_height) || 1000 } : null;
    const background = mapId && /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(meta?.background_color)
      ? meta.background_color : '';

    return {
      ...context,
      pageId: this.document.id,
      src,
      sheet,
      background,
      mapId,
      hasChronicleMap: !!mapId,
      chronicleEditUrl: mapId ? mapSync?.getChronicleMapUrl?.(mapId) || null : null,
      isGM,
      pinTypes,
      localPins,
      chronicleMarkers,
      tokens,
      fog,
      hasFog: !!fog,
      labelMode,
      showLabels: labelMode === 'always',
      showLocalLabels: labelMode !== 'never',
      zoomPercent: Math.round(this._zoom * 100),
      look,
      mapTitle: meta?.name || this.document.name || '',
      mapTitleUpper: String(meta?.name || this.document.name || '').toUpperCase(),
      mapInitial: frameInitial(meta?.name || this.document.name),
      mapRest: frameRest(meta?.name || this.document.name),
      frameCorners: ['tl', 'tr', 'br', 'bl'],
    };
  }

  /**
   * Resolve a map image src from the cached meta. The GM client writes the
   * fully-resolved URL into `meta.image_url` during materialization, so
   * players can read it without an extra API call. Relative URLs are
   * prefixed with the configured Chronicle base URL.
   * @param {object} meta
   * @returns {string}
   * @private
   */
  _mapImageSrc(meta) {
    if (!meta) return '';
    const apiUrl = game.settings.get(MODULE_ID, 'apiUrl') || '';
    const baseUrl = apiUrl.replace(/\/+$/, '');
    for (const field of ['image_url', 'image_path', 'image']) {
      const v = meta[field];
      if (typeof v !== 'string' || !v) continue;
      if (/^https?:/i.test(v)) {
        // Player-side host-allowlist. The GM should have already dropped
        // cross-host URLs at materialization, but a flag set by an older
        // module version or hand-edited could still surface one — fail-closed.
        if (_isAllowedImageHost(v, apiUrl)) return v;
        console.warn(_describeRejection('map_image', v, apiUrl));
        continue;
      }
      if (v.startsWith('/')) return baseUrl ? `${baseUrl}${v}` : v;
    }
    return '';
  }

  /**
   * Read Chronicle map data straight from the page flags. Used on player
   * clients where MapSync is inert.
   * @returns {object}
   * @private
   */
  _readChronicleFromFlags() {
    const doc = this.document;
    return {
      meta: doc.getFlag(FLAG_SCOPE, 'chronicleMapMeta') || null,
      markers: doc.getFlag(FLAG_SCOPE, 'chronicleMarkers') || [],
      drawings: doc.getFlag(FLAG_SCOPE, 'chronicleDrawings') || [],
      tokens: doc.getFlag(FLAG_SCOPE, 'chronicleTokens') || [],
      layers: doc.getFlag(FLAG_SCOPE, 'chronicleLayers') || [],
      fog: null,
    };
  }

  /**
   * Fill the drawing sheets for the map's size on screen at this zoom, since
   * line widths and type stay the same size on screen at any zoom.
   * @private
   */
  _paintDrawings() {
    const data = this._drawData;
    const surface = this._viewer?.querySelector('.map-surface');
    const sheets = this._viewer?.querySelectorAll('[data-drawings]');
    if (!data || !surface?.offsetWidth || !sheets?.length) return;
    const width = Number(data.meta?.image_width) || surface.naturalWidth || 1000;
    const height = Number(data.meta?.image_height) || surface.naturalHeight || 1000;
    const apiUrl = game.settings.get(MODULE_ID, 'apiUrl') || '';
    const ctx = (this._measureCtx ??= document.createElement('canvas').getContext('2d'));
    const markup = drawingSheets(data.drawings, {
      width,
      height,
      unit: width / (surface.offsetWidth * this._zoom),
      isGM: data.isGM,
      grid: data.grid,
      shadowLabel: game.i18n.localize('CHRONICLE.MapViewer.ShadowLabel'),
      // A stored copy, or on the GM's screen a Chronicle link; nothing else.
      pictureSrc: (d) => mapThumbSrc(d.picture_src || d.picture_url, (u) => _isAllowedImageHost(u, apiUrl)),
      measure: ctx ? (text, px) => { ctx.font = `600 ${px}px system-ui, sans-serif`; return ctx.measureText(text).width; } : undefined,
    });
    for (const el of sheets) {
      el.setAttribute('viewBox', `0 0 ${width} ${height}`);
      el.innerHTML = markup[el.dataset.drawings];
    }
    this._paintedZoom = this._zoom;
  }

  /* ----------------------------------------------------------
     Pin card
     ---------------------------------------------------------- */

  _closePinCard() {
    this._viewer?.querySelector('.cs-pincard')?.remove();
    this._cardMarkerId = null;
  }

  /** Open the card of a pin this viewer can see, above the pin. */
  _openPinCard(markerEl) {
    const id = markerEl.dataset.markerId;
    if (this._cardMarkerId === id) return;
    this._closePinCard();
    const marker = this._shownMarkers?.get(id);
    if (!marker || !this._container) return;

    const kind = _kindLook(this._currentLook(), marker.category);
    const page = marker.entityId
      ? game.journal.find((j) => j.getFlag(FLAG_SCOPE, 'entityId') === marker.entityId
        && j.testUserPermission(game.user, 'LIMITED'))
      : null;
    const map = linkedMapPage(game.journal, marker.linkedMapId, game.user, (p) => p.getFlag(FLAG_SCOPE, 'mapId'));

    const card = document.createElement('div');
    card.className = 'cs-pincard';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', marker.label);
    card.style.left = markerEl.style.left;
    card.style.top = markerEl.style.top;
    card.style.setProperty('--cs-card-up', `${parseFloat(markerEl.style.marginTop || '0') * -1 + 6}px`);
    card.innerHTML = pinCardHtml(
      { name: marker.label, description: marker.description, visibility: marker.visibility },
      {
        kind: kind.label,
        color: kind.color,
        pageName: page?.name || '',
        mapLabel: map ? game.i18n.format('CHRONICLE.MapViewer.PinOpenMap', { name: map.parent?.name || map.name }) : '',
        editLabel: game.user.isGM ? game.i18n.localize('CHRONICLE.MapViewer.PinEdit') : '',
        hiddenLabel: game.i18n.localize('CHRONICLE.MapViewer.PinHidden'),
        closeLabel: game.i18n.localize('CHRONICLE.MapViewer.PinClose'),
      },
    );
    card.addEventListener('click', (e) => {
      const act = e.target.closest('[data-card]')?.dataset.card;
      if (!act) return;
      e.preventDefault();
      if (act === 'page') page?.sheet?.render({ force: true });
      else if (act === 'map') map?.parent?.sheet?.render({ force: true, pageId: map.id });
      else if (act === 'edit') this._openChronicleMarkerConfig(id);
      this._closePinCard();
    });
    card.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      this._closePinCard();
      markerEl.focus();
      // Focus opens a pin's card; coming back from it shouldn't.
      this._closePinCard();
    });
    this._container.appendChild(card);
    this._cardMarkerId = id;
    this._keepCardInView(card);
  }

  /** Flip the card under its pin, or slide it sideways, when the viewport would cut it. */
  _keepCardInView(card) {
    const view = this._viewport?.getBoundingClientRect();
    if (!view) return;
    let box = card.getBoundingClientRect();
    if (box.top < view.top) card.classList.add('below');
    box = card.getBoundingClientRect();
    const shift = Math.max(view.left - box.left, 0) || Math.min(view.right - box.right, 0);
    if (shift) card.style.setProperty('--cs-card-shift', `${shift}px`);
  }

  /**
   * Draw each token's picture over its letter once it has loaded; one that
   * can't be had leaves the letter.
   * @private
   */
  _showTokenPictures(viewer) {
    for (const el of viewer.querySelectorAll('.chronicle-token')) {
      const show = (src) => {
        if (!src || !el.isConnected) return;
        const img = document.createElement('img');
        img.className = 'token-image';
        img.alt = '';
        img.draggable = false;
        img.addEventListener('load', () => el.querySelector('.token-letter')?.replaceWith(img), { once: true });
        img.src = src;
      };
      if (el.dataset.image) show(el.dataset.image);
      else if (el.dataset.picture) Promise.resolve(_getMapSync()?.tokenPictureFor?.(el.dataset.picture)).then(show).catch(() => {});
    }
  }

  _prepareToken(t, layersById) {
    const layer = t.layer_id ? layersById.get(t.layer_id) : null;
    const size = typeof t.size === 'number' ? Math.max(1, Math.min(40, t.size)) : 4;
    // Chronicle's tokens carry hit points as bar 1 (`bar1_value`/`bar1_max`).
    const max = Number(t.bar1_max ?? t.max_hp) || 0;
    const cur = Number(t.bar1_value ?? t.current_hp) || 0;
    const hpPct = max > 0 ? Math.max(0, Math.min(100, (cur / max) * 100)) : null;
    return {
      // The world's own copy, there only when every player may see it. The
      // GM's screen asks for the rest once drawn (_showTokenPictures).
      image: copyIdOf(t.picture_src) ? t.picture_src : '',
      picture: game.user.isGM ? t.image_path || '' : '',
      letter: ([...(t.name || '?').trim()][0] || '?').toUpperCase(),
      id: t.id,
      x: Number(t.x) || 0,
      y: Number(t.y) || 0,
      size,
      name: t.name || '',
      max_hp: max,
      current_hp: cur,
      hpPercent: hpPct,
      hasHp: hpPct !== null,
      _layerOrder: layer?.sort_order ?? 0,
    };
  }

  /* ----------------------------------------------------------
     Render lifecycle
     ---------------------------------------------------------- */

  /** @override */
  async _onRender(context, options) {
    await super._onRender?.(context, options);

    const root = this.element;
    if (!root) return;

    const viewer = root.matches?.('.chronicle-map-viewer')
      ? root
      : root.querySelector('.chronicle-map-viewer');
    if (!viewer) return;

    this._viewer = viewer;
    // Each render replaces the viewer element, so rest-tracking restarts on it.
    this._stopMotionRest?.();
    this._stopMotionRest = startMotionRest(viewer);
    this._viewport = viewer.querySelector('.map-viewport');
    this._container = viewer.querySelector('.map-container');
    this._pinLayer = viewer.querySelector('.pin-layer');
    this._markerLayer = viewer.querySelector('.chronicle-marker-layer');
    this._shownMarkers = new Map((context?.chronicleMarkers || []).map((m) => [String(m.id), m]));
    this._cardMarkerId = null;
    this._applyTransform();
    this._paintDrawings();
    this._showTokenPictures(viewer);
    // The picture's size arrives after the render, and the window can resize.
    this._sizeWatch?.disconnect();
    const surface = viewer.querySelector('.map-surface');
    if (surface && globalThis.ResizeObserver) {
      this._sizeWatch = new ResizeObserver(() => this._paintDrawings());
      this._sizeWatch.observe(surface);
    }

    // Notify MapSync so it can fetch/refresh sub-resources.
    const mapId = this.document.getFlag(FLAG_SCOPE, 'mapId');
    if (mapId) {
      const mapSync = _getMapSync();
      mapSync?.onViewerOpen?.(mapId).catch(() => {});
    }

    // ---- Toolbar: local pin tools (data-pin-type, not data-action) ----
    viewer.querySelectorAll('.pin-tool-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const type = btn.dataset.pinType;
        this._setActiveTool(this._activeTool === type ? null : type);
      });
    });

    // ---- Viewport: zoom (mouse wheel) ----
    this._viewport?.addEventListener('wheel', (e) => {
      // A long description scrolls instead of zooming the map.
      if (e.target.closest('.cs-pincard-desc')) return;
      e.preventDefault();
      const delta = e.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP;
      this._zoomAt(delta, e.clientX, e.clientY);
    }, { passive: false });

    // ---- Viewport: pan + placement ----
    this._viewport?.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('.cs-pincard')) return;
      if (e.target.closest('.map-pin') || e.target.closest('.chronicle-marker')) return;
      this._closePinCard();

      if (this._activeTool === 'chronicle-marker') {
        e.preventDefault();
        this._beginChronicleMarkerPlacement(e);
      } else if (this._activeTool) {
        e.preventDefault();
        this._placeLocalPin(e);
      } else {
        e.preventDefault();
        this._isPanning = true;
        this._panStart = { x: e.clientX - this._panX, y: e.clientY - this._panY };
        this._viewport.classList.add('panning');
      }
    });

    // ---- Local pin interactions ----
    if (this._pinLayer) {
      this._pinLayer.addEventListener('mousedown', (e) => {
        const pinEl = e.target.closest('.map-pin');
        if (!pinEl || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        this._onPinDragStart(pinEl, e);
      });

      this._pinLayer.addEventListener('contextmenu', (e) => {
        const pinEl = e.target.closest('.map-pin');
        if (!pinEl) return;
        e.preventDefault();
        this._openPinConfig(pinEl.dataset.pinId);
      });

      this._pinLayer.addEventListener('dblclick', (e) => {
        const pinEl = e.target.closest('.map-pin');
        if (!pinEl) return;
        e.preventDefault();
        this._onPinDoubleClick(pinEl.dataset.pinId);
      });
    }

    // ---- Chronicle marker interactions ----
    if (this._markerLayer) {
      const open = (e) => {
        const markerEl = e.target.closest('.chronicle-marker');
        if (markerEl) this._openPinCard(markerEl);
      };
      this._markerLayer.addEventListener('click', open);
      this._markerLayer.addEventListener('focusin', open);
      this._markerLayer.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && this._cardMarkerId) {
          // Foundry's own Escape would close the whole window.
          e.preventDefault();
          e.stopPropagation();
          this._closePinCard();
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open(e);
          this._container?.querySelector('.cs-pincard button')?.focus();
        }
      });

      this._markerLayer.addEventListener('contextmenu', (e) => {
        const markerEl = e.target.closest('.chronicle-marker');
        if (!markerEl) return;
        e.preventDefault();
        if (!game.user.isGM) return;
        this._closePinCard();
        this._openChronicleMarkerConfig(markerEl.dataset.markerId);
      });

      this._markerLayer.addEventListener('dblclick', (e) => {
        const markerEl = e.target.closest('.chronicle-marker');
        if (!markerEl) return;
        e.preventDefault();
        this._onChronicleMarkerDoubleClick(markerEl.dataset.markerId);
      });
    }

    // ---- Document-level + hook-level listeners (attach once) ----
    if (!this._globalListenersAttached) {
      document.addEventListener('mousemove', this._boundDocMouseMove);
      document.addEventListener('mouseup', this._boundDocMouseUp);
      game.socket.on(SOCKET_CHANNEL, this._boundSocketHandler);
      Hooks.on('chronicleMapDataChanged', this._boundDataChangedHandler);
      this._globalListenersAttached = true;
    }
  }

  /** @override */
  async _preClose(options) {
    await super._preClose?.(options);
    this._teardownGlobalListeners();
    this._sizeWatch?.disconnect();
    this._sizeWatch = null;
    this._stopMotionRest?.();
    this._stopMotionRest = null;

    const mapId = this.document.getFlag(FLAG_SCOPE, 'mapId');
    if (mapId) {
      const mapSync = _getMapSync();
      mapSync?.onViewerClose?.(mapId);
    }
  }

  _teardownGlobalListeners() {
    if (!this._globalListenersAttached) return;
    document.removeEventListener('mousemove', this._boundDocMouseMove);
    document.removeEventListener('mouseup', this._boundDocMouseUp);
    game.socket.off(SOCKET_CHANNEL, this._boundSocketHandler);
    Hooks.off('chronicleMapDataChanged', this._boundDataChangedHandler);
    this._globalListenersAttached = false;
  }

  /**
   * Document-level mousemove — handles pan and pin-drag continuation.
   * @param {MouseEvent} e
   * @private
   */
  _handleDocMouseMove(e) {
    if (this._isPanning) {
      this._panX = e.clientX - this._panStart.x;
      this._panY = e.clientY - this._panStart.y;
      this._applyTransform();
    } else if (this._draggingPin) {
      this._onPinDragMove(e);
    }
  }

  /**
   * Document-level mouseup — terminates pan and pin-drag operations.
   * @param {MouseEvent} e
   * @private
   */
  _handleDocMouseUp(e) {
    if (this._isPanning) {
      this._isPanning = false;
      this._panStart = null;
      this._viewport?.classList.remove('panning');
    }
    if (this._draggingPin) {
      this._onPinDragEnd(e);
    }
  }

  /**
   * Re-render when Chronicle data for the open map changes.
   * @param {string} mapId
   * @private
   */
  _onChronicleDataChanged(mapId) {
    const ourMapId = this.document.getFlag(FLAG_SCOPE, 'mapId');
    if (ourMapId && ourMapId === mapId) {
      this.render(false);
    }
  }

  /* ----------------------------------------------------------
     Toolbar actions (wired via DEFAULT_OPTIONS.actions by name)
     ---------------------------------------------------------- */

  /** @param {PointerEvent} _event @param {HTMLElement} _target */
  _onActionPlaceMarker(_event, _target) {
    this._setActiveTool(this._activeTool === 'chronicle-marker' ? null : 'chronicle-marker');
  }

  async _onActionResyncMap(_event, target) {
    if (target.classList.contains('busy')) return;
    const mapId = this.document.getFlag(FLAG_SCOPE, 'mapId');
    if (!mapId) return;
    target.classList.add('busy');
    try {
      const mapSync = _getMapSync();
      await mapSync?.resyncOne?.(mapId);
      this.render(false);
    } finally {
      target.classList.remove('busy');
    }
  }

  _onActionZoomIn()        { this._zoomBy(ZOOM_STEP); }
  _onActionZoomOut()       { this._zoomBy(-ZOOM_STEP); }
  _onActionZoomReset()     { this._resetView(); }
  _onActionFitView()       { this._fitToView(); }
  _onActionToggleLabels()  { this._toggleLabels(); }

  /* ----------------------------------------------------------
     Zoom / Pan
     ---------------------------------------------------------- */

  _applyTransform() {
    if (!this._container) return;
    this._container.style.transform = `translate(${this._panX}px, ${this._panY}px) scale(${this._zoom})`;

    // Chronicle's pins keep their screen size at any zoom.
    this._container.style.setProperty('--cs-inv-zoom', String(1 / this._zoom));
    if (this._paintedZoom !== this._zoom) this._paintDrawings();

    const pct = `${Math.round(this._zoom * 100)}%`;
    const indicator = this._viewer?.querySelector('.zoom-indicator');
    if (indicator) indicator.textContent = pct;
    const hud = this._viewer?.querySelector('.cs-mp-hudzoom');
    if (hud) hud.textContent = `ZOOM ${pct}`;
  }

  _zoomBy(delta) {
    this._zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, this._zoom + delta));
    this._applyTransform();
  }

  _zoomAt(delta, clientX, clientY) {
    const oldZoom = this._zoom;
    const newZoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, oldZoom + delta));
    if (newZoom === oldZoom) return;

    const rect = this._viewport.getBoundingClientRect();
    const mouseX = clientX - rect.left;
    const mouseY = clientY - rect.top;

    const ratio = newZoom / oldZoom;
    this._panX = mouseX - ratio * (mouseX - this._panX);
    this._panY = mouseY - ratio * (mouseY - this._panY);
    this._zoom = newZoom;
    this._applyTransform();
  }

  _resetView() {
    this._zoom = 1;
    this._panX = 0;
    this._panY = 0;
    this._applyTransform();
  }

  _fitToView() {
    const img = this._viewer?.querySelector('.map-surface');
    if (!img || !this._viewport) return;

    const vpRect = this._viewport.getBoundingClientRect();
    // The map fills the viewport's width at zoom 1, whatever the picture's own size.
    const imgW = img.offsetWidth;
    const imgH = img.offsetHeight;
    if (!imgW || !imgH) return;

    const scaleX = vpRect.width / imgW;
    const scaleY = vpRect.height / imgH;
    this._zoom = Math.min(scaleX, scaleY, ZOOM_MAX);
    this._panX = (vpRect.width - imgW * this._zoom) / 2;
    this._panY = (vpRect.height - imgH * this._zoom) / 2;
    this._applyTransform();
  }

  /**
   * The label button shows every name, or, when they all show, hides them.
   * It swaps the marker layer's mode class, since the map's hover and never
   * settings hide names in CSS that an inline style can't undo.
   */
  _toggleLabels() {
    const layer = this._viewer?.querySelector('.chronicle-marker-layer');
    const current = this._labelMode ?? layer?.dataset.labels ?? 'always';
    this._labelMode = current === 'always' ? 'never' : 'always';
    if (layer) {
      layer.classList.remove('cs-labels-always', 'cs-labels-hover', 'cs-labels-never');
      layer.classList.add(`cs-labels-${this._labelMode}`);
    }
    const btn = this._viewer?.querySelector('.toggle-labels');
    if (btn) btn.classList.toggle('active', this._labelMode === 'always');
    this._viewer?.querySelectorAll('.pin-label, .token-label').forEach((el) => {
      if (el.closest('.cs-pin')) return;
      el.style.display = this._labelMode === 'never' ? 'none' : '';
    });
  }

  /* ----------------------------------------------------------
     Active Tool
     ---------------------------------------------------------- */

  _setActiveTool(type) {
    this._activeTool = type;

    this._viewer?.querySelectorAll('.pin-tool-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.pinType === type);
    });
    const markerBtn = this._viewer?.querySelector('[data-action="place-chronicle-marker"]');
    if (markerBtn) {
      markerBtn.classList.toggle('active', type === 'chronicle-marker');
    }

    this._viewport?.classList.toggle('placing', !!type);
  }

  /* ----------------------------------------------------------
     Local Pin CRUD
     ---------------------------------------------------------- */

  _getPins() {
    return pagePins(this.document, game.user.isGM).slice();
  }

  // Shared pins go in the page; an unshared one is saved in Chronicle as a
  // Director-only marker when the page is linked, and waits on this client
  // meanwhile (or for good on a page with no linked map).
  async _savePins(pins) {
    await savePagePins(this.document, pins);
    const mapId = this.document.getFlag(FLAG_SCOPE, 'mapId');
    if (!game.user.isGM || !mapId || !splitPins(pins).gmOnly.length) return;
    const { failed } = (await _getMapSync()?.pushPrivatePins(mapId)) || {};
    if (failed) ui.notifications.warn(game.i18n.localize('CHRONICLE.MapViewer.PrivatePinKeptHere'));
  }

  async _placeLocalPin(event) {
    if (!this._activeTool) return;
    const coords = this._eventToPercent(event);
    if (!coords) return;

    const pin = {
      id: foundry.utils.randomID(),
      x: coords.x,
      y: coords.y,
      label: game.i18n.localize(`CHRONICLE.MapViewer.PinTypes.${this._activeTool}`),
      type: this._activeTool,
      shared: true,
      linkedJournalId: null,
      description: '',
      markerId: null,
    };

    const pins = this._getPins();
    pins.push(pin);
    await this._savePins(pins);

    this._emitPinChange('pin-create', pin);
    this._setActiveTool(null);
    this.render(false);
  }

  async _movePin(pinId, newX, newY) {
    const pins = this._getPins();
    const pin = pins.find((p) => p.id === pinId);
    if (!pin) return;

    pin.x = newX;
    pin.y = newY;
    await this._savePins(pins);
    this._emitPinChange('pin-update', pin);
  }

  async _updatePin(updatedPin) {
    const pins = this._getPins();
    const idx = pins.findIndex((p) => p.id === updatedPin.id);
    if (idx === -1) return;

    pins[idx] = { ...pins[idx], ...updatedPin };
    await this._savePins(pins);

    this._emitPinChange('pin-update', pins[idx]);
    this.render(false);
  }

  async _deletePin(pinId) {
    const pins = this._getPins();
    const pin = pins.find((p) => p.id === pinId);
    if (!pin) return;

    const remaining = pins.filter((p) => p.id !== pinId);
    await this._savePins(remaining);
    this._emitPinChange('pin-delete', pin);
    this.render(false);
  }

  /* ----------------------------------------------------------
     Local Pin Drag (move)
     ---------------------------------------------------------- */

  _onPinDragStart(pinEl, event) {
    this._draggingPin = pinEl;
    this._dragMoved = false;
    this._dragStartPos = { x: event.clientX, y: event.clientY };
    pinEl.classList.add('dragging');
  }

  _onPinDragMove(event) {
    if (!this._draggingPin) return;

    const dx = event.clientX - this._dragStartPos.x;
    const dy = event.clientY - this._dragStartPos.y;
    if (!this._dragMoved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
    this._dragMoved = true;

    const coords = this._clientToPercent(event.clientX, event.clientY);
    if (coords) {
      this._draggingPin.style.left = `${coords.x}%`;
      this._draggingPin.style.top = `${coords.y}%`;
    }
  }

  async _onPinDragEnd(event) {
    const pinEl = this._draggingPin;
    if (!pinEl) return;

    pinEl.classList.remove('dragging');
    this._draggingPin = null;

    if (this._dragMoved) {
      const coords = this._clientToPercent(event.clientX, event.clientY);
      if (coords) await this._movePin(pinEl.dataset.pinId, coords.x, coords.y);
    }
    this._dragMoved = false;
  }

  /* ----------------------------------------------------------
     Local Pin Double-Click
     ---------------------------------------------------------- */

  _onPinDoubleClick(pinId) {
    const pins = this._getPins();
    const pin = pins.find((p) => p.id === pinId);
    if (!pin?.linkedJournalId) return;

    try {
      const doc = fromUuidSync(pin.linkedJournalId);
      if (doc?.sheet) doc.sheet.render({ force: true });
    } catch (err) {
      console.warn('Chronicle MapViewer: Could not open linked journal', err);
    }
  }

  _openPinConfig(pinId) {
    const pins = this._getPins();
    const pin = pins.find((p) => p.id === pinId);
    if (!pin) return;

    new PinConfigDialog({
      pin: { ...pin },
      pinTypes: VIEWER_PIN_TYPES,
      onSave: (updated) => this._updatePin(updated),
      onDelete: (id) => this._deletePin(id),
    }).render({ force: true });
  }

  /* ----------------------------------------------------------
     Chronicle Marker placement / edit (GM only)
     ---------------------------------------------------------- */

  _beginChronicleMarkerPlacement(event) {
    if (!game.user.isGM) {
      this._setActiveTool(null);
      return;
    }
    const coords = this._eventToPercent(event);
    if (!coords) return;

    const mapId = this.document.getFlag(FLAG_SCOPE, 'mapId');
    if (!mapId) {
      ui.notifications.warn(game.i18n.localize('CHRONICLE.MapViewer.NotChronicleMap'));
      this._setActiveTool(null);
      return;
    }

    new ChronicleMarkerConfigDialog({
      look: this._currentLook(),
      marker: {
        id: null,
        name: '',
        description: '',
        x: coords.x,
        y: coords.y,
        pin_category: 'note',
        color: _kindLook(this._currentLook(), 'note').color,
        visibility: 'everyone',
      },
      mode: 'create',
      onSave: async (data) => {
        const mapSync = _getMapSync();
        if (!mapSync) return;
        await mapSync.createMarker(mapId, data);
        this.render(false);
      },
    }).render({ force: true });

    this._setActiveTool(null);
  }

  /** This map's resolved look, for the marker window's pin preview. */
  _currentLook() {
    const meta = _getMapSync()?.getMapData(this.document)?.meta
      || this.document.getFlag(FLAG_SCOPE, 'chronicleMapMeta');
    return sanitizeLook(meta?.look);
  }

  _openChronicleMarkerConfig(markerId) {
    if (!game.user.isGM || !markerId) return;
    const mapId = this.document.getFlag(FLAG_SCOPE, 'mapId');
    if (!mapId) return;

    const mapSync = _getMapSync();
    const data = mapSync?.getMapData(this.document);
    const marker = (data?.markers || []).find((m) => m.id === markerId);
    if (!marker) return;

    new ChronicleMarkerConfigDialog({
      look: this._currentLook(),
      marker: { ...marker },
      mode: 'edit',
      onSave: async (updated) => {
        await mapSync?.updateMarker(mapId, markerId, updated);
        this.render(false);
      },
      onDelete: async () => {
        await mapSync?.deleteMarker(mapId, markerId);
        this.render(false);
      },
    }).render({ force: true });
  }

  _onChronicleMarkerDoubleClick(markerId) {
    const mapSync = _getMapSync();
    const data = mapSync?.getMapData(this.document) || this._readChronicleFromFlags();
    const marker = (data.markers || []).find((m) => m.id === markerId);
    if (!marker?.entity_id) return;

    const journal = game.journal.find((j) => j.getFlag(FLAG_SCOPE, 'entityId') === marker.entity_id);
    if (journal?.sheet) journal.sheet.render({ force: true });
  }

  /* ----------------------------------------------------------
     Coordinate Conversion
     ---------------------------------------------------------- */

  _eventToPercent(event) {
    return this._clientToPercent(event.clientX, event.clientY);
  }

  _clientToPercent(clientX, clientY) {
    const img = this._viewer?.querySelector('.map-surface');
    if (!img) return null;

    const imgRect = img.getBoundingClientRect();
    if (!imgRect.width || !imgRect.height) return null;

    const x = ((clientX - imgRect.left) / imgRect.width) * 100;
    const y = ((clientY - imgRect.top) / imgRect.height) * 100;

    return {
      x: Math.max(0, Math.min(100, Math.round(x * 10) / 10)),
      y: Math.max(0, Math.min(100, Math.round(y * 10) / 10)),
    };
  }

  /* ----------------------------------------------------------
     Local Pin Foundry-Socket Sync
     ---------------------------------------------------------- */

  _emitPinChange(action, pin) {
    // Other clients redraw from the page, so the message names the pin and
    // carries nothing of it (an unshared pin's label would be readable).
    game.socket.emit(SOCKET_CHANNEL, {
      type: 'map-viewer',
      ...socketPinNote(action, pin),
      pageId: this.document.id,
      userId: game.user.id,
    });
  }

  _onSocketMessage(data) {
    if (data.type !== 'map-viewer') return;
    if (data.pageId !== this.document.id) return;
    if (data.userId === game.user.id) return;
    this.render(false);
  }
}


/* ============================================================
   PinConfigDialog — local pin editor (already ApplicationV2)
   ============================================================ */

export class PinConfigDialog extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: 'chronicle-pin-config',
    classes: ['chronicle-pin-config'],
    window: {
      title: 'CHRONICLE.MapViewer.PinConfig',
      resizable: false,
    },
    position: {
      width: 340,
    },
    actions: {
      'save-pin': PinConfigDialog.#onSave,
      'delete-pin': PinConfigDialog.#onDelete,
    },
  };

  static PARTS = {
    config: {
      template: 'modules/chronicle-sync/templates/pin-config.hbs',
    },
  };

  constructor({ pin, pinTypes, onSave, onDelete }) {
    super({
      id: `chronicle-pin-config-${pin.id}`,
      window: { title: game.i18n.localize('CHRONICLE.MapViewer.PinConfig') },
    });
    this._pin = pin;
    this._pinTypes = pinTypes;
    this._onSaveCallback = onSave;
    this._onDeleteCallback = onDelete;
  }

  async _prepareContext(_options = {}) {
    const pinTypes = {};
    for (const [key, val] of Object.entries(this._pinTypes)) {
      pinTypes[key] = {
        ...val,
        label: game.i18n.localize(`CHRONICLE.MapViewer.PinTypes.${key}`),
      };
    }
    return {
      pin: this._pin,
      pinTypes,
      isGM: game.user.isGM,
    };
  }

  static #onSave(_event, _target) {
    const form = this.element.querySelector('.chronicle-pin-config-form');
    if (!form) return;

    const updated = {
      ...this._pin,
      label: form.querySelector('[name="label"]').value.trim() || this._pin.label,
      type: form.querySelector('[name="type"]').value,
      description: form.querySelector('[name="description"]').value.trim(),
      linkedJournalId: form.querySelector('[name="linkedJournalId"]').value.trim() || null,
    };

    const sharedCb = form.querySelector('[name="shared"]');
    if (sharedCb) updated.shared = sharedCb.checked;

    if (this._onSaveCallback) this._onSaveCallback(updated);
    this.close();
  }

  static async #onDelete(_event, _target) {
    const confirmed = await confirmDialog({
      title: game.i18n.localize('CHRONICLE.MapViewer.PinDelete'),
      content: `<p>${game.i18n.localize('CHRONICLE.MapViewer.PinDeleteConfirm')}</p>`,
    });
    if (confirmed) {
      if (this._onDeleteCallback) this._onDeleteCallback(this._pin.id);
      this.close();
    }
  }
}


/* ============================================================
   ChronicleMarkerConfigDialog — Chronicle marker editor (GM only)
   ============================================================ */

export class ChronicleMarkerConfigDialog extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: 'chronicle-marker-config',
    classes: ['chronicle-marker-config'],
    window: {
      title: 'CHRONICLE.MapViewer.MarkerConfig',
      resizable: false,
    },
    position: { width: 360 },
    actions: {
      'save-marker': ChronicleMarkerConfigDialog.#onSave,
      'delete-marker': ChronicleMarkerConfigDialog.#onDelete,
    },
  };

  static PARTS = {
    config: {
      template: 'modules/chronicle-sync/templates/chronicle-marker-config.hbs',
    },
  };

  constructor({ marker, mode, onSave, onDelete, look }) {
    const id = marker?.id ? `chronicle-marker-config-${marker.id}` : 'chronicle-marker-config-new';
    super({
      id,
      window: { title: game.i18n.localize('CHRONICLE.MapViewer.MarkerConfig') },
    });
    this._marker = marker;
    this._mode = mode || 'edit';
    this._onSaveCallback = onSave;
    this._onDeleteCallback = onDelete;
    this._look = sanitizeLook(look);
    /** Chronicle's icon catalog; empty on an older Chronicle (no picker then). */
    this._iconCatalog = _getMapSync()?.getIconCatalog?.() || [];
  }

  /** The marker's icon to start from: its own, else its kind's. */
  _startIcon() {
    const kind = CHRONICLE_MARKER_CATEGORIES.includes(this._marker?.pin_category)
      ? this._marker.pin_category : 'note';
    return this._marker?.icon ? markerIconClass(this._marker.icon) : PIN_ICONS[kind].faIcon;
  }

  async _prepareContext(_options = {}) {
    const currentIcon = this._startIcon();
    const iconGroups = groupIconCatalog(this._iconCatalog);
    const currentGroup = this._iconCatalog.find((i) => i.id === currentIcon)?.category || '';
    const pin = pinMetrics(this._look.pinStyle, 'm');
    const kind = CHRONICLE_MARKER_CATEGORIES.includes(this._marker?.pin_category)
      ? this._marker.pin_category : 'note';
    const categories = CHRONICLE_MARKER_CATEGORIES.map((key) => ({
      key,
      label: _kindLook(this._look, key).label,
      faIcon: PIN_ICONS[key].faIcon,
      color: _kindLook(this._look, key).color,
    }));
    const visibilityOptions = VISIBILITY_VALUES.map((v) => ({
      value: v,
      label: game.i18n.localize(`CHRONICLE.MapViewer.MarkerVisibility.${v}`),
    }));
    return {
      marker: this._marker,
      mode: this._mode,
      isCreate: this._mode === 'create',
      categories,
      visibilityOptions,
      hasIcons: iconGroups.length > 0,
      iconGroups,
      currentIcon,
      currentGroup,
      pickerId: this._marker?.id || 'new',
      pin,
      previewSvg: new Handlebars.SafeString(pinShapeSvg(this._look.pinStyle, _kindLook(this._look, kind).color, false)),
    };
  }

  /** Wire the icon picker: groups and search filter the grid, a click picks. */
  _onRender(context, options) {
    super._onRender?.(context, options);
    const root = this.element?.querySelector('.cs-icon-picker');
    if (!root) return;
    const hidden = root.querySelector('[name="icon"]');
    const search = root.querySelector('.cs-icon-search');
    const choices = [...root.querySelectorAll('.cs-icon-choice')];
    const groups = [...root.querySelectorAll('.cs-icon-group')];
    const none = root.querySelector('.cs-icon-none');
    const glyph = root.querySelector('.cs-icon-preview-pin i');
    let group = groups.find((g) => g.getAttribute('aria-pressed') === 'true')?.dataset.group || '';

    const filter = () => {
      const q = search.value.trim().toLowerCase();
      let shown = 0;
      for (const c of choices) {
        const ok = q ? c.dataset.label.toLowerCase().includes(q) : (!group || c.dataset.group === group);
        c.hidden = !ok;
        if (ok) shown++;
      }
      none.hidden = shown > 0;
      for (const g of groups) g.setAttribute('aria-pressed', String(!q && g.dataset.group === group));
    };
    for (const g of groups) {
      g.addEventListener('click', () => { group = g.dataset.group; search.value = ''; filter(); });
    }
    search.addEventListener('input', filter);
    for (const c of choices) {
      c.addEventListener('click', () => {
        hidden.value = c.dataset.icon;
        for (const o of choices) o.setAttribute('aria-pressed', String(o === c));
        if (glyph) glyph.className = `fa-solid ${markerIconClass(c.dataset.icon)}`;
      });
    }
    filter();
  }

  static #onSave(_event, _target) {
    const form = this.element.querySelector('.chronicle-marker-config-form');
    if (!form) return;

    const name = form.querySelector('[name="name"]').value.trim() || 'Marker';
    const description = form.querySelector('[name="description"]').value.trim();
    const category = form.querySelector('[name="pin_category"]').value;
    const visibility = form.querySelector('[name="visibility"]').value;
    const safeCategory = CHRONICLE_MARKER_CATEGORIES.includes(category) ? category : 'note';
    const safeVisibility = VISIBILITY_VALUES.includes(visibility) ? visibility : 'everyone';

    // Older Chronicle servers treat `PUT /maps/:id/markers/:mid` as a full
    // replace: a missing entity_id, visibility_rules or foundry_id is written
    // back as NULL, clearing the entity link, the per-user allow/deny list and
    // the module's own Foundry pairing key. Current Chronicle merges (absent
    // keys are kept), so spreading the stored marker under the edited fields
    // (as PinConfigDialog.#onSave above does for local pins) is harmless there
    // and still protects older servers. The read-only keys the spread carries
    // (id, map_id, created_at, entity_name, …) aren't on the wire struct and
    // are ignored.
    const data = {
      ...this._marker,
      name,
      description,
      x: this._marker.x,
      y: this._marker.y,
      pin_category: safeCategory,
      // A colour picked in Chronicle stays while the kind does; a new kind
      // brings its own colour, as Chronicle's pickers do.
      color: safeCategory === this._marker?.pin_category && this._marker?.color
        ? this._marker.color : _kindLook(this._look, safeCategory).color,
      icon: this._iconForSave(form, safeCategory, this._marker?.pin_category),
      visibility: safeVisibility,
    };

    if (this._onSaveCallback) this._onSaveCallback(data);
    this.close();
  }

  /**
   * The icon to send: the picked one when it is in Chronicle's catalog;
   * without a catalog (older Chronicle) the marker keeps its own icon, and
   * a new one takes its kind's. Changing the kind changes an icon that was
   * the old kind's own.
   */
  _iconForSave(form, kind, fromKind) {
    const picked = this._iconCatalog.length ? form.querySelector('[name="icon"]')?.value : null;
    const own = this._marker?.icon ? markerIconClass(this._marker.icon) : null;
    // A new kind brings its icon where the pin still wears the old kind's
    // (or the plain pin), as Chronicle's pickers do; an icon picked by hand stays.
    const follows = kind !== fromKind && (!own || own === 'fa-map-pin' || own === PIN_ICONS[fromKind]?.faIcon);
    if (picked && !(follows && picked === own)) {
      const ids = new Set(this._iconCatalog.map((i) => i.id));
      if (ids.has(picked)) return picked;
    }
    return own && !follows ? own : PIN_ICONS[kind].faIcon;
  }

  static async #onDelete(_event, _target) {
    const confirmed = await confirmDialog({
      title: game.i18n.localize('CHRONICLE.MapViewer.MarkerDelete'),
      content: `<p>${game.i18n.localize('CHRONICLE.MapViewer.MarkerDeleteConfirm')}</p>`,
    });
    if (confirmed) {
      if (this._onDeleteCallback) this._onDeleteCallback();
      this.close();
    }
  }
}
