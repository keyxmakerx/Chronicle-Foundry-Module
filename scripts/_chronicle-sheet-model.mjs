/**
 * Pure rules for the Chronicle sheet (`chronicle-sheet.mjs`): which facts a
 * journal may carry, what the sheet's header and contents show, and which
 * journals the sheet is offered to. `tools/test-chronicle-sheet.mjs`.
 */

/** Most facts a journal carries; a page with more shows these and links to Chronicle. */
export const MAX_FACTS = 12;

/** The sheet's id as Foundry stores it in `flags.core.sheetClass`. */
export const CHRONICLE_SHEET_CLASS = 'chronicle-sync.ChronicleJournalSheet';

/** Field types with no single value to show. */
const NO_VALUE_TYPES = new Set(['rule', 'textarea']);

/** Keys that hold a token's picture ids and settings, which only tools read. */
const TOKEN_KEYS = new Set([
  'token_image', 'token_loop', 'token_motion', 'token_framing', 'framed_image', 'token_source', 'token_looks', 'token_effects',
]);

/** Values `factShown` turns into words, by field type. */
const FACT_KINDS = { link: 'page', calendar_date: 'date' };

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** A calendar date as Chronicle stores it; what follows the bar picks countdown lengths. */
const CALENDAR_DATE = /^(-?\d+)-(\d+)-(\d+)(?:\|[\d,]*)?$/;

/** Chronicle's climates whose name isn't their id in words. */
const CLIMATE_NAMES = { mediterranean: 'Warm coast' };

const idWords = (id) => {
  const words = String(id ?? '').trim().replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** A climate's name from its id. */
export function climateName(id) {
  return Object.hasOwn(CLIMATE_NAMES, id) ? CLIMATE_NAMES[id] : idWords(id);
}

/** A terrain's name from its id. */
export const terrainName = idWords;

/**
 * The fields a page has: its category's, with the page's own changes (some
 * hidden, renamed or added), as Chronicle merges them.
 */
function pageFields(defs, overrides) {
  const hidden = new Set(Array.isArray(overrides?.hidden) ? overrides.hidden : []);
  const modified = overrides?.modified && typeof overrides.modified === 'object' ? overrides.modified : {};
  const added = Array.isArray(overrides?.added) ? overrides.added : [];
  return [
    ...defs.filter((d) => d?.key && !hidden.has(d.key)).map((d) => {
      const m = Object.hasOwn(modified, d.key) ? modified[d.key] : null;
      return m ? { ...d, label: m.label ?? d.label, type: m.type ?? d.type } : d;
    }),
    ...added.filter((d) => d?.key),
  ];
}

/**
 * The page's field values every reader of the journal may see. A journal's
 * flags reach every client that has it, so a field whose value Chronicle
 * keeps from some readers (GM-only, owner-only) is never included, nor is a
 * field the page doesn't define: with no definition there is no way to know
 * who may see it. Values are trimmed to short text; a linked page is kept as
 * its id and a calendar date as its numbers, marked for `factShown`, because
 * who may see the page and what the months are called can change.
 * @param {Record<string, unknown>|null|undefined} fieldsData - entity.fields_data
 * @param {Array<{key: string, label?: string, type?: string, gm_only?: boolean, owner_only?: boolean}>|null|undefined} defs - the category's fields
 * @param {object} [opts]
 * @param {object|null} [opts.overrides] - entity.field_overrides
 * @param {(entityId: string) => boolean} [opts.canOpen] - whether players can open a linked page
 * @returns {Array<{label: string, value: string, kind?: 'page'|'date'}>}
 */
export function playerSafeFacts(fieldsData, defs, { overrides = null, canOpen = () => false } = {}) {
  if (!fieldsData || typeof fieldsData !== 'object' || !Array.isArray(defs)) return [];
  const fields = pageFields(defs, overrides);
  // A key kept from players under either definition stays kept.
  const kept = new Set([...defs, ...fields].filter((d) => d?.gm_only || d?.owner_only).map((d) => d.key));
  const out = [];
  for (const def of fields) {
    if (kept.has(def.key) || TOKEN_KEYS.has(def.key) || NO_VALUE_TYPES.has(def.type)) continue;
    const value = factValue(fieldsData[def.key], def, canOpen);
    if (!value) continue;
    const kind = FACT_KINDS[def.type];
    out.push({ label: factLabel(def), value, ...(kind && { kind }) });
    if (out.length >= MAX_FACTS) break;
  }
  return out;
}

const isList = (def) => def.json_list === true || String(def.key).endsWith('_json');

/** A list's label, without the " Data" a game system adds to name its storage. */
function factLabel(def) {
  const label = String(def.label || def.key);
  return ((isList(def) && label.replace(/ Data$/, '').trim()) || label).slice(0, 60);
}

/**
 * A stored list as a reader sees it: plain values, or the names of its
 * entries. Null when it isn't such a list.
 */
function listWords(v, def) {
  let list = v;
  if (typeof v === 'string') {
    if (!v.trim().startsWith('[')) return null;
    try { list = JSON.parse(v); } catch { return null; }
  }
  if (!Array.isArray(list)) return null;
  const plain = (x) => typeof x === 'string' || typeof x === 'number';
  if (list.every(plain)) {
    // Someone may have typed "[x]" into an ordinary field.
    return Array.isArray(v) || isList(def) ? list.map((x) => String(x).trim()).filter(Boolean).join(', ') : null;
  }
  const names = list.map((x) => (plain(x?.name) ? String(x.name).trim() : ''));
  return names.every(Boolean) ? names.join(', ') : null;
}

/** Text with a game system's {@category term|shown} markers as the words they stand for. */
const plainRefs = (text) => text.replace(/\{@[a-zA-Z]+\s+([^}|]*)(?:\|([^}]*))?\}/g, (_m, term, shown) => shown || term);

