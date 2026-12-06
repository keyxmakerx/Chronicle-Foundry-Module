/**
 * Chronicle Sync - Rules at hand on Draw Steel sheets
 *
 * A "Rules" button in a Draw Steel actor sheet's header opens a drawer inside
 * the sheet listing the rules that actor's abilities use, one line each, with
 * the whole rule a press away: the same glossary Chronicle's stat block reads,
 * so a rule reads the same on both sides. The GM's connection fetches the
 * glossary and keeps it in a world setting, which players read.
 */

import { getSetting, setSetting } from './settings.mjs';
import { trimGlossary, rulesFor, actorTexts, drawerHtml } from './_rule-cards.mjs';

const KINDS = ['combat', 'resource', 'action', 'keyword', 'condition', 'movement', 'duration', 'potency', 'malice'];
const CHARS = ['might', 'agility', 'reason', 'intuition', 'presence'];

/** The list's words in the user's language. */
function listWords() {
  return {
    kind: Object.fromEntries(KINDS.map((k) => [k, t(`Kind.${k}`)])),
    char: Object.fromEntries(CHARS.map((c) => [c, t(`Char.${c}`)])),
    potency: (char, n) => game.i18n.format('CHRONICLE.Rules.Potency', { char, n }),
    malice: (n) => game.i18n.format('CHRONICLE.Rules.Malice', { n }),
  };
}

const t = (key) => game.i18n.localize(`CHRONICLE.Rules.${key}`);
// Which sheets have their drawer open, and which rules are unfolded, kept for
// the session so a redraw of the sheet keeps them.
const openFor = new Set();
const unfoldedFor = new Map();

/**
 * Reads the matched system's glossary from Chronicle and keeps it for every
 * user. A Chronicle without the route, or a failed read, keeps the last copy.
 * @param {{get: (path: string) => Promise<any>}} api
 */
export async function loadRulesGlossary(api) {
  if (!game.user?.isGM) return;
  const system = getSetting('detectedSystem');
  if (!system) return;
  try {
    const list = trimGlossary(await api.get(`/systems/${system}/rules-glossary`));
    const now = getSetting('rulesGlossary') ?? [];
    if (list.length && JSON.stringify(list) !== JSON.stringify(now)) await setSetting('rulesGlossary', list);
  } catch (err) {
    if (err?.status !== 404) console.warn('Chronicle Sync | Could not read the rules glossary', err);
  }
}

export function registerRuleCards() {
  Hooks.on('renderActorSheet', onRender);
  Hooks.on('renderActorSheetV2', onRender);
}

function glossary() {
  try {
    const g = getSetting('rulesGlossary');
    return Array.isArray(g) ? g : [];
  } catch (err) {
    return [];
  }
}

function onRender(app, html) {
  try {
    const actor = app?.actor ?? app?.document;
    const root = html instanceof HTMLElement ? html : html?.[0];
    const header = root?.querySelector?.('.window-header');
    if (!actor || !header || game.system?.id !== 'draw-steel') return;
    header.querySelector('.chronicle-rules-button')?.remove();
    root.querySelector('.cs-rah')?.remove();
    const g = glossary();
    if (!g.length) return;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'header-control icon fa-solid fa-book-open chronicle-rules-button';
    button.title = t('Button');
    button.setAttribute('aria-label', t('Button'));
    const id = `cs-rah-${actor.id}`;
    button.setAttribute('aria-controls', id);
    const close = header.querySelector('[data-action="close"], .close');
    if (close) close.before(button);
    else header.append(button);

    const drawer = document.createElement('aside');
    drawer.className = 'cs-rah';
    drawer.id = id;
    drawer.setAttribute('aria-label', t('Title'));
    root.append(drawer);

    const key = actor.uuid;
    const draw = () => {
      const unfolded = unfoldedFor.get(key) ?? new Set();
      const items = rulesFor(actorTexts(actor), g, listWords());
      drawer.innerHTML = drawerHtml(items, { who: actor.name, title: t('Title'), hint: t('Hint'), empty: t('Empty'), close: t('Close') }, unfolded);
    };
    const show = (open) => {
      if (open) openFor.add(key); else openFor.delete(key);
      drawer.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      button.classList.toggle('is-active', open);
      if (open) draw();
    };
    button.addEventListener('click', (event) => {
      event.preventDefault();
      show(drawer.hidden);
      if (!drawer.hidden) drawer.querySelector('button')?.focus();
    });
    drawer.addEventListener('click', (event) => {
      if (event.target.closest('[data-rah-close]')) { show(false); button.focus(); return; }
      const row = event.target.closest('[data-rah-key]');
      if (!row || row.disabled) return;
      const k = row.dataset.rahKey;
      const unfolded = unfoldedFor.get(key) ?? new Set();
      if (unfolded.has(k)) unfolded.delete(k); else unfolded.add(k);
      unfoldedFor.set(key, unfolded);
      draw();
      drawer.querySelector(`[data-rah-key="${CSS.escape(k)}"]`)?.focus();
    });
    drawer.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      show(false);
      button.focus();
    });
    show(openFor.has(key));
  } catch (err) {
    // An extra on someone else's sheet: missing is fine, breaking the sheet is not.
    console.warn('Chronicle Sync | Rules at hand unavailable on this sheet', err);
  }
}
