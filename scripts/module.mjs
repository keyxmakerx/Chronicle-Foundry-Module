/**
 * Chronicle Sync - Foundry VTT Module Entry Point
 *
 * Registers settings, initializes the sync manager, and connects to the
 * Chronicle backend on the 'ready' hook. All sync features are coordinated
 * through the SyncManager which owns the WebSocket connection.
 */

import { getSetting, registerSettings, migrateApiKeyToClientScope, isConfigured } from './settings.mjs';
import { SyncManager } from './sync-manager.mjs';
import { ensureCurrentWorldIdentity } from './_world-identity.mjs';
import { JournalSync } from './journal-sync.mjs';
import { MapSync } from './map-sync.mjs';
import { ShopWidget } from './shop-widget.mjs';
import { CalendarSync } from './calendar-sync.mjs';
import { registerCalendarBar } from './calendar-bar.mjs';
import { SceneWeather, registerSceneWeather } from './scene-weather.mjs';
import { registerContextEntries } from './context-entries.mjs';
import { registerEdgeWeather, toggleEdgeWeather } from './edge-weather.mjs';
import { placeStorm, registerStormSpot } from './storm-spot.mjs';
import { registerWeatherSettings } from './weather-settings.mjs';
import { registerWeatherWindow } from './weather-window.mjs';
import { ActorSync } from './actor-sync.mjs';
import { CreatureSync } from './creature-sync.mjs';
import { ItemSync } from './item-sync.mjs';
import { StashSync } from './stash-sync.mjs';
import { registerStashSocket } from './stash-client.mjs';
import { CraftingSync, registerCraftingSocket } from './crafting-relay.mjs';
import { LevelUpHoldSync, registerHoldGuard, registerLevelUpHoldSocket } from './level-up-hold.mjs';
import { registerPicksHeldSocket } from './picks-held-relay.mjs';
import { registerCraftingButton } from './crafting-button.mjs';
import { registerRuleCards } from './rule-cards.mjs';
import { registerSpoilsPrompt } from './spoils-prompt.mjs';
import { registerSummonCleanup } from './summon-cleanup.mjs';
import { registerMinionMarks } from './minion-marks.mjs';
import { registerStashChat } from './stash-chat.mjs';
import { PlayerAsks } from './player-asks.mjs';
import { registerPlayerAsksChat } from './player-asks-chat.mjs';
import { registerStashButton } from './stash-window.mjs';
import { bindDebugHub, registerDebugHub } from './debug-hub.mjs';
import { SyncDashboard } from './sync-dashboard.mjs';
import { MapViewerSheet } from './map-viewer.mjs';
import { openTableTools } from './table-tools.mjs';
import { openScreenTab, registerScreenTab } from './chronicle-screen.mjs';
import { initEncounterHooks } from './encounters.mjs';
import { fightTabOn, registerFightSocket, registerFightTab } from './fight-tab.mjs';
import { registerTurnRibbon } from './turn-ribbon.mjs';
import { registerPlayerApply } from './player-apply.mjs';
import { registerAim } from './aim.mjs';
import { SCREEN_HOOK, registerScreenSwitch, screenLive, toggleNewScreen } from './screen-switch.mjs';
import { registerExplain } from './fight-explain.mjs';
import { registerFlourish } from './fight-flourish.mjs';
import { registerCharacterClaimIndicator } from './character-claim-indicator.mjs';
import { registerFinishHero } from './finish-hero.mjs';
import { registerPlayerLink, openLinkWindow, linkToolWanted } from './player-link.mjs';
import { registerNpcPresence, npcSpotlightRelay } from './npc-presence.mjs';
import { npcSay, npcSayings, registerNpcSayings } from './npc-sayings.mjs';
import { registerSayMenu } from './npc-say-menu.mjs';
import { negotiationMirror } from './negotiation-mirror.mjs';
import { rollRelay } from './roll-relay.mjs';
import { fightRecorder } from './fight-record.mjs';
import { registerMapSheetItems } from './map-sheet-items.mjs';
import { registerHoverArt, registerHoverArtSettings, toggleHoverArt } from './hover-art.mjs';
import { registerCreatureForms } from './creature-forms.mjs';
import { registerPieces, setBuildSources } from './build-windows.mjs';
import { registerHeroParty } from './hero-party.mjs';
import { registerPieceDrop } from './piece-drop.mjs';
import { publishHeroMaking, refreshBuildButtons, registerBuildButtons } from './build-buttons.mjs';
import { surfaceManifestRecoveryIfNeeded } from './update-info.mjs';
import { registerShopRoomSocket, registerShopJournalButton } from './shop-room-window.mjs';
import { openShopStreet } from './shop-street-window.mjs';
import { watchMentionLinks } from './mention-links.mjs';
import { applyChronicleSheetSetting, registerChronicleSheet } from './chronicle-sheet.mjs';
import { registerHeroLooks } from './hero-looks.mjs';
import { registerUploadGuard } from './upload-guard.mjs';
import { registerNpcLooks } from './npc-looks.mjs';
import { refollowBorrowers, registerNpcStatBlockDrop } from './npc-stat-block.mjs';
import { registerTokenSizes } from './token-size.mjs';
import { registerCompanions } from './companions.mjs';
import { registerRiding } from './riding.mjs';
import { placeWagon, registerWagons } from './wagon.mjs';
import { registerAskerNotices } from './asker-notice.mjs';
import { registerNegotiationArguments } from './negotiation-argument.mjs';
import { registerTableView } from './table-view.mjs';
import { notebookAvailable, openCalendarWindow, registerPlayerNotebook } from './player-notebook.mjs';
import { openSatchel } from './satchel.mjs';
import { addChronicleControls } from './_scene-controls.mjs';
import { registerFindRuleKey, registerQuickRollKey, registerShortcuts } from './_keybindings.mjs';
import { registerTrackerRibbon, ribbonState, toggleQuickRoll, toggleTrackerRibbon } from './tracker-ribbon.mjs';
import { registerCardHand } from './card-hand.mjs';
import { registerMotion } from './motion.mjs';
import { registerHitFeel } from './hit-feel.mjs';
import { registerCritNote } from './crit-rule.mjs';
import { registerConditionLooks } from './condition-looks.mjs';
import { registerSpellFx } from './spell-fx.mjs';
import { registerGroundFx } from './ground-fx.mjs';
import { registerShowHand } from './show-hand.mjs';
import { registerEndings, registerEndingsSetting } from './endings.mjs';
import { registerOwnMoves } from './own-moves.mjs';
import { diceLookSync } from './dice-look-sync.mjs';
import { registerDiceTray, registerDiceTraySetting } from './dice-tray.mjs';
import { openDiceMat, registerDiceMatHooks, registerDiceMatSettings, registerDiceMatSocket } from './dice-mat.mjs';
import { registerChronicleDiceHooks, registerChronicleDiceSettings } from './chronicle-dice.mjs';
import { questLive, registerQuestBoard } from './quest-board.mjs';
import { CutsceneRelay, registerCutscenes } from './cutscenes.mjs';
import { HeroRequests } from './hero-requests.mjs';
import { HomebrewAsks } from './homebrew-asks.mjs';
import { registerHomebrewAsksChat } from './homebrew-asks-chat.mjs';
import { TrackersRelay, registerTrackers } from './trackers-relay.mjs';
import { TalkRelay, registerTalks } from './npc-talk.mjs';
import { DecksRelay, registerDecks } from './decks-relay.mjs';
import { isDrawSteel, openMontage, registerMontage } from './montage.mjs';
import { openRespite, registerRespite } from './respite.mjs';
import { registerLetters } from './letters.mjs';
import { coverMapEarly, openNight, registerNight } from './night.mjs';
import { registerWidgetDrawer, toggleDrawer } from './widget-drawer.mjs';
import { retireNotesFolder } from './_notes-folder.mjs';
import { FLAG_SCOPE, MODULE_ID, syncOptions } from './constants.mjs';
import { removedFolder } from './_set-aside.mjs';
import { stateKey, dotState, statusLabel, statusTooltip, isChronicleChange } from './_status-dot.mjs';