function factValue(v, def, canOpen) {
  if (v == null || v === '') return '';
  const text = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  switch (def.type) {
    case 'checkbox':
      return v === true || text === 'true' || text === 'on' ? 'Yes' : 'No';
    case 'link':
      return UUID.test(text) && canOpen(text) ? text : '';
    case 'calendar_date':
      return CALENDAR_DATE.test(text) ? text.split('|')[0] : '';
    case 'climate':
      return climateName(text);
    case 'terrain':
      return terrainName(text);
    default:
  }
  if (v === false) return '';
  if (v === true) return 'Yes';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  const words = listWords(v, def);
  if (words !== null) return words.slice(0, 160);
  // A list no one can read as words is storage, not something to show.
  if (isList(def)) return '';
  return plainRefs(text).slice(0, 160);
}

/**
 * One stored fact as this user reads it: a linked page by its name, a
 * calendar date with its month's name. Null when it names a page this user
 * can't open here, an unmarked page id included: that is one an older
 * version saved.
 * @param {{label: string, value: string, kind?: string}} fact
 * @param {object} ctx
 * @param {(entityId: string) => ({name: string, uuid: string}|null)} ctx.pageFor
 * @param {(date: {year: number, month: number, day: number}) => string} ctx.dateText
 * @returns {{label: string, value: string, uuid?: string}|null}
 */
export function factShown(fact, { pageFor, dateText }) {
  const value = String(fact?.value ?? '');
  if (!fact?.label || !value) return null;
  if (fact.kind === 'page' || UUID.test(value)) {
    const page = pageFor(value);
    return page?.name ? { label: fact.label, value: page.name, uuid: page.uuid } : null;
  }
  const d = fact.kind === 'date' ? CALENDAR_DATE.exec(value) : null;
  if (d) return { label: fact.label, value: dateText({ year: Number(d[1]), month: Number(d[2]), day: Number(d[3]) }) };
  return { label: fact.label, value };
}

/** Page names sync gives a section with no heading of its own. */
const UNTITLED = new Set(['Content', 'Overview']);

