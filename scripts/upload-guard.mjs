/**
 * Catches a player's file upload before Foundry refuses it.
 *
 * A GM may take File Browser and upload rights away from players. Foundry
 * then answers any upload (the file picker's Upload, a file dropped on it or
 * on the canvas) with a bare server error. For a player without the upload
 * right this wraps FilePicker's upload so the request is never sent, and a
 * plain notice says pictures are changed in Chronicle, with a button to the
 * player's hero page when there is one. Rights are read on each attempt, so
 * a GM who gives them back needs no reload. The GM is never wrapped.
 */

import { FLAG_SCOPE, MODULE_ID } from './constants.mjs';
import { chroniclePageUrl } from './_hero-looks.mjs';
import { choiceDialog } from './_dialogs.mjs';
import { escapeHtml } from './_escape-html.mjs';
import { heroEntityId, uploadNotice } from './_upload-notice.mjs';

const WRAPPED = Symbol.for('chronicle-sync.uploadGuard');
let showing = false;

function setting(key, fallback) {
  try {
    return globalThis.game.settings.get(MODULE_ID, key) ?? fallback;
  } catch {
    return fallback;
  }
}

function mappedToChronicle(userId) {
  try {
    return Object.values(JSON.parse(setting('userMappings', '{}')) ?? {}).includes(userId);
  } catch {
    return false;
  }
}

/** The notice for the current user, or null to let the upload through. */
function currentNotice() {
  const game = globalThis.game;
  const user = game?.user;
  if (!user) return null;
  const entityIdOf = (a) => a?.getFlag?.(FLAG_SCOPE, 'entityId') ?? null;
  const entityId = heroEntityId({ character: user.character, actors: game.actors?.contents ?? [], entityIdOf });
  return uploadNotice({
    isGM: !!user.isGM,
    canUpload: user.can?.('FILES_UPLOAD') !== false,
    mapped: mappedToChronicle(user.id),
    heroUrl: chroniclePageUrl({ apiUrl: setting('apiUrl', ''), campaignId: setting('campaignId', ''), entityId }),
  });
}

/** One notice at a time: a drop of several files is one attempt to the player. */
async function showNotice(notice) {
  if (showing) return;
  showing = true;
  try {
    const i18n = globalThis.game.i18n;
    const text = i18n.localize(notice.message);
    if (!notice.link) {
      globalThis.ui?.notifications?.info(text);
      // The other files of the same drop arrive just after; one toast is enough.
      await new Promise((r) => setTimeout(r, 3000));
      return;
    }
    const pick = await choiceDialog({
      title: i18n.localize('CHRONICLE.UploadBlocked.Title'),
      content: `<p>${escapeHtml(text)}</p>`,
      buttons: [
        { action: 'open', label: i18n.localize('CHRONICLE.UploadBlocked.Open'), icon: 'fa-solid fa-arrow-up-right-from-square', default: true },
        { action: 'close', label: i18n.localize('CHRONICLE.UploadBlocked.Close') },
      ],
    });
    if (pick?.action === 'open') globalThis.window?.open(notice.link, 'chronicle-page', 'popup,noopener,width=1100,height=850');
  } finally {
    showing = false;
  }
}

function wrap(cls) {
  if (!cls || typeof cls.upload !== 'function' || cls.upload[WRAPPED]) return;
  const original = cls.upload;
  const guarded = function (...args) {
    let notice = null;
    try {
      notice = currentNotice();
    } catch (err) {
      console.warn('Chronicle Sync | upload check failed; leaving it to Foundry', err);
    }
    if (!notice) return original.apply(this, args);
    // A caller that asked for a quiet upload handles the failure itself.
    if (args[4]?.notify !== false) showNotice(notice).catch((err) => console.warn('Chronicle Sync | upload notice failed', err));
    // Foundry's own failed upload resolves false too.
    return Promise.resolve(false);
  };
  guarded[WRAPPED] = true;
  cls.upload = guarded;
}

/** On ready, for players only. */
export function registerUploadGuard() {
  if (globalThis.game?.user?.isGM) return;
  try {
    const ns = globalThis.foundry?.applications?.apps?.FilePicker;
    const base = ns ?? globalThis.FilePicker;
    wrap(base);
    // A replacement picker class with its own upload needs its own wrap.
    const impl = ns?.implementation;
    if (impl && impl !== base && Object.hasOwn(impl, 'upload')) wrap(impl);
  } catch (err) {
    console.warn('Chronicle Sync | upload guard not installed', err);
  }
}
