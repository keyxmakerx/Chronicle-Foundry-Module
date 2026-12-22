/**
 * Chronicle's links in synced journals, drawn as links that work in
 * Foundry. Every user's client swaps each `<a data-mention-id>` on screen
 * for a Foundry link to the mentioned page's journal, and each other link to
 * a Chronicle page for one that doesn't leave the game (`_mention-links.mjs`
 * decides which kind). The GM's client also links a mentioned scene to the
 * scene. The saved page is never changed, so pushes send Chronicle's own
 * markup back as it came.
 *
 * Watches the whole document, like `gm-secret-view.mjs`, so it covers every
 * journal sheet in v12 to v14, pages shown inline and secret blocks the GM's
 * view fills in. Editors are skipped: they must show the saved text.
 */

import { FLAG_SCOPE } from './constants.mjs';
import { getSetting } from './settings.mjs';
import {
  MENTION_SELECTOR, SCENE_SELECTOR, SITE_LINK_SELECTOR, mentionTarget, siteLinkTarget,
} from './_mention-links.mjs';

const DONE = 'data-chronicle-mention';

/** The linked journal for a Chronicle page id, and whether this user may read it. */
function journalFor(entityId) {
  const journal = game.journal?.find?.((j) => j.getFlag?.(FLAG_SCOPE, 'entityId') === entityId);
  if (!journal) return null;
  const canRead = game.user?.isGM || journal.testUserPermission?.(game.user, 'OBSERVER') === true;
  return { id: journal.id, canRead };
}

function siteBase() {
  try {
    return getSetting('apiUrl') || null;
  } catch {
    return null;
  }
}

/** A link that opens Chronicle beside the game. */
function outLink(url) {
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.className = 'chronicle-mention-out';
  link.title = game.i18n.localize('CHRONICLE.Mentions.OpenInChronicle');
  return link;
}

/** The element that replaces any other link to a Chronicle page, with the same words in it. */
function drawnSiteLink(a) {
  const target = siteLinkTarget(a.getAttribute('href'), { journalFor, isGM: game.user?.isGM === true, siteBase: siteBase() });
  const el = target.kind === 'journal' ? game.journal.get(target.journalId)?.toAnchor?.({ name: a.textContent })
    : target.kind === 'chronicle' ? outLink(target.url) : null;
  const out = el ?? document.createElement('span');
  out.replaceChildren(...a.childNodes);
  return out;
}

/**
 * A mentioned scene as a link that goes to it, or null when it stays as text.
 * GMs only: as in Chronicle, a player reads the name and never learns whether
 * the map exists.
 */
function drawnScene(span) {
  if (!game.user?.isGM) return null;
  const scene = game.scenes?.get?.(span.getAttribute('data-scene-id'));
  const link = scene?.toAnchor?.({ name: span.textContent });
  if (!link) return null;
  // Foundry's own click on a scene link opens its settings, not the map.
  link.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    scene.view();
  });
  return link;
}

const DRAW = [[MENTION_SELECTOR, drawn], [SCENE_SELECTOR, drawnScene], [SITE_LINK_SELECTOR, drawnSiteLink]];
const ANY = DRAW.map(([sel]) => sel).join(', ');

/** The element that replaces one mention on screen. */
function drawn(a) {
  const target = mentionTarget(
    { id: a.getAttribute('data-mention-id'), text: a.textContent, href: a.getAttribute('href') },
    {
      journalFor,
      isGM: game.user?.isGM === true,
      siteBase: siteBase(),
      hiddenLabel: game.i18n.localize('CHRONICLE.Mentions.Hidden'),
    },
  );
  if (target.kind === 'journal') {
    const journal = game.journal.get(target.journalId);
    const link = journal?.toAnchor?.({ name: target.label });
    if (link) return link;
  }
  if (target.kind === 'chronicle') {
    const link = outLink(target.url);
    link.textContent = target.label;
    return link;
  }
  const span = document.createElement('span');
  span.className = 'chronicle-mention-text';
  span.textContent = target.label;
  return span;
}

/**
 * Start drawing Chronicle's links as Foundry links. Every user.
 * @returns {() => void} stops watching
 */
export function watchMentionLinks() {
  const root = globalThis.document?.body;
  const MO = globalThis.MutationObserver;
  if (!root || !MO) return () => {};

  const swap = (a) => {
    if (a.hasAttribute(DONE)) return;
    if (a.closest?.('[contenteditable="true"], .ProseMirror, textarea')) return;
    try {
      const el = DRAW.find(([sel]) => a.matches(sel))[1](a);
      (el ?? a).setAttribute(DONE, '1');
      if (el) a.replaceWith(el);
    } catch (err) {
      // A link that can't be drawn stays as it is rather than breaking the page.
      a.setAttribute(DONE, 'failed');
      console.warn('Chronicle Sync | Could not draw a mention link', err);
    }
  };
  const scan = (node) => {
    if (node?.nodeType !== 1) return;
    if (node.matches?.(ANY)) swap(node);
    node.querySelectorAll?.(ANY).forEach(swap);
  };

  scan(root);
  const obs = new MO((records) => {
    for (const r of records) r.addedNodes.forEach(scan);
  });
  obs.observe(root, { childList: true, subtree: true });
  return () => obs.disconnect();
}