/**
 * Whether a text page's own title is left out of the sheet. Sync keeps each
 * section's heading in its text, so that title would be said twice; the
 * lead text of a synced page has no heading and its title is sync's
 * stand-in. Any other page keeps its title: Player Notes, and pages a GM
 * adds with no heading of their own.
 * @param {{name: string, html?: string, isPlayerNotes?: boolean, linked?: boolean}} page
 * @returns {boolean}
 */
export function pageTitleHidden({ name, html, isPlayerNotes, linked }) {
  if (isPlayerNotes) return false;
  const first = /^\s*(?:<(?!h[1-6]\b)[^>]*>\s*)*<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(String(html ?? ''));
  const heading = first ? first[1].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() : null;
  if (heading !== null && heading === String(name ?? '').trim()) return true;
  return !!linked && heading === null && UNTITLED.has(name);
}

/**
 * What the sheet shows around the pages.
 * @param {object} j
 * @param {string} [j.category] - flag entityType
 * @param {string|null} [j.folder] - the journal's own folder name, when it is not the category's
 * @param {string[]} [j.tags]
 * @param {Array<{label: string, value: string}>} [j.facts]
 * @param {Array<{id: string, name: string, type: string, sort: number, isPlayerNotes?: boolean}>} j.pages - the pages this user can see
 * @param {{overview: string, playerNotes: string}} labels
 * @returns {{eyebrow: string[], tags: string[], facts: Array<{label: string, value: string}>, contents: Array<{pageId: string, label: string}>}}
 */
export function sheetModel({ category, folder, tags, facts, pages }, labels) {
  const eyebrow = [category, folder].map((s) => String(s ?? '').trim()).filter(Boolean);
  if (eyebrow.length === 2 && eyebrow[0] === eyebrow[1]) eyebrow.pop();
  const contents = [...(pages || [])]
    .filter((p) => p?.type === 'text')
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))
    .map((p) => ({
      pageId: p.id,
      untitled: !p.isPlayerNotes && UNTITLED.has(p.name),
      label: p.isPlayerNotes ? labels.playerNotes : UNTITLED.has(p.name) ? labels.overview : String(p.name || labels.overview),
    }))
    // Sync names the text before a page's first heading Overview, so a page
    // that also has an Overview heading would list two alike; the lead text
    // sits at the top anyway, so only the later one is listed.
    .filter((c, i, all) => !c.untitled || !all.slice(i + 1).some((o) => o.label === c.label))
    .map(({ pageId, label }) => ({ pageId, label }));
  return {
    eyebrow,
    tags: (Array.isArray(tags) ? tags : []).map((t) => String(t ?? '').trim()).filter(Boolean),
    facts: Array.isArray(facts) ? facts.filter((f) => f?.label && f?.value) : [],
    // One section needs no contents list.
    contents: contents.length > 1 ? contents : [],
  };
}

/**
 * Which linked journals get or lose the sheet. The sheet is offered once per
 * journal, and the offer is recorded, so a GM who picks another sheet for a
 * journal keeps it. Turning the setting off takes the sheet back only from
 * journals that still use it because it was offered.
 * @param {Array<{id: string, linked: boolean, sheetClass: string, offered: boolean}>} journals
 * @param {boolean} enabled - the "Show synced journals as Chronicle pages" setting
 * @returns {Array<{id: string, sheetClass: string, offered: boolean}>} updates to write
 */
export function sheetClassPlan(journals, enabled) {
  const out = [];
  for (const j of journals || []) {
    if (!j?.linked) continue;
    if (enabled && !j.offered) {
      // A sheet the GM already chose for this journal stays.
      if (!j.sheetClass) out.push({ id: j.id, sheetClass: CHRONICLE_SHEET_CLASS, offered: true });
      else out.push({ id: j.id, sheetClass: j.sheetClass, offered: true });
    } else if (!enabled && j.offered && j.sheetClass === CHRONICLE_SHEET_CLASS) {
      out.push({ id: j.id, sheetClass: '', offered: false });
    }
  }
  return out;
}
