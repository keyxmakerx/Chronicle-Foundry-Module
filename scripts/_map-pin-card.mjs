/**
 * The card a Chronicle pin opens in the map viewer, laid out as Chronicle's
 * own: name, kind, who can see it, description, and where it leads. It holds
 * only what the marker this viewer already has holds.
 *
 * Pure: `tools/test-map-drawings.mjs`.
 */
import { escapeHtml } from './_escape-html.mjs';

/**
 * The journal page of another map, when this world has it and this user can
 * open it; otherwise null.
 * @param {Iterable<object>} journals
 * @param {string|null|undefined} mapId
 * @param {object} user
 * @param {(page: object) => string|null} mapIdOf
 */
export function linkedMapPage(journals, mapId, user, mapIdOf) {
  if (!mapId || !journals) return null;
  for (const entry of journals) {
    for (const page of entry?.pages ?? []) {
      if (mapIdOf(page) === mapId && page.testUserPermission?.(user, 'OBSERVER')) return page;
    }
  }
  return null;
}

/**
 * @param {{name?: string, description?: string, visibility?: string}} marker
 * @param {object} view
 * @param {string} view.kind the kind's name as this map shows it
 * @param {string} view.color the kind's colour, already checked
 * @param {string} [view.pageName] the linked entry, when the viewer can open it
 * @param {string} [view.mapLabel] "Open <map>", when the viewer can open it
 * @param {string} [view.editLabel] set for the GM
 * @param {string} view.hiddenLabel
 * @param {string} view.closeLabel
 * @returns {string} the card's inner markup
 */
export function pinCardHtml(marker, { kind, color, pageName, mapLabel, editLabel, hiddenLabel, closeLabel }) {
  const button = (act, label) => `<button type="button" class="cs-pincard-btn" data-card="${act}">${escapeHtml(label)}</button>`;
  const hidden = marker?.visibility === 'dm_only'
    ? `<span class="cs-pincard-badge"><i class="fa-solid fa-eye-slash"></i> ${escapeHtml(hiddenLabel)}</span>` : '';
  const row = (mapLabel ? button('map', mapLabel) : '') + (editLabel ? button('edit', editLabel) : '');
  return `<button type="button" class="cs-pincard-close" data-card="close" aria-label="${escapeHtml(closeLabel)}"><i class="fa-solid fa-xmark"></i></button>`
    + `<div class="cs-pincard-title"><span class="cs-pincard-dot" style="background:${/^#[0-9a-fA-F]{3,8}$/.test(color) ? color : 'transparent'}"></span><strong>${escapeHtml(marker?.name || '')}</strong></div>`
    + `<div class="cs-pincard-meta">${escapeHtml(kind)}${hidden}</div>`
    + (marker?.description ? `<div class="cs-pincard-desc">${escapeHtml(marker.description)}</div>` : '')
    + (pageName ? `<button type="button" class="cs-pincard-link" data-card="page">${escapeHtml(pageName)}</button>` : '')
    + (row ? `<div class="cs-pincard-row">${row}</div>` : '');
}