/** @type {SyncManager|null} */
let syncManager = null;

/** Item sync, for the map give that goes through Chronicle. */
let itemSync = null;

/** @type {SyncDashboard|null} */
let dashboard = null;

/** Opens the shop street, once the shops are ready. */
let showShopStreet = null;

/** @type {HTMLElement|null} Sidebar status indicator, re-attached on re-render. */
let _statusIndicatorEl = null;

/**
 * Open the Sync Dashboard, recreating the singleton if it isn't currently
 * rendered. An ApplicationV2 instance can be left in a non-re-renderable state
 * after a close (notably when the close interrupts an in-flight render), which
 * made the dashboard intermittently fail to reopen. Bring an already-open window to the front; otherwise build,
 * (re)bind, and render a fresh instance. `bind()` only sets a reference, so
 * recreating leaks nothing.
 * @param {string} [tab] - a section to open at, e.g. "settings:players"
 * @returns {SyncDashboard|null}
 */
function openDashboard(tab) {
  // A first render waits on Chronicle, so `rendered` stays false for a while;
  // a second press then must not build another window and another burst.
  const RENDERING = foundry.applications?.api?.ApplicationV2?.RENDER_STATES?.RENDERING ?? 1;
  if (dashboard && !dashboard.rendered && dashboard.state === RENDERING) {
    if (typeof tab === 'string') dashboard.openOn(tab);
    return dashboard;
  }
  if (dashboard && dashboard.rendered) {
    dashboard.bringToFront?.();
    if (typeof tab === 'string') dashboard.openOn(tab);
    return dashboard;
  }
  dashboard = new SyncDashboard();
  if (syncManager) dashboard.bind(syncManager);
  if (typeof tab === 'string') dashboard.openOn(tab);
  dashboard.render({ force: true });
  return dashboard;
}

/**
 * Module initialization — register settings.
 * This runs before the game is fully ready.
 */
