/**
 * Rules at hand on a Foundry sheet: the same rules, one line first and the
 * whole rule one press away, that Chronicle's stat block shows. Pure, so it
 * runs under node --test; rule-cards.mjs draws it on the sheet.
 */

import { escapeHtml as esc } from './_escape-html.mjs';

// A one-line form longer than this is a paragraph; the first sentence of the
// whole rule stands in.
const SHORT_MAX = 160;
const MAX_ENTRIES = 400;
const MAX_TEXT = 4000;
// The categories a creature's turn draws on; class subclasses are not rules.
const RULE_CATS = new Set(['condition', 'action', 'combat', 'resource', 'duration', 'movement', 'keyword']);
// Words too common to mean their rule ("a straight line"), and rules every
// creature has, which would bury what this one does differently.
const SKIP = new Set(['line', 'wall', 'cube', 'burst', 'aura', 'size', 'speed', 'distance', 'walk', 'jump', 'vertical', 'kit',
  'objective', 'hover', 'stability', 'free-strike', 'melee', 'ranged', 'strike', 'weapon', 'winded', 'magic', 'psionic', 'area',
  'might', 'agility', 'reason', 'intuition', 'presence', 'recovery', 'respite', 'renown', 'wealth', 'hero-token', 'project-points',
  'domain', 'breakthrough', 'inciting-incident', 'leveled-treasure', 'heroic-resource', 'echelon', 'power-roll', 'edge', 'bane']);
const CHAR_KEY = { M: 'might', A: 'agility', R: 'reason', I: 'intuition', P: 'presence' };
// The words the list is written in, in English for tests; the sheet passes
// the localized set (CHRONICLE.Rules in lang/en.json).
export const ENGLISH = {
  kind: { combat: 'Rule', resource: 'Resource', action: 'Action', keyword: 'Keyword', condition: 'Condition', movement: 'Movement', duration: 'Duration', potency: 'Potency', malice: 'Director’s resource' },
  char: { might: 'Might', agility: 'Agility', reason: 'Reason', intuition: 'Intuition', presence: 'Presence' },
  potency: (char, n) => `Lands only if the target’s ${char} is below ${n}.`,
  malice: (n) => `Costs the Director ${n} Malice.`,
};

function str(v, max) {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

/**
 * Keeps what a sheet needs from Chronicle's rules glossary: the rule entries
 * (not class subclasses), with every text clamped. Anything else is dropped.
 * @param {any} list the raw glossary array
 * @returns {{slug:string,name:string,summary:string,description:string,category:string}[]}
 */
export function trimGlossary(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const e of list) {
    if (!e || typeof e !== 'object') continue;
    const slug = str(e.slug, 80).toLowerCase();
    const category = str(e.properties?.category ?? e.category, 40).toLowerCase();
    if (!slug || seen.has(slug) || !RULE_CATS.has(category) || !/^[a-z0-9-]+$/.test(slug)) continue;
    seen.add(slug);
    out.push({ slug, name: str(e.name, 80) || slug, summary: str(e.summary, MAX_TEXT), description: str(e.description, MAX_TEXT), category });
    if (out.length >= MAX_ENTRIES) break;
  }
  return out;
}

/** The one line a rule opens with. */
export function shortOf(entry) {
  const s = String(entry?.summary ?? '').replace(/\s+/g, ' ').trim();
  if (s && s.length <= SHORT_MAX) return s;
  const t = String(entry?.description || s).replace(/\s+/g, ' ').trim();
  const m = /^(.{20,}?[.!?])(\s|$)/.exec(t);
  const first = m ? m[1] : t;
  if (first.length <= SHORT_MAX) return first;
  const cut = first.lastIndexOf(' ', SHORT_MAX - 1);
  return first.slice(0, cut > 40 ? cut : SHORT_MAX - 1) + '…';
}

