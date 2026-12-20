/**
 * Chronicle Sync - what to do with summoned minions when a fight ends (GM)
 *
 * Draw Steel has no way to dismiss a summons: its tokens and actors stay when
 * the fight is over. When a fight is deleted (End fight in the Combat tab, or
 * from the system's own tracker), the answering GM's client lists the tokens
 * of summons that fought in it and removes them only on a yes. A fight that
 * never started, or a practice one, asks nothing, and tokens that were not in
 * this fight are never offered. Tokens only: the actors Draw Steel made stay in the world.
 */

import { choiceDialog } from './_dialogs.mjs';
import { escapeHtml } from './_escape-html.mjs';
import { isAnsweringGM } from './_stash-relay.mjs';
import { summonedTokens } from './_summons.mjs';
import { fightOf, fightTabOn } from './fight-tab.mjs';
import { log } from './logger.mjs';

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Fight.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Fight.${key}`));

/** Combats already asked about, so a repeated hook can't ask twice. */
const asked = new Set();

export function registerSummonCleanup() {
  if (!fightTabOn()) return;
  Hooks.on('deleteCombat', (combat) => {
    onCombatEnded(combat).catch((err) => log.warn('Fight: the minion clean-up failed', err));
  });
}

async function onCombatEnded(combat) {
  if (!game.user?.isGM || !isAnsweringGM(game.user, game.users?.activeGM)) return;
  if (!combat || asked.has(combat.id)) return;
  asked.add(combat.id);
  if (!(Number(combat.round) >= 1) || fightOf(combat).practice) return;
  const scene = combat.scene ?? game.scenes?.get(combat._source?.scene) ?? null;
  if (!scene) return;
  const actorIds = combat.combatants.map((c) => c.actorId).filter(Boolean);
  const fought = new Set(combat.combatants.map((c) => c.tokenId).filter(Boolean));
  const left = summonedTokens(scene.tokens.filter((d) => fought.has(d.id)).map((d) => ({ id: d.id, name: d.name, actor: d.actor })), actorIds);
  if (!left.length) return;
  const list = left.map((x) => `<li>${escapeHtml(x.name)}</li>`).join('');
  const pick = await choiceDialog({
    title: t('MinionsLeftTitle'),
    content: `<p>${escapeHtml(t('MinionsLeftAsk'))}</p><ul>${list}</ul>`,
    buttons: [
      { action: 'remove', label: t('MinionsRemove'), icon: 'fa-solid fa-trash' },
      { action: 'keep', label: t('MinionsKeep'), default: true },
    ],
  });
  if (pick?.action !== 'remove') return;
  try {
    const ids = left.map((x) => x.id).filter((id) => scene.tokens.has(id));
    if (ids.length) await scene.deleteEmbeddedDocuments('Token', ids);
    ui.notifications?.info(t('MinionsRemoved', { n: ids.length }));
  } catch (err) {
    log.warn('Fight: could not remove minion tokens', err);
    ui.notifications?.error(t('MinionsRemoveFailed'));
  }
}