Hooks.once('init', () => {
  console.debug('Chronicle Sync | Initializing');
  registerSettings();
  // Right-click entries must be hooked before the sidebar first draws.
  registerContextEntries();
  coverMapEarly();
  registerHoverArtSettings();
  registerDiceTraySetting();
  registerDiceMatSettings();
  try {
    registerChronicleDiceSettings();
    registerChronicleDiceHooks();
  } catch (err) {
    console.warn('Chronicle Sync | Chronicle dice unavailable', err);
  }
  registerMotion();
  registerHitFeel();
  registerCritNote();
  registerConditionLooks();
  registerSpellFx();
  registerGroundFx();
  registerEndingsSetting();
  registerScreenTab();
  registerShortcuts(game.keybindings, MODULE_ID, {
    run: {
      openDashboard,
      openDMScreen: screenButton,
      openSatchel: () => { openSatchel(); },
      openCalendar: () => { openCalendarWindow(); },
      toggleHoverArt: () => { toggleHoverArt(); },
      toggleTrackerRibbon: () => { toggleTrackerRibbon(); },
      toggleEdgeWeather: () => { toggleEdgeWeather(); },
    },
    connected: notebookAvailable,
  });
  registerQuickRollKey(game.keybindings, MODULE_ID, { state: ribbonState, open: toggleQuickRoll });
  registerFindRuleKey(game.keybindings, MODULE_ID, { connected: notebookAvailable, state: ribbonState, open: findRule });

  // Register Chronicle Map Viewer as an alternate sheet for image journal pages.
  DocumentSheetConfig.registerSheet(JournalEntryPage, 'chronicle-sync', MapViewerSheet, {
    types: ['image'],
    makeDefault: false,
    label: 'Chronicle Map Viewer',
  });

  // Synced journals open as Chronicle pages; never the default sheet.
  try {
    registerChronicleSheet();
  } catch (err) {
    console.warn('Chronicle Sync | Chronicle page sheet unavailable', err);
  }

  // Under Draw Steel, Chronicle runs the Combat tab (a world setting hands it back).
  try {
    registerFightTab(() => syncManager?.api ?? null);
  } catch (err) {
    console.warn('Chronicle Sync | Chronicle Combat tab unavailable', err);
  }

  // Draw Steel heroes get the Chronicle hero sheet as a choice; never the default.
  try {
    registerHeroLooks();
  } catch (err) {
    console.warn('Chronicle Sync | Chronicle hero sheet unavailable', err);
  }

  // Draw Steel NPCs and monsters get the Chronicle NPC sheet as a choice, after
  // the hero sheet, whose look settings it shares.
  try {
    registerNpcLooks(() => syncManager?.api ?? null);
  } catch (err) {
    console.warn('Chronicle Sync | Chronicle NPC sheet unavailable', err);
  }

  // The Director records negotiation arguments from the Talk tab and from test rolls in chat.
  try {
    registerNegotiationArguments(() => syncManager?.api ?? null);
  } catch (err) {
    console.warn('Chronicle Sync | negotiation arguments unavailable', err);
  }

  // A monster the Director drops on an NPC's sheet gives it that stat block.
  try {
    registerNpcStatBlockDrop(() => syncManager?.api ?? null);
  } catch (err) {
    console.warn('Chronicle Sync | stat block drop unavailable', err);
  }

  // A Draw Steel creature's token is sized from its size (Tiny drawn small).
  try {
    registerTokenSizes();
  } catch (err) {
    console.warn('Chronicle Sync | token sizes unavailable', err);
  }

  // A hero brings out a companion, and rides a mount, from its token.
  try {
    registerCompanions();
    registerRiding();
    registerWagons();
    registerAskerNotices();
  } catch (err) {
    console.warn('Chronicle Sync | companions and riding unavailable', err);
  }

  // Register Handlebars helpers used by dashboard/shop templates.
  Handlebars.registerHelper('eq', (a, b) => a === b);
  Handlebars.registerHelper('neq', (a, b) => a !== b);
  Handlebars.registerHelper('lt', (a, b) => a < b);
  Handlebars.registerHelper('timeAgo', (isoString) => {
    if (!isoString) return 'Never';
    const diff = Date.now() - new Date(isoString).getTime();
    if (diff < 0) return 'Just now';
    const seconds = Math.floor(diff / 1000);
    if (seconds < 60) return 'Just now';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
  });
});

/**
 * Game ready — start the sync manager and connect to Chronicle.
 * Only GMs run the full sync; players just get passive updates via
 * Foundry's native document sync.
 */
