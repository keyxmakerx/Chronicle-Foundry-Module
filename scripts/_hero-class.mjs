/**
 * The Glass look's glow follows the hero's class: the sheet root carries the
 * class as `data-cs-class`, and styles/hero-look-glass.css swaps the glow
 * colours per value. Only Draw Steel's heroic classes have one; any other
 * name (a homebrew class, a translated one) gets none and keeps the base glow.
 */

export const GLOW_CLASSES = Object.freeze([
  'fury', 'shadow', 'conduit', 'censor', 'elementalist', 'null', 'tactician', 'talent', 'troubadour', 'summoner', 'beastheart',
]);

/**
 * The slug the stylesheet keys on, or '' for a class it has no glow for.
 * @param {unknown} name  the hero's class item name
 * @returns {string}
 */
export function classGlowSlug(name) {
  if (typeof name !== 'string') return '';
  const slug = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  return GLOW_CLASSES.includes(slug) ? slug : '';
}

/**
 * Put the class on the sheet root, or take it off. Heroes only: a creature has no class.
 * @param {Element|null} el  the window root
 * @param {string} look  the sheet's look id
 * @param {unknown} className  the class item's name
 */
export function applyClassGlow(el, look, className) {
  if (!el?.dataset) return;
  const slug = look === 'glass' ? classGlowSlug(className) : '';
  if (slug) el.dataset.csClass = slug;
  else delete el.dataset.csClass;
}
