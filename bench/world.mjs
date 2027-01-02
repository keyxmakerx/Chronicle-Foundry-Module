/**
 * Boots the real module against a fake Foundry world and a real Chronicle.
 *
 * `openWorld` is "the GM loads the world": a new SyncManager with the real
 * sync modules, connected over REST and WebSocket. `closeWorld` is "the GM
 * closes Foundry": hooks and socket go away, documents and settings stay, so
 * the next `openWorld` starts from exactly what Foundry would have saved.
 */

import { installFoundry } from './fake-foundry.mjs';
import { CHRONICLE_URL } from './chronicle.mjs';
import { buildChronicleFields } from '../scripts/adapters/generic-adapter.mjs';
import { ITEMS_CHANGED, touchedScalarKeys } from '../scripts/_actor-field-diff.mjs';

// The module narrates on console.debug/log; keep the bench output to results
// unless asked (BENCH_VERBOSE=1). Warnings and errors still print.
if (!process.env.BENCH_VERBOSE) {
  console.debug = () => {};
  console.log = () => {};
}

/** Requests the module has sent and not yet seen answered. */
const traffic = { inflight: 0, last: Date.now(), requests: [] };

const realFetch = globalThis.fetch;
// The page's own address, as a Foundry tab has one; world files are served there.
const FOUNDRY_ORIGIN = 'http://foundry.bench';
globalThis.location = { origin: FOUNDRY_ORIGIN };
globalThis.fetch = async (url, init = {}) => {
  // Foundry serving one of the open world's files.
  if (typeof url === 'string' && url.startsWith(`${FOUNDRY_ORIGIN}/`)) {
    const file = traffic.files?.get(url.slice(FOUNDRY_ORIGIN.length + 1));
    return file?.blob
      ? new Response(file.blob, { status: 200, headers: { 'content-type': file.type } })
      : new Response('', { status: 404 });
  }
  const isModule = String(init?.headers?.Authorization || init?.headers?.authorization || '').includes(traffic.moduleKey || '\u0000');
  if (!isModule) return realFetch(url, init);
  // "Chronicle can't be reached": the request never leaves, as on a dropped network.
  if (traffic.offline) throw new TypeError('fetch failed');
  traffic.inflight += 1;
  traffic.last = Date.now();
  const entry = { method: init.method || 'GET', url: String(url).replace(CHRONICLE_URL, '').replace(/^\/api\/v1\/campaigns\/[^/]+/, ''), body: init.body, status: 0 };
  traffic.requests.push(entry);
  // A scenario can act at the moment a request leaves, while it is in flight.
  traffic.onSend?.(entry);
  try {
    const res = await realFetch(url, init);
    entry.status = res.status;
    // The write reached Chronicle but its answer never came back.
    if (traffic.loseAnswer?.(entry)) throw new TypeError('fetch failed');
    return res;
  } finally {
    traffic.inflight -= 1;
    traffic.last = Date.now();
  }
};

let modulesLoaded = null;
async function loadModule() {
  // The module reads Foundry globals at import time in a few places, so the
  // first world must be installed before this runs.
  modulesLoaded ??= Promise.all([
    import('../scripts/settings.mjs'),
    import('../scripts/sync-manager.mjs'),
    import('../scripts/journal-sync.mjs'),
    import('../scripts/actor-sync.mjs'),
    import('../scripts/item-sync.mjs'),
    import('../scripts/map-sync.mjs'),
    import('../scripts/creature-sync.mjs'),
    import('../scripts/player-asks.mjs'),
    import('../scripts/cutscenes.mjs'),
    import('../scripts/roll-relay.mjs'),
    import('../scripts/dice-look-sync.mjs'),
    import('../scripts/chronicle-dice.mjs'),
    import('../scripts/npc-talk.mjs'),
  ]).then(([settings, sm, js, as, is, ms, cs, pa, cut, relay, looks, dice, talk]) => ({
    registerSettings: settings.registerSettings,
    SyncManager: sm.SyncManager,
    JournalSync: js.JournalSync,
    ActorSync: as.ActorSync,
    ItemSync: is.ItemSync,
    MapSync: ms.MapSync,
    CreatureSync: cs.CreatureSync,
    PlayerAsks: pa.PlayerAsks,
    CutsceneRelay: cut.CutsceneRelay,
    TalkRelay: talk.TalkRelay,
    registerTalks: talk.registerTalks,
    rollRelay: relay.rollRelay,
    diceLookSync: looks.diceLookSync,
    registerChronicleDiceSettings: dice.registerChronicleDiceSettings,
  }));
  return modulesLoaded;
}