/** Plain words from HTML a sheet stores (an ability's effect). */
export function plainText(html) {
  return String(html ?? '').replace(/<[^>]*>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The rules some text uses, in the order it first uses them, once each (a
 * potency or a Malice cost once per value).
 * @param {string[]} texts plain text, in reading order
 * @param {ReturnType<typeof trimGlossary>} glossary
 * @param {typeof ENGLISH} [words]
 * @returns {{id:string,name:string,kind:string,line:string,full:string}[]}
 */
export function rulesFor(texts, glossary, words = ENGLISH) {
  const bySlug = new Map(glossary.map((e) => [e.slug, e]));
  // Longest names first, so "Escape Grab" claims its words before "Grab".
  const names = glossary.filter((e) => !SKIP.has(e.slug) && e.name.length >= 4)
    .sort((a, b) => b.name.length - a.name.length)
    .map((e) => ({ e, re: new RegExp('\\b' + escapeRe(e.name) + '\\b', 'gi') }));
  const hits = [];
  const seen = new Set();
  let pos = 0;
  const add = (at, key, item) => {
    if (seen.has(key)) return;
    seen.add(key);
    hits.push({ at, item });
  };
  for (const raw of texts) {
    const text = String(raw ?? '');
    const taken = [];
    const potency = bySlug.get('potency');
    if (potency) {
      for (const m of text.matchAll(/\b([MARIP]) ?< ?(\d+)\b/g)) {
        const say = words.potency(words.char[CHAR_KEY[m[1]]], m[2]);
        add(pos + m.index, 'potency|' + say, { id: 'potency', name: `${m[1]} < ${m[2]}`, kind: words.kind.potency, line: say, full: potency.description });
      }
    }
    const malice = bySlug.get('malice');
    if (malice) {
      for (const m of text.matchAll(/\b(\d+) Malice\b/g)) {
        const say = words.malice(m[1]);
        add(pos + m.index, 'malice|' + say, { id: 'malice', name: `${m[1]} Malice`, kind: words.kind.malice, line: say, full: malice.description });
      }
    }
    for (const w of names) {
      let m = null;
      for (const x of text.matchAll(w.re)) {
        const end = x.index + x[0].length;
        if (!taken.some(([a, b]) => x.index < b && end > a)) { m = x; taken.push([x.index, end]); break; }
      }
      // A potency or a cost already listed stands for its rule; the words
      // are still claimed above, so a shorter name can't match inside them.
      if (m && [...seen].some((k) => k.startsWith(w.e.slug + '|'))) continue;
      if (m) add(pos + m.index, w.e.slug, { id: w.e.slug, name: w.e.name, kind: words.kind[w.e.category] || w.e.category, line: shortOf(w.e), full: w.e.description || w.e.summary });
    }
    pos += text.length + 1;
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.item);
}

/**
 * The texts on an actor that its rules come from: the names and every
 * written value of its abilities and features, in sheet order.
 * @param {{items?: Iterable<any>}} actor
 */
export function actorTexts(actor) {
  const out = [];
  const walk = (v, depth) => {
    if (depth > 6 || out.length > 2000) return;
    if (typeof v === 'string') { if (v.trim()) out.push(plainText(v)); return; }
    if (Array.isArray(v) || v instanceof Set) { for (const x of v) walk(x, depth + 1); return; }
    if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], depth + 1);
  };
  const items = [...(actor?.items ?? [])];
  const fighting = items.filter((i) => i?.type === 'ability' || i?.type === 'feature');
  for (const item of (fighting.length ? fighting : items)) {
    out.push(String(item?.name ?? ''));
    walk(item?.system?.toObject ? item.system.toObject() : item?.system, 0);
  }
  return out;
}

/**
 * The drawer's markup. unfolded: the keys (`id|name`) whose whole rule shows.
 * @param {ReturnType<typeof rulesFor>} items
 * @param {{who:string, title:string, hint:string, empty:string, close:string}} words
 * @param {Set<string>} unfolded
 */
export function drawerHtml(items, words, unfolded) {
  const rows = items.map((it) => {
    const key = `${it.id}|${it.name}`;
    const more = it.full && it.full.replace(/\s+/g, ' ').trim() !== it.line;
    const open = more && unfolded.has(key);
    const full = open ? `<div class="cs-rah-full">${it.full.split(/\n\s*\n/).map((p) => `<p>${esc(p.trim())}</p>`).join('')}</div>` : '';
    return `<li class="cs-rah-row${open ? ' is-open' : ''}"><button type="button" class="cs-rah-b" data-rah-key="${esc(key)}" aria-expanded="${open}"${more ? '' : ' disabled'}>` +
      `<span class="cs-rah-t"><b>${esc(it.name)}</b><small>${esc(it.kind)}</small></span><span class="cs-rah-l">${esc(it.line)}</span></button>${full}</li>`;
  }).join('');
  return `<div class="cs-rah-head"><p class="cs-rah-cap">${esc(words.title)} · ${esc(words.who)}</p>` +
    `<button type="button" class="cs-rah-x" data-rah-close aria-label="${esc(words.close)}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>` +
    (rows ? `<ul class="cs-rah-list">${rows}</ul><p class="cs-rah-hint">${esc(words.hint)}</p>` : `<p class="cs-rah-hint">${esc(words.empty)}</p>`);
}
