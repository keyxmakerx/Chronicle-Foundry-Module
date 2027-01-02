/**
 * Chronicle Sync - Module Settings Registration
 *
 * Registers all module settings in Foundry's settings API.
 * Settings are stored per-world and only editable by GMs.
 */

import { noticeText } from './_escape-html.mjs';
import { MODULE_ID } from './constants.mjs';
import { UpdateInfoApplication } from './update-info.mjs';
import { defaultMotion } from './_motion.mjs';
import { applyMotion } from './motion.mjs';
import { ChronicleSettingsMenu } from './chronicle-settings.mjs';
import { parseConnectLine } from './_connect-line.mjs';

/**
 * Register all Chronicle Sync module settings.
 * Called once during the 'init' hook.
 */
export function registerSettings() {
  // Everything a GM sets up lives in one tabbed window; Foundry's own list
  // keeps only this button and each person's own choices.
  game.settings.registerMenu(MODULE_ID, 'chronicleSettings', {
    name: game.i18n.localize('CHRONICLE.SettingsWindow.MenuName'),
    hint: game.i18n.localize('CHRONICLE.SettingsWindow.MenuHint'),
    label: game.i18n.localize('CHRONICLE.SettingsWindow.MenuLabel'),
    icon: 'fa-solid fa-book-open',
    type: ChronicleSettingsMenu,
    restricted: true,
  });

  // Chronicle instance URL.
  game.settings.register(MODULE_ID, 'apiUrl', {
    name: game.i18n.localize('CHRONICLE.Settings.ApiUrl.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.ApiUrl.Hint'),
    scope: 'world',
    config: false,
    type: String,
    default: '',
    requiresReload: true,
  });

  // CLIENT scope, deliberately: a world-scoped setting syncs to every
  // connected client (config:false only hides it from the UI), which would
  // hand the campaign's Bearer token to any player's console. Sync runs
  // GM-only, so client scope is sufficient. migrateApiKeyToClientScope()
  // moves a legacy world-scoped value into the GM's browser and deletes the
  // world document so it stops syncing to players.
  game.settings.register(MODULE_ID, 'apiKey', {
    name: game.i18n.localize('CHRONICLE.Settings.ApiKey.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.ApiKey.Hint'),
    scope: 'client',
    config: false,
    type: String,
    default: '',
    requiresReload: true,
  });

  // One-paste connect line from Chronicle. Client scope so the pasted key
  // never touches a world document; the value is consumed and cleared on
  // change, so it is only ever stored for the instant of the write.
  game.settings.register(MODULE_ID, 'connectLine', {
    name: game.i18n.localize('CHRONICLE.Settings.ConnectLine.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.ConnectLine.Hint'),
    scope: 'client',
    config: false,
    type: String,
    default: '',
    onChange: (value) => { applyConnectLine(value); },
  });

  // Campaign UUID.
  game.settings.register(MODULE_ID, 'campaignId', {
    name: game.i18n.localize('CHRONICLE.Settings.CampaignId.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.CampaignId.Hint'),
    scope: 'world',
    config: false,
    type: String,
    default: '',
    requiresReload: true,
  });

  // Master sync toggle.
  game.settings.register(MODULE_ID, 'syncEnabled', {
    name: game.i18n.localize('CHRONICLE.Settings.SyncEnabled.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.SyncEnabled.Hint'),
    scope: 'world',
    config: false,
    type: Boolean,
    default: true,
    // The built-in calendar shows or hides with sync, on every client.
    onChange: () => Hooks.callAll('chronicleSyncCalendarSnapshot'),
  });

  // The fight recorder reads this on every event, so it needs no reload.
  game.settings.register(MODULE_ID, 'fightRecords', {
    name: 'CHRONICLE.SettingsWindow.FightRecords.Name',
    hint: 'CHRONICLE.SettingsWindow.FightRecords.Hint',
    scope: 'world',
    config: false,
    type: Boolean,
    default: true,
  });

  // Read each time a character would speak by themselves, so it needs no reload.
  game.settings.register(MODULE_ID, 'npcChatter', {
    name: 'CHRONICLE.SettingsWindow.NpcChatter.Name',
    hint: 'CHRONICLE.SettingsWindow.NpcChatter.Hint',
    scope: 'world',
    config: false,
    type: Boolean,
    default: true,
  });

  // The GM's own in-progress fight records, so a reload mid-fight continues them.
  game.settings.register(MODULE_ID, 'fightRecordDrafts', {
    scope: 'client',
    config: false,
    type: Object,
    default: {},
  });

  // Per-feature toggles.
  game.settings.register(MODULE_ID, 'syncJournals', {
    name: game.i18n.localize('CHRONICLE.Settings.SyncJournals.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.SyncJournals.Hint'),
    scope: 'world',
    config: false,
    type: Boolean,
    default: true,
  });

  game.settings.register(MODULE_ID, 'syncMaps', {
    name: game.i18n.localize('CHRONICLE.Settings.SyncMaps.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.SyncMaps.Hint'),
    scope: 'world',
    config: false,
    type: Boolean,
    default: true,
  });

  game.settings.register(MODULE_ID, 'syncCalendar', {
    name: game.i18n.localize('CHRONICLE.Settings.SyncCalendar.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.SyncCalendar.Hint'),
    scope: 'world',
    config: false,
    type: Boolean,
    default: false,
    // The built-in calendar shows or hides with sync, on every client.
    onChange: () => Hooks.callAll('chronicleSyncCalendarSnapshot'),
  });

  // Character sync toggle (requires matching game system).
  game.settings.register(MODULE_ID, 'syncCharacters', {
    name: game.i18n.localize('CHRONICLE.Settings.SyncCharacters.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.SyncCharacters.Hint'),
    scope: 'world',
    config: false,
    type: Boolean,
    default: false,
  });

  // On by default under Draw Steel, the system whose Chronicle package maps
  // creatures; a world that switched it off keeps its own choice.
  game.settings.register(MODULE_ID, 'syncCreatures', {
    name: game.i18n.localize('CHRONICLE.Settings.SyncCreatures.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.SyncCreatures.Hint'),
    scope: 'world',
    config: false,
    type: Boolean,
    default: game.system?.id === 'draw-steel',
    // Switching it on again is how a GM who chose "only when used" gets
    // asked again; one GM client writes that, not every client.
    onChange: (on) => {
      if (!on || !game.user?.isActiveGM) return;
      game.settings.set(MODULE_ID, 'creatureBringIn', 'all').catch(() => {});
      game.settings.set(MODULE_ID, 'creatureBringInAsked', false).catch(() => {});
    },
  });

  // Internal: whether every creature page becomes an actor ("all") or only
  // one a fight or "Add to Foundry" uses ("used"), and whether the GM has
  // answered the question a big first batch asks (_creature-bring-in.mjs).
  game.settings.register(MODULE_ID, 'creatureBringIn', {
    scope: 'world',
    config: false,
    type: String,
    default: 'all',
  });
  game.settings.register(MODULE_ID, 'creatureBringInAsked', {
    scope: 'world',
    config: false,
    type: Boolean,
    default: false,
  });

  // Synced journals open as Chronicle pages (chronicle-sheet.mjs). Read
  // when a journal is made and on connect; turning it off gives linked
  // journals Foundry's sheet back.
  game.settings.register(MODULE_ID, 'chronicleSheet', {
    name: game.i18n.localize('CHRONICLE.Sheet.Setting'),
    hint: game.i18n.localize('CHRONICLE.Sheet.SettingHint'),
    scope: 'world',
    config: false,
    type: Boolean,
    default: true,
    onChange: () => {
      import('./chronicle-sheet.mjs')
        .then((m) => m.applyChronicleSheetSetting())
        .catch((err) => console.warn('Chronicle Sync | Could not apply the Chronicle page setting', err));
    },
  });

  // "At this table" in the Journal tab (table-view.mjs): each user's own
  // recent and pinned journals.
  for (const key of ['tableRecent', 'tablePinned']) {
    game.settings.register(MODULE_ID, key, {
      scope: 'client',
      config: false,
      type: String,
      default: '[]',
    });
  }
  // Fingerprints of leftover text at a GM-only field's Foundry path that this
  // GM was already warned about, by actor id (_gm-field-clear.mjs). Client
  // scope: an actor flag or world setting would reach players, who could
  // test guesses against a fingerprint of short notes.
  game.settings.register(MODULE_ID, 'gmTextTold', {
    scope: 'client',
    config: false,
    type: Object,
    default: {},
  });
  // Map pins their author did not share, by page id (local-pins.mjs): held
  // until Chronicle has them as Director-only markers, and kept for good on a
  // page with no linked map. Client scope because a page flag would reach
  // every player.
  game.settings.register(MODULE_ID, 'gmLocalPins', {
    scope: 'client',
    config: false,
    type: Object,
    default: {},
  });

  // Names this world to Chronicle so a sync key stays locked to it
  // (_world-identity.mjs). World scope on purpose: it must outlive any one
  // browser and follow the world when it is copied; the API key stays client-scoped.
  game.settings.register(MODULE_ID, 'worldIdentity', {
    scope: 'world',
    config: false,
    type: String,
    default: '',
  });

  // Defense-in-depth layer on top of Chronicle's server-side sanitization
  // and Foundry's render-time sanitization: see _html-sanitizer.mjs.
  // Default false = sanitization ON; an operator can set true for
  // high-trust deployments where it strips legitimate inline styling.
  game.settings.register(MODULE_ID, 'skipIncomingSanitization', {
    name: game.i18n.localize('CHRONICLE.Settings.SkipIncomingSanitization.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.SkipIncomingSanitization.Hint'),
    scope: 'world',
    config: false,
    type: Boolean,
    default: false,
  });

  // Calendar sub-resource chat announcements: Chronicle broadcasts weather /
  // world-state / season / era / moon-phase changes, surfaced as GM-ONLY
  // whispers, never public chat (re-broadcasting a dm_only payload publicly
  // would launder a server-side permission decision — see
  // CalendarSync._announceToGM). Season/era and weather default ON since
  // they change rarely; moon phases default OFF since they change every
  // few in-world days and would flood the log. All four toggle
  // independently of the dashboard panel.
  game.settings.register(MODULE_ID, 'calendarAnnounceWeather', {
    name: game.i18n.localize('CHRONICLE.Settings.CalendarAnnounceWeather.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.CalendarAnnounceWeather.Hint'),
    scope: 'world',
    config: false,
    type: Boolean,
    default: true,
  });

  game.settings.register(MODULE_ID, 'calendarAnnounceWorldstate', {
    name: game.i18n.localize('CHRONICLE.Settings.CalendarAnnounceWorldstate.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.CalendarAnnounceWorldstate.Hint'),
    scope: 'world',
    config: false,
    type: Boolean,
    default: true,
  });

  game.settings.register(MODULE_ID, 'calendarAnnounceSeasonEra', {
    name: game.i18n.localize('CHRONICLE.Settings.CalendarAnnounceSeasonEra.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.CalendarAnnounceSeasonEra.Hint'),
    scope: 'world',
    config: false,
    type: Boolean,
    default: true,
  });

  game.settings.register(MODULE_ID, 'calendarAnnounceMoon', {
    name: game.i18n.localize('CHRONICLE.Settings.CalendarAnnounceMoon.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.CalendarAnnounceMoon.Hint'),
    scope: 'world',
    config: false,
    type: Boolean,
    default: false,
  });

  // The built-in calendar as every player may see it, written by the GM's
  // client from Chronicle's players-audience reads (players hold no key).
  // World scope is deliberate: every client receives it, so it carries
  // only what buildPlayerSnapshot keeps.
  game.settings.register(MODULE_ID, 'calendarSnapshot', {
    scope: 'world',
    config: false,
    type: Object,
    default: {},
    onChange: () => Hooks.callAll('chronicleSyncCalendarSnapshot'),
  });

  // Each linked scene's weather as players may see it, written by the GM's
  // client from Chronicle's players-audience place reads. World scope: every
  // client receives it, so it carries only playersReading's fields.
  game.settings.register(MODULE_ID, 'sceneWeather', {
    scope: 'world',
    config: false,
    type: Object,
    default: {},
    onChange: () => Hooks.callAll('chronicleSyncSceneWeather'),
  });

  // The party's weather today as players see it, {r}: what every scene shows
  // unless the GM pinned a place or turned it off.
  game.settings.register(MODULE_ID, 'partyWeather', {
    scope: 'world',
    config: false,
    type: Object,
    default: {},
    onChange: () => Hooks.callAll('chronicleSyncSceneWeather'),
  });

  // The weather round the edge of the view, each person's own: on or off
  // (the weather icon flips this), how rich it is, how far in it reaches and
  // whether the icon flashes when the weather changes. Auto quality follows
  // Foundry's own performance setting.
  game.settings.register(MODULE_ID, 'edgeWeatherOn', {
    name: 'CHRONICLE.Settings.EdgeWeatherOn.Name',
    hint: 'CHRONICLE.Settings.EdgeWeatherOn.Hint',
    scope: 'client',
    config: true,
    type: Boolean,
    default: true,
    onChange: () => Hooks.callAll('chronicleSyncSceneWeather'),
  });

  game.settings.register(MODULE_ID, 'edgeWeather', {
    name: 'CHRONICLE.Settings.EdgeWeather.Name',
    hint: 'CHRONICLE.Settings.EdgeWeather.Hint',
    scope: 'client',
    config: true,
    type: String,
    choices: {
      auto: 'CHRONICLE.Settings.EdgeWeather.Auto',
      high: 'CHRONICLE.Settings.EdgeWeather.High',
      medium: 'CHRONICLE.Settings.EdgeWeather.Medium',
      low: 'CHRONICLE.Settings.EdgeWeather.Low',
    },
    default: 'auto',
    onChange: () => Hooks.callAll('chronicleSyncSceneWeather'),
  });

  game.settings.register(MODULE_ID, 'edgeWeatherReach', {
    name: 'CHRONICLE.Settings.EdgeWeatherReach.Name',
    hint: 'CHRONICLE.Settings.EdgeWeatherReach.Hint',
    scope: 'client',
    config: true,
    type: String,
    choices: {
      thin: 'CHRONICLE.Settings.EdgeWeatherReach.Thin',
      medium: 'CHRONICLE.Settings.EdgeWeatherReach.Medium',
      wide: 'CHRONICLE.Settings.EdgeWeatherReach.Wide',
    },
    default: 'medium',
    onChange: () => Hooks.callAll('chronicleSyncSceneWeather'),
  });

  game.settings.register(MODULE_ID, 'edgeWeatherFlash', {
    name: 'CHRONICLE.Settings.EdgeWeatherFlash.Name',
    hint: 'CHRONICLE.Settings.EdgeWeatherFlash.Hint',
    scope: 'client',
    config: true,
    type: Boolean,
    default: true,
  });

  // The calendar strip is an extra each person turns on; nothing shows by default.
  // These widget switches live in the Widgets drawer, not the settings list.
  game.settings.register(MODULE_ID, 'calendarStrip', {
    name: game.i18n.localize('CHRONICLE.Settings.CalendarStrip.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.CalendarStrip.Hint'),
    scope: 'client',
    config: false,
    type: Boolean,
    default: false,
    onChange: () => Hooks.callAll('chronicleSyncCalendarSnapshot'),
  });

  // The tracker ribbon is an extra each person turns on; nothing shows by default.
  game.settings.register(MODULE_ID, 'trackerRibbon', {
    name: game.i18n.localize('CHRONICLE.Settings.TrackerRibbon.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.TrackerRibbon.Hint'),
    scope: 'client',
    config: false,
    type: Boolean,
    default: false,
    onChange: () => Hooks.callAll('chronicleTrackerRibbonChanged'),
  });

  // Where this person put the ribbon and whether it is shrunk to the pill.
  game.settings.register(MODULE_ID, 'trackerRibbonPlace', {
    scope: 'client',
    config: false,
    type: Object,
    default: {},
    onChange: () => Hooks.callAll('chronicleTrackerRibbonChanged'),
  });

  // Whether the turn ribbon shows in a fight when the one screen, which has the turn order, could not run.
  game.settings.register(MODULE_ID, 'turnRibbon', {
    name: game.i18n.localize('CHRONICLE.Fight.Ribbon.SettingName'),
    hint: game.i18n.localize('CHRONICLE.Fight.Ribbon.SettingHint'),
    scope: 'client',
    config: false,
    type: Boolean,
    default: true,
    onChange: () => Hooks.callAll('chronicleTurnRibbonChanged'),
  });

  // Once the choice between two screens. Everyone has the one screen now and nothing reads this;
  // it stays registered so what people stored is not lost.
  game.settings.register(MODULE_ID, 'screenOn', { scope: 'client', config: false, type: Boolean, default: false });

  // What this person keeps on that screen and how it looks, one record for each role.
  game.settings.register(MODULE_ID, 'screenState', { scope: 'client', config: false, type: Object, default: {} });

  // Where this person put the turn ribbon, and whether it is folded.
  game.settings.register(MODULE_ID, 'turnRibbonPlace', {
    scope: 'client',
    config: false,
    type: Object,
    default: {},
    onChange: () => Hooks.callAll('chronicleTurnRibbonChanged'),
  });

  // The tracker ids this person keeps on the ribbon; none means all they may see.
  game.settings.register(MODULE_ID, 'trackerRibbonPins', {
    scope: 'client',
    config: false,
    type: Array,
    default: [],
    onChange: () => Hooks.callAll('chronicleTrackerRibbonChanged'),
  });

  // The hand of cards on the table; it shows only when there is a card or a deck to draw from.
  game.settings.register(MODULE_ID, 'cardHand', {
    name: game.i18n.localize('CHRONICLE.Settings.CardHand.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.CardHand.Hint'),
    scope: 'client',
    config: false,
    type: Boolean,
    default: true,
    onChange: () => Hooks.callAll('chronicleCardHandChanged'),
  });

  // Where this person put the hand and whether it is folded into a pile.
  game.settings.register(MODULE_ID, 'cardHandPlace', {
    scope: 'client',
    config: false,
    type: Object,
    default: {},
    onChange: () => Hooks.callAll('chronicleCardHandChanged'),
  });

  // The weather window on this person's table, and where they put it (folded, locked).
  game.settings.register(MODULE_ID, 'weatherWindow', {
    name: game.i18n.localize('CHRONICLE.Settings.WeatherWindow.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.WeatherWindow.Hint'),
    scope: 'client',
    config: false,
    type: Boolean,
    default: true,
    onChange: () => Hooks.callAll('chronicleWeatherWindowChanged'),
  });

  game.settings.register(MODULE_ID, 'weatherWindowPlace', {
    scope: 'client',
    config: false,
    type: Object,
    default: {},
    onChange: () => Hooks.callAll('chronicleWeatherWindowChanged'),
  });

  // How this person's calendar looks: the strip, the Sky Clock globe, or the hourglass.
  game.settings.register(MODULE_ID, 'calendarLook', {
    name: game.i18n.localize('CHRONICLE.Settings.CalendarLook.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.CalendarLook.Hint'),
    scope: 'client',
    config: false,
    type: String,
    choices: {
      strip: game.i18n.localize('CHRONICLE.Settings.CalendarLook.Strip'),
      globe: game.i18n.localize('CHRONICLE.Settings.CalendarLook.Globe'),
      hourglass: game.i18n.localize('CHRONICLE.Settings.CalendarLook.Hourglass'),
    },
    default: 'hourglass',
    onChange: () => Hooks.callAll('chronicleSyncCalendarSnapshot'),
  });

  // Where this person put the calendar (the strip's spot, the globe's
  // corner), whether it is locked there and whether it is shrunk to the
  // small globe. Client scope: each player keeps their own.
  game.settings.register(MODULE_ID, 'calendarBarPlace', {
    scope: 'client',
    config: false,
    type: Object,
    default: {},
    onChange: () => Hooks.callAll('chronicleSyncCalendarSnapshot'),
  });

  // The calendar window's size and place, per player.
  game.settings.register(MODULE_ID, 'calendarWindowPlace', {
    scope: 'client',
    config: false,
    type: Object,
    default: {},
  });

  // The Chronicle screen window's size and place, per player.
  game.settings.register(MODULE_ID, 'screenWindowPlace', {
    scope: 'client',
    config: false,
    type: Object,
    default: {},
  });

  // Each person's own, so a GM's choice never changes a player's screen.
  game.settings.register(MODULE_ID, 'motion', {
    name: 'CHRONICLE.Settings.Motion.Name',
    hint: 'CHRONICLE.Settings.Motion.Hint',
    scope: 'client',
    config: true,
    type: String,
    choices: {
      full: 'CHRONICLE.Settings.Motion.Full',
      calm: 'CHRONICLE.Settings.Motion.Calm',
      off: 'CHRONICLE.Settings.Motion.Off',
    },
    default: defaultMotion(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false),
    onChange: (value) => applyMotion(value),
  });

  game.settings.register(MODULE_ID, 'calendarTemperatureUnit', {
    name: game.i18n.localize('CHRONICLE.Settings.CalendarTemperatureUnit.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.CalendarTemperatureUnit.Hint'),
    scope: 'client',
    config: true,
    type: String,
    choices: { C: '°C', F: '°F' },
    default: 'C',
    onChange: () => Hooks.callAll('chronicleSyncCalendarSnapshot'),
  });

  // Internal: detected Chronicle system ID matched from Foundry's game.system.id.
  game.settings.register(MODULE_ID, 'detectedSystem', {
    scope: 'world',
    config: false,
    type: String,
    default: '',
  });

  // Internal: the matched system's rules glossary, trimmed (_rule-cards.mjs).
  // World-scoped so players, who hold no API key, get Rules at hand too; the
  // glossary is published rules text with nothing secret in it.
  game.settings.register(MODULE_ID, 'rulesGlossary', {
    scope: 'world',
    config: false,
    type: Array,
    default: [],
  });

  // Internal: fingerprint of Chronicle's category and folder layout the
  // journals were last placed for (_folder-tree.mjs).
  game.settings.register(MODULE_ID, 'folderLayout', {
    scope: 'world',
    config: false,
    type: String,
    default: '',
  });

  // Internal: last sync timestamp (not shown in UI).
  // Internal: hashes of the Chronicle links a GM's sync made (see
  // _link-record.mjs). World scope so only a GM can write it; hashes only,
  // since every client receives it.
  game.settings.register(MODULE_ID, 'linkRecord', {
    scope: 'world',
    config: false,
    type: Object,
    default: null,
  });

  game.settings.register(MODULE_ID, 'lastSyncTime', {
    scope: 'world',
    config: false,
    type: String,
    default: '',
  });

  // Internal: media ids whose world copy is a blank picture left by
  // PictureStore.retire. Foundry can't delete files, so the blank stays; a
  // later copy of the same id must replace it instead of reusing it.
  game.settings.register(MODULE_ID, 'blankedPictures', {
    scope: 'world',
    config: false,
    type: Array,
    default: [],
  });

  // Internal: change-feed position `{campaignId, seq, areas}` (not shown in
  // UI). Saved only after a connect's changes applied; see _change-feed.mjs.
  game.settings.register(MODULE_ID, 'changeFeedCursor', {
    scope: 'world',
    config: false,
    type: Object,
    default: null,
  });

  // Internal: whether Chronicle offers Stashes for this campaign (the routes
  // exist and the Armory addon is on). The GM client probes and writes it;
  // players read it to decide whether to show the Stashes button.
  game.settings.register(MODULE_ID, 'stashesAvailable', {
    scope: 'world',
    config: false,
    type: Boolean,
    default: false,
  });

  // Internal: whether Chronicle offers crafting here (the routes exist and
  // the crafting addon is on). The GM client probes and writes it; players
  // read it for the Satchel's Crafting tab and the sheet's Crafting button.
  game.settings.register(MODULE_ID, 'craftingAvailable', {
    scope: 'world',
    config: false,
    type: Boolean,
    default: false,
  });

  // Internal: whether Chronicle has the Cut scenes add-on on. The GM client
  // reads Chronicle's add-on list and writes it; players read it for the
  // Satchel's Cut scenes tab, which redraws when it changes.
  game.settings.register(MODULE_ID, 'cutscenesAvailable', {
    scope: 'world',
    config: false,
    type: Boolean,
    default: false,
    onChange: () => Hooks.callAll('chronicleCutscenesChanged'),
  });

  // Internal: the running respite, who holds which letter, and the last
  // night's words, each as JSON that only the active GM's client writes. Every
  // player's client can read them, so nothing hidden may go in: a letter's
  // words and a night's picture never do.
  for (const [key, hook] of [['respiteState', 'chronicleRespiteChanged'], ['heldLetters', 'chronicleHeldLettersChanged'], ['nightState', 'chronicleNightChanged']]) {
    game.settings.register(MODULE_ID, key, {
      scope: 'world', config: false, type: String, default: '', onChange: () => Hooks.callAll(hook),
    });
  }

  // Internal: Chronicle user → Foundry user ID mapping (not shown in settings UI).
  // Stored as JSON: { "chronicle-user-uuid": "foundry-user-id", ... }
  game.settings.register(MODULE_ID, 'userMappings', {
    scope: 'world',
    config: false,
    type: String,
    default: '{}',
    // The player report to Chronicle carries each user's linked member.
    onChange: () => Hooks.callAll('chronicleUserMappingsChanged'),
  });

  // Internal: the actor type of a hero players may make in Chronicle, '' when
  // they can't. Players' clients read it to offer "Build your hero".
  game.settings.register(MODULE_ID, 'heroMaking', {
    scope: 'world',
    config: false,
    type: String,
    default: '',
    onChange: () => ui.actors?.render?.(),
  });

  // Internal: per creature page, the highest "Add to Foundry" request seq
  // already acted on, so a replayed request never brings back a deleted actor.
  game.settings.register(MODULE_ID, 'creatureAddsHandled', {
    scope: 'world',
    config: false,
    type: Object,
    default: {},
  });

  // Internal: per actor id, the type the GM said No to switching it to
  // (hero or NPC), so that actor is not offered again (actor-type-switch.mjs).
  game.settings.register(MODULE_ID, 'actorTypeDeclined', {
    scope: 'world',
    config: false,
    type: Object,
    default: {},
  });

  // Internal: true once every linked actor was checked against its page's
  // hero or NPC type, so a connect without a full character list does it once.
  game.settings.register(MODULE_ID, 'actorTypesChecked', {
    scope: 'world',
    config: false,
    type: Boolean,
    default: false,
  });

  // Internal: per-type and per-entity sync exclusions (not shown in settings UI).
  // Stored as JSON: { excludedTypes: [typeId, ...], excludedEntities: ["entityId", ...] }
  game.settings.register(MODULE_ID, 'syncExclusions', {
    scope: 'world',
    config: false,
    type: String,
    default: '{"excludedTypes":[],"excludedEntities":[]}',
  });

  // -----------------------------------------------------------------------
  // Sync configuration, edited in the Chronicle settings window.
  // -----------------------------------------------------------------------

  // Per-type sync direction: JSON map of sync type → direction.
  // Directions: "both" (bidirectional), "pull" (Chronicle→Foundry), "push" (Foundry→Chronicle), "off".
  game.settings.register(MODULE_ID, 'syncDirections', {
    scope: 'world',
    config: false,
    type: String,
    default: '{"journals":"both","maps":"both","calendar":"both","characters":"both","shops":"both"}',
  });

  // Foundry changes waiting for "Sync now" while live sync is off
  // (scripts/_held-changes.mjs). Saved so a reload does not lose them.
  game.settings.register(MODULE_ID, 'heldChanges', {
    scope: 'world',
    config: false,
    type: String,
    default: '[]',
  });

  // Which journal or actor held a page Chronicle deleted, for when it is
  // restored there (scripts/_removed-links.mjs).
  game.settings.register(MODULE_ID, 'removedLinks', {
    scope: 'world',
    config: false,
    type: String,
    default: '{}',
  });

  // Permission mapping: sync Chronicle visibility to Foundry ownership levels.
  game.settings.register(MODULE_ID, 'syncPermissions', {
    scope: 'world',
    config: false,
    type: Boolean,
    default: true,
  });

  // Default Foundry ownership level for player-visible synced documents.
  // Values: 0 (NONE), 1 (LIMITED), 2 (OBSERVER), 3 (OWNER).
  // Read by `_ownership.defaultLevelForVisibility`.
  game.settings.register(MODULE_ID, 'defaultOwnership', {
    scope: 'world',
    config: false,
    type: Number,
    default: 2,
  });

  // Whether DM-only entities should be hidden in Foundry (ownership NONE).
  game.settings.register(MODULE_ID, 'dmOnlyHidden', {
    scope: 'world',
    config: false,
    type: Boolean,
    default: true,
  });

  // Conflict resolution strategy: "chronicle", "foundry", or "newest".
  game.settings.register(MODULE_ID, 'conflictResolution', {
    scope: 'world',
    config: false,
    type: String,
    default: 'chronicle',
  });

  // Chronicle page type for journals created in Foundry. 0 = not chosen yet:
  // the first page type of the campaign is used (see _journal-create.mjs).
  game.settings.register(MODULE_ID, 'journalCreateTypeId', {
    scope: 'world',
    config: false,
    type: Number,
    default: 0,
  });

  // Auto-sync on change (true) vs manual-only (false).
  game.settings.register(MODULE_ID, 'autoSync', {
    scope: 'world',
    config: false,
    type: Boolean,
    default: true,
  });

  // Tag-based exclusions: JSON array of tag names to exclude from sync.
  game.settings.register(MODULE_ID, 'excludedTags', {
    scope: 'world',
    config: false,
    type: String,
    default: '[]',
  });

  // Name pattern exclusion: entities matching this substring are excluded.
  game.settings.register(MODULE_ID, 'excludedNamePattern', {
    scope: 'world',
    config: false,
    type: String,
    default: '',
  });

  // Set when the connection is first saved, so Chronicle Sync opens on the
  // rest of the setup after the reload that connects; cleared on leaving it.
  game.settings.register(MODULE_ID, 'firstRunPending', {
    scope: 'world',
    config: false,
    type: Boolean,
    default: false,
  });

  // Whether the import wizard has been completed at least once.
  game.settings.register(MODULE_ID, 'wizardCompleted', {
    scope: 'world',
    config: false,
    type: Boolean,
    default: false,
  });

  // Player notebook grants, keyed by Foundry user id. CLIENT scope like the
  // API key: each is one player's own notes token and must never sync to
  // other clients. See _notes-grant.mjs.
  game.settings.register(MODULE_ID, 'notesGrants', {
    scope: 'client',
    config: false,
    type: String,
    default: '{}',
  });

  // This player said "Not now" to the Link to Chronicle window that opens
  // on joining; the scene-control button still opens it (player-link.mjs).
  game.settings.register(MODULE_ID, 'linkPromptDismissed', {
    scope: 'client',
    config: false,
    type: Boolean,
    default: false,
  });

  // Whether this person shows the jot tab; the widgets drawer puts it away.
  game.settings.register(MODULE_ID, 'jotTab', {
    scope: 'client',
    config: false,
    type: Boolean,
    default: true,
    onChange: () => Hooks.callAll('chronicleJotTabChanged'),
  });

  // This person's own widget placements and where a GM default last put each
  // one, so a default never moves a widget they arranged (scripts/widget-drawer.mjs).
  game.settings.register(MODULE_ID, 'widgetDrawerState', {
    scope: 'client',
    config: false,
    type: Object,
    default: {},
  });

  // The GM's default widget layout for any fight; per-scene layouts are scene flags.
  game.settings.register(MODULE_ID, 'widgetFightLayout', {
    scope: 'world',
    config: false,
    type: Object,
    default: {},
  });

  // Where this player dragged the jot tab and panel (scripts/_jot-placement.mjs).
  game.settings.register(MODULE_ID, 'jotPlacement', {
    scope: 'client',
    config: false,
    type: String,
    default: '{}',
  });

  // Dashboard layout preferences (per-user, per-browser).
  game.settings.register(MODULE_ID, 'dashboardActiveTab', {
    scope: 'client',
    config: false,
    type: String,
    default: 'entities',
  });

  game.settings.register(MODULE_ID, 'dashboardCollapsedTypes', {
    scope: 'client',
    config: false,
    type: String,
    default: '[]',
  });

  // "Update Source" panel — surfaces the install-time manifest URL Foundry
  // uses for module updates, lets the operator confirm whether the install
  // is wired to Chronicle (per-campaign signed URL) or still pointing at
  // GitHub, and provides a manual "Check Chronicle for updates" button.
  game.settings.registerMenu(MODULE_ID, 'updateInfo', {
    name: game.i18n.localize('CHRONICLE.Settings.UpdateInfo.Name'),
    hint: game.i18n.localize('CHRONICLE.Settings.UpdateInfo.Hint'),
    label: game.i18n.localize('CHRONICLE.Settings.UpdateInfo.Label'),
    icon: 'fa-solid fa-circle-info',
    type: UpdateInfoApplication,
    restricted: true,
  });
}

