- [ ] Drop a different monster on that NPC -> one question "Replace the stat block?"; No changes nothing; Yes swaps the numbers, abilities and features for the new monster's, with none of the first monster's left
- [ ] Drop a monster on a creature page's actor -> refused with a notice and nothing changes. Drop a hero on the NPC, or drop a monster on it as a player who owns it -> nothing happens
# Foundry VTT Sync Module - E2E Testing Checklist

Live checklist for the sync module. Needs a running Chronicle and Foundry VTT
(v14) with chronicle-sync installed.

Automated checks (no Foundry): `node --test tools/test-*.mjs` from the repo
root. There is no `package.json`.

Vendored Chronicle files: `CHRONICLE_DIR=../Chronicle node --test
tools/test-cutscene-relay.mjs tools/test-shop-room.mjs tools/test-sky-clock.mjs
tools/test-craft-relay.mjs` compares each copy with Chronicle's byte for byte
and fails, naming the path, when Chronicle no longer has a copy's source (the
sync bench CI job runs it; only an unset `CHRONICLE_DIR` skips). When one differs,
`CHRONICLE_DIR=../Chronicle node tools/refresh-vendor.mjs` copies them again
and rewrites `scripts/_vendor-manifest.mjs`.

## Prerequisites

- [ ] Chronicle running with API key created for target campaign
- [ ] Foundry VTT world with chronicle-sync module enabled
- [ ] Chronicle Sync → Settings → Connection filled in: address, API key, campaign
- [ ] Chronicle Sync → Settings → What syncs: Sync is on

## Connection & Status

- [ ] Status indicator shows green dot when connected
- [ ] Status indicator shows yellow during reconnection
- [ ] Status indicator shows red when disconnected
- [ ] Hover the indicator while connected: the tooltip ends "Last change from Chronicle: N minutes ago" (or "No changes from Chronicle since connecting"), and the time moves on between hovers
- [ ] Settings → Connection: change the API key to a wrong one and Save -> no reload asked; Test connection runs by itself and its steps show the key refused. Put the right key back and Save -> the steps go green and the dot turns green without a reload, with no "Connection lost" toast
- [ ] On a world that was never connected, paste a connect line and Save -> sync starts without a reload (journals come in)
- [ ] Change the campaign to another one and Save -> a toast asks to reload Foundry to switch campaigns
- [ ] Settings → Advanced → When both sides changed: each choice shows one line under it saying which edit is replaced
- [ ] Edit the same journal in Chronicle and Foundry with "Newest wins" -> no toast; Chronicle Sync → History shows the conflict and which side was kept. With "Chronicle wins" or "Foundry wins" -> a toast names the journal and the side kept
- [ ] WebSocket auto-reconnects after network interruption (wait 30s)
- [ ] Message queue drains after reconnection

## Motion

- [ ] Configure Settings → Chronicle Sync shows Motion (Full, Calm, Off) beside the calendar, calendar look and temperature unit; on a computer set to reduce motion, a new client starts on Calm
- [ ] Full: the dashboard grows out of the scene-control button that opened it; switching dashboard sections and settings tabs settles the new panel in; Test connection's checks appear one after another
- [ ] Calm: each of those is a short fade in place, and Table tools fades in instead of rolling its die. Off: windows, panels and checks appear at once, Table tools opens and closes without its die or fold, and nothing in a Chronicle window animates
- [ ] With reduce motion on and Motion left on Calm, Foundry's own windows and other modules animate as they did before Chronicle

## Keyboard shortcuts

- [ ] Configure Controls lists a Chronicle Sync group with five shortcuts (Chronicle Sync, GM Screen, Satchel, calendar, token art on hover), all with no key bound
- [ ] Bind a key to "Open the Chronicle Sync dashboard", press it as the GM: the dashboard opens; as a player the GM-only two are not listed
- [ ] With the world not connected, a key bound to the notebook does nothing and Foundry's own use of that key still works

## Shared rolls

- [ ] As a player whose hero is linked to a Foundry actor, open the hero's page in Chronicle, press Might, then Roll -> Foundry chat shows the roll under the hero's name and portrait (on the hero's token when it is on the scene), not the player's name
- [ ] The same from the Table tab's power roll line (a characteristic showing the hero's number) -> the hero speaks; a plain d20 from the Table -> the player's name, as before
- [ ] As the GM, roll from a player's hero sheet -> the hero speaks
- [ ] A hero with no linked actor in Foundry -> the roll shows under the player's name, no console errors
- [ ] In Chronicle, play a fate card on a power roll that is already in Foundry's chat -> the same chat message changes to the new dice and total with the card's line under its label; no second message, and no dice thrown again

## Fight records

- [ ] As the GM with Chronicle connected, start a real fight (not practice) on a scene with a hero and two creatures, play one round (use an ability on a creature, damage it, put a condition on a hero), then end the fight. Ask the campaign AI "what happened in the last fight?" -> it names the fight, the round, who used what on whom, the damage, the condition and that the heroes won once every creature was down
- [ ] Reload Foundry in the middle of a fight, finish it, and ask again -> the earlier turns are still in the account
- [ ] A practice fight -> the AI knows nothing of it. Turn off Fight records in Chronicle Sync → Settings → What syncs (the GM-only settings window) and run a fight -> nothing new
- [ ] A whispered or blind roll made in the fight is not in the account; a hidden creature is not named to a player asking the AI

## Chronicle's thrown dice

- [ ] Settings → Chronicle Sync → Thrown dice starts on "Chronicle's dice", with or without Dice So Nice installed
- [ ] Roll `/r 2d10` as GM and as a player: Chronicle's dice fly across the screen in your Chronicle set; with Dice So Nice still installed it throws nothing for that roll
- [ ] In a Draw Steel world, roll until a natural 19 or 20 on the two d10 (or `/r 2d10` until it comes up): the crit effect plays; turn "Crit animations" off and it doesn't
- [ ] Roll from Chronicle's Table: Foundry throws it in the roller's Chronicle set, with the crit Chronicle showed
- [ ] A whispered roll to the GM: the GM sees dice, another player sees none
- [ ] Pick "No 3D dice": rolls show only the chat card, and an installed Dice So Nice throws nothing either
- [ ] Open the Dice mat on Detailed: rolls land as 3D dice, not flat ones
- [ ] In Chronicle, pick Polished stones, then Spellglass, and roll here: the dice show the painted stone or the flame inside, not a plain colour
- [ ] Break it on purpose (Chrome with hardware acceleration off, or rename `vendor/chronicle/dice/`): one warning toast says Chronicle's 3D dice couldn't start, once per session; no errors beyond it

## Journal Sync (Pages)

### Chronicle -> Foundry
- [ ] Create page in Chronicle -> JournalEntry appears in Foundry
- [ ] Update page name -> JournalEntry name updates
- [ ] Update page entry (rich text) -> JournalEntry pages update
- [ ] In a page's text add a checklist with one item ticked, a link to a note and a mention of a Foundry scene -> the journal shows boxes with one tick; for the GM the note opens Chronicle in a new tab and the scene's name opens that scene; for a player both are plain words. Broken: bullets with no boxes, or a click that leaves the game
- [ ] A page with a calendar date, a link to another page and a list among its fields -> the panel beside the page shows the date with its month's name, the other page's name as a link, and the list's names. Broken: a long id, `1043-3-22`, or text starting with `[{`
- [ ] Toggle page privacy -> JournalEntry ownership changes
- [ ] Delete page -> JournalEntry set aside (unlinked, in the "Chronicle: removed" folder), never deleted

### Foundry -> Chronicle
- [ ] Create JournalEntry -> Page appears in Chronicle
- [ ] Update JournalEntry name -> Page name updates
- [ ] Edit JournalEntry page content -> Page entry updates
- [ ] Delete JournalEntry -> asked "Delete in Chronicle too?": No keeps the page, Yes deletes it. After No, Chronicle Sync → Linked → Pages shows the page as "Only in Chronicle, sync off" and does not bring it back by itself; **Bring in** on that row brings it back and turns its sync on again
- [ ] Delete several linked JournalEntries at once -> asked once, with all of them listed
- [ ] Clear all the text of a linked JournalEntry -> the Chronicle page's text is empty too
- [ ] Right-click a linked JournalEntry -> Duplicate -> a second page appears in Chronicle; editing the copy changes only that second page
- [ ] As a player matched to a Chronicle member who may edit the page there, edit the linked journal's text -> with a GM in the game, the Chronicle page updates
- [ ] The same edit by a player Chronicle does not let edit the page, or on a page with GM-only text -> nothing changes in Chronicle and the GM gets one notice saying why

### A player's own creates, and the GM card for the rest
Needs a player client matched to a Chronicle member (Settings, Players), a GM in the game, and a Chronicle with a Trash.
- [ ] As the player, create a journal -> a page appears in Chronicle under the Notes page type (or the type set in Settings), and no card is posted
- [ ] As the player, delete that journal -> the page is gone from Chronicle's list and shows in the campaign Trash; Restore brings it back; no card, no GM prompt
- [ ] As the player, create an actor -> a character page appears; with the claiming add-on on it is under Player Characters and assigned to that player
- [ ] As the player, delete a character they have claimed in Chronicle -> it goes to the Trash with no card. Delete one they have not claimed -> a whispered card reads "Mira deleted the character X" with Send to Chronicle and Not now; only the GM sees it
- [ ] As the player, drag an item that is linked to a visible Chronicle item page onto their claimed character -> a "has item" entry appears on the character's page with no card. Onto someone else's character -> a card "Mira added Rope to Sela"; nothing in Chronicle until Send is pressed, then the entry appears and the card reads "Sent by you"
- [ ] The same drag of an item linked to a GM-only page -> nothing is sent and no card appears
- [ ] Remove an item from someone else's character as the player -> a card; Send removes the entry in Chronicle. Not now leaves it and the card reads "Left alone by you"
- [ ] As the player, rewrite a deleted journal's link to a different page (console: `journal.setFlag('chronicle-sync','entityId',...)` before deleting) -> no direct delete; the card's Send shows "In Chronicle this is the page X. Send it anyway?" and waits for a second press
- [ ] A player posting a chat message with the card's markup gets no working buttons for anyone

### A player's hero picks (security)
Needs a Draw Steel world, a player client matched to a Chronicle member who claimed a hero, and a GM in the game.
- [ ] Draw Steel world, Chronicle with a hero-choice rule marking a class "Not here" for the player: as that player, drag that class onto their claimed hero, then change stamina -> Chronicle takes the stamina and keeps the old class; the GM gets one notice naming why; the player's class item stays in Foundry; changing stamina again repeats no notice
- [ ] Same player, an allowed class and stamina -> both reach Chronicle, no notice

### Multi-Page Sync
- [ ] Page with h1/h2 headings creates multiple Foundry journal pages
- [ ] Page without headings creates single "Content" page
- [ ] Multi-page Foundry journal concatenates into single Chronicle entry
- [ ] Updating the Chronicle page's content adds/removes/updates the journal's pages correctly
- [ ] Page titles match heading text (HTML stripped)
- [ ] Pre-heading content creates "Overview" page

### GM-only text and pictures
Needs a player client that can see the journal but does not own its page.
- [ ] In Chronicle, mark a sentence inside a paragraph as GM-only (secret text) and sync -> the Foundry page shows it inside a secret block for the GM; the player's view of the page has no trace of the sentence
- [ ] Add a GM-only picture in Chronicle -> it is inside a secret block for the GM and absent for the player
- [ ] As GM, edit a normal sentence next to the secret block and save -> in Chronicle the secret text is still GM-only and the rest of the paragraph reads as one paragraph
- [ ] As GM, wrap a new line in a Foundry secret block and save -> Chronicle shows it as GM-only text

### Player avatars
- [ ] A Chronicle member with a profile picture, matched to a Foundry user -> that user's avatar shows the picture after connect
- [ ] Change the picture in Chronicle, then dashboard refresh -> the avatar follows
- [ ] Set a different avatar in Foundry yourself -> a later Chronicle picture change leaves it alone
- [ ] Remove the picture in Chronicle (avatar still ours) -> the user goes back to the default avatar

### Permission Sync
- [ ] Private page (is_private=true) creates journal with default ownership NONE
- [ ] Public page (is_private=false) creates journal with default ownership OBSERVER
- [ ] Custom visibility page fetches permissions and maps role grants to ownership
- [ ] Custom visibility with player view grant → default OBSERVER
- [ ] Custom visibility with no player grant → default NONE
- [ ] Changing journal ownership in Foundry pushes is_private to Chronicle
- [ ] Changing journal ownership pushes visibility/permissions to Chronicle API
- [ ] **Fail closed:** a permissions API failure on a `custom`-visibility page
      gives ownership **NONE** (GM-only), even when `is_private=false`, never OBSERVER.
      Stop Chronicle (or block `/permissions`) while it syncs; players must not see it.

### Visibility Settings (Chronicle Sync → Settings → Players)
These controls drive journal ownership:
- [ ] **dmOnlyHidden ON (default):** a GM-only / private page gives players no access (NONE); the journal is hidden from a player
- [ ] **dmOnlyHidden OFF:** edit the page in Chronicle so it is fetched again: players now get it at the default-ownership level. Toggle back ON: they lose it on the next sync
- [ ] **defaultOwnership = Owner:** a player-visible page's journal default is OWNER (players can edit). **None:** public pages sync as GM-only
- [ ] Per-user grant: a page shared with one Chronicle user (linked in Settings → Players) gives that Foundry user per-user OWNER/OBSERVER; unmapped users are dropped (under-shares, no leak)