Hooks.once('ready', async () => {
  console.debug('Chronicle Sync | Ready');

  // The world's identity must exist before the first request to Chronicle.
  // Without it requests go out unnamed, which an unlocked key still accepts.
  try {
    await ensureCurrentWorldIdentity();
  } catch (err) {
    console.warn('Chronicle Sync | Could not store this world\'s identity', err);
  }

  syncManager = new SyncManager();

  // Register all sync modules.
  syncManager.registerModule(new JournalSync());
  syncManager.registerModule(new MapSync());
  const shopWidget = new ShopWidget();
  syncManager.registerModule(shopWidget);
  const calendarSync = new CalendarSync();
  syncManager.registerModule(calendarSync);
  const sceneWeather = new SceneWeather();
  syncManager.registerModule(sceneWeather);
  const actorSync = new ActorSync();
  syncManager.registerModule(actorSync);
  const creatureSync = new CreatureSync();
  // An NPC fighting as a creature page follows that page's edits.
  creatureSync.onPageChanged = (id) => refollowBorrowers(id, syncManager?.api ?? null);
  syncManager.registerModule(creatureSync);
  itemSync = new ItemSync();
  syncManager.registerModule(itemSync);
  syncManager.registerModule(new StashSync());
  syncManager.registerModule(new PlayerAsks());
  syncManager.registerModule(new CraftingSync());
  syncManager.registerModule(new LevelUpHoldSync());
  syncManager.registerModule(npcSpotlightRelay);
  syncManager.registerModule(npcSayings);
  syncManager.registerModule(negotiationMirror);
  syncManager.registerModule(rollRelay);
  syncManager.registerModule(fightRecorder);
  syncManager.registerModule(diceLookSync);
  syncManager.registerModule(questLive);
  syncManager.registerModule(new CutsceneRelay());
  syncManager.registerModule(new TrackersRelay());
  syncManager.registerModule(new TalkRelay());
  syncManager.registerModule(new DecksRelay());
  syncManager.registerModule(new HomebrewAsks());
  syncManager.registerModule(new HeroRequests());

  // Create UI first so it's always available, even if start() fails.
  dashboard = new SyncDashboard();
  dashboard.bind(syncManager);
  _addStatusIndicator();
  registerCharacterClaimIndicator();
  try {
    registerFinishHero();
    registerHoldGuard();
  } catch (err) {
    console.warn('Chronicle Sync | Finish-your-hero card unavailable', err);
  }
  try {
    // A player sync can't match links themselves with a Chronicle code.
    registerPlayerLink(() => syncManager?.api ?? null);
  } catch (err) {
    console.warn('Chronicle Sync | Link to Chronicle unavailable', err);
  }
  // Players open a shop room when the GM shows one (they have no API key);
  // the active GM answers their buying requests.
  registerShopRoomSocket();
  registerDiceMatSocket();
  registerDiceMatHooks();
  // A shop's journal entry gets an "Open shop" button for anyone who can see it.
  registerShopJournalButton((id, name, opts) => shopWidget.openShop(id, name, opts));
  showShopStreet = () => openShopStreet({ api: syncManager?.api ?? null, openAsGM: (id, name) => shopWidget.openShop(id, name) });
  registerPlayerAsksChat();
  try {
    registerStashSocket();
    registerStashChat();
    registerStashButton();
  } catch (err) {
    console.warn('Chronicle Sync | Stashes unavailable', err);
  }
  try {
    // Players' turn asks reach the GM; every client redraws on sheet changes.
    registerFightSocket();
    registerPlayerApply(fightTabOn());
    registerAim(fightTabOn());
    registerTurnRibbon();
    registerSummonCleanup();
    registerMinionMarks();
    // With Chronicle's Combat tab off, the world carries none of its listeners.
    if (fightTabOn()) {
      registerExplain();
      registerFlourish();
    }
  } catch (err) {
    console.warn('Chronicle Sync | Combat tab asks unavailable', err);
  }
  try {
    registerShowHand();
    registerEndings();
    registerOwnMoves();
  } catch (err) {
    console.warn('Chronicle Sync | Shown blows, endings and own moves unavailable', err);
  }
  try {
    // A player hears when Chronicle didn't take their sheet change.
    registerPicksHeldSocket();
  } catch (err) {
    console.warn('Chronicle Sync | Held-change notices unavailable', err);
  }
  try {
    registerRuleCards();
  } catch (err) {
    console.warn('Chronicle Sync | Rules at hand unavailable', err);
  }
  try {
    registerCraftingSocket();
    registerLevelUpHoldSocket();
    registerCraftingButton();
    registerSpoilsPrompt();
  } catch (err) {
    console.warn('Chronicle Sync | Crafting unavailable', err);
  }
  try {
    bindDebugHub(() => syncManager);
    registerDebugHub();
  } catch (err) {
    console.warn('Chronicle Sync | Problem reports unavailable', err);
  }
  try {
    // Chronicle's own calendar: the GM's bar reads calendarSync, players
    // draw the snapshot it publishes.
    registerCalendarBar(calendarSync);
  } catch (err) {
    console.warn('Chronicle Sync | Calendar bar unavailable', err);
  }
  try {
    // A linked scene's Chronicle weather round the edge of every view; the
    // GM's client reads it, players draw what it shares.
    registerSceneWeather(sceneWeather);
    registerEdgeWeather(sceneWeather);
    registerStormSpot();
    registerWeatherSettings();
    registerWeatherWindow();
  } catch (err) {
    console.warn('Chronicle Sync | Edge weather unavailable', err);
  }
  try {
    registerPlayerNotebook();
  } catch (err) {
    console.warn('Chronicle Sync | Player notebook unavailable', err);
  }
  try {
    // Players' boards ask the GM's client, which reads Chronicle.
    registerQuestBoard(() => syncManager?.api ?? null);
  } catch (err) {
    console.warn('Chronicle Sync | Quest board unavailable', err);
  }
  try {
    // Cut scenes the Director shows from Chronicle play on players' screens;
    // the active GM's client hands them out and answers watch-again asks.
    registerCutscenes();
  } catch (err) {
    console.warn('Chronicle Sync | Cut scenes unavailable', err);
  }
  try {
    // A talk with an NPC over the map; players' sides come through the active
    // GM's client, which also does what they ask.
    registerTalks();
  } catch (err) {
    console.warn('Chronicle Sync | Talks with NPCs unavailable', err);
  }
  try {
    // Players' Trackers tab asks the active GM's client, which reads the
    // board for their own member; asks for the Director get a GM-only card.
    registerTrackers();
    registerDecks();
    registerHomebrewAsksChat();
  } catch (err) {
    console.warn('Chronicle Sync | Trackers and asks unavailable', err);
  }
  try {
    // The optional ribbon of trackers; each person turns it on for themselves.
    registerTrackerRibbon(() => syncManager?.api ?? null);
  } catch (err) {
    console.warn('Chronicle Sync | Tracker ribbon unavailable', err);
  }
  try {
    // The one screen, for everyone; the older pieces stand in when it can't run.
    registerScreenSwitch(() => syncManager?.api ?? null);
  } catch (err) {
    console.warn('Chronicle Sync | The screen is unavailable', err);
  }
  try {
    // Draw Steel montages run on the scene and counted into their Chronicle test.
    if (isDrawSteel()) registerMontage(() => syncManager?.api ?? null);
  } catch (err) {
    console.warn('Chronicle Sync | Montages unavailable', err);
  }
  try {
    registerNight().catch((err) => console.warn('Chronicle Sync | The night could not open', err));
    registerRespite(() => syncManager?.api ?? null);
    registerLetters({
      journals: () => syncManager?._modules?.find((m) => typeof m.playerWords === 'function' && m._api) ?? null,
      satchel: () => { openSatchel('letters'); },
    });
  } catch (err) {
    console.warn('Chronicle Sync | Respite, letters or the night unavailable', err);
  }
  try {
    // The hand of cards on the table, with the decks to draw from.
    registerCardHand(() => syncManager?.api ?? null);
  } catch (err) {
    console.warn('Chronicle Sync | Card hand unavailable', err);
  }
  try {
    // The widgets drawer, and the GM's default layouts players start from.
    registerWidgetDrawer();
  } catch (err) {
    console.warn('Chronicle Sync | Widgets drawer unavailable', err);
  }
  try {
    // The dice button by the chat box, for every user; needs no connection.
    registerDiceTray();
  } catch (err) {
    console.warn('Chronicle Sync | Dice tray unavailable', err);
  }
  try {
    // The Journal tab opens on "At this table", for every user.
    registerTableView();
  } catch (err) {
    console.warn('Chronicle Sync | At this table unavailable', err);
  }
  try {
    // Mentions in synced pages open the mentioned journal, for every user.
    watchMentionLinks();
  } catch (err) {
    console.warn('Chronicle Sync | Mention links unavailable', err);
  }
  try {
    registerMapSheetItems({ api: () => syncManager?.api ?? null, items: () => itemSync });
  } catch (err) {
    console.warn('Chronicle Sync | Map items unavailable', err);
  }
  try {
    // A planned fight's combatants stay hidden while their tokens are.
    if (game.user.isGM) initEncounterHooks();
  } catch (err) {
    console.warn('Chronicle Sync | Encounter tracker follow unavailable', err);
  }
  try {
    registerNpcPresence(() => syncManager?.api ?? null, async (entityId) => {
      const journals = syncManager?._modules?.find((m) => typeof m.setPagePrivacy === 'function' && m._api);
      await journals?.setPagePrivacy(entityId, false);
      return !!journals;
    });
  } catch (err) {
    console.warn('Chronicle Sync | NPC token tools unavailable', err);
  }
  try {
    registerNpcSayings();
    registerSayMenu();
  } catch (err) {
    console.warn('Chronicle Sync | Things characters say unavailable', err);
  }
  try {
    registerHoverArt();
  } catch (err) {
    console.warn('Chronicle Sync | Token art previews unavailable', err);
  }
  try {
    registerCreatureForms(() => creatureSync);
  } catch (err) {
    console.warn('Chronicle Sync | Creature forms unavailable', err);
  }
  try {
    setBuildSources({ creatures: () => creatureSync });
    registerHeroParty();
    if (game.user.isGM) {
      registerPieces();
      registerPieceDrop({ api: () => syncManager?.api ?? null, creatures: () => creatureSync });
    }
    registerBuildButtons({ creatureTypeId: () => creatureSync.pageTypeId });
    refreshBuildButtons();
  } catch (err) {
    console.warn('Chronicle Sync | Build buttons unavailable', err);
  }

  // Move a legacy world-scoped API key into this GM's client scope and
  // delete the world copy before start() reads the setting. GM only —
  // players never held a legitimate copy and must not write one.
  if (game.user.isGM) {
    try {
      await migrateApiKeyToClientScope();
    } catch (err) {
      console.error('Chronicle Sync | API key scope migration failed', err);
    }
    // The player notebook replaced the old note sync; set its folder aside
    // before sync starts. Idempotent, so it runs on every load.
    try {
      await retireNotesFolder({
        game, scope: FLAG_SCOPE, removedFolder,
        maxDepth: CONST.FOLDER_MAX_DEPTH, options: syncOptions(),
      });
    } catch (err) {
      console.warn('Chronicle Sync | Setting the old notes folder aside failed', err);
    }
  }

  // Start the sync manager (connects WebSocket, performs initial sync).
  // Failure is non-fatal; the dashboard remains accessible for diagnostics.
  try {
    await syncManager.start();
    if (game.user.isGM) {
      // The creature category is known only now.
      refreshBuildButtons();
      if (isAnsweringGM(game.user, game.users?.activeGM)) {
        publishHeroMaking({ syncManager, actorSync }).catch((err) => {
          console.warn('Chronicle Sync | Could not tell players whether they can build a hero', err);
        });
      }
    }

    // Surface a positive confirmation when maps materialized so the
    // operator isn't left wondering whether anything happened. Silent
    // when zero — the dashboard / error log carries that case.
    if (game.user.isGM) {
      const mapSync = syncManager._modules?.find((m) => m.constructor?.name === 'MapSync');
      const count = mapSync?._materializedThisStartup || 0;
      if (count > 0) {
        ui.notifications.info(`Chronicle: maps synced from Chronicle: ${count}`);
      }
    }
  } catch (err) {
    console.error('Chronicle Sync | Failed to start sync manager', err);
    ui.notifications.error('Chronicle Sync: Connection failed. Open the dashboard to diagnose.');
  }

  // Linked journals made before the Chronicle page sheet get it once (or
  // lose it when the setting is off). Runs whether or not sync connected.
  applyChronicleSheetSetting().catch((err) => {
    console.warn('Chronicle Sync | Could not offer the Chronicle page sheet', err);
  });

  // Fire-and-forget manifest health probe (GM only). Surfaces a sticky
  // `ui.notifications.error` if Foundry's install-time URL no longer
  // authenticates — typically because Chronicle rotated its signing
  // secret or the campaign owner reset the token. Recovery path is
  // reinstall from a fresh URL; the banner says so.
  if (game.user.isGM) {
    surfaceManifestRecoveryIfNeeded().catch((err) => {
      console.warn('Chronicle Sync | Manifest recovery probe failed', err);
    });

    // Runtime re-validation of the descriptor schema: CI catches drift at
    // build time, this catches drift when CI is bypassed (hand-edited
    // release, ad-hoc deployment). GM-only, matching the recovery probe.
    _runtimeValidateDescriptor().catch((err) => {
      console.warn('Chronicle Sync | Descriptor runtime check failed', err);
    });
  }
});

