/**
 * "Build a monster" (GM) and "Build your hero" (a player with none) at the top
 * of the Actors tab. Each opens Chronicle's own builder in its own window;
 * what is made there comes in through creature and character sync.
 * Who sees what: `_build-buttons.mjs`.
 */
import { buildKind, buildUrl, openAlone } from './_build-buttons.mjs';
import { bringsAll } from './_creature-bring-in.mjs';
import { escapeHtml } from './_escape-html.mjs';
import { getSetting, getUserMappings, setSetting } from './settings.mjs';

const CLASS = 'cs-build';
const t = (key) => game.i18n.localize(`CHRONICLE.Build.${key}`);

let creatureTypeId = () => null;

function current() {
  const apiUrl = getSetting('apiUrl');
  const campaignId = getSetting('campaignId');
  const typeId = creatureTypeId();
  const kind = buildKind({
    isGM: !!game.user.isGM,
    connected: !!buildUrl({ apiUrl, campaignId, kind: 'hero' }),
    creatureTypeId: typeId,
    heroType: getSetting('heroMaking'),
    linked: Object.values(getUserMappings()).includes(game.user.id),
    user: game.user,
    actors: game.actors?.contents ?? [],
  });
  return { kind, url: kind ? buildUrl({ apiUrl, campaignId, kind, creatureTypeId: typeId }) : '' };
}

async function press() {
  const { kind, url } = current();
  if (!url) return;
  if (!openAlone(url, (...args) => window.open(...args))) {
    // The link is pressed by hand, which no pop-up blocker stops.
    await foundry.applications.api.DialogV2.prompt({
      window: { title: t(kind === 'hero' ? 'Hero' : 'Monster') },
      content: `<p>${escapeHtml(t('Blocked'))}</p><p><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t('BlockedLink'))}</a></p>`,
      ok: { label: t('Close') },
      rejectClose: false,
    });
    return;
  }
  ui.notifications.info(t(kind === 'hero' ? 'HeroNext' : bringsAll(getSetting('creatureBringIn')) ? 'MonsterNext' : 'MonsterNextUsed'));
}

function draw(html) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root?.querySelector) return;
  root.querySelector(`.${CLASS}`)?.remove();
  const { kind, url } = current();
  if (!url) return;
  const box = document.createElement('div');
  box.className = CLASS;
  box.innerHTML = `<button type="button"><i class="fa-solid ${kind === 'hero' ? 'fa-user-plus' : 'fa-dragon'}" aria-hidden="true"></i> ${escapeHtml(t(kind === 'hero' ? 'Hero' : 'Monster'))}</button>
    <small id="cs-build-where">${escapeHtml(t('Where'))}</small>`;
  const button = box.querySelector('button');
  button.setAttribute('aria-describedby', 'cs-build-where');
  button.addEventListener('click', () => {
    press().catch((err) => console.warn('Chronicle Sync | Could not open the builder', err));
  });
  const header = root.querySelector('.directory-header');
  if (header) header.append(box);
  else root.prepend(box);
}

/** Draw the tab again once what the buttons depend on is known or changes. */
export function refreshBuildButtons() {
  ui.actors?.render?.();
}

/**
 * Keep players' clients told whether a player may make a hero here, and as
 * which actor type. Only the GM's sync knows that.
 * @param {{syncManager: object, actorSync: object}} sync
 */
export async function publishHeroMaking({ syncManager, actorSync }) {
  const open = !!syncManager?.isPcClaimingEnabled?.() && !!actorSync?.feedActive?.();
  const type = open ? actorSync.heroActorType : '';
  if (getSetting('heroMaking') !== type) await setSetting('heroMaking', type);
}

/** @param {{creatureTypeId: () => number|null}} sources */
export function registerBuildButtons(sources) {
  creatureTypeId = sources.creatureTypeId;
  Hooks.on('renderActorDirectory', (_app, html) => {
    try {
      draw(html);
    } catch (err) {
      console.warn('Chronicle Sync | Build buttons unavailable', err);
    }
  });
  Hooks.on('chronicleUserMappingsChanged', refreshBuildButtons);
  // A player's hero arriving, or being handed over, takes their button away.
  Hooks.on('updateActor', (_actor, change) => { if (change && 'ownership' in change && !game.user.isGM) refreshBuildButtons(); });
  Hooks.on('updateUser', (user, change) => { if (user?.id === game.user.id && change && 'character' in change) refreshBuildButtons(); });
}