/**
 * Get a Chronicle Sync setting value.
 * @param {string} key - Setting key without module prefix.
 * @returns {*} The setting value.
 */
export function getSetting(key) {
  return game.settings.get(MODULE_ID, key);
}

/**
 * One-time migration: move a legacy world-scoped API key into the GM's
 * client scope and delete the world-side Setting document. Deleting it is
 * the load-bearing step — otherwise the value stays in the world settings
 * collection every client receives, regardless of the key's registered
 * scope now.
 *
 * Runs GM-only, before the sync manager starts. Idempotent: with no legacy
 * document it does nothing and returns false.
 *
 * @returns {Promise<boolean>} true if a legacy world value was found and handled
 */
export async function migrateApiKeyToClientScope() {
  const worldStore = game.settings?.storage?.get?.('world');
  const legacy = worldStore?.getSetting?.(`${MODULE_ID}.apiKey`);
  if (!legacy) return false;

  let value = '';
  try {
    // Setting#value is the parsed value on v12+; fall back to the raw field.
    value = typeof legacy.value === 'string' ? legacy.value : String(legacy.value ?? '');
  } catch (_) { value = ''; }

  if (value && !game.settings.get(MODULE_ID, 'apiKey')) {
    await game.settings.set(MODULE_ID, 'apiKey', value);
  }
  if (typeof legacy.delete === 'function') await legacy.delete();

  console.info('Chronicle Sync | API key moved out of world settings (which every player could read) into this browser only.');
  ui?.notifications?.warn?.(
    'Chronicle Sync: your API key now lives in THIS browser only, not in the world. '
    + 'Other GMs (or this GM on another machine) must re-enter it in Chronicle settings. '
    + 'Consider rotating the key in Chronicle: it was readable by every player until now.',
    { permanent: true }
  );
  return true;
}

