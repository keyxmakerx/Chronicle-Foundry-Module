/**
 * Host-allowlist for image URLs accepted from Chronicle. Without it a
 * tampered Chronicle response could point `image_url` at an
 * attacker-controlled host, and the Foundry client would fetch it, leaking
 * the player's IP, referer, and any applicable cookies/credentials.
 *
 * Rule: any full-URL image source from Chronicle MUST resolve to the same
 * scheme + hostname as the configured `apiUrl` setting (port need not
 * match — media may be reverse-proxied on a different port — but
 * subdomains must match exactly). Relative paths (`/media/foo.png`) go
 * through the callers' existing baseURL-prefix logic and can never carry
 * a cross-host destination, so they bypass this check.
 */

/**
 * Whether a full-URL image source is allowed to be fetched.
 *
 * @param {string} url - The candidate image URL (full URL with scheme).
 * @param {string} apiUrl - The configured Chronicle apiUrl setting.
 * @returns {boolean} `true` iff `url` parses, `apiUrl` parses, and the
 *   parsed scheme + hostname match. Returns `false` on any parse
 *   failure, mismatch, or non-string input — fail-closed by design.
 */
export function _isAllowedImageHost(url, apiUrl) {
  if (typeof url !== 'string' || !url) return false;
  if (typeof apiUrl !== 'string' || !apiUrl) return false;
  let target, base;
  try {
    target = new URL(url);
    base = new URL(apiUrl);
  } catch {
    return false;
  }
  return target.protocol === base.protocol && target.hostname === base.hostname;
}

/**
 * Build a consistent warning message for a rejected URL. Centralized
 * here so every callsite logs the same shape (kind + url + apiUrl),
 * which keeps operator triage straightforward.
 *
 * @param {string} kind - Callsite label (e.g., `map_image`, `token_image`, `media_url`).
 * @param {string} url - The rejected URL.
 * @param {string} apiUrl - The configured apiUrl (for the operator-facing context).
 * @returns {string}
 */
export function _describeRejection(kind, url, apiUrl) {
  return `Chronicle [${kind}]: rejected cross-host image URL (does not match apiUrl host). url=${JSON.stringify(url)} apiUrl=${JSON.stringify(apiUrl)}`;
}

const LOOP_PATH_RE = /^\/media\/loops\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/**
 * Whether a link is Chronicle's own moving-token route for this media id: the
 * configured Chronicle host, the `/media/loops/<id>` path (after any path
 * prefix on `apiUrl`), no credentials. This is the one non-picture route the
 * module fetches, so it is matched narrowly rather than by host alone.
 *
 * @param {string} url - Absolute, or a path relative to `apiUrl`.
 * @param {string} apiUrl - The configured Chronicle apiUrl setting.
 * @param {string} id - The media id the loop must be for.
 * @returns {string} the absolute URL resolved against `apiUrl`, which is the
 *   one string to fetch (a malformed link like `http:/media/...` is resolved
 *   here, not by the browser against Foundry's own origin); '' on any parse
 *   failure or mismatch.
 */
export function isChronicleLoopUrl(url, apiUrl, id) {
  if (typeof url !== 'string' || !url || typeof apiUrl !== 'string' || !apiUrl) return '';
  let target, base;
  try {
    base = new URL(apiUrl);
    target = new URL(url, `${base.origin}${base.pathname.replace(/\/+$/, '')}/`);
  } catch {
    return '';
  }
  if (target.protocol !== base.protocol || target.hostname !== base.hostname) return '';
  if (target.username || target.password) return '';
  const prefix = base.pathname.replace(/\/+$/, '');
  const path = target.pathname.startsWith(`${prefix}/`) ? target.pathname.slice(prefix.length) : '';
  const m = LOOP_PATH_RE.exec(path);
  return m && m[1].toLowerCase() === String(id).toLowerCase() ? target.href : '';
}