### Edge Cases
- [ ] Rapid successive edits don't create duplicate pages
- [ ] Sync guard prevents infinite loops (edit in A, syncs to B, doesn't re-sync to A)
- [ ] Monk's Enhanced Journal: content syncs correctly if module active

## Map Sync (Journal Map Viewer)

Each Chronicle map becomes a JournalEntry (one image page) in a "Chronicle Maps"
folder, drawn by the Chronicle Map Viewer sheet with markers, drawings, tokens,
layers and fog as overlays. Drawings, tokens, layers and fog are read-only in
Foundry; markers are editable by the GM. Needs "Sync Maps" on and a Chronicle
campaign with at least one map that has an image, markers (some `Everyone`, one
`DM only`), and ideally a drawing, a token and a fog region.

### Bring maps in
- [ ] Dashboard → Linked → Maps → **Sync all maps again** → each Chronicle map is listed under
      "Chronicle Maps" with marker / drawing / token counts and an **Open in Foundry** button
- [ ] **Open Chronicle Maps Folder** reveals the "Chronicle Maps" folder in the Journal sidebar
- [ ] The summary row shows In Foundry count, Open viewers and Last sync (not "never")
- [ ] Click **Open in Foundry** → the map opens in the Chronicle Map Viewer (image plus overlays, zoom % bottom corner)
- [ ] A map with no image does not break Sync all maps again (a row appears under recent errors instead, **Dismiss** clears it)
- [ ] After syncing all maps again, wait 20 minutes, then open a map as a player who has never opened it -> the picture shows (it is a copy in the world's `chronicle-media` folder, not a Chronicle link)
- [ ] Share a map's journal with a player, open it as the GM and note its picture address (right-click the image -> copy image address; it ends in `chronicle-media/<id>.<ext>`). Add a shadow to the map in Chronicle. Open that address in a private browser window -> a blank page or one transparent pixel, not the map. Broken: the full map still shows
- [ ] A map whose journal no player can open: its picture address stays a Chronicle link (`/media/...?sig=...`), not a `chronicle-media` file
- [ ] Press **Sync all maps again** twice → no duplicate journals or folders

### Chronicle -> Foundry (viewer open)
- [ ] Create a marker in Chronicle's map editor → it appears in the open viewer within a few seconds
- [ ] Move or rename the marker → the viewer updates; the tooltip shows the new name
- [ ] Delete the marker → it disappears from the viewer
- [ ] Add/change a drawing (rectangle, ellipse, line, polygon, freehand) → it renders as an overlay; layer order matches Chronicle
- [ ] Add/move a token → it renders with its image, an HP bar when it has HP, and its name when labels are on
- [ ] Hide a layer or change a layer's order in Chronicle → items on it follow
- [ ] Delete the map in Chronicle → the viewer shows the "was deleted, local annotations preserved" notice and the journal is kept

### Foundry -> Chronicle (GM, markers only)
- [ ] Toolbar → **Place Chronicle marker**, click the map → dialog with name, category, description and visibility; **Create** → marker appears in Chronicle's editor
- [ ] Right-click a Chronicle marker → **Configure Chronicle Marker**; change name/category → Save → Chronicle shows the change
- [ ] In that dialog set Visibility to **GM only** → Save → the marker shows the GM-only style for the GM and Chronicle shows it as DM only
- [ ] **Delete Marker** → confirm → marker is removed in Chronicle
- [ ] Double-click a marker that has a linked page → the page's journal opens
- [ ] Stop Chronicle, then save a marker edit → an error toast ("Failed to update marker on Chronicle") and the viewer keeps the old value
- [ ] Viewer toolbar **Sync this map again from Chronicle** re-fetches the map; **Open in Chronicle web editor** opens the map URL

### Local pins (never sync to Chronicle)
- [ ] Pick a pin type in the toolbar, click the map → a local pin is placed; drag moves it; right-click configures; double-click opens its linked journal
- [ ] A pin marked "Visible to players" shows to a player; one that is not stays GM-only
- [ ] After a world reload the pins are still there, and they do not appear in Chronicle

### Player Visibility (security)
Players read only what the GM client wrote into the journal page flags, so
restricted data must never be written there (`scripts/_map-flag-filter.mjs`).
Setup: in Chronicle, one `Everyone` marker, one `DM only` marker, a marker or
drawing restricted to specific users, a hidden token, and a fog region; give the
test player Observer on the map journal.
- [ ] As GM, all of them show in the viewer (GM-only marker with the GM-only style; fog as a dark overlay)
- [ ] As the player, open the same map: only the `Everyone` marker and unrestricted drawings and tokens show
- [ ] As the player, the `DM only` marker, the user-restricted marker/drawing, the hidden token and the fog overlay are all absent
- [ ] As the player, F12 console: `game.journal.getName("<map name>").pages.contents[0].flags["chronicle-sync"]` — its `chronicleMarkers` list holds no `DM only` or restricted marker, and no fog data is present
- [ ] Right-click on a marker as the player does nothing (no config dialog); the Place Chronicle marker tool is absent
- [ ] Change a visible marker to `DM only` in Chronicle while the player has the map open → it vanishes from the player's view and from the page flags after the next sync
- [ ] Change it back to Everyone → it reappears for the player
- [ ] A map whose page flags already hold a GM-only marker: **Sync all maps again** strips it

### Drawings and pin cards
- [ ] In Chronicle draw a circle, a road with a name, a numbered step, a speech bubble, a room and a placed picture; open the map in Foundry as the GM and as a player -> each looks as on Chronicle and keeps its line and text size when you zoom, and the circle is round. Broken: something missing, an oval, or the player's picture is an empty spot
- [ ] Add a shadow and a DM-only drawing -> the GM sees the dashed shadow box; the player sees neither, and neither is in the page flags
- [ ] On a map players can open, place a picture and then cover it with a shadow or make it DM only -> the player no longer sees it, and the address of the picture they had shows a blank
- [ ] Click a pin, or Tab to it and press Enter -> a card with its name, kind and description; a pin that opens a map has **Open <map>** only when that map's journal is shared with you. Escape or a click elsewhere closes it
- [ ] Open a map with no picture, with a background colour set and a kind renamed in Chronicle -> a blank sheet on that colour (not a flat strip), and the new kind name in the add-marker window

### Marker icons and the map's look
- [ ] A map set to a frame or pin shape in Chronicle shows that frame and pin shape in the viewer
- [ ] The viewer's **Toggle Labels** button overrides the map's name setting for that viewer
- [ ] **Place Chronicle marker** or **Configure Chronicle Marker**: the Icon picker lists icon groups and a search box ("Search icons, e.g. tavern"); picking one updates the preview pin; Save -> Chronicle shows that icon
- [ ] Against an older Chronicle that has no icon list, the dialog hides the picker and an edited marker keeps its icon

### Maps with a shadow (security)
- [ ] In Chronicle, draw a shadow area over part of a map with a picture; as a player, open the map in Foundry -> the shadowed part of the picture is smudged and pins under the shadow are absent; the GM sees the original and the pins
- [ ] Move or remove the shadow in Chronicle -> the player's picture follows after the next sync

### Giving a map to a character
- [ ] GM: right-click a Chronicle map in the journal sidebar -> **Give this map to a character**, pick a character, **Give map** -> an item "Map of the area: <name>" is in that character's inventory and the owning players can open the map journal
- [ ] GM: drag a Chronicle map journal onto a character sheet -> same result, with no second item if it was already given
- [ ] On the sheet, the item's **Open** button unfolds the live map in its own window while the sheet stays open; the same works for the owning player
- [ ] A player who does not own the character cannot open the map

### View in Chronicle
- [ ] Dashboard Linked → Maps → the external-link icon on a map row opens the Chronicle map URL

## Calendar Sync

Chronicle owns the calendar; no Foundry calendar module is used. Retired
routes answer 410; an older Chronicle's `503 calendar_rebuilding` pauses date
pushes for 30 seconds with one GM notice (API-CONTRACT.md).

### Calendar window
- [ ] Chronicle scene controls -> **Calendar** button (player and GM) -> first time, Chronicle's Allow window asks about "notes and calendar"; press Allow -> a Foundry window opens with Chronicle's own calendar page: the sky moving, day weather, moons, events
- [ ] A player already connected for the notebook -> **Calendar** opens straight away, no Allow window
- [ ] The first time it opens on a player's screen it fills most of the screen (no squashed month grid), under a slim title bar with no padding or border around the page
- [ ] Player: GM-only events, hidden moons and secret eras never appear (compare with the same player signed in on the site)
- [ ] GM: Chronicle's editing works in the window (add an event, open it, change it); the change shows on the site after a refresh
- [ ] Resize the window from its corner -> the calendar redraws to fit (narrow: one-letter weekdays); close and reopen -> same size and place, per player
- [ ] Click a link to a page inside the calendar -> it opens on the Chronicle site in a new tab, not inside the window
- [ ] Disconnect the Foundry connection in Chronicle's Allow window list -> the calendar window says Chronicle turned it away; Connect brings it back

### Built-in calendar (strip)
- [ ] With Calendar sync on and nothing else changed, no strip shows
- [ ] Widgets drawer -> turn the calendar on (look: Strip) -> a thin strip sits at the top centre: date, time and a weather icon over a small sky coloured for the hour; snow, rain or night stars move in it to match Chronicle
- [ ] Hover the strip -> it widens to show season, temperature and moons
- [ ] Drag the strip by its dots anywhere -> it stays there after a reload, and each player's spot is their own
- [ ] Click the lock on the strip -> the dots disappear and the strip (or its small globe) cannot be dragged; click again to unlock. Per player, survives a reload
- [ ] Click the shrink button -> the strip shrinks to a small still globe showing the day; click the globe -> the strip comes back with the month open
- [ ] Leave the mouse still for 20 seconds -> the sky's motion stops; move it -> it starts again
- [ ] Click the date -> the calendar window opens (as above). Not connected and "Not now" -> the small month opens under the strip instead; days up to today show their sky colour and weather icon, later days are plain; event days have a dot and the month's events are listed below; ‹ › flips months; click outside or Esc closes it
- [ ] GM: the small ‹ › arrows move the time one hour; Chronicle's calendar page shows the new time after a refresh
- [ ] GM: on a real-time calendar the arrows are greyed out and Set date is disabled
- [ ] GM: **Set date…** in the month moves Chronicle's date; a date the calendar doesn't have is refused with a warning
- [ ] GM: **Add event** creates the event in Chronicle (check the Chronicle calendar page); "GM only" makes it GM-only there and shows "(GM only)" in the list
- [ ] Player client: the same strip and month, without arrows, Set date or Add event; GM-only events, hidden moons, secret eras and future days' weather never appear
- [ ] Move the date in Chronicle -> the strip updates for the GM and every player
- [ ] A calendar hidden from players in Chronicle -> players see no strip
- [ ] A weekly event and a five-day event in Chronicle -> open the month: the weekly one has a dot on every week (none on a skipped date, a moved date on its new day) and the five-day one on all five days, for GM and player. Broken: only the first date has a dot
- [ ] Call off one event and move another in Chronicle -> the called-off day's dot is faded and struck and its row struck through; the old day of the moved one has a dashed ring and "Moved to …". Neither a player nor GM sees the called-off one under Coming up
- [ ] Open the hourglass's day panel -> the era's name is in the date line, every visible moon is listed, and each moon's disc is lit like Chronicle's (waxing on the right)
- [ ] Turn Calendar off in Chronicle Sync → Settings → What syncs -> the strip disappears for everyone without a reload
- [ ] Configure Settings -> Calendar temperature unit °F -> only your strip switches to °F

### Built-in calendar (Sky Clock)
- [ ] Calendar's shapes button -> **Sky Clock** -> a round glass globe replaces the strip in the top-right corner, left of the sidebar: Chronicle's sky for the hour, the day as a weathered stone number, the month name under it. Other players keep their own look
- [ ] The sky in the globe matches Chronicle's calendar page at the same hour: sun or stars, moons and their phases, the day's weather. A blood moon or eclipse day in Chronicle shows it
- [ ] Snow or rain in Chronicle -> it falls in front of the stone number; fog drifts over it; a storm flashes now and then
- [ ] Rain in Chronicle -> a few faint drops land round the glass rim, slide and fade, never over the number; blood rain reddish, acid rain greenish; clear or fog none
- [ ] Weather on the stone: clear -> plain dry stone with no pale spots; rain -> darker, shiny stone with drops running down; snow -> snow on the tops; fog -> glinting dew; a sandstorm -> sand on the tops; autumn leaves -> a few leaves resting on it; a magic weather (Luminous sky) -> its colour glowing in the cracks. Change the weather in Chronicle -> the old marks fade out as the new ones arrive
- [ ] Drag the globe and let go anywhere -> it swirls and stays where it was let go (pulled back on screen if dropped past an edge), and is still there after a reload; the arrow keys still send it to a corner. Before it is first moved it sits in a corner, never under the sidebar, scene controls, player list, hotbar or scene tabs. It is in the same corner after a reload; each player's corner is their own
- [ ] Hover the globe -> a lock and a shrink button appear. Lock -> it can no longer be dragged. Shrink -> it becomes a small still globe; click that -> the full globe comes back
- [ ] Tab to the globe -> arrow keys move it to another corner; Space swirls it
- [ ] Leave the mouse still for 20 seconds -> the globe stops moving; move the mouse -> it starts again
- [ ] GM: click the globe -> a dark cradle slides out under it (over it in a bottom corner) with −1d, −1h, +1h, +1d and the time. +1d -> the stone number crumbles and rebuilds as the next day, and Chronicle's calendar page shows the new date after a refresh. +1h -> the sky glides to the new hour; click +1h several times quickly -> the sun or moon moves steadily to the last hour and never jumps. Click outside or Esc closes the cradle
- [ ] GM: on a real-time calendar the cradle's four buttons are greyed out; the time still shows
- [ ] Player: clicking the globe only swirls it; no cradle
- [ ] Configure Settings -> Motion -> Calm or Off -> the globe is a still picture (weather included) and the day changes without crumbling
- [ ] Move the date in Chronicle -> the globe updates for the GM and every player who picked it
- [ ] Open a shop room after the globe has shown -> the shop still works (both use the same Chronicle scripts)

### Built-in calendar (Hourglass)
- [ ] Calendar's shapes button -> **Hourglass** -> a small hourglass replaces the strip, with no card behind it: a painted frame of old walnut caps and two worn brass posts, the clear glass sitting inside it (its top end tucked under the top cap, its bottom end in the lower cap's bowl). Chronicle's sky for the hour shows in the top bulb above the sand; the sand below is how much of the day has gone (about half at midday). Pale hour marks are etched on the front of the top bulb, and the sand's flat surface passes one every three hours
- [ ] Add two events with a start time to today in Chronicle -> each shows as a glowing stone in the lower sand once its time has passed, buried deeper by later sand; hover a stone -> a label gives its time and name. All-day events and other days' events make no stone
- [ ] At rest nothing shows but the hourglass. Hover the glass -> the time and date appear beside it, with a short line pointing at the sand's surface, on the side away from the lock, shrink, look and x, which fan out close round the hourglass (not far out round a square). Hovering never shows the browser's own grey date box. Drag the hourglass to the other half of the screen -> the fan and the reading swap sides, and the hour marks move to the reading's side. Drag the glass itself -> it moves and stays there after a reload; a click that doesn't move still opens the day panel. Move onto the glass and grab it at once, before the fan has opened -> it still drags and is never put away. Drag the Sky Clock freely, then drop its tile from the Widgets drawer on the other side -> it goes to the drawer's spot. With the day panel open, switch looks from the fan -> the panel closes. Lock -> dragging the glass no longer moves it. Shrink -> the small globe; click that -> the hourglass comes back
- [ ] Click the glass -> Chronicle's calendar window opens (the month view when not connected)
- [ ] The x puts it away and says the Widgets drawer brings it back
- [ ] GM: the reading says "Scroll to move an hour". Scroll down over the glass once -> one hour on: the sand pours for a moment and the sky moves on, in step, and the map does not zoom; scroll up -> one hour back. A fast spin moves a few hours, not dozens. From 23:00, scroll down -> the last sand runs out, the glass and its painted frame turn over together once, and the new day starts nearly full on top. On a real-time calendar there is no hint and scrolling over the glass does nothing. Players: no hint, and scrolling over the glass does nothing. Hover just after midnight, when the top bulb is nearly empty -> the reading never shows in a wrong spot
- [ ] Configure Settings -> Motion -> Calm or Off -> the glass jumps to the new hour with no pour and no turn, and the sky holds still
- [ ] A browser with WebGL turned off (or hardware acceleration off) -> the Sky Clock shows instead, with a note in the console; nothing is left empty
- [ ] Watch the browser's task manager with the glass idle for a minute -> it uses little GPU; with the tab hidden it draws nothing
- [ ] Click the hourglass -> a panel opens beside it: the date, the time with weather, season and temperature, the moons, today's moments with their colours, what's coming up, and Month and Open in Chronicle at the foot. GM: −1 h, +1 h and +1 day change Chronicle's time and the panel follows. Escape, the panel's x or a click elsewhere closes it
- [ ] Hover any form of the calendar (strip, Sky Clock, hourglass, small globe) -> the fan has a shapes button; click it -> a menu lists Strip, Sky Clock and Hourglass with the current one marked; pick one -> the calendar changes to it. Arrow keys move through the menu, Escape closes it
- [ ] A fresh client that never picked a look gets the hourglass

### Edge weather
Needs a Chronicle with weather by place, a place page with its own climate, and that page synced as a journal.
- [ ] GM, with nothing set on any scene: on a rainy day for the party in Chronicle's calendar, any scene you view has rain slanting round the edges of the screen and the middle stays clear; scroll and zoom -> the middle stays clear wherever you look. A player sees the same. Change the party's weather in Chronicle -> every scene follows. Broken: rain over the middle, or over the left sidebar or chat
- [ ] GM: Scenes sidebar -> right-click a scene -> **Chronicle weather** is on the menu (and Open shop and Give a map still are on a shop's and a map's journal row). Pick a place -> Save -> a toast says the scene now shows the weather at that place. Pick **No weather on this scene** -> the edges clear for everyone on that scene only. Pick **Where the party is** -> back to the calendar's weather. Broken: no entry on the menu
- [ ] Click, drag a token and measure through the rain at the edge -> everything works as without it; vision and lighting look the same
- [ ] In Chronicle, move the calendar to a snowy day -> within a couple of seconds the rain stops falling (the last drops land, no new ones start), then snow begins at the top edge. Set a clear day -> the snow thins and the edges clear completely. Broken: the whole frame fading or blinking out at once
- [ ] Player: with the party marked at that place in Chronicle's calendar, the player sees the same weather. Mark the party somewhere else -> the player's edges clear while the GM still sees the place's weather
- [ ] Player: Configure Settings -> **Weather quality** -> High, Medium, Low -> each is visibly thinner than the one before. Auto with Foundry's Performance Mode on Low looks like Low. **Weather at the edges** unticked -> the weather ends its own way and nothing shows
- [ ] A sandstorm day (wind from the west) -> warm haze round the frame, ragged dust clouds rolling across, short wavy streams of grit running left to right; nothing on a slant. Turn it off -> the dust blows on to the right and clears, no sudden cut
- [ ] A hard-frost or blizzard day on Medium or High -> pale frost grows in from the frame's edges over about twenty seconds and then holds still; a foggy day -> grey banks with ragged, wispy edges drift round the frame, not smooth round blobs. Set a warm day -> the frost thaws away. On Low there is no frost and no fog banks
- [ ] Weather window: top right, just left of the sidebar, a small round window with the day's weather moving in it. Click it -> the edges' weather ends and the window gets a coloured ring; click again -> it comes back. The small arrow beside it -> the settings drawer (on/off, quality, reach Thin/Medium/Wide, flash); click outside or Escape closes it. Collapse the sidebar -> the window moves to stay beside it. A scene with no Chronicle weather -> no window
- [ ] Change the weather in Chronicle -> the window rings once in the weather's colour, a pill names it (and its wind) for a few seconds, and the new weather sweeps through the window. Settings -> Motion -> Calm -> a change leaves a still dot on the window instead; hover it -> the dot goes. Flash unticked -> nothing on a change
- [ ] Configure Controls -> Chronicle Sync -> **Turn the weather at the edges on or off** -> give it a key -> pressing it on the map flips the weather; typing that key in chat does nothing
- [ ] Configure Settings -> Motion -> Calm -> the weather looks like Low; Off -> only the tinted edge shows, nothing moves
- [ ] A thunderstorm on High -> now and then a forked bolt strikes down one side of the view with a double flash, at most every few seconds, never behind the sidebar or the scene controls; on Low or Calm there is no flash or bolt
- [ ] In Chronicle: Calendar settings -> Your own weather -> a weather -> More -> On Foundry maps -> tick **Lightning** and **Darker light** -> save. On a day of that weather the Foundry edges get bolts and a darker frame; untick them -> neither
- [ ] A Dungeon Alchemist building: view a covered floor (one with a floor above) -> no weather; view the top floor -> weather. Control a token standing inside a GM-drawn Suppress Weather region -> the weather fades out, and back when it walks out
- [ ] Cost: in Chrome press F12 -> the three dots -> More tools -> Rendering -> tick Frame Rendering Stats (Foundry's own frame counter does as well). Compare the scene with Foundry's own rain (Scene config -> Weather: Rain, edge weather Off) against edge weather on Low with Foundry's weather off. Low must not cost more frames than Foundry's rain; report both numbers on the edge weather issue
- [ ] Hide the browser tab for a minute -> the weather uses no GPU while hidden

### Dashboard
- [ ] Calendar tab shows Chronicle's calendar name, date (day, month, year) and time
- [ ] Advance the date in Chronicle -> the tab shows the new date after the next refresh
- [ ] Change weather, season, era or a moon phase in Chronicle -> the world-state panel updates
- [ ] With the announce settings on, a GM-only whisper appears for each change; players never see it
- [ ] Calendar off in Chronicle Sync → Settings → What syncs -> the tab says it is off
- [ ] A campaign with no calendar -> the tab says none is configured

## Shop Widget

- [ ] Right-click JournalEntry linked to Shop page -> "Open Chronicle Shop" option appears
- [ ] Dashboard Linked → Shops -> each shop row has an **Open** button that opens the same shop room
- [ ] Shop room opens with the shop's name; the room matches the Chronicle shop page (same furniture, keeper picture, wares)
- [ ] Hovering an item in the room shows its name and price; clicking the keeper shows their lines
- [ ] Wares list shows price and stock; sold-out goods are faded; hidden or GM-only goods are missing
- [ ] Drag a row from the wares list -> Drop on character sheet -> Foundry Item created
- [ ] Real-time refresh: change price or stock in Chronicle -> the open room updates
- [ ] "Show to players" -> the room opens on each player's screen; players see no "Arrange" or "Show" buttons
- [ ] "Stop showing" -> the room closes on players' screens
- [ ] Multiple shop rooms can be open simultaneously; closing one cleans up its tooltip
- [ ] GM: open the wares, Add an item, pick who pays, Buy -> "Bought … left." in the room; the coins drop on that character's sheet and the item appears in its inventory; a whispered chat line names the character, goods and cost
- [ ] Player (matched to a Chronicle member, downtime open, shop shown): the basket lists only their own characters; Buy works the same; the GM gets the chat line naming the player
- [ ] Player while downtime is closed: the button reads "Ask to buy"; pressing it says "Asked the GM for …", nothing is charged and no chat line appears; the request waits on Chronicle's Stashes page
- [ ] Player whose Foundry user is not matched: no basket appears; GM stops showing the shop mid-basket -> Buy says the GM isn't showing it any more
- [ ] Open a shop's journal entry -> the title bar has an **Open shop** button; the GM's opens the GM room
- [ ] Player with Observer or more on the shop journal: **Open shop** opens the room on that player's screen only, and their basket works as above
- [ ] Player with no access to the shop journal: the entry and its button are not visible; a player given Owner on it gets no button
- [ ] Player presses **Open shop** with no GM logged in -> the window says "The shop is closed"
- [ ] GM shows then stops showing a shop a player opened from its journal -> the player's room stays open

## Direction and Sync now

In **Chronicle Sync → Settings → What syncs**.

- [ ] Set Journals to **From Chronicle only** and save. Edit a synced journal in Foundry, rename it and make a new journal: none of it reaches Chronicle. Edit the page in Chronicle: the journal updates.
- [ ] Set Journals to **From Foundry only** and save. Edit the page in Chronicle: the journal in Foundry does not change, also not after a reload. Edit the journal in Foundry: the page updates.
- [ ] Repeat both with Characters, using a sheet field and an inventory item.
- [ ] Set Maps to **From Chronicle only**. Open a map and try to add, move and delete a marker: each is refused with a notice and Chronicle keeps its markers.
- [ ] With Journals From Foundry only, the dashboard's **Pull All**, **Resync All Journals** and a single page's pull are refused with a notice; with Journals From Chronicle only, **Push All** and a single journal's push are refused.
- [ ] Calendar offers only **Both ways** and **From Chronicle only**; Shops offers no direction. With Calendar From Chronicle only, setting the date and adding an event in Foundry are refused with a notice.
- [ ] Switch **Sync changes as they happen** off and save. Edit a journal and a character in Foundry and a different page in Chronicle. Nothing moves; Settings shows how many changes are waiting and a **Sync now** button. The calendar and shops still update as before.
- [ ] Reload Foundry: the waiting count is still there.
- [ ] Click **Sync now**: the Foundry edits reach Chronicle, the Chronicle edit reaches Foundry, and the count returns to nothing waiting.
- [ ] Make another edit, then switch **Sync changes as they happen** back on and save: the waiting edit is sent without pressing Sync now.
- [ ] With live sync off, delete a synced journal in Foundry and answer the question to remove the page too: the page is removed only when you press Sync now.

## Initial Sync

- [ ] Fresh connection triggers initial sync (GET /sync/pull)
- [ ] Existing pages create proper sync mappings
- [ ] Existing Chronicle maps are materialized as journals in the "Chronicle Maps" folder
- [ ] lastSyncTime updates after successful initial sync

## Permission & Security

- [ ] API key with read-only permission can't write via sync
- [ ] API key scoped to campaign A can't access campaign B data
- [ ] Against a Chronicle that answers calendar routes with `503 calendar_rebuilding`: the dashboard Calendar tab says the calendar is being rebuilt and does NOT claim "No calendar configured"
- [ ] Maps / actors / items / notes still sync while the calendar is down
- [ ] Disabled maps addon -> Maps API returns 404
- [ ] Private pages hidden from non-owner API keys
- [ ] Rate limiting enforced (300 req/min default); a 429 pauses the module's REST calls until `Retry-After`

## Character Sync (Actor ↔ Page)

### Prerequisites
- [ ] Game system matches a Chronicle system (built-in or custom with foundry_path annotations)
- [ ] Characters switched on in Chronicle Sync → Settings → What syncs
- [ ] Character page type exists in Chronicle campaign

### Chronicle -> Foundry
- [ ] Create character page in Chronicle -> Actor (type: character) created in Foundry
- [ ] Update character page fields -> Actor system data updates (ability scores, HP)
- [ ] Update character page name -> Actor name updates
- [ ] Delete character page -> Actor unlinked (flags removed) but NOT deleted

### NPCs on character pages (Draw Steel)
A character page is a hero when a player has it, Chronicle marks it playable, or it names a class, ancestry, culture, career or kit. Every other character page is an NPC.
- [ ] Make a character page in Chronicle with only a title and a faction -> the Foundry actor is a Draw Steel NPC in "Chronicle: NPCs" and opens on Draw Steel's NPC sheet, never a hero sheet; a GM-only page's token starts hidden
- [ ] Rename it in Chronicle -> the actor's name follows; change its Stamina in Foundry -> nothing changes in Chronicle; rename it in Foundry -> the page's name follows
- [ ] Make a hero page (a class or ancestry picked, or claimed by a player) -> it still arrives as a hero actor
- [ ] Make a monster (NPC actor) yourself in Foundry -> no page appears in Chronicle
- [ ] In a world where NPC pages came in as heroes before this change (Orsen Vey), reload -> one question "Make these Draw Steel NPCs?" lists them, and no real hero is on the list. Yes -> each opens on the NPC sheet, keeps its name, picture, token, notes, folder and gear, drops its ancestry, career and kit and the hero basic actions, and stays linked to its page
- [ ] Answer No instead -> they stay heroes, and reloading or editing their pages does not ask again
- [ ] Give an NPC page a kit in Chronicle, or have a player claim it -> one question "Make these Draw Steel heroes?"; Yes -> it opens as a hero with the basic actions and the page's hero details
- [ ] Open an NPC from a character page ("No stat block yet"), open the Monsters compendium beside it and drag Human Brawler onto the sheet -> a notice says the NPC now fights as Human Brawler, saved on the Chronicle page too; the sheet shows "Fights as Human Brawler", Stamina, characteristics and the Brawler's abilities; the name, portrait, token picture, notes and Talk tab are unchanged; no new actor appears in the Actors list. The NPC's page in Chronicle now reads "Fights as Human Brawler · a monster in Foundry". Broken: nothing happens, a second actor is made, or the page doesn't know
- [ ] Edit that NPC's page in Chronicle (rename it) -> the name follows and the stat block stays (no second copy of each ability)
- [ ] Add an ability of your own to that NPC, then drop a different monster on it -> one question "Replace the stat block?"; No changes nothing; Yes swaps the numbers, abilities and features for the new monster's, your own ability included (an NPC fights with one stat block)
- [ ] On another NPC's page in Chronicle, choose Fights as… -> The book -> Human Brawler -> within a few seconds that NPC's Foundry sheet shows the Brawler's numbers and abilities and "Fights as Human Brawler"
- [ ] On that page press Stop -> the Foundry sheet goes back to "No stat block yet"; the NPC's own items that are not abilities or features stay, and so does an ability you added in Foundry
- [ ] Log in to Chronicle as a player who can see that NPC's page -> no "Fights as" line and no borrowed stat block (the choice is DM-only)
- [ ] Take an NPC you built a stat block for by hand in Foundry (its page has none), then choose Fights as… on its page -> Foundry asks "Replace the stat block?" once; No leaves the sheet alone and further edits to the page don't ask again; choosing a different monster on the page asks again
- [ ] Give an NPC's page a stat block of its own (Build its stat block, or Copy to edit) -> the Foundry sheet shows those numbers and abilities; drop a monster on that sheet -> a notice says the page has its own stat block, and nothing changes
- [ ] With Sync Creatures on, have an NPC fight as a creature page (Fights as… -> This campaign), then change that creature's Stamina in Chronicle -> the NPC's Stamina in Foundry follows. Damage the creature's own token in a fight -> the NPC's Stamina does not change
- [ ] Have an NPC's page name a Foundry monster that this world doesn't have -> one notice says Foundry has no monster by that name; the sheet is unchanged
- [ ] Drop a hero on the NPC, and drop a monster on a creature page's actor -> each is refused with a notice and nothing changes. As a player who owns an NPC, drop a monster on it -> nothing happens

### Identity items (Draw Steel: ancestry, culture, career, kit)
- [ ] In Chronicle, set an actor's linked character to an ancestry that exists in the system compendium (e.g. Dwarf) -> within a few seconds the Foundry sheet shows the Dwarf ancestry item in place of the old one (data from the compendium); the Chronicle value does not change
- [ ] Same with an ancestry that exists as an Item in the world's Items sidebar -> the world item is used
- [ ] Pick a name that exists nowhere (a campaign's own entry) -> a plain item with that name appears on the sheet
- [ ] Culture, career and kit behave the same way
- [ ] Clear the value in Chronicle -> the Foundry item stays
- [ ] Class, subclass and level changed in Chronicle do not touch the Foundry sheet by themselves (see the next section for what is offered)
- [ ] Nothing in the Dashboard activity log or Chronicle's sync history shows the item swap coming back as a Foundry change
- [ ] As a non-GM player nothing is swapped on their client (only the GM's client applies it)

### Class or level changed in Chronicle on a built hero
Needs a hero that already has its class item on the Foundry sheet, a GM logged in, and the hero's player logged in as a second user.
- [ ] In Chronicle, open the hero's page and raise Level by one -> within a minute the player sees a card "Update <hero>" naming the new class and level and what the sheet has now, with **Update in Foundry** and **Later**
- [ ] Before pressing anything, the class item's level on the sheet is still the old one (sync wrote nothing)
- [ ] D&D 5e: **Update in Foundry** opens the level-up window; finish it -> the sheet shows the new level and the sheet line is gone
- [ ] Draw Steel: **Update in Foundry** opens the sheet with a notice to use the system's level-up. Do that -> the line goes. Broken: no card ever appears, or the card appears after the player already levelled up in Foundry
- [ ] Press **Later**, reload -> the card is offered once more, and the sheet shows a line "Chronicle now has this hero as ..." with the button; as the GM the line and button show too, and the GM's button opens the same level-up, no card pops up for the GM
- [ ] Change the class name in Chronicle instead -> the card says the class differs, and **Update in Foundry** only opens the sheet with a notice; no class item is removed by the module
- [ ] Level the hero up in Foundry first -> Chronicle's level follows and no card appears

### Level-up hold (needs Chronicle with the hold, D&D 5e world)
- [ ] As the player, press **Update in Foundry** on a hero with a pending level change -> the level-up window opens; in Chronicle, Manage -> Sync history shows "level-up hold taken" for that hero
- [ ] While it is open, as the GM press **Update in Foundry** on the same hero -> a dialog "Take over ...'s level-up?" with **Take over** and **Wait**; Wait changes nothing
- [ ] Press **Take over** -> the GM's window opens; within about 30 seconds the player's window closes with "The level-up on ... was stopped". Broken: both stay open
- [ ] Close the window without finishing -> within a moment the history shows "level-up hold released", and the other side can press Update
- [ ] Open the window, then close the browser tab -> after about 2 minutes the other side can take the hold
- [ ] Stop Chronicle, then press Update -> "Chronicle did not answer", no window opens
- [ ] Older Chronicle without the hold (404): Update still opens the window
- [ ] With a level-up open in Chronicle on a hero, open that hero's sheet in Foundry -> a bar says it is being levelled up in Chronicle; try to change the class item's level -> refused with a notice. Broken: the change goes through, or the bar never shows
- [ ] As the GM, press **Take over** in that bar -> the bar goes and the class level can change; Chronicle's level-up no longer holds

### Skills, languages, perks and bought traits (Draw Steel)
Update Chronicle Sync in every world before installing the Draw Steel package that maps these fields: an older module writes them wrongly.
- [ ] On a linked hero's Chronicle sheet, tick two skills and type two languages (one from the book, e.g. Caelian, and a homemade one) -> within a few seconds the Foundry sheet lists both skills and both languages; the homemade language shows as typed
- [ ] On a hero whose career grants a skill through its advancement, untick that skill in Chronicle -> the skill stays on the Foundry sheet (the career gives it); remove the career in Foundry -> the skill goes with it and leaves Chronicle's list; edit any other field in Chronicle -> the skill does not come back
- [ ] Pick two perks in Chronicle, one from the book and one the compendium lacks -> the book's perk arrives with its compendium text; the other arrives as a plain perk with its name
- [ ] Buy a trait with the ancestry's points in Chronicle (e.g. Wings for a devil) -> the trait item arrives on the Foundry sheet with its points; its signature trait is not touched
- [ ] Untick a perk sync added in Chronicle -> it leaves the Foundry sheet. Add a perk by hand in Foundry, then untick it in Chronicle -> it stays in Foundry (and comes back in Chronicle on the next Foundry edit)
- [ ] Add or remove a perk or bought trait in Foundry -> Chronicle's sheet shows the change within a few seconds, with no other edit; a removed one is not added back
- [ ] On a hero linked before this version, remove a perk in Foundry, then change anything on its Chronicle page -> the perk does not come back to the Foundry sheet

### Carried treasures (Draw Steel, after Items switch to the treasure fields)
- [ ] Before the switch: give a hero an item in Chronicle -> Foundry behaves as before (no treasure data)
- [ ] In Chronicle, Items list -> **Switch to Draw Steel fields**; fill an item's Type (Leveled), Kind (Weapon), Echelon (2nd), Keywords (Magic, Medium Weapon) and Effect; reconnect the module (or reload the world)
- [ ] Give a hero that item in Chronicle -> a **treasure** appears on the sheet: category Leveled, kind Weapon, echelon 2, keywords Magic and Medium, and the Effect under a heading in its description
- [ ] Edit the Effect in Chronicle -> within a few seconds the treasure's description changes; editing the treasure's words in Foundry changes nothing in Chronicle
- [ ] Change the treasure's quantity in Foundry -> Chronicle's inventory shows the new quantity, and an item marked equipped in Chronicle stays equipped
- [ ] An item page only the Director team can see arrives as a treasure with its name only
- [ ] "Copied from" (the Director's note) never appears on the treasure

### Chronicle hero sheet (Draw Steel)
Needs Draw Steel 1.1.0 or later; on an older Draw Steel the sheet is not offered. Pick it on a hero: open the hero, title bar menu (three dots) -> Sheet -> Sheet: "Chronicle hero sheet" -> Save. Draw Steel's sheet stays the world's default.
- [ ] The hero opens with the portrait, name, "Level N · class · subclass", origin chips (a missing one dashed, "Still to choose"), Level, XP and Victories; below, the characteristic and combat boxes, Stamina with its bar, recoveries, the heroic resource and surges, then potency, damage, conditions and skills; then the tabs, Abilities open
- [ ] Light and dark interface themes both read cleanly
- [ ] Insight, Surges and the epic resource each show their number in their box, and no stray line runs over the Stamina, Temporary or Recoveries numbers
- [ ] Click a characteristic box -> Draw Steel's roll dialog for it
- [ ] Type a new Stamina, temporary Stamina, recoveries, heroic resource or surges value -> it saves; the bar turns amber at or under the winded figure and red at 0 or less
- [ ] Hero token, recovery heart and surge bolt buttons do what they do on Draw Steel's sheet
- [ ] Rest the pointer on Stamina, Recoveries, the heroic resource or Surges -> a − and a + appear either side of the number (after the "/ 8" where the look prints one), with no box until the pointer is on one; press + three times quickly -> the number moves at once, and about half a second after the last press one line shows at the foot of the window, e.g. "Piety 0 → 3" with Undo. Undo -> the number goes back and the line says "Piety put back to 0." Check it in each look: each sign and line wears that look's style (gold square in the hall, slanted plates on steel, frosted lenses on glass, gold coins on the gilded card, thin signs in a faint orbit on the night sky)
- [ ] After a run of presses, open the hero's page in Chronicle -> the number matches, and the page's History lists one change for the run (not one per press), as a change from Foundry
- [ ] Recoveries stop at 0 and their maximum, Stamina at its maximum and at minus half of it (dead), Surges at 0; the heroic resource can go below 0
- [ ] Clicking a number's own label words (e.g. the heroic resource's name) changes nothing. An Observer, a Limited viewer, Edit mode, the folded card and a field an active effect locks get no − and +. NPC and monster sheets get none
- [ ] An active effect that sets one of those values greys its field out, as on Draw Steel's sheet
- [ ] Take Respite, and Level up when it shows, work
- [ ] Abilities: use one, its three-dot menu, right click, unfold its description, drag to reorder; Features, Equipment, Projects, Effects and Biography tabs work as on Draw Steel's sheet; drop a treasure on Projects -> it becomes a project
- [ ] Scroll down -> the tab row stays pinned at the top; change Stamina while scrolled -> the page stays where it was
- [ ] Press Tab until Stamina's number is reached -> a clear accent ring shows around it
- [ ] Edit mode (padlock in the title bar): the name field, origin chips with remove and add, XP and Victories fields, and Draw Steel's characteristic, combat, movement, damage and skill editors
- [ ] A player who owns the hero sees the same; an Observer cannot roll or change values; a Limited viewer sees only the header (picture, name, class, origins, level, XP and victories), the tab row and the Biography tab, as on Draw Steel's sheet
- [ ] Title bar: beside the padlock, a Fold button (two arrows) and a Sheet look button (palette)
- [ ] Fold -> the window shrinks to a small card: picture, name, "Level N · class", the Stamina bar and number, recovery marks, the five characteristics, then Abilities, Respite and Open. Drag it beside the map
- [ ] With the card out, damage the hero's token on the map -> the card's Stamina changes within a moment, without the card moving; the bar turns amber at the winded figure
- [ ] Click a characteristic on the card -> Draw Steel's roll dialog for it; Respite -> Draw Steel's respite
- [ ] Abilities on the card -> the full sheet, on the Abilities tab; Open -> the full sheet at the size and place it had before folding
- [ ] Close the card and open the hero again -> it opens as the card, where it was left. A second player on another computer still gets the full sheet until they fold it themselves
- [ ] Sheet look -> a menu headed "Sheet look for <hero>": "Chronicle", ticked and marked "now", "The portrait hall", "Steel and banner", "Arcane glass", "The gilded card", "Night sky", "The instrument", "The reliquary", "The war table", a line, then "Draw Steel's own sheet". With Draw Steel Plus switched on, "Draw Steel Plus", marked "found installed", sits above it. Arrow keys move, Escape closes it and puts focus back on the palette button, a click elsewhere closes it. In every look the menu is solid: nothing of the sheet shows through it
- [ ] Pick "Draw Steel's own sheet" -> the window closes and the hero opens in Draw Steel's sheet (come back through Sheet configuration). With Draw Steel Plus on, pick it -> the hero opens in Draw Steel Plus's sheet
- [ ] Click the portrait -> a menu: "See the full picture" (the GM can show it to everyone from there), "See the token" (for owners, when the hero has its own token picture), and "Change picture or token", which opens the hero's Chronicle page in a pop-up window. That last row shows only on a hero linked to Chronicle, for the GM or a player whose Foundry user is linked to a Chronicle account
- [ ] In Edit mode, the portrait menu starts with "Choose a picture file" -> Foundry's file picker; the picked picture becomes the portrait
- [ ] An Observer has Fold but no Sheet look button, and the portrait menu shows only "See the full picture"; a Limited viewer has neither button, never gets the card, and gets the same one-row portrait menu
- [ ] With the sheet open on a player's screen, the GM changes that player's permission on the hero (Limited, Observer, Owner) -> Fold and Sheet look appear and disappear to match; a player lowered to Limited while the card is out gets the Limited view, with no card left behind
- [ ] Fold, open, the two menus and picking a look change nothing in Chronicle: the hero's history in Chronicle shows no new entry
- [ ] Switch the hero back to Draw Steel's sheet -> Draw Steel's sheet, nothing lost
- [ ] On a world with Draw Steel older than 1.1 (if one is to hand): the Sheet list has no "Chronicle hero sheet"

#### The portrait hall look
Open a hero in the Chronicle hero sheet, then palette button in the title bar -> "The portrait hall".
- [ ] The window grows to about 1100 by 760 and turns black and gold: the hero's picture fills the left, with "Level N · class · subclass", the name, the origins, XP, Victories and Take Respite over its foot, a thin gold frame round the window; on the right the Stamina ring, recoveries, heroic resource and surges as rows of diamonds, the combat line, five six-sided plaques and the skills; the tabs run down a gold rail on the far right, Abilities open
- [ ] On first opening, the picture fades up and the name and boxes rise in turn, all within about a second and a half; set Motion (module settings) to Calm -> only fades; Off -> no movement at all. The same with the computer's "reduce motion" setting on
- [ ] Pictures: try a bright picture, a wide landscape picture and a hero with no picture of its own. The name stays readable over the bright one, the wide one fills the left without stretching, and with no picture a gold shield outline stands in
- [ ] A long name (about 20 letters) wraps between words, never mid-word, and stays readable over the picture
- [ ] Foundry's light theme: the hall stays dark and readable; switch the hero back to "Chronicle" -> the light look returns
- [ ] Plaques: a characteristic of 2 or more is gold, 1 bronze, 0 or less iron; hover lifts a plaque; click it -> Draw Steel's roll dialog
- [ ] With no temporary Stamina, damage the hero (its token on the map, or type a lower Stamina) -> the picture jolts, its edges flash red and the Stamina number thumps; at or under the winded figure the ring turns amber and says "Winded", at 0 or less red and "Dying". Heal it -> the ring glows for a moment and turns back to green
- [ ] With Level up showing, the level glints; level the hero up -> a gold light sweeps across the window
- [ ] Type in Stamina, temporary Stamina, recoveries, heroic resource and surges -> each saves; the hero token, recovery heart and surge bolt buttons work as on Draw Steel's sheet
- [ ] Drag the window narrower: about 820 wide everything still fits beside the picture; under about 760 the picture becomes a banner across the top, the boxes go under it and the tabs become a row
- [ ] Every tab (Abilities, Features, Equipment, Projects, Effects, Biography) works as on Draw Steel's sheet, in black and gold; ability names have room beside Cost, Distance and Target
- [ ] Edit mode (padlock): the name field, origins with remove and add, XP and Victories fields, and Draw Steel's editors on the right, rising in one after another
- [ ] Fold -> the card in black and gold, with all five characteristic names readable; Open -> the hall again, at its size
- [ ] Press Tab through the sheet -> a clear gold ring shows on each plaque, button and field
- [ ] A Limited viewer sees the hall's picture, name, class, origins, level, XP and victories, the tab rail and Biography, and nothing else; when the GM damages or heals the hero, the picture doesn't jolt or flash for them
- [ ] Module settings now show "Default hero sheet look" and "Lock hero sheet looks" (GM only). Set the default to "The portrait hall" -> a hero that never picked a look opens in the hall. Turn the lock on -> every hero shows the default look; the Sheet look menu greys out the other looks with a note ("Your GM has set the look for every hero" for a player, "Locked to the world's default look in the module settings" for the GM), and "Draw Steel's own sheet" still works for both
- [ ] Picking the hall changes nothing in Chronicle: the hero's history in Chronicle shows no new entry

#### The steel and banner look
Open a hero in the Chronicle hero sheet, then palette button in the title bar -> "Steel and banner".
- [ ] The window grows to about 1100 by 760 and turns to dark steel with a thin frame and rivets: a red banner down the left with the hero's picture in a gold shield, the level medal, the class and subclass; the name in capitals with the origins, XP, Victories and Take Respite; a red Stamina blade, pips for recoveries, the heroic resource and surges, five shields, Movement and Combat plates and the skills; the tabs as slanted plates, Abilities open and amber
- [ ] The banner sways slightly and holds still with Motion on Calm; on first opening it unfurls, the name and blade slide in and the shields drop in turn, within about a second and a half; Calm -> only fades; Off -> no movement at all. The same with the computer's "reduce motion" setting on
- [ ] Pictures: try a bright picture, a wide landscape picture and a hero with no picture of its own. Each stays inside the shield, and with no picture a gold emblem stands in
- [ ] A long name (about 20 letters) wraps between words, never mid-word
- [ ] Foundry's light theme: the sheet stays dark and readable; switch the hero back to "Chronicle" -> the light look returns
- [ ] Shields: hover turns the rim amber, a press sinks it, click -> Draw Steel's roll dialog
- [ ] Damage the hero -> the plate jolts, the blade flashes white and drops in notches with sparks off its tip; at or under the winded figure the blade turns amber with a "Winded" tag, at 0 or less a "Dying" tag and a grey banner. Heal it -> a shine runs along the blade
- [ ] With Level up showing, an amber arrow, a glow and a gentle rock show on the medal; level the hero up -> the medal spins, the banner is hoisted, the tabs clack down and the shields drop in again
- [ ] Type in Stamina, temporary Stamina, recoveries, heroic resource and surges -> each saves; the Stamina (hero token), Recoveries and Surges labels work as on Draw Steel's sheet; Take Respite works
- [ ] Drag the window narrower: about 820 wide everything still fits; under about 760 the banner becomes a pennant across the top and the boxes and tabs go under it; no sideways scroll down to about 640
- [ ] Every tab works as on Draw Steel's sheet, in steel and amber
- [ ] Edit mode (padlock): the name field, origins with remove and add, XP and Victories fields and Draw Steel's editors, sliding in one after another
- [ ] Fold -> the card on steel with a short banner picture and all five characteristic names readable; Open -> the full sheet again
- [ ] Press Tab through the sheet -> a clear ring or bar shows on each shield, label, tab, button and field
- [ ] A Limited viewer sees the banner, name, class, origins, level, XP and victories, the tab row and Biography, and nothing else; no jolt or shine when the GM damages or heals the hero

#### The arcane glass look
Open a hero in the Chronicle hero sheet, then palette button in the title bar -> "Arcane glass".
- [ ] The window grows to about 1100 by 760 on a dark violet field with a wine-red glow top left and a plum glow bottom right: one frosted glass panel with the hero's picture in a teal ring that is also the Stamina gauge, "Level N · class · subclass", the name, the origins, XP and Victories, Take Respite as a pill top right, a row of tracker boxes, five hexagons and Skills and Combat cells; a floating pill of tabs under it, Abilities open
- [ ] The glass blurs the field: the faint grid is crisp beside the panel and soft inside it
- [ ] On first opening, the panel settles into focus out of a blur and the hexagons pop in one by one, within about a second and a half; set Motion (module settings) to Calm -> only fades, the lights and ring do not move, a hit only tints the panel rose and nothing scales; Off -> no movement at all. The same with the computer's "reduce motion" setting on
- [ ] Pictures: try a bright picture, a wide landscape picture and a hero with no picture of its own. The bright one stays inside the ring, the wide one fills the circle without stretching, and with no picture a teal hexagon rune stands in
- [ ] A long name (about 20 letters) wraps between words, never mid-word
- [ ] Foundry's light theme: the look stays dark and readable; switch the hero back to "Chronicle" -> the light look returns
- [ ] Hexagons: hover lifts and lights one; click -> Draw Steel's roll dialog for that characteristic
- [ ] With no temporary Stamina, damage the hero (its token on the map, or type a lower Stamina) -> a rose ripple spreads from the picture and the glass shivers; at or under the winded figure the ring turns rose and the pill says "Winded", at 0 or less "Dying" and the picture greys. Heal it -> the ring blooms with light and turns teal again
- [ ] With Level up showing, level the hero up -> the hexagons light one after another, a line draws between them and the name glows
- [ ] Type in Stamina, temporary Stamina, recoveries, heroic resource and surges -> each saves; the Stamina, Recoveries and Surges buttons work as on Draw Steel's sheet; Take Respite works
- [ ] Drag the window narrower: about 820 wide everything fits; under about 780 the tracker boxes go three across; under about 700 the picture centres over the name and everything stacks; no sideways scroll
- [ ] Every tab (Abilities, Features, Equipment, Projects, Effects, Biography) works as on Draw Steel's sheet, on glass; scrolling a long tab keeps the tab pill pinned
- [ ] Edit mode (padlock): the name field, origins with remove and add, XP and Victories fields, and Draw Steel's editors in glass cells, arriving one after another
- [ ] Fold -> the card in glass with a round teal-ringed picture and all five characteristic names readable; over a busy map it shows the map blurred through; Open -> the full sheet again, at its size
- [ ] Press Tab through the sheet -> a clear teal ring shows on each hexagon, button and field
- [ ] A Limited viewer sees the picture ring (no Stamina), name, class, origins, level, XP and victories, the tab pill and Biography, and nothing else; when the GM damages or heals the hero, the picture doesn't ripple or shiver for them

#### The gilded card look
Open a hero in the Chronicle hero sheet, then palette button in the title bar -> "The gilded card".
- [ ] The window grows to about 1100 by 760 and turns navy and gold with a double gold border and flourished corners: tabs along the top; the picture under an arch in the middle with a gold Level medal on its foot, the name in gold capitals, origins, subclass, XP and Victories under it; left, the Stamina dial, rows of round pips and Speed, Stability, Size, Disengage; right, five gold-ringed medallions and the skills; Take Respite at the right foot
- [ ] On first opening the card turns in from its edge and the medallions are dealt in one after another, all within about a second and a half; now and then light crosses the gold. Motion Calm (module settings) -> only fades and no light; Off -> no movement at all. The same with the computer's "reduce motion" setting on
- [ ] Pictures: a bright picture, a wide landscape picture and a hero with no picture of its own all sit under the arch without stretching; with no picture a gold crest stands in
- [ ] A long name (about 20 letters, two words) wraps between words, never mid-word, and the card, Take Respite and XP stay inside the gold border, also in a window about 600 high
- [ ] Foundry's light theme: the card stays dark and readable; switch the hero back to "Chronicle" -> the light look returns
- [ ] Medallions: the phrase under a name is "a master's gift" for 2 or more, "a steady hand" for 1, "the weakest suit" for 0 or less; hover nudges a medallion; click -> Draw Steel's roll dialog
- [ ] Damage the hero -> the card tilts and a red crack flashes across the picture; at or under the winded figure the Stamina number turns pink and says "Winded", at 0 or less red, "Dying", and the picture loses its colour. Heal it -> the dial's rays swell
- [ ] With Level up showing (the medal shows an arrow and glows), level the hero up -> the medal spins and light runs across the gold
- [ ] Type in Stamina, temporary Stamina, recoveries, heroic resource and surges -> each saves; the hero token, Recoveries and Surges buttons work as on Draw Steel's sheet; Take Respite works
- [ ] Drag the window narrower: about 820 wide everything fits; under about 760 the picture comes first, the two boxes sit side by side under it; the tab row never touches the corners
- [ ] Every tab works as on Draw Steel's sheet in navy and gold; the tab row stays pinned and the border stays on the window while scrolling
- [ ] Scroll a long tab to its end, at full size, about 640 wide and in Edit mode -> the page fades out just above the gold foot; no words or fields show under the frame's bottom edge, its corner flourishes or outside the border, and the last line can be scrolled clear of the foot
- [ ] Edit mode (padlock): one light sweep; the name field, origins with remove and add, XP and Victories on the card, Draw Steel's editors under it
- [ ] Fold -> the card turns over into a small gold-edged card with five round medallions; Open -> the full card again
- [ ] Press Tab through the sheet -> a clear gold ring shows on each medallion, button, label and field, and round the whole arch for the picture
- [ ] A Limited viewer sees the picture, name, class, origins, level, XP and victories, the tab row and Biography, and nothing else; when the GM damages or heals the hero nothing tilts, flashes or loses colour for them

#### The night sky look
Open a hero in the Chronicle hero sheet, then palette button in the title bar -> "Night sky".
- [ ] The window grows to about 1100 by 760 and turns to a night sky with stars and a mountain line: the hero's picture in a round moon on the left with a gold Stamina ring and a ring of recovery arcs round it; on the right "Level N · class · origins", the name in thin capitals, the subclass, XP and Victories, then big thin numbers for Stamina, Recoveries, the heroic resource, Surges and Speed; the five characteristics below as a constellation of stars joined by lines; the skills under the moon; the tabs as thin capitals across the top right, Abilities open
- [ ] On first opening, the moon rises, the name fades in, the stars come on and the lines draw between them, all within about two and a half seconds; set Motion (module settings) to Calm -> only short fades and no twinkling; Off -> no movement at all, stars included. The same with the computer's "reduce motion" setting on
- [ ] Pictures: try a bright picture, a wide landscape picture and a hero with no picture of its own. Each fills the round moon without stretching, and with no picture a pale moon with a few darker seas stands in
- [ ] A long name (about 20 letters) wraps between words, never mid-word, and nothing overlaps
- [ ] Foundry's light theme: the sky stays dark and readable; switch the hero back to "Chronicle" -> the light look returns
- [ ] Stars: a characteristic of 3 or more is the biggest star, 0 or less the smallest; the five stars never change place; hover glows a star and brightens its number; click it -> Draw Steel's roll dialog
- [ ] Damage the hero (its token on the map, or type a lower Stamina) -> the horizon flushes red, the moon is eclipsed and clears, a star falls; at or under the winded figure the ring turns rose and says "Winded", at 0 or less darker and "Dying", the moon dimmed but the face still recognisable. Heal it -> an aurora drifts across and the ring turns gold again
- [ ] With Level up showing, a star pulses beside the level; level the hero up -> a shooting star crosses and the stars flare in turn
- [ ] Type in Stamina, temporary Stamina, recoveries, heroic resource and surges -> each saves; the hero token, spend a recovery and gain surges buttons work as on Draw Steel's sheet
- [ ] The five big numbers (Stamina, Recoveries, the heroic resource, Surges, Speed) and their labels sit on one line. The skills are in alphabetical order with a small dot between names, and no line of skills starts or ends with a dot
- [ ] Drag the window narrower: about 820 wide everything still fits; under about 760 the moon goes to the top, centred, with everything in one column and the tabs a row; no sideways scroll at 640
- [ ] Every tab (Abilities, Features, Equipment, Projects, Effects, Biography) works as on Draw Steel's sheet, in the sky's colours; scrolling keeps the tab row at the top and the sky still
- [ ] Edit mode (padlock): the name field, origins with remove and add, XP and Victories fields, and Draw Steel's editors, fading in one after another
- [ ] Fold -> the card as a small night sky, with all five characteristic names readable; Open -> the sky again, at its size
- [ ] Press Tab through the sheet -> a thin gold ring shows on each star, button, tab and field
- [ ] A Limited viewer sees the moon with the picture (no Stamina ring), name, class, origins, level, XP and victories, the tab row and Biography, and nothing else; when the GM damages or heals the hero, nothing flashes or falls for them
- [ ] Picking the night sky changes nothing in Chronicle: the hero's history in Chronicle shows no new entry

#### The instrument look
Open a hero in the Chronicle hero sheet, then palette button in the title bar -> "The instrument". Use a hero with Stamina 21 of 33, winded at 16, so the numbers below match.
- [ ] The window grows to about 1100 by 760 and turns to blackened iron and brass: an iron rail down the left with the hero's picture in a riveted frame, a brass level dial over its corner, the class on an engraved plate with the subclass under it, the skills as small iron tags and Take Respite at the foot; on the right the name in iron capitals over the origins, XP and Victories, a round pressure gauge, five brass dials for the characteristics, an iron strip for Recoveries, the heroic resource and Surges, then Movement and Combat plates and the tab row
- [ ] The gauge: the needle rests at 21 on a dial printed 0, 8, 16, 24, 33, with a red band from 0 to 16 (the winded figure); the Stamina number sits in a box under the needle with "/33", and "Winded 16" and "Temporary" are under the gauge. The warning lamp above the gauge is dark glass
- [ ] On first opening, the needle sweeps up and settles on its value in about two seconds and then trembles a little; the cogs turn slowly and steam rises off the gauge. Set Motion (module settings) to Calm -> the needle just rests on its value, no cogs or steam, only short fades; Off -> nothing moves. The same with the computer's "reduce motion" setting on
- [ ] Type 16 into Stamina -> the needle drops into the red band, the lamp lights red and "Winded" is printed on the dial. Type 0, then -4 -> the needle rests on 0 and the dial says "Dying", the lamp stays lit; -16 or less says "Dead". Type 60 -> the needle stops at the end of the dial. Type 21 again -> lamp dark, "Winded" gone
- [ ] Damage the hero (its token on the map) -> the needle is knocked past its mark and settles back and the window shudders for a moment; heal it -> the needle climbs and a puff of steam goes up. A hero level 10 or more also shows an Epic group (violet lamps) in the iron strip
- [ ] A hero with a different maximum (say 90 and winded 45) -> the dial is printed 0, 40, 90 with fewer ticks and the red band to 45; the needle matches the number
- [ ] Recoveries are brass rivets, lit while unspent; spend one with its label -> one rivet goes dark. The heroic resource and Surges show one amber lamp each (up to ten) beside their numbers; type in any of them and the number saves
- [ ] Click a brass dial -> Draw Steel's roll dialog for that characteristic. With no permission to roll, the dials are inert
- [ ] Click the portrait -> the portrait menu; click the level dial's arrow button (when Level up shows) -> Draw Steel's level-up
- [ ] Drag the window narrower: about 1000 wide the dials shrink; under about 860 the rail becomes a strip across the top with everything else in one column; no sideways scroll at 600
- [ ] Every tab (Abilities, Features, Equipment, Projects, Effects, Biography) works as on Draw Steel's sheet, as iron strips with a brass edge; scrolling keeps the tab row at the top and the rail still
- [ ] A Summoner's Minions tab: chips, squads with a segmented bar and portfolio cards in iron and amber
- [ ] Edit mode (padlock): the name field, origins with remove and add, XP and Victories fields, and Draw Steel's editors, sliding in one after another
- [ ] Fold -> the card on an iron plate with a brass Stamina bar and rivet dots, all five characteristic names readable; Open -> the instrument again, at its size
- [ ] Press Tab through the sheet -> a thin brass ring shows on each dial, button, tab and field
- [ ] A Limited viewer sees the picture, name, class, origins, level, XP and victories, the tab row and Biography, and nothing else (no gauge, no skills)
- [ ] Picking the instrument changes nothing in Chronicle: the hero's history in Chronicle shows no new entry. An NPC set to this look draws in the Chronicle look (NPC sheets have no instrument version)

#### The reliquary look
Open a hero in the Chronicle hero sheet, then palette button in the title bar -> "The reliquary". Use a hero with Stamina 21 of 33, winded at 16, so the numbers below match.
- [ ] The window grows to about 1100 by 760 and turns to a dark chapel: on the left the hero's picture in a gilded frame with candle clusters at its feet, the class on a stone ledge with a pale level medal, the skills under it and Take Respite at the foot; on the right the name cut into a stone lintel, the origins, XP and Victories, a rack of ten candles, five parchment tags hanging on chains for the characteristics, a strip for Recoveries, the heroic resource and Surges, then Movement and Combat and the tab row
- [ ] The candle rack: 21 of 33 shows 6 candles lit (the others are snuffed stubs), with a red thread over the rack at the winded figure (16, between the 5th and 6th candle) and "Winded 16" and "Temporary" under the number
- [ ] Type 16 -> 5 lit, "Winded" beside the Stamina label; 1 -> one candle still lit; 0 and -4 -> every candle out and the label says "Dying"; -16 or less says "Dead". Type 60 -> all ten lit. Type 21 again -> 6 lit, no state label. A hero with a different maximum (90, winded 45) lights the same ten candles in proportion with the thread halfway
- [ ] On first opening the candles light up and the flames settle in about two seconds, then flicker softly and the room glow breathes. Set Motion (module settings) to Calm -> no flicker or glow, only short fades; Off -> nothing moves. The same with the computer's "reduce motion" setting on
- [ ] Damage the hero (its token on the map) -> the flames gutter and the window shudders for a moment; heal it -> the candles brighten. A hero level 10 or more also shows an Epic group (pearls) beside the resource
- [ ] Recoveries are pearls, one dark for each spent; the heroic resource shows red drops and Surges an amber one. Type in any of them and the number saves
- [ ] Click a parchment tag -> Draw Steel's roll dialog for that characteristic. With no permission to roll, the tags are inert
- [ ] Click the portrait -> the portrait menu; click the level medal's arrow (when Level up shows) -> Draw Steel's level-up
- [ ] Drag the window narrower: about 1040 wide the tags shrink; under about 860 the picture column becomes a strip across the top; no sideways scroll at 600
- [ ] Every tab (Abilities, Features, Equipment, Projects, Effects, Biography) works as on Draw Steel's sheet, as torn parchment strips; scrolling keeps the tab row at the top and the left column still
- [ ] A Summoner's Minions tab: chips, squads with a segmented bar and portfolio cards in parchment and gold
- [ ] Edit mode (padlock): the name field, origins with remove and add, XP and Victories fields, and Draw Steel's editors, sliding in one after another
- [ ] Fold -> the card on dark stone with a candle-gold Stamina bar and pearl dots, all five characteristic names readable; Open -> the reliquary again, at its size
- [ ] Press Tab through the sheet -> a thin gold ring shows on each tag, button, tab and field
- [ ] A Limited viewer sees the picture, name, class, origins, level, XP and victories, the tab row and Biography, and nothing else (no candles, no skills)
- [ ] Picking the reliquary changes nothing in Chronicle: the hero's history in Chronicle shows no new entry. An NPC set to this look draws in the Chronicle look

#### The war table look
Open a hero in the Chronicle hero sheet, then palette button in the title bar -> "The war table". Use a hero with Stamina 21 of 33, winded at 16, so the numbers below match.
- [ ] The window grows to about 1100 by 760 and turns to a general's campaign table: worn leather with a campaign map under the papers; on the left the hero's picture in a pinned wooden frame with the level on a dark wax seal over its corner, the class and subclass on a paper slip, the skills and the speed and size notes on two more slips, and Take Respite at the foot; on the right the name on a pinned label over the origins, XP and Victories, five red wax seals for the characteristics, the Stamina rope, one paper slip for Recoveries, the heroic resource and Surges, then the tab row
- [ ] The Stamina rope: a brass pin on the rope at 21 of the strip printed 0, 8, 24, 33 with a red thread tied at 16 and "16 Winded" under it; the rope past the pin is in shadow; the number sits on a paper tag with "/33" and "Stamina", "Temporary" is to the right of the strip
- [ ] On first opening the papers drop onto the table one after another, the seals are stamped and the pin is pushed in, in about a second and a half; afterwards the lantern light breathes and a few specks of dust drift. Set Motion (module settings) to Calm -> no light or dust, only short fades; Off -> nothing moves. The same with the computer's "reduce motion" setting on
- [ ] Type 16 into Stamina -> the pin moves onto the thread and "Winded" is written on the tag. Type 0, then -4 -> the pin rests at 0 and the tag says "Dying"; -16 or less says "Dead". Type 60 -> the pin stops at the end of the strip. Type 21 again -> the label is gone
- [ ] A hero with a different maximum (say 90 and winded 45) -> the strip is printed 0, 22, 67, 90 with the thread halfway, and the pin matches the number
- [ ] Damage the hero (its token on the map) -> the rope jolts, the pin is knocked and the thread glows; heal it -> the lantern flares and a warm light runs over the rope. A hero level 10 or more also shows an Epic group on the slip
- [ ] Recoveries are map pins, brass while unspent; spend one with its label -> one pin goes to a dark hole. The heroic resource and Surges show one drop of wax each (up to ten) beside their numbers; type in any of them and the number saves
- [ ] Click a wax seal -> Draw Steel's roll dialog for that characteristic. With no permission to roll, the seals are inert
- [ ] Click the portrait -> the portrait menu; click the level seal's arrow button (when Level up shows) -> Draw Steel's level-up
- [ ] Drag the window narrower: about 1000 wide the seals shrink; under about 860 the rail becomes a strip across the top with everything else in one column; no sideways scroll at 600
- [ ] Every tab (Abilities, Features, Equipment, Projects, Effects, Biography) works as on Draw Steel's sheet, as paper orders each held by a brass pin; scrolling keeps the tab row at the top and the left column still
- [ ] A Summoner's Minions tab: chips, squads with a segmented bar and portfolio cards on paper and leather
- [ ] Edit mode (padlock): the name field, origins with remove and add, XP and Victories fields, and Draw Steel's editors, fading in one after another
- [ ] Fold -> the card on worn leather with a brass Stamina bar and pearl dots, all five characteristic names readable; Open -> the war table again, at its size
- [ ] Press Tab through the sheet -> a thin brass ring shows on each seal, button, tab and field
- [ ] A Limited viewer sees the picture, name, class, origins, level, XP and victories, the tab row and Biography, and nothing else (no rope, no skills)
- [ ] Picking the war table changes nothing in Chronicle: the hero's history in Chronicle shows no new entry. An NPC set to this look draws in the Chronicle look

### Chronicle NPC and monster sheet (Draw Steel)
Needs Draw Steel 1.1.0 or later and a Chronicle connection. Pick it on an NPC: open the NPC, title bar menu (three dots) -> Sheet -> Sheet: "Chronicle NPC and monster sheet" -> Save. Draw Steel's sheet stays the world's default. Have one NPC from a Chronicle character page with a negotiation tracker (Orsen Vey), and one creature from a Chronicle creature page with villain actions (a goblin war chief).

#### Monster (a creature page's actor)
- [ ] As the GM, open the creature -> portrait, name, "Level N · organization · role", keyword chips, Level, EV and Malice on the right with an amber edge, the ⊘ mark and "only you" under the number; below, the five characteristics, Speed, Stability, Size and Free strike, then Stamina with its bar, Damage, Conditions and Villain actions; then the tabs, Abilities open
- [ ] Type a new Malice -> every open monster sheet shows it, and Draw Steel's own Malice shows it too
- [ ] Click a characteristic -> Draw Steel's roll dialog; click Free strike -> Draw Steel's free strike
- [ ] Type a new Stamina -> it saves, and the bar turns amber at or under the winded figure
- [ ] Start a fight with the creature in it -> "In this fight" under Malice, and the villain action boxes show 1, 2, 3 with the first ringed as next. Click 1 -> it is crossed through, 2 is ringed, the line reads "2 of 3 left this fight", and in Abilities that villain action is greyed with "Used"
- [ ] Use villain action 2 from the Abilities tab -> once its chat card posts, 2 is crossed through too. Cancel the dialog on 3 instead -> 3 stays unmarked
- [ ] End the fight -> the marks are gone, and the line reads "Marks start when a fight does"
- [ ] A minion in a squad of one -> the Stamina box shows the squad's Stamina, as on Draw Steel's sheet
- [ ] Fold -> a small card: picture, name, level and role, Stamina bar and number, the five characteristics, the villain action marks, Malice with "only you", Abilities and Open. Click a mark on the card -> it marks the same as the sheet
- [ ] As a player with Observer: no Malice anywhere, the villain action marks are plain (not clickable), Free strike is plain text, characteristics can't be rolled
- [ ] As a player with Limited: only the header (picture, name, level, organization, role, keywords, Level and EV), the tab row and Biography; no Malice, no Fold button

#### NPC (a character page's actor)
- [ ] As the GM, open Orsen -> the page's faction and tag chips under his name (a Director-only tag is not among them), Impression on the right with the amber edge, the ⊘ mark and "only you", and a Talking button. The Talk tab is open
- [ ] Below the header: his stat block, or, if he has none, a box saying "No stat block yet" with an Edit mode button. Beside it, Negotiation: Interest and Patience as numbers and five dots, "If they answered now:" and the answer, and a line saying whether players see Interest and Patience
- [ ] Talk tab: each motivation and pitfall as a chip with its state in words ("not found yet", "appealed to"; a found one has no word), a legend line, "Argument log (N)" which opens the log newest first, and "From the page" with the page's open text. Text in the page's GM-only blocks is not there
- [ ] People tab: who the page is linked to in Chronicle, with how; a Director-only link has the amber edge and "⊘ only you"
- [ ] At the end of the tab row, an amber "⊘ Only you" button. Click it -> a drawer over the tab showing: "On the page, for you only" with the page's secret text, "Not found yet" with the motivations and pitfalls the party hasn't found, Impression, and beside it "What the players have" (whether they see the meters, and what they found or appealed to). Escape, the close button or picking a tab closes it, and focus goes back to the button
- [ ] As a player, there is no "Only you" button, and the page's secret text appears nowhere on the sheet
- [ ] Press Talking -> his token on the map glows, and the button stays pressed; press again -> the glow stops
- [ ] In Chronicle, change Interest on his page -> within a few seconds the open sheet shows the new number, with no reload
- [ ] Biography tab in play mode -> Draw Steel's negotiation box is not repeated there; in Edit mode it is, as on Draw Steel's sheet
- [ ] Edit mode (padlock) -> "Sheet shape" with "Talk first (NPC)" and "Stat block first (monster)", Stamina max, Free strike, and Draw Steel's characteristic, combat, movement, damage editors. Pick the monster shape -> the sheet redraws as a monster (no Talk, no People); pick the NPC shape to go back
- [ ] Fold -> a small card: picture, name, level, "Talking" while it's on, Interest and Patience, the answer, the found chips (others marked), Talking, Talk and Open. Talk on the card opens the full sheet on Talk
- [ ] Stop Chronicle (or block the module's address) and open Orsen again as the GM -> the sheet still opens within about 4 seconds, showing what the actor holds, with "Chronicle couldn't be reached, so this shows only what the actor holds." in the Talk tab
- [ ] As a player with Observer, before the GM shows the meters in Chronicle: no Impression, no chips, no Talking button, no People tab; Interest and Patience show dashes and the line reads "The Director hasn't shown these yet"; the Talk tab lists only the motivations and pitfalls the party has found, with no legend
- [ ] The GM shows the meters in Chronicle -> the player's open sheet shows the real Interest and Patience within a few seconds
- [ ] As a player with Limited: only the header (picture, name, level and role), the tab row and Biography; no Impression, chips or Talking
- [ ] Open the browser console on the player's screen (F12) -> no request to the Chronicle server from the sheet
- [ ] Open the NPC's data on the player's screen (Foundry's console: `game.actors.getName("Orsen Vey").toObject()`) -> no page text, no unfound motivation, no Impression in it

#### Recording arguments from Foundry (NPC shape, as the GM)
Set Orsen up on his Chronicle page first: a starting attitude, two motivations (Greed, Legacy), a pitfall (Freedom). Keep his Chronicle page open in a second tab to watch it.
- [ ] Talk tab -> "New argument" at the top, with "Saved to the page in Chronicle". "Appeals to" lists Greed, Legacy, No motivation, Touches Freedom, Caught in a lie. Record is greyed until you pick one
- [ ] Pick Greed, then Tier 2 -> the line beside the tiers reads "Interest 3 → 4 · Patience 2 → 1" (with his numbers). Press Record -> the button reads "Saving…", then the form clears, the Negotiation box shows the new numbers, and Greed is struck through. Reload the Chronicle tab -> the same numbers, Greed found, and "Appealed to Greed (12 to 16)" at the top of the log
- [ ] Pick Legacy, Tier 1, Record -> Patience drops by 1, Interest stays, and Legacy is struck through too (a tier 1 appeal uses it up). "Legacy again" is now at the end of the list
- [ ] Pick No motivation -> two quiet words appear: "Same argument again (automatic tier 1)" and "Natural 19 or 20 (patience stays)". Press the natural one -> it shows a tick and the preview keeps Patience the same. Press "Same argument again" -> the tiers give way to "No roll for this one" and the natural word goes
- [ ] Pick Touches Freedom -> "No roll for this one"; Record -> Interest and Patience each drop by 1, and Freedom is found on the Chronicle page
- [ ] Turn his token's Talking on. As a player, roll a Presence test from their hero sheet -> on the GM's screen, under the roll in chat, "Use as an argument to Orsen Vey" with Greed or Legacy (whichever is still unused), No motivation, Touches Freedom and Caught in a lie. The player's screen shows none of it
- [ ] Press No motivation under that roll -> a notice "Argument recorded: No motivation, tier N. Interest … · Patience …", the words disappear from under the roll, and the Chronicle tab (reloaded) shows the record with the roll's tier. Reload Foundry -> the words stay gone under that roll
- [ ] Roll a Might test with Talking on -> no words under it. Turn Talking off and roll Presence -> no words
- [ ] Bring Interest to 5 or Patience to 0 -> the form is gone from the Talk tab and new rolls get no words
- [ ] On his Chronicle page: hide the meters after showing them -> as a player, Foundry's console `game.actors.getName("Orsen Vey").system.negotiation` shows interest 5 and patience 5 (Draw Steel's starting values), not the numbers that were shown
- [ ] Clear Impression on his page -> the sheet's Impression reads his level with "(level)" if he has a stat block, or "Not set" if he doesn't; never a dash

#### Both
- [ ] Sheet look -> the hero looks are listed, then "Draw Steel's own sheet". Pick "Draw Steel's own sheet" -> the NPC opens in Draw Steel's sheet
- [ ] Pick each dramatic look in turn, on Orsen and on the War Chief -> the sheet draws in that look, with the same figures as the Chronicle look: The portrait hall (the picture down the left, a gold ring for Interest or Stamina, hexagon motivations or stone plaques), Steel and banner (a banner down the left, blade bars and shield plates), Arcane glass (a glowing ring, tiles and hexagons), The gilded card (a gold-framed card, a dial on the left, coins and medallions), Night sky (a moon ring, the motivations or characteristics as a constellation). Malice, Impression and the "Only you" button keep the amber edge, the ⊘ mark and "only you" in every look
- [ ] In each dramatic look, open the "Only you" drawer -> it takes the place of the open tab, inside the look, with nothing cut off; in The portrait hall the button sits at the foot of the tab rail, turned like the others
- [ ] In each dramatic look, fold -> the small card in that look's colours
- [ ] In a fight, in each dramatic look: mark a villain action used -> a short move plays (a sweep, comet or coin turning, by look) and the next one is marked "Next"; take the War Chief below his winded mark -> a winded move plays; in Chronicle, raise Orsen's Interest -> a move plays as the number changes. With Chronicle's motion set to Calm these become short fades, and with it off (or the computer's reduced motion on) nothing moves
- [ ] Resize a dramatic-look sheet narrow (about 700 pixels) -> the layout stacks, nothing overlaps or is cut off
- [ ] Nothing on this sheet changes the page in Chronicle except what Draw Steel's own fields already send: the page's history shows no entry for opening, folding, marking a villain action, Talking or picking a shape
- [ ] Light and dark interface themes both read cleanly

### Foundry -> Chronicle
- [ ] Create character Actor in Foundry -> Page created in Chronicle with mapped fields
- [ ] Update Actor ability scores -> Chronicle page fields_data updates
- [ ] Update Actor HP -> Chronicle page hp_current/hp_max update
- [ ] Update Actor name -> Chronicle page name updates
- [ ] Delete Actor -> asked "Delete in Chronicle too?": No keeps the page, Yes deletes it

### Dashboard - Characters Tab
- [ ] Characters pane visible in the sync dashboard under Linked
- [ ] System badge shows matched system name
- [ ] Synced actors show green check with "In sync" label, a last-sync time and a **Sync again** button
- [ ] Unlinked actors show "Not linked" with a Send button, and **Send all** appears in the toolbar
- [ ] Send button creates Chronicle page and links actor
- [ ] Empty state shown when no character actors exist
- [ ] Disabled state shown when syncCharacters is off
- [ ] No-system state shown when game system doesn't match

### Generic Adapter (all systems)
Character sync uses one API-driven adapter (`scripts/adapters/generic-adapter.mjs`)
that reads each field's `foundry_path` from the matched Chronicle system's manifest.
- [ ] A game system with a Chronicle package that declares `foundry_path` fields (e.g. D&D 5e, PF2e, Draw Steel) -> Chronicle Sync → Problems → Health → Field Mapping shows Adapter loaded and a Character Type
- [ ] Mapped fields sync Chronicle -> Foundry and Foundry -> Chronicle (change one number field each way)
- [ ] Fields with `foundry_writable: false` push to Chronicle only and are not written back to the actor
- [ ] Number fields are cast to numbers; string fields pass through
- [ ] System package with no `foundry_path` on any field -> character sync is off (Characters tab shows no adapter, Problems → Health shows Adapter none)
- [ ] The game system is matched by the Chronicle system's `foundry_system_id` and the system must be enabled for the campaign (Problems → Health → Game System shows both ids); a system that is installed but not enabled shows the "not enabled" message in the activity log
- [ ] When Chronicle is unreachable at load, the last matched system is reused

### Edge Cases
- [ ] Actor sync disabled when no system adapter available
- [ ] Sync guard prevents infinite loops (change in A doesn't re-trigger back to A)
- [ ] Only character-type actors processed (vehicles and the GM's own NPCs ignored; under Draw Steel an NPC made for a character page syncs its name and visibility)
- [ ] As a player on the character you claimed in Chronicle, change HP and an item's quantity -> with a GM in the game, Chronicle shows both; a later change in Chronicle does not undo them
- [ ] As a player on a character nobody claimed in Chronicle, change HP -> nothing changes in Chronicle and the GM gets one notice saying the character isn't claimed
- [ ] With two GMs in the game, a player's change is sent once (one History row), not twice
- [ ] Duplicate a linked character Actor -> the copy is not linked; editing it changes nothing in Chronicle
- [ ] Pre-existing actors can be manually pushed via dashboard Send button

## Creature Sync (Draw Steel creature pages → NPC actors)

Needs Draw Steel in both Chronicle and Foundry. Creatures is on by default
under Draw Steel (Chronicle Sync → Settings, under What syncs).
- [ ] On connect, every creature page in Chronicle is an NPC actor in the "Chronicle: Creatures" folder, and one notice says how many came in. Broken: the folder is missing or a page has no actor
- [ ] A creature page made in Chronicle while the world is open appears within a few seconds as one NPC actor, with a green **new** beside its name and a notice naming it; opening its sheet takes **new** away. It has level, organization, role, keywords, EV, size, Stamina, speed, stability, characteristics and free strike filled in
- [ ] Delete one of those actors: a box asks whether to stop bringing it in. **Stop bringing it in** keeps it out after a reload (the page stays in Chronicle); **Bring it back next time** brings it back on the next reload. "Add to Foundry" on a stopped page brings it back
- [ ] In a world with more than 40 creature pages not yet in Foundry, the first connect asks **Bring them all in** or **Only when used in a fight** before making any. With the second, a new page makes no actor until a fight or "Add to Foundry" uses it; turning Creatures off and on asks again
- [ ] Editing the page in Chronicle updates the actor; editing the stat block on the actor sheet is not sent to Chronicle
- [ ] A keyword Foundry doesn't know, or the Swarm organization, is left blank rather than guessed
- [ ] Damage and conditions on the token stay in Foundry until the page allows sending them back; then they show on the page
- [ ] Deleting the page in Chronicle (live or while Foundry is closed) keeps the actor, only unlinked
- [ ] The actor's Abilities tab lists every ability and villain action from the page. Open a goblin's signature ability, target a hero and use it: one roll, the hero's tier result in chat, with Apply Damage and, where the result has one, Apply Effect
- [ ] An area ability (a burst or cube) shows Place Template; placing it draws the area on the map
- [ ] Drag an ability from the system's compendium onto a synced actor, named like one of the page's: after the next page edit the actor still has just that one, and the GM's copy is unchanged
- [ ] Change a tier on the page in Chronicle: that ability updates on the actor; the others keep their place

## Token Art on Hover

Needs a GM and a player client on the same scene, and a creature actor whose portrait differs from its token (Sync Creatures does this when the page has both art and a token).

- [ ] As the player, rest the cursor on the creature's token: after a moment its full art appears beside the cursor and follows it; moving off the token, clicking or dragging takes it away
- [ ] Near the right or bottom edge of the screen the picture flips to the other side of the cursor and stays on screen
- [ ] A token whose portrait is the same as its token, or the default mystery man, shows nothing
- [ ] GM: right-click the token; the HUD has a portrait button. Click it: the tooltip says off, and the player no longer gets the art for that token. Click again: it's back
- [ ] GM: hide the token, or set its disposition to Secret: the player gets no art; the GM still does
- [ ] Player: Game Settings, Chronicle Sync, untick "Show token art on hover": no more previews for that player only. Bind "Show or hide token art on hover" in Configure Controls: the key switches it with a notice
- [ ] GM: untick "Token art on hover" in the world settings: nobody gets previews
- [ ] Motion Calm: the picture fades in; Off: it appears at once

### Draw Steel NPCs and monsters
- [ ] As the GM, rest the cursor on a monster's token -> a card: picture, name, "Level N · organization · role", Stamina number and bar with the winded mark, Stability, Free strike, Immune and Weak (when it has any), Conditions, and the five characteristics; in a fight it also says how many villain actions are left
- [ ] As a player, the same token -> only the picture, larger, with no name or numbers. Set the token's nameplate to "Hover" or "Always" -> the card adds the name. Damage the monster to half Stamina or below -> the card says "Winded", never the number
- [ ] As a player, a hidden or Secret monster -> nothing
- [ ] As the GM, turn Talking on for Orsen (a Chronicle NPC) -> as a player, his card shows the motivations and pitfalls the party has found; once the GM shows the meters in Chronicle, Interest and Patience with their numbers and dots
- [ ] A Foundry-only NPC (no Chronicle page) with motivations set on its own sheet, talking -> a player's card shows none of them
- [ ] The token HUD switch and both settings above turn the card off too

### Moving tokens

Needs a Chronicle with the token maker and a creature page (and a hero page) with a saved moving token and a still token; Sync Creatures on. Chronicle Sync dashboard open in another tab is not needed.

- [ ] In Chronicle set the creature to Moving, then in Foundry use Add to Foundry (or sync it). Open the actor's Prototype Token: the image path ends in `chronicle-media/<id>.webm`, and the token on the scene loops. Broken: a still, a broken-image icon, or a path that points at Chronicle
- [ ] In Foundry's file browser open the world's `chronicle-media` folder: the loop is there as `<id>.webm`
- [ ] With a token of that creature already on the scene, set the page back to Still and sync -> the actor's token and the token on the scene both show the still without re-placing it. Then set Moving again -> both loop again. Broken: the scene token keeps its old picture
- [ ] Give the token on the scene a picture of your own (Token Configuration, Appearance), then switch the page between Moving and Still and sync -> that scene token keeps your picture; the actor's own token still follows the page
- [ ] Set it to Moving again, then change the actor's token image by hand, then set the page to Still and sync -> your hand-picked token stays
- [ ] Set a page to Moving whose loop cannot be fetched (stop Chronicle's media route) -> the token shows the still, never a broken image, and the browser console has a "not copying moving token" warning
- [ ] Hero: set a claimed hero to Moving -> its token loops; change nothing in Foundry, wait for a sync -> the hero's Chronicle page still shows the still in `token_image` and the loop in its moving token (nothing was sent back). Broken: the page's still turns into a video or an error toast appears
- [ ] Hero: choose a new token picture in Foundry's token config while the hero is on Still -> it is sent to Chronicle as before
- [ ] Hero: with the hero on Moving, pick your own token picture in Foundry's token config and wait for a sync (or Pull) -> your picture stays; on the hero's Chronicle page the token is your picture and Motion now says Still. Broken: the token flips back to the loop on the next pull
- [ ] Hover art: change the actor's portrait by hand in Foundry on a page that has a framed picture -> hover shows your portrait, not the framed copy
- [ ] Hover over a token whose page has a framed picture (Picture tab in the token maker): the hover art is the framed copy, not the raw portrait. A page without one still shows the portrait. A hidden or Secret token still shows nothing to a player

## Creature Forms (Change Form)

Needs Sync Creatures on, a GM and a player client on the same scene, a Chronicle creature page with a second form (Draw Steel: Add a form on its stat block), and its token on the scene. The GM's Chronicle must have the system-state write route (keyxmakerx/Chronicle#1504) for the page steps.

- [ ] GM: right-click the token; the HUD has a masks button "Change form". A creature with no other forms has none
- [ ] Click it: a window lists the first form and each other form, the current one marked Now and not pickable, with Quiet and Reveal (Reveal picked)
- [ ] Reveal: on both clients the new art grows out of the token, holds, and shrinks back; then the sheet, portrait and token change. Position, conditions and the combat tracker entry stay
- [ ] Chat: everyone sees "<name> becomes <form>"; the GM alone gets the Stamina left
- [ ] Stamina: with "Damage carries over" on the form, a creature that had taken 95 damage keeps it against the new maximum; with "Starts at full Stamina" it is full
- [ ] Quiet: no reveal and no public chat line; only the GM's whisper
- [ ] Hidden token, Reveal: the player sees nothing; the creature's Chronicle page does not list the form for the player
- [ ] Visible token: the player's view of the creature's Chronicle page now lists the form and opens on it
- [ ] Change back to the first form: everything returns; edit the current form on the Chronicle page and the actor follows
- [ ] Motion Calm: the reveal fades instead of growing; Off: the card shows still for a moment

## NPC Tokens (Spotlight, Talking)

Needs a GM and a player client on the same scene, and an NPC page synced as a journal.

- [ ] Right-click a token named like an NPC page: the HUD shows a star, a speech icon and a book; the book opens the page
- [ ] Drag a Chronicle journal onto any token: "linked" notice, no map note placed; the book now opens that page
- [ ] Dragging a journal onto a hero synced by character sync only warns; the hero keeps its own page
- [ ] Star on a visible token: both clients glide to it and see the gold ring; the player sees the name only if the page is shown to players or the nameplate shows to everyone
- [ ] Star on a hidden token: only the GM gets a notice; the player's camera doesn't move
- [ ] Speech icon: ring breathes and a speech mark shows on both clients; GM chat comes from the NPC with a bubble
- [ ] Starting a second NPC talking stops the first; two minutes with no lines switches it off; a reload doesn't leave it on
- [ ] Leave a client idle for a minute, or switch its tab away: the glow slows to still, and comes back on return
- [ ] Reveal a hidden NPC token whose page is hidden: asked once "Show their Chronicle page?"; Yes shows the page to players in Chronicle, No leaves it hidden
- [ ] Draw Steel world: on a linked or same-named NPC's Chronicle page, add a motivation and a pitfall to the negotiation tracker without marking them found: the NPC actor's sheet does not list them. Mark the motivation found: it appears within a moment. Interest and patience reach the actor only after Show to players. Give a player Limited on the actor: its Biography lists only found entries. A non-Draw-Steel world and hero actors stay untouched
- [ ] Draw Steel world: drop a Chronicle NPC journal on a token whose page already has a tracker: the actor's negotiation fills in right after the "linked" notice (edits on the Foundry sheet don't go back to Chronicle yet)
- [ ] On the NPC's Chronicle page press "Show in Foundry": the page says "Sent to Foundry." and both clients play the same spotlight as the star
- [ ] "Show in Foundry" for an NPC with no token on the GM's scene, or only a hidden one: only the GM gets a notice

## Chronicle screen

Every user. Needs a Chronicle that serves its framable screen page (`/embed/campaigns/:id/screen`), Foundry v13 or v14, and one player matched in Chronicle Sync > Members.

- [ ] The right-hand sidebar has an open-book tab, tooltip "Chronicle", right after the Combat tab, for the GM and for players. Its top row says **DM Screen** (GM) or **Players' screen** (player), with a pop-out icon at the right
- [ ] A player who never pressed Allow opens the tab: "Your Chronicle screen isn't connected..." and **Connect to Chronicle**; pressing it opens Chronicle's Allow window, and Allow shows the players' screen filling the tab with no border or padding around it
- [ ] The GM opens the tab: Chronicle's DM Screen, the same as on the website, filling the tab
- [ ] A player who already connected the notebook goes straight to the screen, with no second Allow
- [ ] As GM, the scene controls show two Chronicle groups under Foundry's own: **Chronicle Sync** (rotate arrows: Open Chronicle Sync, Sync everything now, Problems, Settings) and **Director** (d20: DM Screen, Encounters, Table tools, Widgets drawer, Calendar, Dice mat, Find a rule). As a player there is one **Chronicle** group (open book: Players' screen, Satchel, Widgets drawer, Calendar, Dice mat, Find a rule) and neither GM group
- [ ] **Sync everything now**: a notice says "Chronicle: synced. Nothing is waiting." (or that some changes are still waiting)
- [ ] The Director group's **Open the DM Screen**, with the sidebar folded away: the sidebar opens on the Chronicle tab showing the DM Screen. A player's **Open the players' screen** does the same with their screen. Broken: a floating window opens instead
- [ ] **Encounters** opens Table tools on its Encounters tab, also when Table tools is already open on another tab; **Open the Fight card on the DM Screen** under the list opens the sidebar tab with the Fight card open. On a GM's computer without a Chronicle key, the button opens the Fight card straight away. **Find a rule**, or "/" with the cursor on the map, opens the tab on the Rules card with the cursor in "Find a rule"; typing filters it. "/" typed into chat is just a slash. On the GM's client with the tracker ribbon showing, "/" stays quick roll
- [ ] Switch Foundry to the light interface (Configure Settings → Core → interface colour scheme): the screen in the tab turns light; back to dark, it turns dark, without reloading
- [ ] Narrow the sidebar as far as it goes: the screen keeps its icon bar down the side, not the phone layout
- [ ] The tab's pop-out icon opens the screen in its own window, the page edge to edge under Foundry's slim title bar only; the page fills the window's whole height
- [ ] Move and resize that window, close it, reload Foundry, open it again: same place and size. Another player's browser keeps its own
- [ ] Right-click the sidebar's Chronicle tab (Foundry's pop out): the same edge-to-edge window opens, not a second framed box
- [ ] Disconnect the app in Chronicle, then use the screen: it says Chronicle no longer accepts the connection and offers Connect again
- [ ] Foundry v12: no sidebar tab, the buttons (and Find a rule) open the window instead, as does the Fight card link in Table tools, and nothing errors in the console

## Table tools

GM only. The module's older GM screen, kept for the tabs that act on Foundry's scenes and tokens. Needs a Chronicle that serves its DM Screen (Chronicle's own name for it).

- [ ] The Director group has a **Table tools** button (a rook) for the GM; a player's Chronicle group has no Table tools button
- [ ] Click it: a d20 rolls out of the button, lands on 20 and the screen unfolds into three leaves (The world, The party, Rules and reveals); a click or Escape skips the opening
- [ ] The world leaf shows In session / Downtime; pressing the other one asks first, **Cancel** leaves it, confirming switches it and a notice says how many waiting requests went through
- [ ] The party leaf lists each hero on one line; a row expands for detail, with a green dot after "Played by" when that player is on Chronicle now
- [ ] The top strip says how many players are here (hover lists who); with requests waiting, **Waiting on you** lists them and its link opens the Stashes page
- [ ] Rules tab: **Find a condition** filters the list. Reveal tab: **Reveal** on a hidden character makes it visible to players in Chronicle
- [ ] Against a Chronicle without the DM Screen, the window says to update Chronicle; with a wrong key it says the key was not accepted; **Try again** reloads
- [ ] **Cast** lists the scene's tokens that belong to a Chronicle page and no player, hidden ones marked Hidden. Spotlight, Talk as (then Stop talking) and Page do what the token's own buttons do; a player's hero never appears
- [ ] **Party** shows each shared stash with its money and items, **Move things** opens a hero's Stashes window, and each shop's **Open** opens its shop room. With stashes off in Chronicle, it says so

### GM Screen: Tables, Trackers and Waiting

GM only, owner's or a co-DM's key. Needs a Chronicle with page trackers, rolling tables and Homebrew asks, one page with trackers (a clock, a count, one Director-only, one shown to chosen players), a few tables (one Director only) and a Homebrew rule with an "Ask the Director" step; two player clients linked to Chronicle members.

- [ ] The tab row ends **Tables**, **Trackers**, **Cards**, **Waiting**; opening any widens the right-hand panel and the opening animation is unchanged
- [ ] **Tables**: **Find a table** narrows the list; each row shows its line count and, for the Director-only table, an amber **Director only**
- [ ] **Roll** on a normal table: the result shows in **Last roll** ("shown to players") and a public chat message appears for everyone saying it was rolled in Chronicle; **Roll for me only** (eye button) posts the same only to the GM; a Director-only table's **Roll** is whispered to the GM too, and a player never sees it
- [ ] **Roll again** rolls the same table the same way; with Chronicle unreachable a notice says no result came and the list stays
- [ ] **Trackers**: grouped by page; the clock reads "4 of 6" with a segmented ring, a bounded count has a segmented bar, steps are chips with the current one filled; the Director-only one has an amber edge and "Director only"; the chosen-players one says "Shown to N players"; **Change in Chronicle** opens the page
- [ ] Change a tracker in Chronicle -> the open tab updates by itself within a second
- [ ] **Waiting**: a Homebrew rule that asks makes the tab's count badge show 1 and the ask appear with **Yes**, **No** and **Other**; **Other** opens a reply box, **Send** with it empty also works
- [ ] The same ask arrives as a chat card whispered to the GMs only (check as a player: nothing appears); answering on the card marks the card answered and clears the ask from **Waiting**; answering in **Waiting** or in Chronicle does the same to the card; reload Foundry mid-wait -> no second card for the same ask
- [ ] With two GMs logged in, only one card is posted per ask

### Satchel: Trackers (players)

- [ ] A player's Satchel has a **Trackers** tab; the GM's Satchel has none
- [ ] It lists, from every page, exactly the trackers that player may see in Chronicle (everyone's, and the ones naming them), read-only, with no Director-only tracker; the Director's own view shows more
- [ ] Change a tracker in Chronicle while the tab is open -> it updates by itself
- [ ] A player not linked to a Chronicle member sees "Your GM hasn't linked you to Chronicle yet"; with the GM logged out the tab says "Trackers show while your GM is in the game", and fills in when the GM returns

### Card decks: GM Screen Cards and Satchel Cards

Needs Card decks switched on in Chronicle, a hero deck held by Mira's hero with a few cards (one "ask first", one with an effect on Stamina if that work has landed), an event deck, and the player clients from above.

- [ ] GM Screen -> **Cards**: each deck shows how many cards are in the pile; decks picked for Chronicle's Card decks section come first; **Open the deck workshop in Chronicle** opens the workshop
- [ ] **Draw** on the event deck -> a card appears under it with its name and words; **Deal** with Mira's hero chosen puts it in Mira's hand (check Chronicle); **To the table** lays it face up for everyone; **Put back** returns it to the pile
- [ ] Draw six times without dealing -> the sixth says at most five can be shown, under the deck, and nothing else changes
- [ ] With Card decks switched off in Chronicle the tab says so, with no error styling
- [ ] As Mira: the Satchel has a **Cards** tab (the GM's Satchel has none). Her hero's hand shows, face-down cards as backs with **Turn over**
- [ ] **Turn over** shows the face to Mira only: Brannoc's player sees a count, not the face
- [ ] **Play** on a normal card moves it as the deck's rule says; if it has an effect, the hero's sheet in Foundry changes within a few seconds through the normal sync
- [ ] **Ask to play** on the ask-first card -> the card shows "Waiting for the Director", and the GM's **Waiting** tab gets the ask; Yes plays it, No returns it to the hand
- [ ] **Show the table** on a face-up card -> other players who may see that deck can now see its face
- [ ] **Draw a card** on a deck open to Mira -> one card arrives in her hand and "draws left" goes down; with none left the button's message says so under the deck
- [ ] Change anything in Chronicle while the tab is open -> it updates by itself
- [ ] Mira unlinked, or no GM logged in: the same "not linked" and "waiting for the GM" states as the Trackers tab

### Tracker ribbon

Needs the same Chronicle setup as the Trackers tab above (a clock, a count, a steps tracker, one Director-only, one shown to a chosen player), a few rolling tables (one Director only), a waiting Homebrew ask, and a GM and a linked player logged in on two browsers.

- [ ] Off by default: neither the GM nor the player sees a ribbon. the Widgets drawer's **tracker ribbon** switch turns it on for that person only; the other browser stays without one
- [ ] Configure Controls lists **Show or hide the tracker ribbon** with no key bound; binding one toggles the ribbon
- [ ] It appears with a small rise-in, centred above the hotbar. Drag it by the dotted grip, reload -> it is where you left it, and the other person's is not moved; it never goes off screen, even after making the window smaller
- [ ] **Shrink** (minus button) makes a small pill with the tracker count; drag it; click it -> the ribbon is back. After a drag, the first click on a chip still works (it is not swallowed). Moving or shrinking the ribbon does not make it flash or reload. Motion set to Off: no animation at all
- [ ] GM: one chip per tracker: the clock has a segmented ring and reads like "4/6", a count shows its value, steps show the current step's name; the Director-only chip has an amber left edge. Resting the cursor on a chip shows its name and what it means now
- [ ] Player (Mira): only the trackers she may see; no amber chip, no die, no asks chip
- [ ] Change a tracker in Chronicle -> both ribbons update within a second without a reload
- [ ] With more trackers than fit, the last chip reads **+N**; clicking it (or any chip) opens the GM's DM Screen on **Trackers** and the player's Satchel on **Trackers**
- [ ] In either Trackers tab, the pin button on a card keeps it on your ribbon: pin two trackers -> only those two show; unpin both -> all show again. Pins are yours alone
- [ ] Player with the GM logged out: the ribbon shows one muted line "Trackers show while your GM is in the game", and fills in when the GM returns
- [ ] GM: a waiting ask adds an asks chip with the count; clicking it opens the DM Screen on **Waiting**; answer the ask -> the chip goes
- [ ] GM: the die opens the quick-roll box with a small grow-in. Typing narrows the tables by name (matching letters in bold); Up and Down move, wrapping; **Enter** rolls for everyone (public chat card, "rolled in Chronicle"); **Shift+Enter** whispers it to the GMs only; a Director-only table is always whispered; **Esc** or a click outside closes it. With Chronicle unreachable a notice says no result came and the box stays open
- [ ] **/** opens quick roll when the ribbon is shown and you are not typing; it does nothing while the cursor is in the chat box, a sheet field, a journal page being edited or a search box (a typed "/" still types), and nothing while the ribbon is off or shrunk. A player pressing it gets nothing

## Encounters (Table tools tab)

GM only. Needs a Chronicle that serves encounters, a key for the campaign owner or a co-DM, creature sync on (so creature pages have actors), and a scene with a grid open. Plan one fight in Chronicle with a creature of count 3, one planned hidden, one planned seen and one planned "arrives later".

- [ ] The Director group's **Encounters** button, or Table tools and its **Encounters** tab: the panel widens; fights marked Ready are listed first with their page name and creature count; typing in **Search planned encounters** finds others after a short pause
- [ ] A player-role key or a Chronicle without encounters shows a plain message and **Try again**, not an empty list
- [ ] Open the fight: one row per creature copy ("Hobgoblin Soldier 1", "2", "3"), each with its group and planned start; every row reads **Not placed**; a creature with no actor, no page and no compendium namesake (or one with a page while creature sync is off) says "Not in Foundry yet" and its Place is greyed out
- [ ] A fight row naming a Chronicle creature page that no Foundry monster shares a name with, and that has no actor yet (never used, no "Add to Foundry"): its Place is available; placing it makes the page's actor in "Chronicle: Creatures" with its stat block and puts the token down. Broken: Place greyed out with "Not in Foundry yet"
- [ ] **Set up the start**, then click the scene: seen and hidden creatures appear on free squares around the click, hidden ones with the hidden look for the GM; the arrives-later ones stay off. Log in as a player in another browser: no hidden token is visible
- [ ] Each placed token is its own copy: damage one and the others keep their Stamina; the token name is the row name
- [ ] **Place** on a row, then click the scene: that one creature lands there, hidden. Clicking **Click the scene** again or pressing Escape cancels
- [ ] **Show** on a hidden row reveals only that token (the player now sees it); **Hide** hides it again; toggling a token with Foundry's own Toggle Visibility changes the row within a moment
- [ ] **Show all hidden (n)** asks in the window first; **Cancel** reveals nothing; **Show them** reveals only this fight's hidden tokens, not other hidden tokens on the scene
- [ ] **Add who's here to the tracker** makes a new combat that is not started, with the placed tokens (in groups A, B, C on Foundry 13 and later); hidden tokens' combatants are hidden in the tracker for a player; rows not on the scene read **Pending**
- [ ] Place a pending row: it joins the tracker, hidden if its token is. Hide or Show a token with Foundry's own control: its combatant follows
- [ ] With a started combat on the scene, **Add who's here** asks first; saying no changes nothing
- [ ] **Undo placing** asks; confirming removes only the tokens this fight placed, other tokens stay
- [ ] Switch scenes with the tab open: the roster reads the new scene (all **Not placed** there) and any waiting scene click is cancelled

Stages (needs the encounter to have stages in Chronicle, a creature with a second form, and Change form working, see Creature Forms):

- [ ] Under the roster, **Stages** lists each stage with when it comes and what it does; a fight with no stages shows nothing new
- [ ] A "half Stamina" stage: damage the creature's token past half: the stage turns **Due**, and one notice says so. **Not yet** sets it back until the next round of the started tracker, then it is due again
- [ ] **Start stage N**: the creature changes form the way the stage says (quiet or reveal); then the scene waits for one click and the arriving rows land there. The stage reads **Started**, and still does after closing and reopening the GM Screen
- [ ] A "round 3" stage turns due at the start of round 3; a manual stage is never due but its Start works any time

## Spell effects (Draw Steel)

Needs a Draw Steel world with a scene, a hero with a fire or cold ranged ability, and a monster token in view. Everything is checked on a real board; `node tools/render-spell-fx.mjs` only proves the picture compiles and draws all 72 spells.

- [ ] With "Spell look" (GM setting) on **Matter**, use a ranged ability that deals fire damage on the monster: a charge gathers at the hero, a flame bolt flies to the monster and bursts there. A cold ability draws ice, a lightning one forked arcs, a psychic or poison one shadow
- [ ] Use a "line" ability -> a beam; a "burst" ability -> a blast round the hero (a spreading ring in lightning); a "cube" ability -> a blast on the target. A melee weapon blow draws no spell (it plays a weapon blow, below)
- [ ] The spell is the same size as the tokens: zoom the board in and out between two casts and a bolt is always about as wide as a token
- [ ] Pan the board while a spell plays -> it stays on the hero and monster
- [ ] No rectangle shows where the effect's canvas ends, even with lightning
- [ ] A second ability used while one plays waits and then plays; use five quickly -> the oldest is dropped, nothing breaks
- [ ] As a player, a monster you can't see (behind a wall, or a secret token) casting at a hero shows no spell on your screen; the GM sees it
- [ ] Settings -> Chronicle Sync -> "Spell effects on my screen": Low draws smaller and softer, Off draws none. It changes only that person's screen
- [ ] Settings -> Motion on Calm plays spells as Low; Off plays none
- [ ] Settings -> "Spell look" (GM): Crisp light or Sigil first changes how every spell is drawn. A sigil closes whole before the spell leaves it
- [ ] Overrides: in Chronicle put `spell` picks like `frost-sigil` on a creature page's `token_effects` under an ability name, and in the campaign's `effect_looks` (`abilities`, `defaults`, and `offered` for what players may pick). The creature's own pick wins over the campaign's; a hero's pick works only when `offered.spell` is absent or lists it
- [ ] On a computer without WebGL2 (or after the browser takes the context away) -> no spell and no error toast; one console warning
- [ ] 20 seconds after the last spell the overlay canvas is gone from the page (`#chronicle-spell-fx`)

Comet and lance (same world; Motion on Full; "Spell look" left on **Best for each ability**). `node tools/render-spell-fx.mjs` writes their frames beside its sheet; only a real board shows how they sit on a map.

- [ ] Use a fire ranged ability on the monster -> a comet: a coal gathers at the hero, flies with a smoky tail, holds still for a beat on the hit, bursts, and leaves a scorch with glowing cracks round the monster that fades out. Broken: the old flame bolt, or nothing
- [ ] The monster's token rocks back a little as the comet lands; the token's position never changes (drag it afterwards: it is where it was)
- [ ] A cold ranged ability -> an ice lance flies, frost feathers grow under its path, and a crown of ice spikes rises round the monster, under the token, then shatters. A psychic or corruption one -> a black orb with a bright rim that throws out spikes of shadow
- [ ] A fire "line" ability -> a lance: a held beam pours into the monster for about a second and leaves a glowing groove. Cold -> ferns of frost beside the beam; corruption -> a truly black hole opens where the beam lands (black, not purple-grey) and snaps shut
- [ ] The map under the spell keeps its own colours: no darkening of the whole map, no coloured rectangle round the spell, and when it ends nothing is left on the map
- [ ] A "burst" ability still plays the ring spreading from the hero
- [ ] "Spell look" set to Matter -> every spell is the old look again; set to Comet -> bolts, beams and blasts on a target are comets, bursts round the hero and auras are the old look. A `spell` pick of `lance` under an ability name in Chronicle wins over the world setting, the same as `frost-sigil`
- [ ] Motion on Calm (or a computer set to reduce motion) -> the same ability plays the old matter bolt or beam instead, small, with no rock. Motion Off -> nothing
- [ ] "Spell effects on my screen" on Low -> the comet still plays, a little softer (drawn at a lower resolution)

Blast, spray and lightning (same world; Motion on Full; "Spell look" on **Best for each ability**). `node tools/render-spell-fx.mjs` draws them aimed two ways and without their pictures; only a real board shows how they sit on a map.

- [ ] A fire "cube" ability on the monster -> a blast on the monster: the stone round it heats and a thin line of embers creeps out to where it will reach, then a ball of fire goes up, its billows cool to black soot with fire left in the creases, a low ring of flame runs out along the floor, and a scorch with glowing cracks is left that fades out. Broken: the old flame burst, or nothing
- [ ] A cold "cube" ability -> a ring of mist closes on the monster, then a broken wall of ice blades all leaning one way stands up round it over a dark frozen sheet, and crazes and falls. A psychic or corruption one -> a hole opens on the monster and drags the light in, caves in, then splashes out as black ink with a hollow middle (black, not purple-grey) and leaves a stain
- [ ] The monster's token rocks back as the blast lands; the scorch, ice and stain never cover either token, and when it ends the map is as it was
- [ ] Put a `spell` pick of `cone-fire` under an ability name on a creature page's `token_effects` in Chronicle -> a spray: a gout of flame from the creature's hand opens to about a quarter circle, parts round the target and leaves the floor burnt in streaks. `cone-frost` -> thin mist with frost ferns and blades of ice racing over the floor; `cone-shadow` -> black tendrils that reach, writhe and wither from the root. Aim it up, down or diagonally: it always opens toward the target
- [ ] A lightning ranged ability -> a lightning comet: a knot of white-violet plasma drags forked arcs, lands as one short heavy strike with a second weaker stroke, a web of thin arcs crawls over the monster and dies, and a branching burn is left. A lightning "line" ability -> an arc held from the hero to the monster, struck again along a new path, with a burn creeping out round the monster. Nothing turns the whole screen white, and the big flashes come no more than about three in a second
- [ ] A lightning "cube" ability still plays the old forked blast, and a lightning "burst" the old ring
- [ ] A fire, cold or corruption "burst" ability, with nobody targeted -> the same blast goes off round the hero who used it, and the hero is clear again before it ends. Broken: the old thin ring, or nothing
- [ ] Settings -> "Spell look" on **Matter** (or **Crisp light**, **Sigil first**) -> cube blasts and cones are the old look again. On **Blast** -> cube blasts are blasts and bolts are still comets
- [ ] Delete or rename `assets/fx/area-b.png` in the installed module and reload -> the fire blast still plays, with its billows and the spray's flames drawn in code; no error toast
- [ ] Motion on Calm -> a cube blast plays the old matter blast, small, with no rock

Painted bolt (same world; Motion on Full). It only plays when chosen; `node tools/render-spell-fx.mjs` draws it from the real pictures beside the comets.

- [ ] Settings -> Chronicle Sync -> "Spell look" (GM): **Painted**. Use the fire ranged ability on the monster -> a painted bolt: bold strokes wind onto a bead at the hero, a pale cracked-lava teardrop in a see-through flame shell flies with clumps of rust smoke, a hard star flashes on the hit, an orange cloud bursts and turns to purple-grey smoke that breaks up, and a dark splash is left round the monster that fades out. Broken: a comet (pictures didn't load; the browser console says so), or nothing
- [ ] **Painted, long comet** -> the same, but the fire flies thin and fast with a long brushed tail. A cold ability -> a dark steel ice lance in a torn mist wake, then a star of ice crystals that holds, cracks and breaks away, with frost on the floor round the monster. A corruption or psychic one -> a black orb with a bright rim trailing whips of ink, then an ink splatter whose edge burns and cools, with runes hanging in the air
- [ ] The monster's token rocks back as the bolt lands; the splash, frost and ink marks never cover either token, and when it ends the map is as it was
- [ ] Still on Painted: a "line" ability is still a lance, a "burst" ability still plays the ring, and a lightning bolt the lightning comet
- [ ] Back on **Best for each ability**, a bolt is a comet again. Put a `spell` pick of `painted` (or `frost-painted-comet`) under an ability name on a creature page's `token_effects` in Chronicle -> only that ability plays painted

Weapon blows (same world; Motion on Full; "Weapon blow look" (GM) on **Best for each ability**). `node tools/render-spell-fx.mjs` writes their frames; only a real board shows how they sit on a map.

- [ ] A hero's melee weapon ability with a sword in its name (or no weapon named) on an adjacent monster -> a steel blade swings round in one arc, a white cut flashes once, sparks and blood fly the way of the cut, the blood stays on the floor and fades by about 3 seconds. The monster token itself does not move or shrink. Broken: nothing, or a spell
- [ ] A monster's Bite, Claw and a hammer or fist ability -> jaws snap shut and leave tooth marks; a paw rakes three gashes; a hammer falls, the floor cracks under the target and a low ring of dust runs out. The floor marks stay off both tokens
- [ ] A ranged weapon ability with a bow (or no weapon named) -> an arrow crosses to the target and stands in it, quivering. A javelin or a hand axe flies as a spear or a turning axe. Aimed up, down or diagonally, each still faces its target
- [ ] A magic ability with no element (Magic keyword) plays no blow; a magic fire bolt still plays its comet
- [ ] Settings -> "Weapon blow look" on **Claw** -> every weapon blow is a claw. Back on Best for each ability, put a `blow` pick of `bite` under an ability name in a creature page's `token_effects` in Chronicle -> only that ability bites
- [ ] Motion on Calm -> no blows (the hit flash still plays). "Spell effects on my screen" on Off -> none
- [ ] Delete or rename `assets/fx/marks-b.png` in the installed module and reload -> blows still play, with plainer blood and smears drawn in code; no error toast
- [ ] Motion on Calm -> the same plain bolt the comet plays there, small, with no rock
- [ ] First cast after loading the world -> the painted bolt plays (it may wait a blink for its pictures), not a comet. In the browser's network panel the five `modules/chronicle-sync/assets/fx/painted-*.png` load once, and not again on the next cast

First-level ability looks (same world; Motion on Full; "First-level ability look" (GM) on **Best for each ability**). `node tools/render-spell-fx.mjs` writes their frames (`-level1`); only a real board shows how they sit on a map.

- [ ] A hero's Healing Grace (or any "spend a Recovery" ability) on an ally token -> a warm thread of light crosses from the hand, the ally's wounds close along a pale seam, a few warm motes rise. Broken: nothing, or a spell. On yourself alone it plays nothing
- [ ] Faith Is Our Armor (temporary Stamina) on an ally -> a broken ring of dark iron shards rushes in, locks with one pale glint and sinks, leaving a thin pale band on the token
- [ ] A curse or slowed rider on a monster (Staggering Curse) -> a seep of black runs to it, a ring of thorns snaps shut and sinks into it, the floor under it stays stained a while
- [ ] Black Ash Teleport: use it, then move the caster's token within 10 seconds -> black ash lifts off where it stood and is dragged to where it landed, which puffs ash. Moving the token with no ability used plays nothing
- [ ] Word of Guidance or Battle Cry on an ally -> three embers are thrown one after another and burn into the ally's edge, then a glint runs once round it. Used on a monster it plays nothing
- [ ] Judgment or Mark on a monster -> a thin line from the hand, a sigil is written over the token, drops onto it and burns in; the brand smoulders until the effect ends. The token itself does not move
- [ ] A Talent's Mind Spike on a monster -> rings of pale air draw in to the caster, a spike crosses, two pale doubles of the target's outline shudder and pull together, and rings run out. A cold or fire psionic strike (Hoarfrost, Smolder if fire) still plays its comet, and a weapon psionic strike (Stunning Blow) still plays a blow
- [ ] When any of them ends the map is as it was. Settings -> "First-level ability look" on **Rally** -> those abilities all rally (an ally look on an enemy plays nothing). Motion on Calm -> none
- [ ] Delete or rename `assets/fx/level-one.png` in the installed module and reload -> the looks still play, with plainer shapes drawn in code; no error toast

Hero styles and shapes (same world, a hero linked to a Chronicle page, Chronicle with the matching effects change; the style and shape lists are set on the Customize page's Tokens and effects tab). The module only reads them, so each is a change in Chronicle followed by one more use of the ability; `node tools/render-spell-fx.mjs` writes every style and shape as frames.
- [ ] With nothing chosen anywhere, Healing Grace, Faith Is Our Armor, Judgment and a sword blow all play as they did before (Ember, thread, iron ring, sigil, clean arc)
- [ ] On the hero's page pick **Void** for all abilities, then use Healing Grace, Judgment and a sword blow -> violet light, star-dust motes and a violet smear and sparks; blood stays red. Pick **Wild** -> amber light with leaf and petal motes. Pick **Hallowed** and **Grave** -> pale gold with white ash, teal-grey with bone chips
- [ ] Pick **Hands** for Healing Grace -> no thread: two arcs close on the ally like cupped hands, then rays open from under them. **Pillar** -> a narrowing shaft of light stands up off the ally. Ward **Rune shell** -> a ring of glyphs, **Bone cage** -> curved bones close over the ally. Judgment **Brand** -> the sigil burns into the token from one point, **Chain** -> a chain falls round it. A sword blow on **Double cut** -> a second blade crosses a beat after the first, **Heavy cleave** -> a broader, slower blade
- [ ] In Chronicle set the campaign's offered styles to Ember and Void only, then pick Wild on the hero's page -> the hero still plays Ember (or Void if chosen); remove a shape from the offered shapes -> a hero who never chose plays the first one still offered. Monsters ignore all of this and play the campaign's style
- [ ] Delete or rename `assets/fx/hero-shapes.png` in the installed module and reload -> the rune shell, bone cage and chain still play, plainer, drawn in code; no error toast

## Conditions on tokens (Draw Steel)

On a Draw Steel scene with a hero token and a monster token, as the GM, with a player logged in on a second browser:
- [ ] Right-click the hero token, open the condition menu, turn on **Bleeding**: a dark cut draws onto the token, blood runs from it, drops fall and a small pool grows below. Broken: nothing, or Foundry's icon only.
- [ ] **Dazed**: three gold stars pop out and circle above the token. **Slowed**: clock ticks draw round the rim and one ticks forward each second. **Restrained**: iron manacles drop and clamp shut below the token, with a padlock. Configure Settings → Chronicle Sync → **Restrained look**: Stone shackles, A soft net, Plain lines and Bound by the caster each show instead; the last is pale-blue cuffs with a dashed thread to the token that cast it, and no thread when that token is hidden from you. Restrain the hero with a monster ability whose name has "net" or "rope" in it: the net shows whatever the setting says.
- [ ] **Weakened**: the hero's token slowly loses its colour and dims, and grey motes drift down off it. Remove it: the colour comes back fully, with no grey left on the token. Broken: the token stays grey after weakened is gone.
- [ ] Use a monster ability that frightens the hero (or apply Frightened with the monster as its source): the hero recoils away from the monster, a shadow stretches away from it, and every few seconds the token shivers. Frighten the hero from a second monster: the shadow swings round to point away from the new one.
- [ ] Hide the frightening monster (GM token visibility off): on the player's screen the shadow falls straight down, never towards the hidden monster.
- [ ] Roll a passed save on a save-ends condition: the look breaks off (stars fly out, the manacles spring open). Remove a condition from the menu instead: it fades.
- [ ] Move a conditioned token: the look travels with it. Reload the page with conditions already on: they show at once, with no arrival replayed.
- [ ] Settings → Chronicle Sync → Motion **Calm**: looks fade in and hold still. **Off**: they show still at once. Leave the mouse alone for 10 seconds: the movement slows to a stop; moving the mouse brings it back.
- [ ] A secret or hidden token with conditions shows no look to the player.

Looks per ability and per creature (needs Chronicle with Customize → **Tokens and effects**):
- [ ] In Chronicle, Customize → Tokens and effects → Defaults: set Dazed to **Halo**, save. In Foundry, reconnect the sync (or reload as the GM). Daze the hero from the menu: a ring of light tips above the head instead of stars.
- [ ] Abilities: add a monster ability by name (say "Dolabra and Net") with Restrained → **Stone**. Restrain the hero with that ability: stone shackles, though the name says net. Turn **Guess from the name** off and use another ability with "net" in its name: the campaign's restrained look shows, not the net.
- [ ] Open a boss creature's page, Make token → Effects, pick **Soft net** for one of its abilities. After its page syncs, that ability shows the net on its target while every other creature's use shows the campaign look.
- [ ] As a player, on your hero's page pick **Halo** for an ability that dazes. With Halo not offered to players in Customize, the target shows the campaign look; offer it, reconnect, and the halo shows.

## Combat tab and turn ribbon (Draw Steel)

Needs a Draw Steel world with two player logins (one hero each), a scene with both heroes and two monsters, and one monster hidden.

- [ ] With the module just updated, the Combat tab is still the Draw Steel system's own tracker and no turn ribbon shows (the setting starts off)
- [ ] Configure Settings -> Chronicle Sync -> **Use Chronicle's Combat tab** on, reload -> Chronicle's Combat tab replaces it

- [ ] GM, Combat tab with no fight: **Sudden fight**, **Practice fight** and the planned fights list show; a player sees "No fight right now." **Sudden fight** -> a fight with every shown token, the hidden monster left out
- [ ] Before round 1: **Roll for first** posts a d10 everyone sees and ticks "Who goes first"; **Begin** stays greyed until a side is chosen
- [ ] Heroes first: a player presses **Go** on their hero -> it is Acting, its heroic resource rose by the turn gain once (not twice); the other player has no Go while it acts. **End turn** -> the pick moves to the Director
- [ ] A player cannot start the other player's hero, a monster, or anyone on the Director's pick (no button; a forged socket ask does nothing)
- [ ] GM **Start now** on a hero out of order, then check the pick did not move; drag a hero card above another -> both players see the new order
- [ ] A hero with a "when another hero ends their turn" ability gets **Go next** right after the other hero ends a turn; it does not use up the heroes' pick
- [ ] Defeat every member of a monster group -> it shows Down, and the picks keep alternating correctly
- [ ] At the sidebar's narrowest, a hero with a long name still shows Go / Ready / Done, and the header ? is a full circle. The GM's score line reads "Malice N, +N next round", and the next round adds exactly that
- [ ] With the OS set to reduce motion, or Motion on Calm, the ribbon, its quick bar and a face's panel appear without sliding; the NOW / NEXT pills and the hand mark are not cut off at the top
- [ ] Turn ribbon: faces in order (done, now, next); the hidden monster, if the GM starts it, shows to players as "Someone unseen" with no picture. Quick bar: **Hero token: 2 surges** asks first; **Lower hand** / **Raise hand** moves the face
- [ ] `?` then click a Recoveries number, a condition, and an ability on the sheet -> a card only you see; **Show the table** posts it to everyone; an item with a secret block shows no secret to players
- [ ] A hero's turn start plays the class flourish at the token; Motion Calm plays a ring, Off nothing
- [ ] Practice: tick **Practice fight**, Begin, take damage, spend a Recovery, gain a condition and change Malice -> **End practice** puts Stamina, Recoveries, resource, surges, Victories, conditions, Malice and hero tokens back, with no Victories dialog; the hero's Chronicle page never showed the practice damage. Ending it from a second GM's browser refuses and says why
- [ ] Malice features (GM only): Foundry, Combat tab, start a fight with goblins and set Malice to 5 -> under the Malice score, inside the turn panel, a small heading "N you can pay for now" and one line per feature Malice covers (name in bold, its cost after it), Goblins first, then Basic; a muted "N more once Malice grows" below. Click a line -> its rules open; change Malice or take a turn -> the open lines stay open. Malice 0 -> only the "more" line. Working: this on every turn state. Broken: a separate drawer or a "Malice features" button, nothing shown, or a player sees any of it
- [ ] Effects on the ribbon: as GM, the small + under a monster group's face -> pick **Stalker 2**, **Slowed**, **EoT**, **Put it on** -> a circle with a full ring appears under that face, on the token, and as a circle in the Combat tab card (hover reads "Slowed, by <whoever is acting>, EoT"). As turns pass the ring empties; at the end of Stalker 2's next turn the system takes it off
- [ ] Click a circle -> the bar opens under the ribbon with a band from now to that creature's turn; change it to **Save ends** -> the ring turns dashed and the band shows d10 at their turn; **Take it off** -> it is gone everywhere. A click outside the bar closes it
- [ ] As a player: the + shows only under your own hero; put **Prone** on yourself -> it lands. You can open a monster's circles but get no Take it off, except on an effect your hero caused (use the hero's ability Apply button on a monster, then open its circle)
- [ ] A hidden monster shows no circles to players, and an effect it caused reads without "by" for them
- [ ] Practice is the Director's alone: with a player logged in on another scene, start a **Practice fight**, roll for first, use a hero's and a monster's ability, damage the hero and give it a condition -> the player's Combat tab says "No fight right now", no ribbon shows, chat shows none of those rolls or cards (the GM sees them as whispers), no 3D dice are thrown on the player's screen, their hero's token on their scene neither shakes nor shows the condition, and Chronicle's roll feed shows none of them. End practice -> the GM's chat goes back to normal
- [ ] Practice with effects: before Begin, give a hero **Bleeding (save ends)**. In practice, take it off, put **Dazed** on, and change another effect's ending -> **End practice** brings Bleeding back with Save ends, takes Dazed off and puts the other ending back
- [ ] Ability then target: as a player with nobody targeted, use a melee strike -> enemies next to you get a soft ring, ones further away a dim disc, allies nothing, and a bar reads "<ability>: pick 1 · 0 of 1 picked". Click a dim one -> nothing; click a lit one -> the system's roll dialog opens with that target; after the roll your targets are cleared. Esc or Cancel stops with nothing targeted; **Without a target** opens the dialog with none
- [ ] Targets show as a ring on the ground in the targeting person's colour, with no Foundry arrows or pips; two people targeting the same token show two rings
- [ ] Areas: place a burst from an ability's chat card or its dialog -> every creature with any square inside the highlighted squares is targeted, a big creature with one square in too
- [ ] Players apply their own hits: a player rolls an ability on a monster -> the Apply damage and condition buttons on their card are not grey; press Apply damage -> the monster loses that Stamina (the GM sees it), the button greys as Applied for everyone, and pressing again does nothing. Another player's card's buttons stay grey for them. With no GM logged in, pressing says a Director must be connected; the Director sees a toast naming the player, the hit, the monster and the ability. On a hex scene, picking the ability opens the system's own dialog as before (no rings)
- [ ] Players apply, later parts: a player rolls, then the Director adds a target or re-rolls damage on that card -> Apply on the new part is refused (grey again with a toast), while the parts that were on the card when it was made still apply. A player's Apply damage on another player's hero is refused; their Apply condition on an ally still works
- [ ] Summoner's minions (a hero with a Draw Steel summoning ability, e.g. a Circle of Graves Summoner, and a second player login; add the hero to a fight, use the ability from its chat card and press its summon button to place a squad, then **Add who's here to the tracker** or add the squad's tokens by hand): the squad has no card of its own, on either side, and no Go, no ribbon face and no place in the pick order. Inside the summoner's card, one line sits under the numbers: a caret, "N minions" (no "of 8"; the system gives no limit) and a row of dots, one per minion, a ring for each that is down
- [ ] Open and fold: when the summoner's turn starts, that line opens by itself (names, Stamina "x/y", a bar, a small face per standing minion) and it folds again when the turn ends. Click the line while it is open on the turn -> it folds and stays folded when other things redraw; the summoner's next turn opens it again by itself. Reload the browser -> the state is forgotten (it is never saved). Tab to the line -> it is a button, Enter or Space flips it, a screen reader says expanded or collapsed, and while folded Tab skips the faces inside it. With the system's reduced-motion setting on, it flips with no slide
- [ ] Who sees what: the Director and the summoner's player see "x/y" Stamina and the bar; a player who does not own the summoner sees only the dots, with no numbers or faces. A hidden minion is left out of the count for players. Damage the squad -> its x/y and bar move; defeat a minion in the system's tracker -> one fewer dot filled and the count drops
- [ ] Click a face in the open strip -> the view pans to that token and its border lights for a moment; nothing is selected or targeted, and nobody else's screen moves. A minion on another scene does nothing
- [ ] On the ribbon, a small green count sits on the summoner's face; it matches the strip and drops as minions fall. No face for the minions themselves
- [ ] Summoner's turn on the map: when the summoner's turn starts, a thin mint ring appears at the base of the summoner's token and of each standing minion (same mint as the strip's count), swells once softly, then rests steady and does not pulse. It sits just outside each token's circle and nothing is drawn over the picture; Foundry's border, hover and target marks are unchanged (hover a minion -> its normal Foundry hover still looks as it always did). End the turn, delete a minion token, change scene or end the fight -> the rings go, with none left behind. A downed minion has no ring. As a player, a minion or summoner hidden from you has no ring, and a minion on another scene is not marked
- [ ] Point at a minion: on the summoner's off-turn, rest the cursor on a minion's token -> after a beat the summoner's strip in the Combat tab opens and that minion's face chip gets a mint ring; the token's base ring is a little stronger and thicker than the acting ring. Move off -> after a beat (about half a second) the strip folds and both rings fall back. Sweep across several minions quickly -> the strip stays open and the chip ring moves with the cursor, with no flicker. Click the strip's line to fold it while pointing at a minion -> it stays folded. Click it open, then point at and leave a minion -> it stays open. Clicking a face chip still pans to the token and lights it
- [ ] Rings beside the condition looks: give a minion Weakened and Restrained (any look) and an effect circle (a Draw Steel effect with a duration), then start the summoner's turn and point at that minion -> the mint ring sits under the Restrained ground part (rocks, manacles or net draw over it, not behind it), the Weakened greying still covers the token's own picture and comes off again when the status ends, the effect circle still shows on the Combat card and the ring does not hide it, and taking damage on that minion still plays the hit rock and flash with the ring in place. Remove the statuses -> the token is exactly as Foundry drew it, with only the mint ring while the turn is on
- [ ] Motion: Configure Settings -> Motion -> Calm -> the ring fades in with no swell; Off (or the system's reduced-motion setting) -> it is steady at once and the strip opens with no slide. Leave the cursor still for a minute during a summoner's turn -> the browser's task manager shows no extra GPU use from the rings
- [ ] A summons whose summoner is not in the fight (remove the summoner from the tracker) comes back as its own card with its own turn, as before
- [ ] End the fight with minions still on the map (**End fight**, or delete the combat in the system's tracker) -> the Director gets one box listing them. **Keep them** leaves everything; **Remove their tokens** takes only those tokens off the scene and the actors stay in the Actors tab. A player never sees the box, and it does not appear when no minion is left, when the fight never reached round 1, or after a practice fight. A summons placed on the scene but never added to this fight is not listed
- [ ] **Use Chronicle's Combat tab** off again (reload) -> the system's own tracker is back, with no ribbon and no flourishes

### The Summoner's Minions tab (Draw Steel, Chronicle hero sheet)

Needs a Summoner hero with a circle picked (so it has a portfolio) on the Chronicle hero sheet, and a second player login that owns another hero.

- [ ] Open the Summoner's sheet in each look (the Sheet look button in the title bar) -> a Minions tab sits right after Abilities in every look, in that look's own style. Open a hero of another class -> no Minions tab, and nothing breaks
- [ ] Outside a fight, with no minions out: the chips read the hero's formation (for example "Platoon Formation"), "Minions 0", "Range N · 5 + Reason" (N is 5 plus the hero's Reason) and "Act on your turn"; the Squads area says no minions are out; the Portfolio shows one picture card for every minion in the hero's Call Forth portfolio with "1 each" on signature minions and "3 for 2" style tags on the rest, and the line "Essence N · press a card to call forth"
- [ ] Press a card -> Draw Steel's own Call Forth dialog opens with that minion already picked (if another one is showing, that is a miss to report), asks how many and what to spend, and places the tokens. The Essence goes down by the cost; the Minions tab redraws by itself with the new minions grouped by creature, their Stamina as "x / y Stamina" and a bar with a segment for each minion
- [ ] Add the Summoner and the new minions to a fight (Add who's here) -> the same minions now show as squads with "x / y squad Stamina". Damage the squad -> the bar drains from the right; when it passes a notch Draw Steel asks which minion falls, and after you pick, that face dims and "1 fallen" appears
- [ ] A card the hero can't afford is dimmed and its hover text says it needs more Essence; as a player whose account may not create actors (Foundry's permissions, "Create New Actors" off) every card is dimmed and the hover text says so
- [ ] As the other player (not the owner of the Summoner): the tab shows the chips, the faces and the portfolio, but no Stamina numbers or bars, and pressing a card does nothing

## Character claims

Needs the Player Character Claiming addon on in Chronicle, a character linked to an actor, and two players linked to Chronicle members (Chronicle Sync → Settings → Players). Run as the GM.

- [ ] In Chronicle, assign the character to player A -> within a few seconds A is **Owner** in the actor's Ownership settings, and A can open and edit the sheet; nothing about the ownership is sent back to Chronicle
- [ ] Reassign it to player B -> B is Owner, A is still Owner, and the GM sees one notice saying A still owns it and can be changed in the actor's Ownership settings
- [ ] Unassign it in Chronicle -> Foundry ownership is unchanged
- [ ] Assign it to a member with no Foundry user mapped -> no ownership change, one GM notice that the player has no Foundry user, and Chronicle Sync → Settings → Players shows that member as "Owns a character, not linked"; linking them, pressing **Save**, then reconnecting, gives them Owner
- [ ] Reconnect (or Bring in all) with a claim that is already applied -> no notice and no ownership change
- [ ] A new player with no hero in Foundry: link them (Settings → Players), then in Chronicle claim for them a hero that has no actor, even one made long before the last sync -> within a few seconds an actor of that name appears in the Heroes folder, the player is **Owner**, and in Foundry's **User Configuration** it is their character. Claim one for a player who already owns a hero here -> no actor is made
- [ ] Claim a hero with no actor for a member who is not linked yet -> nothing appears; link them -> the actor appears, owned by them and set as their character. A player whose character the GM already chose keeps it

## Stashes

Needs the Armory addon on in Chronicle, a character linked to an actor, and a player linked to a Chronicle member (Chronicle Sync → Settings → Players).

- [ ] A **Stashes** button is in the title bar of a linked character sheet (players on characters they own, the GM on all); with the Armory off, or on a Chronicle without stash routes, it is absent
- [ ] The window shows the character on the left and a destination on the right, a downtime badge, and Move / History tabs
- [ ] As GM, move an item or an amount of money to another character or a stash -> it happens at once and both sheets update
- [ ] As a player, move something -> "Sent to your GM"; the GM gets a whispered **Stash request** chat card
- [ ] **Approve** on the card -> the card reads "Approved by <name>", the player's window updates and both inventories change; **Turn down** -> "Turned down by <name>" and nothing moves
- [ ] An item moved away from a character in Chronicle disappears from the Foundry sheet; a relation removed any other way only unlinks the Foundry item
- [ ] With no GM connected, a player's move says stashes need the GM to be connected

## Quest Board

Needs a Chronicle with quest boards (a category or a place page with at least one board and a pinned notice) and the GM connected.

- [ ] The Satchel's **Quests** tab shows the boards of the first place with boards, and the drop-down switches places
- [ ] Notices, sticky notes, pinned pages and red strings sit where they do on Chronicle's board; a notice due soon or late says so under it; with more than one board, the arrows turn boards
- [ ] Click a notice -> its quest opens as a paper sheet in the same tab, with **Back to the board**; the GM also sees the ledger under it
- [ ] As GM, tick a step, toggle its eye, change the status -> Chronicle's page shows the same after a refresh; an edit made in Chronicle shows in the open Foundry window without reopening it
- [ ] As GM, **Hand out** with a coin reward and two characters -> each sheet gets its share, with "as a reward for <quest>" in its money history; with an item reward -> the item lands on the chosen character; the ledger reads "Handed out to the party"
- [ ] As a player, the board shows only what Chronicle shows a player: no hidden notices, no hidden steps (a "More steps the party has yet to learn" line instead), no ledger
- [ ] As GM, pin a page players can't see: it reads **Page hidden from players** under it (a notice hidden on its quest page reads **Notice hidden on its quest page**); hover and press the open-lock button -> the mark goes and "Players can see it now." shows. Broken: no mark, or a player's board shows one
- [ ] A journal synced from a Chronicle quest page has an **Open quest** button in its header
- [ ] With no GM connected, a player's board says it needs the GM to be connected

## Crafting

Needs Chronicle's crafting addon on, a character linked to an actor, and a player linked to a Chronicle member (Chronicle Sync → Settings → Players). Have something in the Director's spoils tray on Chronicle (the Crafting page → Put in the tray), one find identified and one not.

- [ ] A **Crafting** button (flask) is in the title bar of a linked character sheet (players on characters they own, the GM on all); with the crafting addon off, or on a Chronicle without crafting routes, it is absent and the Satchel's **Crafting** tab says crafting is off
- [ ] The button opens the Satchel on **Crafting** showing the same block as the hero's Chronicle page: spoils to take, projects in progress, recipes to start
- [ ] As a player, **Take** an identified find -> the result shows under it, the item lands on the Foundry sheet, and the GM gets a whispered line "<hero> (<player>) took …"
- [ ] **Harvest** a find -> the dice and the tier show, the sheet gets what the roll gave, and the GM's whisper says what was rolled
- [ ] **Study it** on an unidentified find -> the test shows; on a pass the find is named for everyone; a second study before the next respite is greyed out with "tries again after the next respite"
- [ ] Start a recipe, then roll it after a respite was logged on Chronicle -> the points go up; a roll that finishes it puts the item on the sheet and the GM gets "finished …"
- [ ] **Work at the bench** says the bench is on Chronicle and links to the hero's page there
- [ ] **Try something new**: pick items, **Try it** -> the result panel shows at once and the sheet loses what was used; broken is an empty box, a "bench is on Chronicle" note in place of the result, or a long wait
- [ ] **Break one down**, then **Help** on a party member's project -> each shows its result panel; the GM is whispered "broke down …", and "helped … finish …" only when the help finished it (broken: no whisper, or an error on the player's tab)
- [ ] Make the window narrow -> the rows stack (name, then chips, then buttons) without overlapping, in light and dark
- [ ] With no GM connected, a player's tab says crafting waits for the GM, and fills in by itself once the GM joins
- [ ] A player cannot reach another player's hero: the tab only ever shows the character they own

### Widgets drawer and default layouts

Needs a synced calendar, the trackers setup above, a GM and a linked player (Mira) on two browsers, and two scenes.

- [ ] Both GM and Mira see a **Widgets drawer** button in the Chronicle tools; a world not connected to Chronicle shows none
- [ ] Click it -> a drawer opens beside the tools with Calendar, Tracker ribbon and Jot notes (the GM's has no Jot notes; with calendar sync off there is no Calendar tile). Click it again, the X, or press Escape -> it closes. Escape while typing in a chat box or the jot panel does not close it
- [ ] Drag the Tracker ribbon tile onto the bottom left of the table -> the ribbon appears there, full size, and the tile shows a coloured left edge. The other browser is not changed
- [ ] Drag Calendar to the top right -> the strip appears there; with the Sky Clock look, the globe goes to the top right corner. Drag Jot notes (Mira) to the middle -> the pen icon moves there
- [ ] Drag the drawer by its title bar -> it moves and stays on screen; close and reopen it, or reload -> it opens where you left it. A press on a tile's Put away or the X is still a click
- [ ] Point at each widget in turn (calendar strip, Sky Clock, small globe, tracker ribbon, jot icon) -> round lock, shrink and x buttons fan out one after another on a short arc into the open table (the small globe and the jot icon have no shrink). Move the pointer onto a button -> the fan stays open. Move away -> it folds back in. Broken: a button off screen, or the fan closing as you reach for it
- [ ] Drag the calendar strip to the far right edge and point at it -> the fan comes off its left end instead. Drag the ribbon to the top of the screen -> its fan points down; at the bottom it points up
- [ ] Hover the calendar strip so it widens -> the fan stays on its right end and moves out with it, never jumping to the other end
- [ ] Click the lock on each widget -> the button shows a closed lock, the grip goes, and dragging the widget does nothing (the Sky Clock still shakes in place). Click it again -> it drags again. Reload -> each lock is remembered for this person only
- [ ] Click a widget's x -> it goes away and a notice (calendar) or the drawer's tile shows it is away; **Put on table** in the drawer brings it back where it was
- [ ] Press Tab until a widget's button has focus -> its fan opens; Tab moves through lock, shrink and x; Enter on the lock keeps focus on the lock. Escape -> the fan closes
- [ ] On a touch screen, tap a widget -> its fan opens (a tap on the calendar date or the jot icon still opens them as before); tap elsewhere -> it folds away
- [ ] Motion set to Calm -> the buttons fade in at their places without travelling; Off -> they simply appear
- [ ] With the drawer open there are no loose x marks over the table any more; each widget's x is on its own fan
- [ ] Reload -> every widget is where it was left. Turning the ribbon on or off in Configure Settings still works and the drawer shows the same state
- [ ] GM, scene A: arrange the ribbon top centre and the calendar bottom right, then **Save for this scene**. Mira, who has not used the drawer on those widgets, sees them move to the same part of her screen when she views scene A, even on a smaller window
- [ ] Mira drags the ribbon somewhere else (by its grip or from the drawer). The GM saves scene A again with a different spot -> Mira's ribbon stays where she put it; her calendar, which she never moved, follows the new default
- [ ] GM: arrange a fight layout, **Save for any fight**, then start a combat on scene A -> Mira's unarranged widgets move to it; end the combat -> they go back to scene A's layout
- [ ] A player who had already dragged the ribbon somewhere before this update keeps that spot when the GM first saves a default
- [ ] With the drawer open, drag an actor from the sidebar onto the canvas -> a token is placed as usual, no widget moves
- [ ] **Clear this scene's** and **Clear the fight's** remove the defaults; nothing moves on Mira's table when they are cleared
- [ ] The GM's own widgets are never moved by a default
- [ ] Motion set to Off: the drawer opens with no animation

### The end-of-combat spoils prompt

Needs a drop list on two creature pages in Chronicle (Crafting → Spoils tab → Edit), their actors in Foundry from creature sync, and a planned encounter with one stage for the second half.

- [ ] Start a combat with both creatures, a third token with no Chronicle page and a player's character. Bring both creatures and the third token to 0 (or mark them defeated), then **End Combat** -> one window "The fight is over" lists both creatures with what their drop lists leave and "1 down"; the token with no page is greyed out; the character is not listed
- [ ] Untick one creature and press **Put in the tray** -> only the ticked one's spoils appear in the players' Satchel → Crafting and on Chronicle's Spoils tab, named "<scene> (Foundry)"; you get a toast and a whispered "Spoils from …" line
- [ ] End another combat and press **Not now** (or close the window) -> nothing appears in the tray
- [ ] Place the encounter from the GM Screen, defeat a creature, and end the combat before its stage starts -> "Is the whole fight over?" asks first; **Hold for the next stage** sends nothing. Start the stage, end the next combat of that encounter -> the spoils window lists the held creature too, counted once even if its token was in both combats
- [ ] Same again, but press **The whole fight is over** -> the spoils window opens at once
- [ ] A campaign with no drop lists, or with the crafting addon off, gets no window when a combat ends
- [ ] With two GMs connected, only one gets the window

## Cut scenes

Needs Chronicle's Cut scenes add-on on with one saved scene (Chronicle → the campaign → Cut scenes → New scene), a GM client and two player clients each linked to a Chronicle member (Chronicle Sync → Settings → Players), and a third linked player who is not logged in to Foundry.

- [ ] Before anything is shown, a player's Satchel has a **Cut scenes** tab once the GM has connected; with the add-on off it has no such tab
- [ ] In Chronicle, open the scene → **Show to…**, tick the first player only, **Show** -> that player's Foundry goes dark full screen and plays the scene over the canvas; the second player's Foundry and the GM's do not change
- [ ] On the player's screen, Esc or the small close control ends it after about 2 seconds; with **Ending: tap**, a quiet **Close** appears once the last layer has finished
- [ ] Show it again to both players, then press **Stop** on the "Showing to …" row in Chronicle -> both takeovers end at once
- [ ] Chronicle Sync → Overview's activity shows a line "Cut scene "…": 2 in Foundry now, 0 away, …"
- [ ] Show a scene to the player who is not logged in, then log them in within two minutes -> it plays when their Foundry finishes loading. Past two minutes it does not play, but it is in their Satchel → **Cut scenes**
- [ ] A player's Satchel → **Cut scenes** lists each scene shown to them with "Until <time>" and **Watch again**; **Watch again** plays it full screen; a scene shown to the other player only is not listed
- [ ] Show a scene with rewatch **1 hour**; after the hour the row disappears from an open Satchel without reopening it
- [ ] Log the GM out: a player's Cut scenes tab says the GM isn't connected and still lists the scenes shown to them this session, and **Watch again** still plays them; log the GM back in -> the full list fills in by itself
- [ ] A player not linked to a Chronicle member sees "Not linked to Chronicle yet" on the tab
- [ ] Set Configure Settings → Chronicle Sync → Motion to **Calm** on a player and show a scene -> no drifting particles; the layers fade in place
- [ ] In the player's browser console, `game.journal.contents.some(j => JSON.stringify(j.flags).includes("Something"))` is `false` (use a word from the scene's text): nothing of a scene is saved in the world

## Satchel and notebook

- [ ] Every user (GM and players) has an **Open my Satchel** button (briefcase) in the Chronicle scene controls and a **Jot notes** tab in the bottom-right corner while the world is connected to Chronicle
- [ ] The Satchel opens on the tab it was last left on; **Notebook**, **Quests** and **Stash** switch without reloading the notebook frame
- [ ] A player's **Stash** tab shows their character's Stashes window (move, history, report a problem); a player with no Chronicle character, and the GM, see a line saying where to look instead
- [ ] First use: **Connect to Chronicle** opens Chronicle's Allow window; **Allow** closes it and the player's own Journal appears in the frame
- [ ] A player whose Foundry user is not matched to a Chronicle member sees the "hasn't matched your Foundry login" message; one who allows with a different Chronicle account sees the "isn't the one your GM matched" message
- [ ] Jot notes is a round pen icon near the bottom right. Drag it quickly in circles -> it stays under the pointer with no trailing; release and reload -> it is where you left it. A plain click opens and closes the notes, and the icon is filled while they are open. Dragging the notes panel by its bar also keeps up with the pointer
- [ ] Open a Chronicle-linked journal, then the Jot notes icon -> the jots follow the page in view; opening another linked journal moves them
- [ ] As Mira, with no sheet open and no token selected, open Jot notes -> the bottom has a "Write a jot" line and under it "Jot on" and her hero's name, "· your hero". Select a synced creature's token -> the name changes to that creature, "· your selected token". Open a linked journal -> it changes to that page, "· the open sheet"; close it -> back to the token
- [ ] Type a line and press Enter -> it appears in the list (under All my jots, "on <page>") and the line empties; in Chronicle, that page's Jot notes show it. With the This page tab open and the jot filed on another page, a message says where it went
- [ ] Click the page name -> a small search opens above the line with Recent pages; type two letters, pick a page -> the name changes to it and the cursor is back in the line. Escape closes the search. Typing a single letter such as J in the line never triggers a Foundry shortcut
- [ ] Give the scene a notes journal that is linked to a Chronicle page Mira can't see, with no token selected and no hero -> the line says "choose a page", and pressing Enter with words in it opens the search and keeps the words
- [ ] Drag the Jot notes icon somewhere else -> it moves and stays closed or open as it was; a plain click still opens and closes it. Drag the open panel by the slim bar on its top edge -> it moves, even across the notebook window; the X closes it. Reload Foundry -> both are where you left them
- [ ] Disconnect the player in Chronicle -> the frame shows "no longer accepts this connection" with a Connect button
- [ ] The old "Chronicle Notes" journal folder, if the world had one, is moved into "Chronicle: removed" on the GM's world load and nothing in it is deleted

## Rules at hand (Draw Steel)

- [ ] Connect as the GM, then open a Draw Steel monster's sheet (a Human Brawler from the monster compendium) -> a book icon sits in the sheet's header, before the close button
- [ ] Press it -> a drawer opens along the sheet's right edge: "Rules at hand · Human Brawler", then M < 2, Grabbed, Escape Grab, 1 Malice and Concealment, one line each. Broken: no icon, an empty drawer, or Size and Speed listed
- [ ] Press Grabbed -> the whole rule unfolds under its line; press again -> it folds. Escape closes the drawer and puts focus back on the icon
- [ ] Log in as a player who owns a hero -> the same icon and drawer on the hero sheet, with no API key on that client
- [ ] Light and dark interface -> the drawer follows the sheet's colours

## Import Wizard

- [ ] Chronicle Sync → Settings → Connection -> **Setup Wizard** shows a six-step wizard inside the Chronicle Sync window (no second window): Connect, Scan, Types, Tags, Characters, Review; there are no maps or calendar steps. The Connect step fills in its checks (connection, page types, game system) on its own
- [ ] In a world with no connection, Chronicle Sync opens on "Set up Chronicle in this world" with the five steps listed and the connect-line field below. Paste a connect line and press **Connect and continue**: the wizard opens in the same window. **Skip setup** returns to the four sections and the wizard does not reappear on the next open
- [ ] Tags and Characters steps are skipped when tags are unavailable or no game system matched
- [ ] Review lists what will be created; running it creates the pages and marks the wizard completed

## Problem reports (privacy, module #94)

Needs a GM client and a player client, on each of Foundry v12, v13 and v14.

- [ ] As a player, open a character's Stashes window, click "Report a problem", send text: "Sent to your GM"; the GM sees "{name} reported a problem" and the Problems badge goes up
- [ ] In the GM's Journal sidebar there is no "Chronicle: problem reports" entry
- [ ] In the player's browser console, `game.journal.find(j => j.getFlag("chronicle-sync", "problemReportsStore"))` returns `undefined`, and `game.journal.contents.some(j => j.name.includes("problem reports"))` is `false`
- [ ] As the GM, the same first console line returns the entry, and its `flags["chronicle-sync"].reports` lists the report
- [ ] Reload the GM client: the report is still there and no second entry was made
- [ ] The entry does not appear in the Import wizard's journal list or the dashboard's journals that are only in Foundry, and nothing was pushed to Chronicle

## Error Recovery

- [ ] Invalid API key shows clear error message
- [ ] Network timeout during sync doesn't corrupt state
- [ ] A Chronicle that stops answering mid-request: the request gives up after 30 seconds and later changes still sync
- [ ] If the first sync after connecting fails, it is tried again by itself within 30 seconds, with no reload
- [ ] Partial sync failure (one page fails) doesn't block others
- [ ] A Chronicle restart reconnects without a reload
- [ ] A failed Foundry→Chronicle push (Chronicle down) shows a `ui.notifications.warn` to the GM and an error-log row; journal updates are queued and re-pushed on reconnect

### Catch-up after a closed world
- [ ] Close Foundry, edit a page and a character in Chronicle, change a character's inventory there, then reopen the world -> the page, the character and the inventory change appear without Sync all again
- [ ] Delete a page in Chronicle while Foundry is closed, then reopen -> its journal is set aside in the "Chronicle: removed" folder, not deleted
- [ ] Against an older Chronicle with no change feed, reopening still catches up (a full rescan; slower)
- [ ] Remove a "Has Item" relation in Chronicle -> the Foundry item is unlinked from Chronicle but not deleted from the character

### Reconnect catch-up
Edits made on Chronicle while Foundry was disconnected arrive after reconnect, without a world reload.
- [ ] Disconnect (stop Chronicle or pull the network) until the status pill goes red/yellow, then rename a page or change its content in Chronicle
- [ ] Reconnect: after about 3 s the change appears in Foundry with no reload, and the activity log reads "Reconnected — fetched again the changes made during the disconnect"
- [ ] Rapid disconnect/reconnect cycles trigger one catch-up once the link settles, not one per reconnect

## Sync Dashboard

The Chronicle Sync window is a left rail of four sections: Overview, Linked
(Pages, Characters, Maps, Shops and Calendar panes), Problems (Health,
Player reports and History panes) and Settings (at the foot, set apart).

### Access
- [ ] Open each Chronicle group in the scene controls (Chronicle Sync, Director; a player's Chronicle): no button in it looks pressed, and only its buttons appear (no blank slot). Press Chronicle Sync → dashboard opens; press it again after closing → opens again. Click Tokens, then back to the Chronicle group → nothing opens on its own
- [ ] Click the sidebar status indicator (when connected) or the Chronicle Sync button in the scene controls → dashboard opens (GM only); right-click on the indicator opens it even when disconnected; clicking while disconnected tries to reconnect
- [ ] With URL, key or campaign ID missing, the window shows "Set up Chronicle in this world", the five steps with Connect current, and one **Connect line** field with the cursor in it; no rail, no tabs, no Save or Test connection button
- [ ] Paste a connect line (Chronicle: your campaign → Manage → Foundry → Connection) → after a moment "Chronicle answers", "Key accepted", "Campaign found" and the game system line tick by themselves and **Connect and continue** turns on. A wrong key shows a cross with what to do, and the button stays off. Typing "hello" shows "That is not a connect line", and the line is never shown back
- [ ] **Connect and continue** → the window goes straight on to the Scan step with no reload (or, if the connection cannot start at once, a notice asks for one reload and the setup opens after it)
- [ ] **Enter details by hand**: fill address, key and campaign → nothing is checked while you type; leaving a field or pressing **Connect and continue** runs the same checks, and it connects only when they pass
- [ ] It opens to the last-active section and pane; an unknown saved tab falls back to Overview, and a tab saved by an older version opens where its content now lives (Maps → Linked, Maps; Diagnostics → Problems; Status → Problems, Health; Issues → Linked, Characters)
- [ ] Configure Settings → Chronicle Sync → **Open Chronicle Sync settings** opens the window at Settings (or brings it forward there)
- [ ] Settings: change a field, let the window re-render (e.g. a player sends a report) → the change is still there; **Undo changes** puts the saved values back; **Save** saves and says so; arrow keys move along every pane strip
- [ ] A tab that fails to load shows a "Some data failed to load" banner naming the tab, with **Retry**

### Tabs
Details for Characters, Maps, Shops and Calendar are under their own sections.
- [ ] **Overview:** connection banner (green/yellow/red) with **Reconnect** when not connected; stat tiles (Pages in sync, Characters in sync n/total, Maps Linked) each jump to their tab; "Needs Attention" lists only real problems, each row jumping to the fixing tab, or says "Everything's in sync"; **Sync Everything Now**, **Problems** and **Refresh** work; below: the GM-only note when any were hidden, last sync time, Recent Activity, **Clear Log**
- [ ] **Pages:** a search box, then the list's commands as plain words (Bring in all (n), Send all (n), Sync all again, New type, and Select at the far end), then one small-caps heading per type with a count line ("3 in sync, 1 only in Chronicle"). Each row: a dot, the name, a lock only when the page is hidden from players, a state word, at most one button, and a ⋯ menu
- [ ] Type in the search box → rows filter as you type, the cursor stays in the box, types with no match disappear, a folded type shows its matches, and "No pages match that search." shows when nothing does; Escape clears it
- [ ] Click a type's name → its rows fold away (and stay folded after a reload); its ⋯ menu offers "Turn sync off for this type" and folding. With sync off for a type the count line reads "9 pages, sync off for this type"
- [ ] A row's ⋯ menu: **Sync this page again**, **Show to players** / **Hide from players**, **Turn sync off for this page**, **Copy details for help**. Arrow keys move through it, Escape closes it and returns to the ⋯ button, a click elsewhere closes it
- [ ] **Select** → checkboxes appear with "Select all shown", Change type, Show to players, Hide from players and Delete; they stay greyed until a page is ticked; **Done selecting** leaves and forgets the ticks
- [ ] Self-fixing: edit a page in Chronicle while Foundry is closed to it (stop the world's connection, or edit a page whose live update was missed), then open Chronicle Sync → the row reads "Catching up…" and then "In sync" without a click, and Recent Activity says pages were brought up to date. A page with sync off is left alone
- [ ] Self-fixing: with Chronicle unreachable, edit a synced journal → its row reads "Waiting to send" with **Send now**; once Chronicle is back it sends by itself. A page that will not sync reads "Couldn't sync" in red, its reason shows on hover, and **Try again** retries it
- [ ] One side only, Chronicle: make a page in Chronicle while Foundry is closed, then open Chronicle Sync → Linked → Pages → its row reads "Bringing in…" and then "In sync" without a click, and the journal exists. With sync off for the page or its type it reads "Only in Chronicle, sync off" with **Bring in** and stays out
- [ ] One side only, Foundry: with Chronicle unreachable, make a journal with some text; reconnect and open the list → under "Only in Foundry" its row reads "Sending…", then it moves up among the pages as "In sync", the page in Chronicle has the text, and a notice says how many journals were sent. A journal hidden from players arrives in Chronicle hidden from players
- [ ] Held back: a journal in "Chronicle: removed" reads "Set aside" and is never sent by itself; a journal's ⋯ menu → **Turn sync off for this journal** → it reads "Sync off", has no Send button, and stays in Foundry; **Turn sync on for this journal** → it is sent
- [ ] Same name: make a journal named like a Chronicle page that has no journal → neither is copied; both rows read "Same name in Foundry" / "Same name in Chronicle" with **Link**. **Link** asks first and says whose text is kept (what Settings' conflict choice picks); Yes → one row, "In sync", with that text on both sides; No → nothing changes. A journal named like a page that already has a journal reads "Same name in Chronicle" with **Send** and is sent only when pressed
- [ ] A send that fails reads "Couldn't send" in red with the reason on hover and **Try again**; it is not retried by itself until **Check again** or the window is reopened
- [ ] Maps and calendar notes are not listed under "Only in Foundry"
- [ ] Settings → Sync: turn **Sync changes as they happen** off → nothing in the list moves by itself and a line above it says why; set Pages to **From Chronicle** → pages are still brought in, journals are not sent, and the line says so; **From Foundry** → the reverse
- [ ] **Bring in all** and **Send all** ask first, name what they leave out (sync off, set aside, same name, characters), and their counts leave those out too
- [ ] **Copy details for help** → the clipboard holds the page's name, ids, versions, state and its recent errors, and none of the page's text and no key; the same on a journal's ⋯ menu
- [ ] At the foot: "This list was read from Chronicle at HH:MM." with **Check again**; closing and reopening the window also reads it again
- [ ] **Characters:** a "Needs a match" list comes first when any character can't be matched (the rail shows its count); each row offers "Match to existing…" with **Match**, and **Create new**, and resolving a row links it and removes it
- [ ] **Calendar**, **Shops**, **Maps:** as in their sections; the Calendar pane explains why when sync is off, no calendar exists, or it is rebuilding or unreachable; Shops empty states say whether the "Shop" type is missing or has no shops
- [ ] **Problems:** Health / Player reports / History switch; the badge counts new player reports. Health: a checklist of plain sentences, problems first (changes waiting to be sent, recent errors, dice, connection, game system, sheet fields), each with at most one action in plain words; "Show them" lists the waiting changes with **Send them now**; **Copy a report for help** copies the diagnostic report; a closed **For troubleshooting** drawer holds Game System, Connection counts, Field Mapping, Sync Capability (pick an actor; **Copy** report and JSON), Dice detail, the Error Log and System Debug Export, and stays open across a redraw once opened
- [ ] Vendored copies: connected to a Chronicle that serves the same shop room, cut scene, sky and crafting files as this module -> Problems → Health has no "doesn't match your Chronicle" row, and **Copy a report for help** says "Vendored Chronicle files: match". On a Chronicle with a different shop room -> a warn row "This module's shop room doesn't match your Chronicle" suggests updating the module, or Chronicle if the module is already the newest. On a Chronicle without the check -> no row, no new entry in the error log, and the report says "not reported by this Chronicle"

### Layout Persistence
- [ ] Switch to Linked → Maps, close the window, reopen -> Linked → Maps still open
- [ ] Collapse a page type group, reload Foundry -> group still collapsed
- [ ] A different browser/user has independent layout preferences (they are client settings)

### Page Type Creation
- [ ] "New type" shows among the Pages list's commands
- [ ] Click -> Dialog with name, plural name, icon and color fields
- [ ] Submit with name "Quest" -> type created, dashboard refreshes
- [ ] New type appears in select mode's "Change type" dropdown
- [ ] Cancel/close without name -> no API call, no errors

### Settings (in Chronicle Sync)
- [ ] Configure Settings shows Chronicle's button and only the calendar strip, Motion and temperature unit; the button opens Chronicle Sync at Settings, with panes Connection, What syncs, Calendar, Players and Advanced (GM only)
- [ ] **Players:** one row per Chronicle member with a Linked / Not linked badge and a Foundry player dropdown; change one, press **Save**, reopen -> the change stuck and the other links are unchanged; **Fetch members again** re-reads the list
- [ ] **What syncs:** the new-journal page type lists Chronicle's page types; pick one, **Save**, then make a journal in Foundry -> the Chronicle page has that type
- [ ] **Connection:** **Setup Wizard** shows the import wizard in the same window; the API key field is always empty, with "Saved in this browser" when a key exists
- [ ] Overview -> "campaign member(s) not mapped" opens Settings → Players
- [ ] Delete a synced page in Chronicle -> its journal moves to "Chronicle: removed", and Overview shows "1 page removed in Chronicle was set aside"; the row opens Linked → Pages, where the journal is listed as Set aside with Send and Delete
- [ ] A dashboard last left on the old Config or Members tab opens on Overview

### Test Connection (Multi-step, Chronicle Sync → Settings → Connection)
- [ ] Test with valid config -> Shows: API reachable ✓, Auth OK ✓, Campaign ✓, System match ✓
- [ ] Test with wrong URL -> "Unreachable: Chronicle not responding at {url}"
- [ ] Test with wrong API key -> "Auth failed: API key invalid or revoked"
- [ ] Test with wrong campaign ID -> "Campaign not found"
- [ ] Test with CORS issue -> Shows origin URL and whitelist instructions
- [ ] Test with system not matched -> Shows available foundry_system_ids

### Problems
- [ ] Health metrics: Uptime, API OK, API Errors, Reconnects, Last Success, Last Error
- [ ] Error log: recent errors (up to 50) with timestamp, method, path, status
- [ ] Retry queue: failed writes queued and processed on reconnect (Problems → Health → Pending Retries drains to 0)
- [ ] Activity log: recent sync actions (up to 100 kept, newest first) with color-coded type icons
- [ ] Problems → Health → **Copy Diagnostic Bundle** puts a Markdown report (versions, connection health, sync state, field mapping, recent activity and errors) on the clipboard; it contains no API key
- [ ] Clear log button resets the Overview's recent activity
- [ ] Reconnect button (Overview, when disconnected) triggers manual WebSocket reconnection

## Dice mat

- [ ] Open the Dice mat from the scene controls: rows under the mat read Roll, Detail, Finish, Mat, Your tray, Others' dice. Press Flat paper: the mat turns to paper and Finish and Mat go away
- [ ] On Detailed, pick **Oak** under Finish and **Oxblood leather** under Mat (the list is grouped Tabletop, Storybook, Otherworldly): the mat changes at once, in light and dark, and Configure Settings shows the same two choices. Broken: the mat stays green, or a list holds only Paper
- [ ] Pick d10 twice and + twice, press Roll: a "2d10 + 2" roll appears in chat in your roll mode; with the world connected and the roll public, its dice land on the mat in front of a tower at the bottom edge whose roof is your tag colour
- [ ] As a player, set Your tray to Bowl, then roll publicly: on the GM's mat that player's seat shows a bowl rimmed in their colour. Turn Others' dice off: other people's seats and dice go away, yours stays
- [ ] Click into the chat box and type "r": nothing rolls. Click a die button on the mat and press R: it rolls

## Companions and riding (Draw Steel)

Needs a creature page that players can see, owned by a player whose user is assigned a hero, with its actor in Foundry (Add to Foundry on the page), and a creature of size 2 or more on the scene.

- [ ] As that player, right-click your hero's token -> a paw button "Bring out <name>"; press it -> the companion appears in the free square to the hero's right (or the nearest free one), even when players may not create tokens
- [ ] Right-click the hero again -> "Tuck away <name>" removes it; another player sees neither button on your hero
- [ ] A Tiny companion sits in one square drawn at half size
- [ ] Companion sheet: as the GM, open a companion's actor (Actors tab -> its sheet menu -> Chronicle NPC and monster sheet) -> the same creature sheet as any monster, with a small line under the Stamina bar reading "Spends <hero>'s Recoveries" (heart icon), no EV and, for the GM, no Malice box. Working: those two things are gone and the line shows the hero's name. Broken: EV or Malice still showing, or no line. A creature that is not a companion still shows EV and Malice and no such line. "Maximum follows <hero>" is not shown for these companions (their maximum is the page's own number); that line appears only for a companion whose maximum the data ties to the hero
- [ ] Move your hero next to the size 2 mount and right-click -> "Mount <mount>"; press it -> your token sits smaller on the mount's top-left square, drawn above the mount
- [ ] Move the mount -> the rider moves with it, on every client
- [ ] Right-click the rider or the mount -> "Dismount <rider>" puts the rider on a free square beside the mount at its full size again; dragging the rider off on its own also climbs down
- [ ] As a player, bring out a companion with no free square nearby -> you (not only the GM) see "There is no free square near the hero"
- [ ] A Medium hero gets no Mount button next to a Medium creature; deleting the mount leaves the rider on the map, no longer riding
## Montages (Draw Steel)
Needs Chronicle with the tests routes (keyxmakerx/Chronicle#3200) and a page with a Tests block holding a montage.
- [ ] As the GM, press **Montage** in the scene controls: the form lists the page's montages only. Pick one, leave "The hero says what they try" and the road look, press Start and click a spot on the map: a dashed road runs from the party to that spot
- [ ] As a player whose hero's turn it is, a ring sweeps round their portrait and a prompt asks what they try. Type it and pick a characteristic: the GM sees it in a stack, sets easy/medium/hard and sends it back; the player's Roll button rolls in chat as normal
- [ ] The roll lands by itself: the road lights a segment (or the bar fills) and the Chronicle Tests block's count moves by one, with the roll in its log. Rolling the same chat message again, or a player rolling for a hero they don't own, counts nothing
- [ ] Reach the success limit: an ending banner shows total success with the Victories; press Record and the Chronicle block shows the result
- [ ] Start one with "Everyone at once" and the bar: every hero gets a prompt together. Close Foundry for a player mid-montage and reopen: the state is the same