/**
 * Apply a pasted connect line: write URL, campaign id and the CLIENT-scoped
 * API key, then clear the raw line. All-or-nothing: an invalid line or a
 * non-GM changes nothing. Neither the line nor the key is logged. The
 * caller starts or reconnects sync (`SyncManager.applyConnection`).
 *
 * @param {string} raw - Value of the `connectLine` setting.
 * @returns {Promise<boolean>} true if the connection settings were written.
 */
export async function applyConnectLine(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  const clear = () => game.settings.set(MODULE_ID, 'connectLine', '').catch(() => {});
  try {
    if (!game.user?.isGM) {
      ui.notifications.warn(game.i18n.localize('CHRONICLE.Settings.ConnectLine.GmOnly'));
      return false;
    }
    const parsed = parseConnectLine(raw);
    if (!parsed.ok) {
      ui.notifications.warn(game.i18n.format('CHRONICLE.Settings.ConnectLine.Invalid', { reason: noticeText(parsed.reason) }));
      return false;
    }
    await game.settings.set(MODULE_ID, 'apiUrl', parsed.baseUrl);
    await game.settings.set(MODULE_ID, 'campaignId', parsed.campaignId);
    await game.settings.set(MODULE_ID, 'apiKey', parsed.apiKey);
    ui.notifications.info(game.i18n.localize('CHRONICLE.Settings.ConnectLine.Success'));
    return true;
  } catch (err) {
    ui.notifications.error(game.i18n.localize('CHRONICLE.Settings.ConnectLine.Failed'));
    console.error('Chronicle Sync | Applying the connect line failed:', err?.message);
    return false;
  } finally {
    await clear();
  }
}

