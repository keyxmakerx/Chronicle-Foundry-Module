/**
 * Local copies of the pictures inside Chronicle page text, kept in the
 * world's own folder (`worlds/<world>/chronicle-media/<uuid>.<ext>`).
 *
 * Chronicle serves media only through signed links that expire after
 * minutes, so a journal cannot point at Chronicle directly: players would
 * see a broken picture soon after every pull. A copy in the world's files is
 * served by Foundry itself, to everyone who can see the journal. Media ids
 * are random UUIDs and a file never changes under its id, so a copy is made
 * once and reused.
 *
 * GM-only pictures are never copied (scripts/_inline-pictures.mjs). The GM's
 * own client shows them from a fresh signed link, swapped in on screen by
 * `watchGMPictures`; the stored HTML keeps the plain Chronicle path.
 *
 * GM only: uploading to the world's files needs the GM's file permission,
 * and the signed links need the GM's API key.
 */

import { getSetting, setSetting } from './settings.mjs';
import { _isAllowedImageHost, _describeRejection, isChronicleLoopUrl } from './_url-validation.mjs';
import { LOOP_MIME, loopMetaOk, loopHeadersOk, loopBytesOk } from './_loop-check.mjs';
import {
  MEDIA_ID_RE, PICTURE_DIR_NAME, extensionForMime, chronicleSrcFor, mediaIdFromChronicleSrc,
} from './_inline-pictures.mjs';
import { blankPicture } from './_blank-picture.mjs';

/** A copy larger than this is skipped; Chronicle's own upload limit is lower. */
export const MAX_PICTURE_BYTES = 25 * 1024 * 1024;

/** Signed links last 15 minutes on Chronicle; reuse one for 10. */
export const SIGNED_LINK_TTL_MS = 10 * 60 * 1000;

/**
 * Foundry's FilePicker across v12 (global) and v13+ (namespaced).
 * @returns {any|null}
 */
function filePicker() {
  const ns = globalThis.foundry?.applications?.apps?.FilePicker;
  return ns?.implementation ?? ns ?? globalThis.FilePicker?.implementation ?? globalThis.FilePicker ?? null;
}

export class PictureStore {
  /**
   * @param {object} deps
   * @param {{get: (path: string) => Promise<any>}} deps.api Chronicle API client.
   * @param {() => string} [deps.worldId]
   * @param {typeof fetch} [deps.fetchFn]
   * @param {() => any} [deps.picker] FilePicker class.
   * @param {{get: () => string[], set: (ids: string[]) => Promise<void>}} [deps.retired]
   *   ids whose file is a blank left by `retire`, kept across sessions
   */
  constructor({ api, worldId, fetchFn, picker, retired } = {}) {
    this._api = api;
    this._worldId = worldId ?? (() => globalThis.game?.world?.id ?? '');
    this._fetch = fetchFn ?? ((...a) => globalThis.fetch(...a));
    this._picker = picker ?? filePicker;
    this._retired = retired ?? {
      get: () => getSetting('blankedPictures') || [],
      set: (ids) => setSetting('blankedPictures', ids),
    };
    /** @type {Map<string, string>|null} media id → local path, null until listed */
    this._known = null;
    /** @type {Map<string, Promise<string>>} */
    this._inFlight = new Map();
    /** Moving-token ids refused this session. */
    this._refused = new Set();
    /** @type {Map<string, {url: string, at: number}>} */
    this._signed = new Map();
    this._dirReady = null;
  }

  /** The world-relative folder the copies live in. */
  get dir() {
    return `worlds/${this._worldId()}/${PICTURE_DIR_NAME}`;
  }

