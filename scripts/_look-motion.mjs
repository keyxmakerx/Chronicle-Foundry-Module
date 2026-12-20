/**
 * The Steel look's banner ripple is an SVG filter that CSS names by id
 * (`filter: url(#cs-cloth-wave)`), so the filter has to exist once in the
 * page. A filter in a hidden SVG is only drawn where CSS applies it, and the
 * CSS applies it only when motion is not Calm and not reduced.
 */

export const CLOTH_FILTER_ID = 'cs-cloth-wave';
export const CLOTH_HOST_ID = 'cs-look-filters';

/** The hidden SVG holding the filter. The displacement map drifts sideways, so the cloth ripples in a breeze. */
export function clothFilterMarkup() {
  return `<svg id="${CLOTH_HOST_ID}" width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">`
    + `<filter id="${CLOTH_FILTER_ID}" x="-5%" y="-5%" width="110%" height="110%">`
    + '<feTurbulence type="fractalNoise" baseFrequency="0.006 0.018" numOctaves="2" seed="7" stitchTiles="stitch" result="n"/>'
    + '<feOffset in="n" dx="0" result="m"><animate attributeName="dx" values="0;-240" dur="9s" repeatCount="indefinite"/></feOffset>'
    + '<feDisplacementMap in="SourceGraphic" in2="m" scale="9" xChannelSelector="R" yChannelSelector="G"/>'
    + '</filter></svg>';
}

/**
 * Put the filter in the document once. Safe to call on every render.
 * @param {Document} [doc]
 * @returns {boolean} whether it added the filter now
 */
export function ensureClothFilter(doc = globalThis.document) {
  if (!doc?.body || doc.getElementById(CLOTH_HOST_ID)) return false;
  doc.body.insertAdjacentHTML('beforeend', clothFilterMarkup());
  return true;
}