/** The adapter's mapped numbers: Chronicle key and Foundry path. */
const BENCH_NUMBERS = [['hp', 'system.hp'], ['victories', 'system.hero.victories'], ['xp', 'system.hero.xp']];

/** The mapped numbers a system object (or a change to one) holds. */
function benchNumbers(system) {
  const out = {};
  for (const [key, path] of BENCH_NUMBERS) {
    const v = path.split('.').slice(1).reduce((o, k) => o?.[k], system);
    if (v !== undefined) out[key] = v;
  }
  return out;
}

/**
 * Draw Steel's hero lists, mapped as its package maps them: skills and
 * languages as sets of the system's keys, perks and bought ancestry traits
 * as items. Weapons stand in for a package that declares how an added item
 * starts, as D&D's does. The CONFIG slice is the part of Draw Steel's those sets read.
 */
export const BENCH_SET_FIELDS = [
  { key: 'skills_json', type: 'string', foundry_path: 'system.skills.value', foundry_format: 'set', foundry_choices: 'DRAW_STEEL.skills.list' },
  { key: 'languages_json', type: 'string', foundry_path: 'system.biography.languages', foundry_format: 'set', foundry_choices: 'DRAW_STEEL.languages' },
];
export const BENCH_LIST_FIELDS = [
  {
    key: 'perks_json', type: 'string', foundry_collection: 'items', foundry_item_type: ['perk'], foundry_writable: true,
    foundry_item_fields: { name: 'name', perkType: 'system.perkType', description: 'system.description.value' },
  },
  {
    key: 'ancestry_choices_json', type: 'string', foundry_collection: 'items', foundry_item_type: ['ancestryTrait'], foundry_writable: true,
    foundry_item_fields: { name: 'name', points: 'system.points' }, foundry_format: 'names',
  },
  {
    key: 'titles_json', type: 'string', foundry_collection: 'items', foundry_item_type: ['title'], foundry_writable: true,
    foundry_item_fields: { name: 'name', echelon: 'system.echelon', description: 'system.description.value', story: 'system.story' },
  },
  {
    key: 'weapons_json', type: 'string', foundry_collection: 'items', foundry_item_type: ['weapon'], foundry_writable: true,
    foundry_item_fields: { name: 'name', equipped: 'system.equipped' }, foundry_item_added: { 'system.equipped': { value: true } },
  },
  {
    key: 'abilities_json', type: 'string', foundry_collection: 'items', foundry_item_type: ['ability'], foundry_writable: true,
    foundry_item_fields: {
      name: 'name', type: 'system.type', category: 'system.category', cost: 'system.resource', keywords: 'system.keywords',
      powerRollChars: 'system.power.roll.characteristics', trigger: 'system.trigger', effects: 'system.effects',
    },
  },
];
export const benchHeroConfig = {
  DRAW_STEEL: {
    skills: { list: { lie: { label: 'Lie' }, sneak: { label: 'Sneak' }, handleAnimals: { label: 'Handle Animals' } } },
    languages: { caelian: { label: 'Caelian' }, highKuric: { label: 'High Kuric' }, variac: { label: 'Variac' } },
  },
};

/**
 * A minimal game-system adapter: Chronicle `fields_data.hp` is Foundry
 * `system.hp` (Victories and XP sit under `system.hero` as Draw Steel keeps
 * them), and the name follows the entity.
 */