/**
 * Runtime re-validation of `chronicle-package.json` against the same
 * rules `tools/check-package-descriptor.mjs` enforces at CI.
 *
 * Fetches the deployed descriptor from the module's static-asset path
 * (`modules/chronicle-sync/chronicle-package.json`), runs
 * `validateDescriptor`, and on drift logs `console.error` + surfaces a
 * sticky `ui.notifications.error` so the operator sees it.
 *
 * Failures here are non-fatal — the module continues to run on whatever
 * the descriptor's fallback semantics provide. The signal is "your
 * release is malformed; check it" rather than "stop sync."
 *
 * @private
 * @returns {Promise<void>}
 */
async function _runtimeValidateDescriptor() {
  let descriptor = null;
  let moduleJson = null;
  try {
    const [descResp, modResp] = await Promise.all([
      fetch('modules/chronicle-sync/chronicle-package.json', { cache: 'no-store' }),
      fetch('modules/chronicle-sync/module.json', { cache: 'no-store' }),
    ]);
    // Chronicle deliberately strips chronicle-package.json from the module
    // zips it serves — the descriptor is Chronicle-side metadata, not part
    // of the installed module. A 404 here is the normal served-install
    // case, not schema drift, so it's skipped silently. This still fires
    // for a genuinely malformed descriptor that WAS shipped (a hand-edited
    // or ad-hoc release).
    if (!descResp.ok) {
      console.debug(
        `Chronicle Sync | chronicle-package.json not served (HTTP ${descResp.status}) — `
        + 'skipping descriptor runtime check (expected for Chronicle-served installs).'
      );
      return;
    }
    descriptor = await descResp.json();
    if (modResp.ok) moduleJson = await modResp.json();
  } catch (err) {
    console.warn('Chronicle Sync | Descriptor runtime fetch failed (skipping check)', err);
    return;
  }

  const { validateDescriptor } = await import('./_descriptor-validator.mjs');
  const { errors, warnings } = validateDescriptor(descriptor, moduleJson);

  for (const w of warnings) {
    console.warn(`Chronicle Sync | descriptor warning: ${w}`);
  }
  if (errors.length > 0) {
    for (const e of errors) {
      console.error(`Chronicle Sync | descriptor ERROR: ${e}`);
    }
    const summary = `Chronicle Sync: chronicle-package.json failed runtime validation (${errors.length} error${errors.length === 1 ? '' : 's'}). Check the browser console for details. The deployed module's descriptor may have drifted from the schema; reinstall from a fresh release.`;
    try {
      ui?.notifications?.error?.(summary, { permanent: true });
    } catch { /* notifications not ready */ }
  } else {
    console.debug(`Chronicle Sync | descriptor runtime check OK (${warnings.length} warning${warnings.length === 1 ? '' : 's'})`);
  }
}

