/**
 * What a player sees when they try to upload a file the GM doesn't let them
 * upload. Foundry's own refusal names no reason and no way forward; pictures
 * for synced heroes are changed in Chronicle, so the notice says that and,
 * when it can, links the player's hero page there.
 * Pure; see tools/test-upload-notice.mjs.
 */

/**
 * The notice for one upload attempt, or null when the upload should go ahead.
 * @param {object} p
 * @param {boolean} p.isGM
 * @param {boolean} p.canUpload  the user's FILES_UPLOAD permission
 * @param {boolean} p.mapped  the user has a Chronicle account in this world
 * @param {string|null} p.heroUrl  the user's hero page in Chronicle, if linked
 * @returns {{message: string, link: string|null}|null}
 */
export function uploadNotice({ isGM, canUpload, mapped, heroUrl }) {
  if (isGM || canUpload) return null;
  const link = mapped && typeof heroUrl === 'string' && /^https?:\/\//i.test(heroUrl) ? heroUrl : null;
  return { message: link ? 'CHRONICLE.UploadBlocked.Hero' : 'CHRONICLE.UploadBlocked.NoHero', link };
}

/**
 * The Chronicle page of the hero a user plays: their assigned character when
 * it is linked, else the only linked actor they own. Two or more is a guess,
 * so no link.
 * @param {object} p
 * @param {object|null} p.character  the user's assigned character
 * @param {Array<{isOwner?: boolean}>} p.actors
 * @param {(actor: object) => string|null} p.entityIdOf
 * @returns {string|null} the entity id
 */
export function heroEntityId({ character, actors = [], entityIdOf }) {
  const own = character ? entityIdOf(character) : null;
  if (own) return own;
  const linked = actors.filter((a) => a?.isOwner && entityIdOf(a));
  return linked.length === 1 ? entityIdOf(linked[0]) : null;
}