export const benchAdapter = {
  systemId: 'bench',
  actorType: 'character',
  characterTypeSlug: 'character',
  // Same shape the generic adapter builds from a system's single-item fields.
  identityFields: ['ancestry', 'kit'].map((key) => ({
    key, type: 'string', foundry_collection: 'items', foundry_item_type: [key], foundry_item_single: true,
  })),
  // `hp` is the scalar the layer scenarios change; Victories and XP are the
  // progression numbers a hero's player changes in play.
  // `subclass` is mapped to its item as Draw Steel maps it, so a subclass
  // picked in Chronicle can be noted for the player to add.
  fieldDefs: [
    { key: 'hp', type: 'number', foundry_path: 'system.hp' },
    { key: 'victories', type: 'number', foundry_path: 'system.hero.victories' },
    { key: 'xp', type: 'number', foundry_path: 'system.hero.xp' },
    { key: 'subclass', type: 'string', foundry_collection: 'items', foundry_item_type: ['subclass'], foundry_item_single: true, foundry_item_join: true },
    ...BENCH_SET_FIELDS,
    ...BENCH_LIST_FIELDS,
  ],
  setFields: BENCH_SET_FIELDS,
  listItemFields: BENCH_LIST_FIELDS,
  // Of two same-named compendium items, the one of this edition.
  itemPrefer: { 'system.edition': 'new' },
  fromChronicleFields(entity) {
    const out = {};
    if (entity?.name) out.name = entity.name;
    for (const [key, path] of BENCH_NUMBERS) {
      const v = entity?.fields_data?.[key];
      if (v !== undefined && v !== null) out[path] = v;
    }
    return out;
  },
  // A full push carries each identity pick the actor has an item for, as
  // the generic adapter's does.
  toChronicleFields(actor) {
    return { ...benchNumbers(actor.system), ...buildChronicleFields(actor, benchAdapter.identityFields) };
  },
  // The item types those fields read, so adding, editing or removing one in
  // Foundry pushes it as the generic adapter does.
  itemFieldTypes: new Set(['ancestry', 'kit', 'subclass', 'perk', 'ancestryTrait']),
  toChronicleFieldsChanged(actor, change) {
    const out = benchNumbers(change?.system);
    // A set the edit touched goes as the generic adapter sends it.
    const sets = BENCH_SET_FIELDS.filter((f) => touchedScalarKeys(change || {}, [f]).length);
    Object.assign(out, buildChronicleFields(actor, sets));
    const items = change?.[ITEMS_CHANGED];
    // A list goes when an item of its type changed.
    if (items) Object.assign(out, buildChronicleFields(actor, BENCH_LIST_FIELDS.filter((f) => f.foundry_item_type.some((t) => t in items))));
    if (items) {
      for (const def of benchAdapter.identityFields) {
        const got = buildChronicleFields(actor, [def]);
        if (def.key in got) out[def.key] = got[def.key];
        else if (items[def.key] === 'deleted') out[def.key] = '';
      }
      // The subclass is Foundry-led, so it is pushed but never swapped.
      const sub = benchAdapter.fieldDefs.find((d) => d.key === 'subclass');
      Object.assign(out, buildChronicleFields(actor, [sub]));
    }
    return Object.keys(out).length ? out : null;
  },
};

/**
 * A system's creature fields, standing in for an installed package the same
 * way `benchAdapter` does: the fantasy campaign's own Creature type, its
 * `challenge_rating` as `system.cr`, and `hp` as Foundry-owned current
 * Stamina.
 */
export const benchCreatureFields = {
  system_id: 'bench',
  preset_slug: 'creature',
  foundry_actor_type: 'npc',
  foundry_pull_fields: ['hp'],
  fields: [
    { key: 'challenge_rating', label: 'Challenge Rating', type: 'string', foundry_path: 'system.cr' },
    { key: 'hp', label: 'HP', type: 'number', foundry_path: 'system.hp' },
  ],
};

/**
 * A system's item fields once the campaign's Items have switched to them,
 * standing in for the Draw Steel package the same way. The bench campaign's
 * Items have only Type, Rarity and Requires Attunement, and the sync API
 * cannot add fields, so Type carries the treasure's category and Rarity its
 * words here; keywords are covered by tools/test-treasure-item.mjs. The
 * CONFIG list is the slice of Draw Steel's that these fields read.
 */
export const benchItemFields = {
  system_id: 'bench',
  foundry_item_type: 'treasure',
  fields: [
    { key: 'type', label: 'Type', foundry_path: 'system.category', foundry_choices: 'DRAW_STEEL.equipment.categories' },
    { key: 'rarity', label: 'Effect', foundry_path: 'system.description.value', foundry_format: 'html_section' },
  ],
};
export const benchItemConfig = {
  DRAW_STEEL: { equipment: { categories: { consumable: {}, trinket: {}, leveled: {}, artifact: {} } } },
};

/** A new, empty Foundry world wired to `seed`'s campaign. */
export function newWorld(seed, { settings = {}, systemId } = {}) {
  const world = installFoundry({
    systemId,
    settings: {
      apiUrl: CHRONICLE_URL,
      apiKey: seed.moduleKey,
      campaignId: seed.campaignId,
      syncEnabled: true,
      syncJournals: true,
      syncCharacters: false,
      syncMaps: false,
      syncCalendar: false,
      ...settings,
    },
  });
  world.seed = seed;
  // Same name as the Chronicle owner, so member matching links them.
  world.game.user.name = seed.displayName;
  traffic.moduleKey = seed.moduleKey;
  return world;
}