/** The screen's button and key: the one screen, shown or folded away, or the page that stands in for it. */
function screenButton() {
  if (!toggleNewScreen()) openScreenTab();
}

/** Find a rule: the screen on its Rules card, with the cursor in the search. */
function findRule() {
  openScreenTab({ section: 'rules', focus: 'search' });
}

/**
 * Sync everything now, from the Chronicle Sync group: send what is waiting
 * here, fetch Chronicle's changes, and say how it went.
 */
async function syncEverythingNow() {
  if (!syncManager?.syncNow) {
    ui.notifications.warn(game.i18n.localize('CHRONICLE.Notebook.NotSetUp'));
    return;
  }
  try {
    const { failed, pulled } = await syncManager.syncNow();
    if (failed || !pulled) ui.notifications.warn(game.i18n.localize('CHRONICLE.SettingsWindow.SyncNowPartly'));
    else ui.notifications.info(game.i18n.localize('CHRONICLE.SettingsWindow.SyncNowDone'));
  } catch (err) {
    console.warn('Chronicle Sync | Sync now failed', err);
    ui.notifications.warn(game.i18n.localize('CHRONICLE.SettingsWindow.SyncNowPartly'));
  }
}

/**
 * The Encounters button, there when the one screen could not run: Table tools
 * on its Encounters tab, which places a planned fight's creatures on the
 * scene. The list is read with this GM's own key, so without one Chronicle's
 * Fight card opens instead.
 */