  /**
   * Make sure each id has a local copy. Never throws: a picture that can't
   * be copied keeps its Chronicle path and is retried on the next pull.
   * @param {string[]} ids
   * @param {{refresh?: string[], loops?: string[]}} [opts] `refresh`: ids to
   *   copy again even though a file is there (ones `retire` blanked in an
   *   earlier session); `loops`: ids of moving tokens, copied under the
   *   stricter loop check and stored as `.webm`
   * @returns {Promise<Map<string, string>>} id → local path, for the ids copied
   */
  async ensure(ids, { refresh = [], loops = [] } = {}) {
    const out = new Map();
    const wanted = (ids || []).filter((id) => MEDIA_ID_RE.test(id));
    const wantedLoops = (loops || []).filter((id) => MEDIA_ID_RE.test(id));
    if (wanted.length === 0 && wantedLoops.length === 0) return out;
    await this._listExisting();
    for (const id of refresh) this._known.delete(String(id).toLowerCase());
    for (const id of wanted) {
      const path = await this._ensureOne(id);
      if (path) out.set(id, path);
    }
    for (const id of wantedLoops) {
      const path = await this._ensureOne(id, true);
      if (path) out.set(id, path);
    }
    return out;
  }

  /** @private */
  async _listExisting() {
    if (this._known) return;
    const known = new Map();
    // A blank left by `retire` is not a copy: the next ensure copies again.
    const blanked = new Set(this.retiredIds());
    try {
      const res = await this._picker()?.browse?.('data', this.dir);
      for (const file of res?.files || []) {
        const m = /([0-9a-f-]{36})\.[a-z0-9]+$/i.exec(decodeURIComponent(String(file)));
        if (m && MEDIA_ID_RE.test(m[1]) && !blanked.has(m[1].toLowerCase())) known.set(m[1].toLowerCase(), file);
      }
      this._dirReady = Promise.resolve(true);
    } catch {
      // No folder yet: made on the first copy.
    }
    this._known = known;
  }

  /** @private */
  async _ensureDir() {
    if (!this._dirReady) {
      this._dirReady = (async () => {
        try {
          await this._picker()?.createDirectory?.('data', this.dir, {});
        } catch (err) {
          // Already there is fine; anything else surfaces on the upload.
          if (!/EEXIST|exists/i.test(String(err?.message || err))) {
            console.warn('Chronicle: could not create the picture folder', err);
          }
        }
        return true;
      })();
    }
    return this._dirReady;
  }

  /** @private */
  _ensureOne(id, loop = false) {
    const known = this._known?.get(id);
    if (known) return Promise.resolve(known);
    if (loop && this._refused.has(id)) return Promise.resolve('');
    if (!this._inFlight.has(id)) {
      const p = (loop ? this._copyLoop(id) : this._copy(id))
        .catch((err) => {
          console.warn(`Chronicle: could not copy picture ${id}`, err);
          return '';
        })
        .finally(() => this._inFlight.delete(id));
      this._inFlight.set(id, p);
    }
    return this._inFlight.get(id);
  }

  /** @private */
  async _copy(id) {
    const meta = await this._api.get(`/media/${id}`);
    const ext = extensionForMime(meta?.mime_type);
    if (!ext) return '';
    if (Number(meta?.file_size) > MAX_PICTURE_BYTES) return '';

    const url = this._absolute(meta?.url || '');
    if (!url) return '';
    // No redirects: the bytes must come from the Chronicle host itself.
    const res = await this._fetch(url, { credentials: 'omit', redirect: 'error' });
    if (!res?.ok) return '';
    const blob = await res.blob();
    if (!blob || blob.size > MAX_PICTURE_BYTES) return '';
    if (extensionForMime(blob.type) !== ext) return '';

    await this._ensureDir();
    const file = new File([blob], `${id}.${ext}`, { type: blob.type });
    const up = await this._picker()?.upload?.('data', this.dir, file, {}, { notify: false });
    const path = up?.path || '';
    if (path) {
      this._known?.set(id, path);
      await this._setRetired(id, false);
    }
    return path;
  }

