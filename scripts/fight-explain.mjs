/**
 * Chronicle Sync - the ? explain mode
 *
 * Press ? on the turn ribbon (or the tab), then click something: a number in
 * the Combat tab or ribbon, an ability, feature or effect on a sheet, or a
 * condition. A short explanation arrives in chat that only this person sees,
 * with a button that shows it to the table. Anyone may use it, on anything
 * they can already see: a document they may not read is refused, and only an
 * item's player-facing text is used (never the Director's notes). The card
 * carries only an embed or escaped words, never a document's stored HTML.
 */

import { escapeHtml as esc } from './_escape-html.mjs';
import { FLAG_SCOPE } from './constants.mjs';

const FLAG = 'explain';
const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Fight.Explain.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Fight.Explain.${key}`));

let on = false;
const listeners = new Set();

/** Is explain mode on for this person? */
export function explaining() {
  return on;
}

/** Turn explain mode on or off. */
export function toggleExplain(force) {
  on = typeof force === 'boolean' ? force : !on;
  document.body.classList.toggle('cs-explaining', on);
  if (on) ui.notifications?.info(t('Hint'));
  for (const fn of listeners) fn(on);
}

/** Be told when explain mode changes (the ribbon redraws its button). */
export function onExplainChange(fn) {
  listeners.add(fn);
}

/** The words behind one of the Combat tab's own numbers. */
function ownWords(key, el) {
  const unitEl = el.closest('[data-unit]');
  const combat = game.combat;
  const unitId = unitEl?.dataset.unit;
  const c = unitId ? (combat?.combatants.get(unitId) ?? combat?.groups?.get?.(unitId)?.members?.first?.()) : null;
  const actor = c?.actor;
  switch (key) {
    case 'resource': {
      const label = actor?.system?.hero?.primary?.label || t('ResourceGeneric');
      return { title: actor ? `${label} (${actor.name})` : label, body: t('Resource', { label }) };
    }
    case 'surges': case 'recoveries': case 'victories': case 'tokens': case 'malice': case 'stamina':
      return { title: t(`${key}Title`), body: t(key) };
    default:
      return null;
  }
}

/** Plain words from stored HTML, with any secret blocks left out. */
function plainWords(html) {
  const box = document.createElement('div');
  box.innerHTML = String(html ?? '');
  box.querySelectorAll('section.secret, script, style').forEach((n) => n.remove());
  return box.textContent.replace(/\s+/g, ' ').trim();
}

/**
 * A document's explanation. An item is embedded, so the system draws it the
 * way its sheet does and each reader's own client enriches it with their own
 * rights (secrets out, the Director's notes never included); anything else
 * gives its description as plain words.
 */
async function documentWords(uuid) {
  const doc = await fromUuid(uuid);
  if (!doc) return null;
  if (!doc.testUserPermission?.(game.user, 'OBSERVER') && !doc.isOwner) return { refused: true };
  if (doc.documentName === 'Item' && typeof doc.system?.toEmbed === 'function') {
    return { title: doc.name, body: `@Embed[${doc.uuid} inline]`, raw: true };
  }
  const text = plainWords(doc.system?.description?.value ?? doc.description ?? '');
  return { title: doc.name, body: text || t('NoText') };
}

/** A condition's rule, from the rules page the system points at. */
function conditionWords(id) {
  const cond = CONFIG.statusEffects?.find?.((s) => s.id === id);
  if (!cond) return null;
  const title = game.i18n.localize(cond.name ?? id);
  return cond.rule
    ? { title, body: `@Embed[${cond.rule} inline]`, raw: true }
    : { title, body: t('NoText') };
}

async function explainAt(el) {
  let words = null;
  const own = el.closest('[data-explain]');
  const docEl = el.closest('[data-document-uuid]');
  const statusEl = el.closest('[data-status-id]');
  if (own) words = ownWords(own.dataset.explain, own);
  else if (statusEl) words = conditionWords(statusEl.dataset.statusId);
  else if (docEl) words = await documentWords(docEl.dataset.documentUuid);
  if (!words) return false;
  if (words.refused) { ui.notifications?.warn(t('Refused')); return true; }
  const body = words.raw ? words.body : `<p>${esc(words.body)}</p>`;
  const content = `<div class="cs-explain"><header><b>${esc(words.title)}</b><span>${esc(t('OnlyYou'))}</span></header>${body}`
    + `<footer><button type="button" data-cs-explain="share">${esc(t('ShowTable'))}</button></footer></div>`;
  await ChatMessage.create({
    content,
    whisper: [game.user.id],
    speaker: { alias: t('Speaker') },
    flags: { [FLAG_SCOPE]: { [FLAG]: { title: words.title, body } } },
  });
  return true;
}

/** While explaining, the next click anywhere explains instead of acting. */
function onCapture(ev) {
  if (!on) return;
  const target = ev.target;
  if (!(target instanceof Element)) return;
  if (target.closest('[data-tr="explain"], [data-fight="explain"], #chat, .chat-popout')) return;
  ev.preventDefault();
  ev.stopImmediatePropagation();
  explainAt(target).then((done) => { if (!done) toggleExplain(false); })
    .catch((err) => { console.warn('Chronicle: explaining failed', err); toggleExplain(false); });
}

/** Wire the mode and the chat card's Show the table button. Called at ready on every client. */
export function registerExplain() {
  document.addEventListener('click', onCapture, true);
  document.addEventListener('keydown', (ev) => { if (on && ev.key === 'Escape') toggleExplain(false); });
  Hooks.on('renderChatMessageHTML', (msg, html) => {
    const data = msg.getFlag?.(FLAG_SCOPE, FLAG);
    const btn = html?.querySelector?.('[data-cs-explain="share"]');
    if (!btn) return;
    // Only its author can show it, and a shown copy has no button.
    if (!data || msg.author?.id !== game.user.id || !msg.whisper?.length) { btn.remove(); return; }
    btn.addEventListener('click', async () => {
      await ChatMessage.create({
        content: `<div class="cs-explain"><header><b>${esc(data.title)}</b></header>${data.body}</div>`,
        speaker: ChatMessage.getSpeaker(),
      });
      btn.disabled = true;
    });
  });
}