function openEncounters() {
  if (syncManager?.api && getSetting('apiUrl') && getSetting('campaignId') && getSetting('apiKey')) {
    openTableTools(() => syncManager?.api ?? null, 'encounters');
  } else {
    openScreenTab({ section: 'fight' });
  }
}

/**
 * Add Chronicle's groups to Foundry's scene controls: for a GM, Chronicle Sync
 * (the dashboard's sections) and Director (the DM Screen and the on-table
 * tools); for a player, one Chronicle group with their screen and the
 * on-table tools.
 */
Hooks.on('getSceneControlButtons', (controls) => {
  // openDashboard() recreates the dashboard when a prior close left the
  // instance non-re-renderable.
  addChronicleControls(controls, {
    isGM: game.user.isGM,
    notebook: notebookAvailable(),
    link: linkToolWanted(),
    oneScreen: screenLive(),
    run: {
      dashboard: () => { openDashboard('overview'); },
      syncNow: () => { syncEverythingNow(); },
      problems: () => { openDashboard('problems'); },
      settings: () => { openDashboard('settings'); },
      dmScreen: screenButton,
      encounters: openEncounters,
      screen: screenButton,
      findRule,
      tableTools: () => { openTableTools(() => syncManager?.api ?? null); },
      satchel: () => { openSatchel(); },
      calendar: () => { openCalendarWindow(); },
      diceMat: () => { openDiceMat(); },
      shops: () => { showShopStreet?.(); },
      widgets: () => { toggleDrawer(); },
      link: () => { openLinkWindow(); },
      montage: isDrawSteel() ? () => { openMontage(); } : undefined,
      respite: () => { openRespite(); },
      night: () => { openNight(); },
      storm: () => { placeStorm(); },
      wagon: () => { placeWagon(); },
    },
    titles: {
      dashboard: game.i18n.localize('CHRONICLE.SceneControl.Dashboard'),
      dmScreen: game.i18n.localize('CHRONICLE.SceneControl.DMScreen'),
      encounters: game.i18n.localize('CHRONICLE.SceneControl.Encounters'),
      findRule: game.i18n.localize('CHRONICLE.SceneControl.FindRule'),
      syncNow: game.i18n.localize('CHRONICLE.SceneControl.SyncNow'),
      screen: game.i18n.localize('CHRONICLE.SceneControl.Screen'),
      tableTools: game.i18n.localize('CHRONICLE.SceneControl.TableTools'),
      montage: game.i18n.localize('CHRONICLE.SceneControl.Montage'),
      respite: game.i18n.localize('CHRONICLE.SceneControl.Respite'),
      night: game.i18n.localize('CHRONICLE.SceneControl.Night'),
      storm: game.i18n.localize('CHRONICLE.SceneControl.Storm'),
      wagon: game.i18n.localize('CHRONICLE.SceneControl.Wagon'),
      satchel: game.i18n.localize('CHRONICLE.SceneControl.Satchel'),
      calendar: game.i18n.localize('CHRONICLE.SceneControl.Calendar'),
      diceMat: game.i18n.localize('CHRONICLE.SceneControl.DiceMat'),
      shops: game.i18n.localize('CHRONICLE.SceneControl.Shops'),
      widgets: game.i18n.localize('CHRONICLE.SceneControl.Widgets'),
      link: game.i18n.localize('CHRONICLE.PlayerLink.Tool'),
      problems: game.i18n.localize('CHRONICLE.SceneControl.Problems'),
      settings: game.i18n.localize('CHRONICLE.SceneControl.Settings'),
      syncGroup: game.i18n.localize('CHRONICLE.SceneControl.SyncGroup'),
      directorGroup: game.i18n.localize('CHRONICLE.SceneControl.DirectorGroup'),
      playerGroup: game.i18n.localize('CHRONICLE.SceneControl.PlayerGroup'),
    },
  });
});

// The buttons the one screen made needless come back with the older pieces.
Hooks.on(SCREEN_HOOK, () => ui.controls?.render?.({ reset: true }));

/**
 * Clean up when the module is deactivated.
 */
Hooks.on('closeGame', () => {
  if (syncManager) {
    syncManager.stop();
    syncManager = null;
  }
});

/**
 * Add a sync status indicator to Foundry's sidebar.
 * Shows connection state (green/yellow/red dot) with click-to-reconnect
 * and event-driven updates (no polling).
 * @private
 */
