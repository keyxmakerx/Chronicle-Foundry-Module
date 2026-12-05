/**
 * Shared by hero and creature sync: plan a Chronicle claim against an
 * actor's ownership and write the one grant it calls for. Only ever widens
 * access (see `planClaimOwnership`); the caller owns the notices and flags.
 */
import { planClaimOwnership } from './_claim-ownership-plan.mjs';

/**
 * @param {{ownership?: object, update: Function}} actor
 * @param {string} ownerId - Chronicle's owner_user_id now.
 * @param {string|null} previousOwnerId - the owner this client last applied.
 * @param {object} env
 * @param {Object<string,string>} env.mappings - Chronicle user id -> Foundry user id.
 * @param {Array<{id: string, isGM?: boolean}>} env.users - the world's users.
 * @param {number} env.ownerLevel - Foundry's OWNER level.
 * @param {object} env.options - update options, carrying the sync-write markers.
 * @returns {Promise<ReturnType<typeof planClaimOwnership>>}
 */
export async function grantClaim(actor, ownerId, previousOwnerId, { mappings, users, ownerLevel, options }) {
  const plan = planClaimOwnership({
    ownership: actor.ownership ?? {},
    chronicleOwnerId: ownerId,
    previousOwnerId,
    mappings,
    foundryUserIds: users.map((u) => u.id),
    gmUserIds: users.filter((u) => u.isGM).map((u) => u.id),
    ownerLevel,
  });
  if (plan.grantUserId) {
    await actor.update({ ownership: { [plan.grantUserId]: ownerLevel } }, options);
  }
  return plan;
}