  /**
   * Copy a moving token. Only Chronicle's loop route is fetched, only
   * `video/webm` within the size cap whose first bytes are the WebM magic is
   * stored; anything else is refused with a log line and the caller keeps the
   * still.
   * @private
   */
  async _copyLoop(id) {
    // A refusal is remembered for the session so the file isn't fetched again
    // every pull; "Chronicle did not serve it" is not one, it may be transient.
    const refuse = (why, transient = false) => {
      if (!transient) this._refused.add(id);
      console.warn(`Chronicle: not copying moving token ${id}: ${why}`);
      return '';
    };
    const meta = await this._api.get(`/media/${id}`);
    if (!loopMetaOk(meta)) return refuse('Chronicle does not describe it as a WebM token loop within the size limit');
    const apiUrl = getSetting('apiUrl');
    const link = String(meta?.url || '');
    const joined = /^https?:/i.test(link)
      ? link
      : (apiUrl ? `${String(apiUrl).replace(/\/+$/, '')}${link.startsWith('/') ? '' : '/'}${link}` : '');
    // Fetch exactly the string the check resolved, never the raw link.
    const absolute = isChronicleLoopUrl(joined, apiUrl, id);
    if (!absolute) return refuse('its link is not Chronicle\'s loop route');
    const res = await this._fetch(absolute, { credentials: 'omit', redirect: 'error' });
    if (!res?.ok) return refuse('Chronicle did not serve it', true);
    const headers = { contentType: res.headers?.get?.('content-type') ?? '', contentLength: res.headers?.get?.('content-length') ?? null };
    if (!loopHeadersOk(headers)) return refuse(`unexpected type or size (${headers.contentType || 'no type'})`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!loopBytesOk(bytes)) return refuse('the file is empty, too large or not WebM');

    await this._ensureDir();
    const file = new File([bytes], `${id}.webm`, { type: LOOP_MIME });
    const up = await this._picker()?.upload?.('data', this.dir, file, {}, { notify: false });
    const path = up?.path || '';
    if (path) {
      this._known?.set(id, path);
      await this._setRetired(id, false);
    }
    return path;
  }