function _addStatusIndicator() {
  // Only the GM's client connects, so a player's dot would always read
  // "disconnected", and clicking it would open a socket with no key.
  if (!syncManager || !game.user?.isGM) return;

  const indicator = document.createElement('div');
  indicator.className = 'chronicle-sync-status disconnected';

  const dot = document.createElement('span');
  dot.className = 'status-dot';
  const text = document.createElement('span');
  text.className = 'status-text';
  text.textContent = 'Chronicle';
  indicator.append(dot, text);

  const localize = (key) => game.i18n.localize(key);
  const format = (key, data) => game.i18n.format(key, data);
  // When Chronicle last sent a change, for the tooltip.
  let lastChangeAt = null;
  const shown = (state) => dotState(state ?? syncManager.api.state, isConfigured());
  const tooltip = (state) => statusTooltip(shown(state), {
    lastChangeAt, now: Date.now(), lang: game.i18n.lang, localize, format,
  });

  // Update indicator based on WebSocket state.
  const updateState = (state) => {
    if (!state) state = syncManager.api.state;
    indicator.className = `chronicle-sync-status ${stateKey(state)}`;
    indicator.title = tooltip(state);
    indicator.querySelector('.status-text').textContent = statusLabel(shown(state), localize);
  };
  // "3 minutes ago" goes stale, so the tooltip is worked out again on hover.
  indicator.addEventListener('mouseenter', () => { updateState(); });

  // Event-driven state updates (no polling).
  let wasConnected = false;
  syncManager.api.onStateChange((state) => {
    updateState(state);
    // A drop the client didn't ask for; a reconnect after saving new
    // settings disconnects on purpose and says nothing here.
    if (state === 'disconnected' && wasConnected && syncManager.api.wantsConnection) {
      ui.notifications.warn(localize('CHRONICLE.Status.Lost'));
    }
    if (state === 'connected') {
      if (wasConnected) ui.notifications.info(localize('CHRONICLE.Status.Back'));
      wasConnected = true;
    }
  });
  updateState();

  // Click to open the sync dashboard, reconnect if disconnected, or set the
  // connection up when there is none.
  indicator.addEventListener('click', () => {
    if (shown() === 'notSetUp') {
      openDashboard('settings');
    } else if (syncManager.api.state === 'disconnected') {
      syncManager.api.connect();
      ui.notifications.info(localize('CHRONICLE.Status.ReconnectingNow'));
    } else {
      openDashboard();
    }
  });

  // Right-click always opens the dashboard (even when disconnected).
  indicator.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    openDashboard();
  });

  // Flash the dot briefly when a WS message arrives (activity indicator).
  // Throttled to avoid excessive DOM manipulation under high message volume.
  let activityThrottled = false;
  syncManager.api.on('*', (msg) => {
    if (isChronicleChange(msg)) lastChangeAt = Date.now();
    if (activityThrottled) return;
    activityThrottled = true;
    const dot = indicator.querySelector('.status-dot');
    if (dot && syncManager.api.state === 'connected') {
      dot.classList.add('activity');
      setTimeout(() => {
        dot.classList.remove('activity');
        activityThrottled = false;
      }, 300);
    } else {
      activityThrottled = false;
    }
  });

  // Append to sidebar header or player list.
  _statusIndicatorEl = indicator;
  const sidebar = document.getElementById('sidebar');
  if (sidebar) {
    sidebar.prepend(indicator);
  }
}

/**
 * Re-attach the sidebar status indicator after the sidebar re-renders.
 *
 * Foundry v13+'s sidebar is an ApplicationV2 that re-renders (and wipes
 * injected nodes) on tab changes, so the one-shot injection in
 * `_addStatusIndicator` doesn't persist on its own. Purely additive and
 * fully guarded: if the DOM shape differs on a future Foundry version this
 * degrades to "no indicator" rather than throwing. A version-independent
 * diagnostics path also exists on the module API
 * (`game.modules.get('chronicle-sync').api.copyDebug()` / `.openDashboard()`).
 */
Hooks.on('renderSidebar', () => {
  try {
    if (!_statusIndicatorEl || _statusIndicatorEl.isConnected) return;
    const sidebar = document.getElementById('sidebar');
    if (sidebar && !sidebar.contains(_statusIndicatorEl)) sidebar.prepend(_statusIndicatorEl);
  } catch (err) {
    console.debug('Chronicle Sync | status-indicator re-attach skipped', err);
  }
});

/**
 * Expose the sync manager globally for debugging and integration.
 * Access via `game.modules.get('chronicle-sync').api`.
 */
Hooks.once('ready', () => {
  registerUploadGuard();
  const module = game.modules.get('chronicle-sync');
  if (module) {
    module.api = {
      // Getter: the start-up ready hook awaits the world identity before it
      // makes the sync manager, so a value read here would still be null and
      // every caller (Settings > Players among them) would see no manager.
      get syncManager() { return syncManager; },
      // Getter (not a snapshot): openDashboard() may recreate the instance, so
      // expose the live reference rather than the one captured at ready time.
      get dashboard() { return dashboard; },
      getAPI: () => syncManager?.api,
      openDashboard: (tab) => openDashboard(tab),
      // For other modules, on the GM's client: let a token's character say
      // something in passing. Resolves to whether they spoke; never throws.
      npcSay: (tokenDoc, when) => npcSay(tokenDoc, when),
      // Version-independent diagnostics escape hatch. Lets an operator always
      // produce the System Debug snapshot from the console even if the toolbar
      // button or sidebar indicator regress on a Foundry upgrade. DOM-
      // independent (builds from game state) and returns the report string in
      // addition to copying it to the clipboard.
      copyDebug: () => dashboard?.copyDebugReport(),
    };
  }
});