/**
 * Set a Chronicle Sync setting value.
 * @param {string} key - Setting key without module prefix.
 * @param {*} value - The value to set.
 */
export async function setSetting(key, value) {
  await game.settings.set(MODULE_ID, key, value);
}

/**
 * Get sync exclusions (excluded types and entities).
 * @returns {{ excludedTypes: number[], excludedEntities: string[] }}
 */
export function getSyncExclusions() {
  try {
    return JSON.parse(getSetting('syncExclusions'));
  } catch {
    return { excludedTypes: [], excludedEntities: [] };
  }
}

/**
 * Check if the module is properly configured (URL + key + campaign).
 * @returns {boolean}
 */
export function isConfigured() {
  const url = getSetting('apiUrl');
  const key = getSetting('apiKey');
  const campaign = getSetting('campaignId');
  if (!url || !key || !campaign) return false;
  // Validate URL is a proper HTTP(S) URL.
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Get sync directions config (per sync type).
 * @returns {{ journals: string, maps: string, calendar: string, characters: string, shops: string }}
 */
export function getSyncDirections() {
  try {
    return JSON.parse(getSetting('syncDirections'));
  } catch {
    return { journals: 'both', maps: 'both', calendar: 'both', characters: 'both', shops: 'both' };
  }
}

/**
 * Get excluded tags list.
 * @returns {string[]}
 */
export function getExcludedTags() {
  try {
    return JSON.parse(getSetting('excludedTags'));
  } catch {
    return [];
  }
}

/**
 * Get user mappings (Chronicle user ID → Foundry user ID).
 * @returns {Object<string, string>}
 */
export function getUserMappings() {
  try {
    return JSON.parse(getSetting('userMappings'));
  } catch {
    return {};
  }
}

/**
 * Save user mappings.
 * @param {Object<string, string>} mappings
 */
export async function setUserMappings(mappings) {
  await setSetting('userMappings', JSON.stringify(mappings));
}