  /**
   * Make a copy unreachable: overwrite it with a blank picture of the same
   * name (Foundry can't delete files, but an upload replaces one) and forget
   * it, so the next `ensure` for that id copies it again, in this session or
   * a later one (the id is recorded in the `blankedPictures` setting).
   * @param {string} path a copy's path, as `ensure` returned it
   * @returns {Promise<string|null>} the media id blanked, or null when the
   *   path is not a copy in this store's folder or the upload failed
   */
  async retire(path) {
    const plain = decodeURIComponent(String(path || '').split(/[?#]/)[0]);
    const dir = this.dir;
    if (!plain.startsWith(`${dir}/`)) return null;
    const m = /^([0-9a-f-]{36})\.([a-z0-9]+)$/i.exec(plain.slice(dir.length + 1));
    if (!m || !MEDIA_ID_RE.test(m[1])) return null;
    const blank = blankPicture(m[2]);
    if (!blank) return null;
    const id = m[1].toLowerCase();
    try {
      const file = new File([blank.bytes], `${m[1]}.${m[2]}`, { type: blank.mime });
      const up = await this._picker()?.upload?.('data', dir, file, {}, { notify: false });
      if (!up?.path) return null;
    } catch (err) {
      console.warn(`Chronicle: could not blank the stored picture ${id}`, err);
      return null;
    }
    this._known?.delete(id);
    await this._setRetired(id, true);
    return id;
  }

  /**
   * Every file in the picture folder, read fresh. Empty when there is no
   * folder yet; throws when the folder can't be read, so a caller never
   * mistakes an unreadable folder for an empty one.
   * @returns {Promise<string[]>}
   */
  async listCopies() {
    let res;
    try {
      res = await this._picker()?.browse?.('data', this.dir);
    } catch (err) {
      if (/ENOENT|does not exist|not found/i.test(String(err?.message || err))) return [];
      throw err;
    }
    return (res?.files || []).map(String);
  }

  /**
   * Media ids whose file is a blank left by `retire`.
   * @returns {string[]}
   */
  retiredIds() {
    try {
      const ids = this._retired.get();
      return Array.isArray(ids) ? ids.map((x) => String(x).toLowerCase()) : [];
    } catch {
      return [];
    }
  }

  /**
   * Record or clear one id's blank. A failure only means a later session
   * reuses the blank instead of copying again; it never exposes a picture.
   * @private
   */
  async _setRetired(id, on) {
    const ids = new Set(this.retiredIds());
    if (ids.has(id) === on) return;
    if (on) ids.add(id);
    else ids.delete(id);
    try {
      await this._retired.set([...ids]);
    } catch (err) {
      console.warn('Chronicle: could not record a blanked picture', err);
    }
  }

  /**
   * A media link from Chronicle made absolute, only on the Chronicle host.
   * @private
   */
  _absolute(link) {
    const apiUrl = getSetting('apiUrl');
    if (!link) return '';
    if (/^https?:/i.test(link)) {
      if (_isAllowedImageHost(link, apiUrl)) return link;
      console.warn(_describeRejection('inline_picture', link, apiUrl));
      return '';
    }
    const base = String(apiUrl || '').replace(/\/+$/, '');
    return base ? `${base}${link.startsWith('/') ? '' : '/'}${link}` : '';
  }

  /**
   * A fresh signed link for one picture, for the GM's own screen only.
   * @param {string} id
   * @returns {Promise<string>}
   */
  async signedLink(id) {
    if (!MEDIA_ID_RE.test(id)) return '';
    const hit = this._signed.get(id);
    if (hit && Date.now() - hit.at < SIGNED_LINK_TTL_MS) return hit.url;
    try {
      const meta = await this._api.get(`/media/${id}`);
      const url = this._absolute(meta?.url || '');
      if (url) this._signed.set(id, { url, at: Date.now() });
      return url;
    } catch {
      return '';
    }
  }

  /**
   * A signed link to hand to every player, or '' when they couldn't all open
   * the file in Chronicle. Chronicle checks that only when asked for the
   * players audience, and says so; an older server that ignores the question
   * answers without the echo, which counts as no. Never cached: a picture
   * hidden from players since the last answer must not go out again.
   * @param {string} id
   * @returns {Promise<string>}
   */
  async playersLink(id) {
    if (!MEDIA_ID_RE.test(id)) return '';
    try {
      const meta = await this._api.get(`/media/${id}?audience=players`);
      return meta?.audience === 'players' ? this._absolute(meta?.url || '') : '';
    } catch {
      return '';
    }
  }
}

/**
 * The Chronicle path the GM's screen swaps a signed link in for, or null. In
 * a secret block any copy of a Chronicle picture counts; elsewhere only the
 * plain `/media/<uuid>` path does, which is what a picture on a page players
 * can't open keeps. A world copy outside a secret already loads.
 * @param {string|null} src
 * @param {boolean} inSecret
 * @param {string} apiUrl
 * @returns {string|null}
 */
export function gmPictureSrc(src, inSecret, apiUrl) {
  if (inSecret) return chronicleSrcFor(src, apiUrl) || null;
  const id = mediaIdFromChronicleSrc(String(src || ''));
  return id ? `/media/${id}` : null;
}

/**
 * Show GM-only pictures, and the pictures of pages players can't open, on
 * the GM's screen. They are stored with the plain Chronicle path, which
 * Foundry can't load; this swaps a fresh signed link into each such <img> as
 * it appears. Editors are left alone, so the swapped link is never typed
 * into a saved page.
 * @param {PictureStore} store
 * @returns {() => void} stop watching
 */
export function watchGMPictures(store) {
  const root = globalThis.document?.body;
  const MO = globalThis.MutationObserver;
  if (!root || !MO) return () => {};
  const apiUrl = () => getSetting('apiUrl');

  const fix = (img) => {
    if (img.closest?.('[contenteditable="true"], .ProseMirror')) return;
    const plain = gmPictureSrc(img.getAttribute('src'), !!img.closest?.('section.secret'), apiUrl());
    if (!plain) return;
    const id = plain.slice('/media/'.length);
    store.signedLink(id).then((url) => {
      if (url && img.getAttribute('src') !== url) img.setAttribute('src', url);
    });
  };
  const scan = (node) => {
    if (node?.nodeType !== 1) return;
    if (node.tagName === 'IMG') fix(node);
    else node.querySelectorAll?.('img').forEach(fix);
  };

  const obs = new MO((records) => {
    for (const r of records) r.addedNodes.forEach(scan);
  });
  obs.observe(root, { childList: true, subtree: true });
  return () => obs.disconnect();
}