/** The GM opens the world: start sync and wait for the first pull to finish. */
export async function openWorld(world, { modules = ['journals'], itemFields = null, characterFields = null } = {}) {
  const m = await loadModule();
  // Re-install this world's globals (another scenario may have run since).
  Object.assign(globalThis, world.globals ??= {
    game: globalThis.game, Hooks: globalThis.Hooks, ui: globalThis.ui, CONST: globalThis.CONST,
    JournalEntry: globalThis.JournalEntry, Actor: globalThis.Actor, Folder: globalThis.Folder,
    foundry: globalThis.foundry, ChatMessage: globalThis.ChatMessage, fromUuid: globalThis.fromUuid, TextEditor: globalThis.TextEditor,
  });
  traffic.moduleKey = world.seed.moduleKey;
  traffic.files = world.files;
  if (!world.settingsRegistered) {
    m.registerSettings();
    m.registerChronicleDiceSettings();
    world.settingsRegistered = true;
  }
  const sm = new m.SyncManager();
  if (modules.includes('journals')) sm.registerModule(new m.JournalSync());
  if (modules.includes('actors')) {
    // The one stand-in on the module side: a game system's field mapping.
    // Real adapters come from an installed system package, which a fresh
    // bench Chronicle has none of; everything else is the real ActorSync.
    const actors = new m.ActorSync();
    // `characterFields` goes through the module's own adapter for a package.
    actors._loadAdapter = async () => (characterFields
      ? (await import('../scripts/adapters/generic-adapter.mjs')).createGenericAdapter({ get: async () => characterFields }, world.game.system.id)
      : benchAdapter);
    sm.registerModule(actors);
  }
  if (modules.includes('creatures')) {
    const creatures = new m.CreatureSync();
    creatures._loadDefs = async () => benchCreatureFields;
    sm.registerModule(creatures);
  }
  if (modules.includes('items')) {
    const items = new m.ItemSync();
    if (itemFields) {
      // Stands in for item-fields after the campaign's switch, as above.
      items._loadItemFields = async function () {
        this._itemFields = itemFields.fields;
        this._itemType = itemFields.foundry_item_type;
      };
    }
    sm.registerModule(items);
  }
  if (modules.includes('playerAsks')) sm.registerModule(world.playerAsks = new m.PlayerAsks());
  if (modules.includes('maps')) sm.registerModule(new m.MapSync());
  if (modules.includes('cutscenes')) sm.registerModule(world.cutscenes = new m.CutsceneRelay());
  if (modules.includes('talks')) {
    m.registerTalks();
    sm.registerModule(new m.TalkRelay());
  }
  if (modules.includes('sayings')) sm.registerModule((await import('../scripts/npc-sayings.mjs')).npcSayings);
  if (modules.includes('rolls')) {
    sm.registerModule(m.rollRelay);
    sm.registerModule(m.diceLookSync);
  }
  world.syncManager = sm;
  await sm.start();
  await waitFor(() => sm._initialSyncDone, 20000, 'initial sync');
  await settle();
  return sm;
}

/** The GM closes Foundry. */
export async function closeWorld(world) {
  await settle();
  world.syncManager?.stop();
  world.syncManager = null;
}

/** Resolve once `fn()` is truthy, or fail with `what` after `ms`. */
export async function waitFor(fn, ms = 10000, what = 'condition') {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timed out waiting for ${what}`);
}

/**
 * Wait until the module has been quiet for longer than its longest debounce
 * (2 s), so every push and every WebSocket-driven apply has landed.
 */
export async function settle(quietMs = 2600) {
  // Quiet is measured from the later of the last request and this call, so
  // an edit made just before settling still gets its debounced push.
  const start = Date.now();
  await waitFor(
    () => traffic.inflight === 0 && Date.now() - Math.max(traffic.last, start) >= quietMs,
    60000,
    'module to go quiet',
  );
}

/** Requests the module sent while `fn` ran. */
export async function recordRequests(fn) {
  const start = traffic.requests.length;
  await fn();
  return traffic.requests.slice(start);
}

export { traffic };
