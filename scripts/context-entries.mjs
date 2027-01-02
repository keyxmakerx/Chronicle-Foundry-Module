/**
 * Chronicle Sync - the module's entries on Foundry's right-click menus for
 * scenes and journals.
 *
 * Foundry builds a directory's right-click menu once, when the sidebar first
 * draws, which is before `ready`. An entry added from `ready` never shows,
 * so the entries are declared here and hooked at `init`; what each one does
 * is bound later, once sync exists, and an unbound entry stays hidden.
 */

/** Every entry the module adds, by directory. */
export const CONTEXT_ENTRIES = [
  { id: 'sceneWeather', doc: 'Scene', label: 'CHRONICLE.EdgeWeather.Menu', icon: 'fa-solid fa-cloud-sun-rain' },
  { id: 'openShop', doc: 'JournalEntry', label: 'CHRONICLE.ShopRoom.OpenShop', icon: 'fa-solid fa-store' },
  { id: 'giveMap', doc: 'JournalEntry', label: 'CHRONICLE.MapItems.Give', icon: 'fa-solid fa-map' },
  { id: 'handLetter', doc: 'JournalEntry', label: 'CHRONICLE.Letter.Hand.Menu', icon: 'fa-solid fa-envelope' },
];

/** v12 names the hook per document, v13 and later per directory; some versions fire both. */
export const CONTEXT_HOOKS = {
  Scene: ['getSceneDirectoryEntryContext', 'getSceneContextOptions'],
  JournalEntry: ['getJournalEntryContext', 'getJournalEntryContextOptions'],
};

const bound = new Map();

/**
 * Say what an entry does. `visible(row)` and `run(row)` get the clicked
 * directory row as an element.
 * @param {string} id
 * @param {{ visible?: (row: HTMLElement|null) => boolean, run: (row: HTMLElement|null) => unknown }} action
 */
export function bindContextEntry(id, action) {
  bound.set(id, action);
}

/** The directory row a menu was opened on, from a jQuery set or an element. */
export function rowOf(target) {
  const el = typeof HTMLElement !== 'undefined' && target instanceof HTMLElement ? target : target?.[0] ?? target ?? null;
  return el?.closest?.('[data-entry-id], [data-document-id]') ?? el;
}

/** The document id on a directory row. */
export function rowId(row) {
  return row?.dataset?.entryId || row?.dataset?.documentId || null;
}

/**
 * One menu entry in the shape this Foundry reads: v14 renamed name,
 * condition and callback to label, visible and onClick, and warns on the old names.
 */
export function menuEntry(def, generation, localize = (k) => k) {
  const shown = (target) => {
    const a = bound.get(def.id);
    if (!a) return false;
    try { return a.visible ? !!a.visible(rowOf(target)) : true; } catch { return false; }
  };
  const run = (target) => {
    const a = bound.get(def.id);
    if (!a) return;
    Promise.resolve()
      .then(() => a.run(rowOf(target)))
      .catch((err) => console.error(`Chronicle Sync | ${def.id} failed`, err));
  };
  const label = localize(def.label);
  const icon = `<i class="${def.icon}"></i>`;
  if (generation >= 14) return { label, icon, visible: shown, onClick: (_event, target) => run(target), chronicleId: def.id };
  return { name: label, icon, condition: shown, callback: (li) => run(li), chronicleId: def.id };
}

/** Add this directory's entries to a menu being built, once each. */
export function addEntries(doc, options, generation, localize) {
  if (!Array.isArray(options)) return;
  for (const def of CONTEXT_ENTRIES) {
    if (def.doc !== doc || options.some((o) => o?.chronicleId === def.id)) continue;
    options.push(menuEntry(def, generation, localize));
  }
}

/** Hook every entry. Call once at `init`. */
export function registerContextEntries() {
  const gen = () => Number(game.release?.generation) || 0;
  const localize = (k) => game.i18n?.localize?.(k) ?? k;
  for (const [doc, hooks] of Object.entries(CONTEXT_HOOKS)) {
    for (const hook of hooks) Hooks.on(hook, (_app, options) => addEntries(doc, options, gen(), localize));
  }
}
