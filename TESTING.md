# Foundry VTT Sync Module - E2E Testing Checklist

Live checks for a real Foundry VTT v14 world with Chronicle Sync installed and
a running Chronicle beside it.

Automated checks need no Foundry: `node --test tools/test-*.mjs` from the repo
root.

Some files are copied from Chronicle. With `CHRONICLE_DIR=../Chronicle` set,
the same tests also compare each copy with Chronicle's byte for byte. When one
differs, `CHRONICLE_DIR=../Chronicle node tools/refresh-vendor.mjs` copies them
again.

"Chronicle Sync" below is the module's main window, opened from the scene controls.

## Prerequisites

- [ ] Chronicle runs and has an API key for the campaign (Read, Write and Sync)
- [ ] Chronicle Sync → Settings → Connection is filled in, by connect line or by hand (address, API key, campaign)
- [ ] Chronicle Sync → Settings → What syncs: "Sync is on" is ticked

## Connection & Status

- [ ] Watch the status dot -> green when connected, yellow while reconnecting, red when not. Before anything is set up it says **Not set up**, and a click opens the settings
- [ ] Hover the dot while connected -> the tooltip says when the last change came from Chronicle, or that none has since connecting; the time moves on between hovers
- [ ] Stop Chronicle for 30 seconds and edit a journal, then start it -> "Connection lost…", then "Reconnected.", and the edit reaches Chronicle by itself
- [ ] Settings → Connection: change the API key to a wrong one and Save -> no reload is asked; Test connection runs by itself and shows the key refused. Put the right key back and Save -> the steps and the dot turn green without a reload
- [ ] On a world that was never connected, paste a connect line and Save -> journals come in without a reload
- [ ] Change the campaign to another one and Save -> a toast asks you to reload Foundry to switch
- [ ] Settings → Advanced → When both sides changed: pick each choice -> a line under it says which edit is replaced. Edit one journal on both sides with "Newest wins" -> no toast; Problems → History shows the conflict and the side kept. With the other two -> a toast names both

## Motion

- [ ] Configure Settings → Chronicle Sync → Motion offers Full, Calm and Off -> with the computer's reduce motion on, a new client starts on Calm
- [ ] Full -> Chronicle Sync grows out of the button that opened it, a new section or settings tab settles in, Test connection's checks appear one after another
- [ ] Calm -> each is a short fade, and Table tools fades in instead of rolling its die. Off -> everything appears at once and nothing in a Chronicle window moves
- [ ] Computer's reduce motion on, Motion on Calm -> Foundry's own windows and other modules animate as they would without Chronicle

## Keyboard shortcuts

- [ ] As the GM, open Configure Controls → Chronicle Sync -> nine shortcuts are listed: Open Chronicle Sync, Open the GM Screen (Chronicle's DM Screen), Open my Satchel, the calendar, token art on hover, the tracker ribbon, the weather at the edges, Quick roll a table and Find a rule. Only the last two have a key ("/")
- [ ] As a player, look at the same list -> Open Chronicle Sync, Open the GM Screen and Quick roll a table are not there
- [ ] Give Open Chronicle Sync a key and press it as the GM -> the window opens. Give Open my Satchel a key and press it while not connected -> nothing opens, and Foundry's own use of that key still works

## Shared rolls

- [ ] As a player whose hero is linked to a Foundry actor, open the hero's page in Chronicle, press Might, then Roll -> Foundry chat shows the roll under the hero's name and portrait (the token's, when it is on the scene)
- [ ] Roll from the Table tab's power roll line, and as the GM from a player's hero page -> the hero speaks. A plain d20 from the Table, or a hero with no linked actor -> the player's name
- [ ] In Chronicle, play a fate card on a power roll that is already in Foundry's chat -> the same message changes to the new dice and total, with the card's line under its label. No second message, and no dice thrown again

## Fight records

- [ ] As the GM, connected, play a real fight (not practice): use an ability, deal damage, put a condition on a hero, reload Foundry halfway, end the fight. Ask the campaign AI "what happened in the last fight?" -> it names who did what to whom, the damage, the condition and who won, from before the reload too
- [ ] Run a practice fight, or a fight with Settings → What syncs → Fight records off -> the AI knows nothing of it
- [ ] Make a whispered or blind roll and use a hidden creature in the fight -> the roll is not in the account, and the hidden creature is not named to a player asking the AI

## Chronicle's thrown dice

- [ ] Configure Settings → Chronicle Sync → Thrown dice on a new client -> "Chronicle's dice", with or without Dice So Nice installed
- [ ] Roll `/r 2d10` as GM and as a player -> Chronicle's dice fly across the screen in your Chronicle set, and Dice So Nice throws nothing for that roll
- [ ] In a Draw Steel world, roll until the two d10 show a natural 19 or 20 -> the crit effect plays. Turn "Crit animations" off -> it doesn't
- [ ] Roll from Chronicle's Table -> Foundry throws it in the roller's set, with the crit Chronicle showed
- [ ] As a matched player, pick your own dice in Chronicle (My dice), reload Foundry as the GM, then roll as that player -> their own set and colour. A player with no pick gets the campaign's
- [ ] Set the campaign's dice to Vampire and roll in Foundry until an ability crits -> the crit plays after a short pause at most, and it is the same one Chronicle's open Table plays as the roll arrives there. With Chronicle stopped, the dice still fly within about 3 seconds
- [ ] Whisper a roll to the GM -> the GM sees dice, another player sees none. Pick "No 3D dice" -> only the chat card, and Dice So Nice throws nothing either
- [ ] In Chronicle pick Polished stones, then Spellglass, and roll in Foundry -> painted stone, then a flame inside, never a plain colour. The Dice mat on Detailed throws 3D dice too
- [ ] Turn hardware acceleration off in Chrome and roll -> one toast says Chronicle's 3D dice couldn't start, once per session, and rolls still show in chat

## Journal Sync (Pages)

### Chronicle -> Foundry
- [ ] Create a page in Chronicle -> a journal entry appears; rename the page or edit its text -> the journal follows
- [ ] In a page's text add a checklist with one item ticked, a link to a note and a mention of a Foundry scene -> the journal shows boxes with one tick. For the GM the note opens in a new tab and the scene's name opens that scene; for a player both are plain words
- [ ] Open a page whose fields hold a calendar date, a link to another page and a list -> the panel beside the page shows the month's name, the other page's name as a link, and the list's names. Broken: a long id, `1043-3-22`, or text starting with `[{`
- [ ] Make the page private, then public again -> players lose the journal, then get it back
- [ ] Delete the page -> the journal is kept, unlinked, in the "Chronicle: removed" folder. It is never deleted

### Foundry -> Chronicle
- [ ] Create a journal entry -> a page appears in Chronicle; rename it or edit its text -> the page follows
- [ ] Delete a linked journal -> asked "Delete in Chronicle too?", once also for several at a time. No keeps the page, Yes deletes it
- [ ] After No, look at Chronicle Sync → Linked → Pages -> the page reads "Only in Chronicle, sync off" and does not come back by itself; its **Bring in** button brings it back and turns its sync on again
- [ ] Clear all the text of a linked journal -> the page's text is empty too. Right-click it, Duplicate -> a second page appears in Chronicle, and editing the copy changes only that page
- [ ] As a player whose Chronicle member may edit the page, edit the linked journal's text -> with a GM in the game, the Chronicle page updates
- [ ] As a player who may not edit the page in Chronicle, or on a page with GM-only text, make the same edit -> nothing changes in Chronicle and the GM gets one notice saying why

### A player's own creates, and the GM card for the rest
Needs a player client matched to a Chronicle member (Settings → Players), a GM in the game, and a Chronicle with a Trash.
- [ ] As the player, create a journal -> a page appears in Chronicle, no card. Its type is the one in Settings → What syncs → "New Foundry journals go to Chronicle as", else the first type that isn't a character type
- [ ] As the player, delete that journal -> the page moves to the campaign's Trash with no card and no question; Restore brings it back
- [ ] As the player, create an actor -> a character page appears; with Player Character Claiming on, it is assigned to that player
- [ ] As the player, delete a character they claimed in Chronicle -> it goes to the Trash with no card. Delete one they have not claimed -> a card only the GM sees, with Send to Chronicle and Not now
- [ ] As the player, drag an item linked to a page they can see onto their own claimed character -> the item is on the character's page, no card
- [ ] Drag it onto someone else's character, or remove one there -> a card like "Mira added Rope to Sela"; nothing changes in Chronicle until Send, then the card reads "Sent by you". Not now -> "Left alone by you"
- [ ] Drag an item linked to a GM-only page -> nothing is sent and no card appears
- [ ] As a player, post a chat message that copies the card's markup -> its buttons work for nobody

### A player's hero picks (security)
Needs a Draw Steel world, a hero claimed by the player in Chronicle, and a class the campaign marks "Not here" for that player.
- [ ] As that player, drag the blocked class onto the hero, then change Stamina -> Chronicle takes the Stamina and keeps the old class; the GM gets one notice saying why; the class item stays in Foundry. Change Stamina again -> no second notice
- [ ] As the same player, use an allowed class -> it reaches Chronicle, with no notice

### Multi-Page Sync
- [ ] Sync a page with large headings -> the journal has one page per heading, named after it, and text above the first heading is a page called "Overview"
- [ ] Sync a page without headings -> one page called "Content". Add, rename and remove headings in Chronicle -> the journal's pages follow
- [ ] Edit a journal with several pages in Foundry -> Chronicle has all of them in one text, in order

### Blocks the layout keeps for the Director

- [ ] In Chronicle, set a category's Entry block to Director only -> in Foundry the page's journal shows the player nothing of the text, and the GM reads it in a secret block
- [ ] As GM, add a line under that secret block -> Chronicle has its own text unchanged plus the line
- [ ] Set the Picture block to Director only -> the journal's Image page and the actor's picture go, and its map token shows a letter to the player
- [ ] Show the blocks again -> text and pictures come back without a manual sync

### GM-only text and pictures
Needs a player client that can see the journal but does not own its page.
- [ ] In Chronicle, mark a sentence inside a paragraph as GM-only -> the GM sees it in a secret block in Foundry; the player's view has no trace of it
- [ ] Add a GM-only picture in Chronicle -> it is in a secret block for the GM and absent for the player
- [ ] As GM, edit a normal sentence next to the secret block and save -> in Chronicle the secret text is still GM-only and the paragraph still reads as one
- [ ] As GM, wrap a new line in a Foundry secret block and save -> Chronicle shows it as GM-only text

### Player avatars
- [ ] Match a Chronicle member who has a profile picture to a Foundry user and connect -> that user's avatar shows the picture
- [ ] Change the picture in Chronicle, then Settings → Players → Fetch members again -> the avatar follows. Remove it and fetch again -> the default avatar
- [ ] Set a different avatar in Foundry yourself -> a later picture change in Chronicle leaves it alone

### Permission Sync
- [ ] Sync a private page and a public page -> a player sees only the public one's journal
- [ ] Give a page custom visibility that includes players -> they see the journal. Take players out -> they don't. Share it with one member linked under Settings → Players -> only that player sees it. Share it with one who isn't linked -> no player gains access
- [ ] Change a journal's ownership in Foundry -> the page's visibility in Chronicle follows
- [ ] Stop Chronicle while a page with custom visibility syncs -> the journal is GM-only and a toast says it was kept that way. Broken: a player can open it

### Visibility Settings (Chronicle Sync → Settings → Players)
- [ ] "Hide GM-only pages from players" on (the default) -> players can't see a GM-only page's journal
- [ ] Turn it off and edit that page in Chronicle -> players now see it at the "New journals: Players can" level. Turn it back on and edit again -> they lose it
- [ ] Set "Players can" to Edit them -> players can edit a public page's journal. Set it to Not see them -> public pages arrive GM-only
- [ ] Turn "Follow Chronicle's visibility" off -> changing who sees a page in Chronicle no longer changes the journal

### Edge Cases
- [ ] Edit a journal several times quickly, and a page in Chronicle -> one page with the last text, each change arrives once, and History shows none bouncing back
- [ ] With Monk's Enhanced Journal active, edit a synced journal -> text syncs both ways

## Map Sync (Journal Map Viewer)

Each Chronicle map becomes a journal entry in the "Chronicle Maps" folder,
drawn by the Chronicle Map Viewer. Drawings, tokens, layers and fog are
read-only in Foundry; the GM can edit markers. Needs Maps on under Settings →
What syncs, and a campaign map with a picture, markers (some for everyone, one
GM-only), a drawing, a token and a fog region.

### Bring maps in
- [ ] Chronicle Sync → Linked → Maps → **Sync all maps again** -> every Chronicle map is listed with an **Open in Foundry** button, and its count badge names markers, drawings and tokens on hover. Press it twice -> no duplicate journals or folders
- [ ] **Open Chronicle Maps Folder** -> the folder is shown in the Journal sidebar. The summary row shows In Foundry, Open viewers and Last sync (not "never")
- [ ] **Open in Foundry** -> the map opens with its overlays and a zoom % in the bottom corner. The external-link icon on a row opens the map in Chronicle
- [ ] After syncing, wait 20 minutes, then open a map as a player who never opened it -> the picture shows
- [ ] Share a map's journal with a player and copy the picture's address (it ends in `chronicle-media/…`). Add a shadow to the map in Chronicle, then open that address in a private browser window -> a blank page or one clear pixel. Broken: the full map still shows
- [ ] Copy the picture's address from a map no player can open -> it is a Chronicle link (`/media/…`), not a `chronicle-media` file

### Chronicle -> Foundry (viewer open)
- [ ] Create, move, rename and delete a marker in Chronicle's map editor -> the open viewer follows each within a few seconds
- [ ] Add drawings and a token, move them, hide a layer and change the layer order -> the viewer follows. The token has its picture, an HP bar when it has HP, and its name when labels are on
- [ ] Place a pin in Foundry on a map, then delete the map in Chronicle -> the journal is kept with "(archived)" in its name and your pins, and a notice says so. Delete a map without pins of yours -> its journal moves to "Chronicle: removed"

### Foundry -> Chronicle (GM, markers only)
- [ ] Toolbar → **Place Chronicle marker**, click the map, fill in name, category, description and visibility, **Create** -> the marker appears in Chronicle
- [ ] Right-click a Chronicle marker, change its name and category in Configure Chronicle Marker, Save -> Chronicle shows the change
- [ ] Set its Visibility to **GM only** and Save -> it gets the GM-only style here, and is GM-only in Chronicle. **Delete Marker** and confirm -> it is gone in Chronicle
- [ ] Double-click a marker with a linked page -> that page's journal opens
- [ ] Stop Chronicle, then save a marker edit -> "Failed to update marker on Chronicle." and the viewer keeps the old value
- [ ] **Sync this map again from Chronicle** -> the map is fetched again. **Open in Chronicle** -> the map's page opens

### Local pins
- [ ] Pick a pin type in the toolbar and click the map -> a pin is placed; dragging moves it, right-click configures it, double-click opens its linked journal. Reload -> it is still there
- [ ] Tick "Visible to players" on a pin -> players see it, and it never appears in Chronicle. Untick it -> players don't see it, and Chronicle gets a GM-only marker for it
- [ ] Stop Chronicle and place a pin players can't see -> a notice says it stays on this computer and is tried again on the next sync

### Player Visibility (security)
In Chronicle, make one marker for everyone, one GM-only marker, a marker or
drawing limited to certain people, a hidden token and a fog region. Give the
test player Observer on the map's journal.
- [ ] Open the map as the GM -> all of them show, the GM-only marker in its own style and the fog as a dark overlay
- [ ] Open it as the player -> only the marker for everyone and the unlimited drawings and tokens show; the rest, fog included, is absent
- [ ] As the player, right-click a marker -> nothing opens, and the toolbar has no Place Chronicle marker
- [ ] As the player, press F12 and run `game.journal.getName("<map name>").pages.contents[0].flags["chronicle-sync"]` -> no GM-only or limited marker in it, and no fog
- [ ] Make a visible marker GM-only in Chronicle while the player has the map open -> it vanishes from the player's view. Set it back to Everyone -> it returns. Run the F12 line again -> it is gone from the flags too
- [ ] On a world whose map already held a GM-only marker in its flags, **Sync all maps again** -> it is stripped

### Drawings and pin cards
- [ ] In Chronicle draw a circle, a named road, a numbered step, a speech bubble, a room and a placed picture; open the map as GM and as player -> each looks as in Chronicle, and lines and text keep their size when you zoom. Broken: an oval, or an empty spot instead of the picture
- [ ] Add a shadow and a GM-only drawing -> the GM sees the dashed shadow box; the player sees neither
- [ ] On a map players can open, place a picture, then cover it with a shadow or make it GM-only -> the player no longer sees it, and the address the picture had shows a blank
- [ ] Click a pin, or Tab to it and press Enter -> a card with its name, kind and description; Escape or a click elsewhere closes it. A pin that opens a map has **Open <map>** only when that map's journal is shared with you
- [ ] Open a map with no picture, a background colour and a renamed marker kind -> a blank sheet in that colour, and the new name in the marker window

### Marker icons and the map's look
- [ ] Open a map with a frame or pin shape set in Chronicle -> the viewer shows both
- [ ] **Toggle Labels** -> names show or hide in this viewer only, whatever the map's own setting
- [ ] In the marker window, use the Icon picker's groups and its search box -> the preview pin follows, and after Save Chronicle shows that icon

### Maps with a shadow (security)
- [ ] Draw a shadow over part of a map in Chronicle and open it as a player -> that part of the picture is smudged and pins under it are absent. The GM sees the original and the pins
- [ ] Move or remove the shadow -> the player's picture follows after the next sync

### Giving a map to a character
- [ ] GM: right-click a Chronicle map in the journal sidebar → **Give this map to a character**, pick one linked to Chronicle, **Give map** (or drag the map's journal onto its sheet) -> the map appears among its items here and in Chronicle, and its owning players can open the map
- [ ] Give one to a character that isn't linked -> an item "Map of the area: <name>", in Foundry only. Give it again -> "already has this map" and no second item
- [ ] Press **Open** on the item, as the GM and as the owning player -> the live map opens in its own window. A player who doesn't own the character can't open it
- [ ] While not connected, give a map to a linked character -> a notice asks you to connect first, and nothing is added

## Calendar Sync

Chronicle owns the calendar; no Foundry calendar module is used.

### Calendar window
- [ ] **Calendar** in the scene controls, as player and GM, the first time -> Chronicle asks "Let Foundry use your notes, calendar and screen?". Allow -> a window opens with Chronicle's own calendar page: moving sky, day weather, moons, events
- [ ] Open it again, or on a player already connected for the notebook -> it opens straight away. A player's first window fills most of the screen, with no squashed month grid
- [ ] As a player -> GM-only events, hidden moons and secret eras never appear. As the GM, add an event there and change it -> the change shows on the site after a refresh
- [ ] Resize the window -> the calendar redraws to fit; close and reopen -> same size and place, per person. A link to a page opens on the Chronicle site in a new tab
- [ ] Press Disconnect for this Foundry in Chronicle's Allow window -> the calendar window says Chronicle turned it away; Connect brings it back

### Built-in calendar (every look)
Turn it on in the Widgets drawer. The looks are Strip, Sky Clock and Hourglass.
- [ ] On a new client -> no calendar shows until you turn it on, and then it is the Hourglass
- [ ] Hover any look and click the shapes button -> a menu lists the three looks with the current one marked; arrow keys move, Escape closes, picking one changes the calendar for you only
- [ ] Compare each look with Chronicle's calendar page -> same date, time, sky colour for the hour, weather, moons and phases, a blood moon or eclipse included
- [ ] Change the date, time or weather in Chronicle -> the calendar follows for the GM and every player
- [ ] Drag it anywhere -> it stays there after a reload, for you only. Lock button -> it can't be dragged. Shrink button -> a small still globe; click that -> the full look comes back. × button -> it goes away and a notice says the Widgets drawer brings it back
- [ ] Leave the mouse still for 20 seconds with the strip or Sky Clock -> its motion stops; move the mouse -> it starts again
- [ ] Motion on Calm or Off -> the sky holds still and the day changes without crumbling, pouring or turning
- [ ] On a real-time calendar, as the GM -> every control that moves time is greyed out or absent, and Set date is disabled
- [ ] As a player -> no control moves time, and GM-only events, hidden moons, secret eras and future days' weather never appear
- [ ] Hide the calendar from players in Chronicle -> players see none. Turn Calendar off under Settings → What syncs -> it disappears for everyone without a reload
- [ ] Configure Settings → Calendar temperature unit °F -> only your calendar switches

### Built-in calendar (Strip and month)
- [ ] Pick Strip -> a thin strip at the top centre with date, time and a weather icon over a small moving sky. Hover -> it widens to show season, temperature and moons
- [ ] Click the date -> the calendar window opens. Not connected and "Not now" -> a small month opens under the strip
- [ ] In the month -> days up to today show sky colour and weather, later days are plain, event days have a dot and the month's events are listed. ‹ › flips months. Escape or a click outside closes it
- [ ] GM: the small ‹ › on the strip -> time moves one hour, in Chronicle too. **Set date…** -> Chronicle's date moves; a date the calendar doesn't have is refused
- [ ] GM: **Add event** -> the event is in Chronicle. Tick "GM only" -> it is GM-only there and says "(GM only)" in the list
- [ ] Make a weekly event and a five-day event in Chronicle -> a dot on every week (none on a skipped date) and on all five days, for GM and player
- [ ] Call off one event and move another in Chronicle -> the called-off one is struck through and not under Coming up; the old day of the moved one has a dashed ring and "Moved to …"

### Built-in calendar (Sky Clock)
- [ ] Pick Sky Clock -> a round glass globe in the top-right corner, left of the sidebar: Chronicle's sky, the day as a weathered stone number, the month name under it
- [ ] Try weathers in Chronicle -> they fall or drift in front of the number, rain leaves drops on the glass rim, and the stone changes with them (wet, snowy, sandy, leaves in autumn). Old marks fade as new ones arrive
- [ ] Drag the globe past a screen edge -> it swirls and is pulled back on screen. Tab to it -> arrow keys send it to a corner, Space swirls it. It never starts under Foundry's own panels
- [ ] GM: click the globe -> a dark cradle slides out with −1d, −1h, +1h, +1d and the time. +1d -> the number crumbles and rebuilds as the next day, in Chronicle too. +1h several times quickly -> the sun or moon glides without jumping. A player's click only swirls it

### Built-in calendar (Hourglass)
- [ ] Pick Hourglass -> a small hourglass with walnut caps and two brass posts, nothing behind it. Chronicle's sky is above the sand; the sand below is how much of the day has gone, passing a pale mark on the glass every three hours
- [ ] Add two events with a start time to today -> each becomes a glowing stone in the lower sand once its time has passed; hover it -> its time and name. All-day events make no stone
- [ ] Hover the glass -> the time and date appear on one side with a short line to the sand, the buttons fan out on the other. Drag it to the other half of the screen -> they swap sides
- [ ] Grab the glass at once, before the buttons have fanned out -> it drags and is never put away
- [ ] Click the glass -> a panel opens: date with the era's name, time, weather, season, temperature, every visible moon, today's events, what's coming up, Month and Open in Chronicle. GM: its −1 h, +1 h and +1 day change Chronicle's time. Escape, its × or a click elsewhere closes it
- [ ] GM: scroll down over the glass -> one hour on, the sand pours and the map does not zoom; up -> one hour back. A fast spin moves a few hours, not dozens. Past midnight -> the glass turns over once and starts nearly full
- [ ] Player, or a real-time calendar -> scrolling over the glass does nothing
- [ ] Turn hardware acceleration off in the browser -> the Sky Clock shows instead; nothing is left empty
- [ ] Open a shop room after the calendar has shown the Sky Clock -> the shop still works

### Edge weather
Needs a Chronicle with weather by place, a place page with its own climate, and that page synced as a journal.
- [ ] On a rainy day for the party, view any scene as GM and as player -> rain slants round the edges and the middle stays clear, also while you scroll and zoom. Tokens, vision and lighting work as without it. Broken: rain over the middle, the left sidebar or chat
- [ ] GM: right-click a scene in the Scenes sidebar -> **Chronicle weather**. Pick a place and Save -> that scene shows its weather. **No weather on this scene** -> it clears for everyone on that scene only. **Where the party is** -> back to the calendar's weather
- [ ] On a scene set to a place, move the party elsewhere in Chronicle -> the player's edges clear while the GM still sees the weather
- [ ] Change rain to snow in Chronicle -> the last drops land, then snow begins at the top edge. Set a clear day -> the edges clear bit by bit. Broken: the whole frame blinks out
- [ ] Try a sandstorm -> warm haze and ragged dust clouds blow across. Hard frost -> pale frost grows in, holds still, and thaws on a warm day. Fog -> grey banks with wispy edges, not round blobs. Frost and fog don't show on Low
- [ ] Shapes on High: tornado -> a painted whirl of cloud, its inner bands turning faster than the outer, wanders along the top, bottom or left edge, never under the sidebar or the players list (dust devil the same in sand). Waterspout -> a smaller, faster blue-green whirl with a pale spray ring, rings spreading outward and pale flecks flung off, clearly not a tornado. Broken: a funnel that glares pale on a dark map. Leviathans -> big soft shadows glide across near an edge. Sky rift -> a painted violet tear with a white-hot core glows near an edge. Eruption -> an orange glow breathes from a left corner and glowing bombs arc in and flash. Meteor shower -> streaks now and then. Luminous sky -> soft green and violet curtains of light hang in from the top and bottom, drifting through each other. A clear day -> each fades away. Broken: a shape in the clear middle or behind the sidebar
- [ ] Place the storm (GM, tornado weather on the scene): scene controls -> Director -> the tornado icon -> a note says to click the map, the cursor is a crosshair -> click a spot -> the whirl stands there, not at the edge, and stays put as you pan and zoom (it scales with the map). A player's screen shows it on the same spot. Press the tool again, right-click the map -> it drifts along the edges again. Press the tool, Esc -> nothing changes and clicking the map selects as usual. Broken: the click also selects or moves a token, the whirl jumps back to the edge after a reload, or a player sees it somewhere else.
- [ ] Thunderstorm on High -> now and then a forked bolt and a double flash, never behind the sidebar or scene controls. On Low or Calm -> neither
- [ ] In Chronicle, Calendar settings → Your own weather → a weather → More → On Foundry maps, tick **Lightning** and **Darker light** -> that weather gets bolts and a darker frame here
- [ ] Configure Settings → **Weather quality** High, Medium, Low -> each is thinner than the one before. **Weather at the edges** off -> nothing shows. Motion on Calm -> it looks like Low; Off -> only a tinted edge
- [ ] Calendar as the strip: click the small round weather window beside the sidebar -> the edges clear and it gets a ring; click again -> they come back. Its arrow -> on/off, quality, reach and flash. A scene with no Chronicle weather -> no window. Collapse the sidebar -> the window stays beside it
- [ ] Drag the window onto the map -> it stays there after a reload. Point at it -> lock, fold and × fan out. Fold -> a small chip with the weather's name; click the chip -> the window again. Lock -> it no longer drags. × -> gone, and the Widgets drawer's Weather window row puts it back. Make the browser small -> the window stays on screen. Motion on Calm -> point at the window and the ×, fold and lock are still reachable
- [ ] Calendar as the globe or hourglass -> no window; a small weather badge on its rim, with the arrow beside it. Click it -> the edges turn off and it rings; Tab to it and press Enter -> the same. Drag the globe -> the badge comes along. Point at the globe -> its buttons fan out on the other side from the badge. Shrink the globe -> the badge sits just beside it. Hourglass: shrink it from its fan, then drag the small globe -> the badge comes along. Put the calendar away -> the window comes back
- [ ] A foggy day with the strip -> the window's glass is misted over woods, with beads of water and a wiped streak; on Calm it holds still. Broken: a plain grey circle
- [ ] Change the weather in Chronicle -> the window rings once and a label names it. On Calm -> a still dot until you hover it. With the flash off -> nothing
- [ ] Give "Turn the weather at the edges on or off" a key -> it flips the weather on the map; typed in chat it does nothing
- [ ] View a covered floor of a building -> no weather; its top floor -> weather. Move a token into a Suppress Weather region -> the weather fades, and returns when it leaves
- [ ] Cost: with Foundry's frame counter on, compare Foundry's own rain (edge weather off) with edge weather on Low -> Low costs no more frames

### Calendar tab and chat messages
- [ ] Chronicle Sync → Linked → Calendar -> Chronicle's date and time, plus the weather, season, era and moon phases it has sent. Change them in Chronicle -> the tab follows
- [ ] Settings → Calendar → "Tell me in chat when…": switch each on and change it in Chronicle -> a whisper only the GM sees
- [ ] With Calendar off, and with a campaign that has no calendar -> the tab says so in each case
- [ ] Against an older Chronicle whose calendar is being rebuilt -> the tab says it is being rebuilt, not that there is no calendar; maps, characters, items and pages still sync

## Shop Widget

- [ ] Open the shop three ways: right-click its journal → **Open Chronicle Shop**, **Open shop** in the journal's title bar, and **Open** under Chronicle Sync → Linked → Shops -> the same room each time, with Chronicle's furniture, keeper picture and wares
- [ ] Look at the shop's small window -> no frame, and the painted building its Chronicle page shows, in the calendar's hour and weather when that street follows the calendar. Press the building -> its door grows and the long painted room opens
- [ ] Change the storefront in Chronicle and open the shop again -> the new building
- [ ] Director tools → **Open the shop street** -> every shop, one tab per town, arrows to walk when they don't fit. Press a building -> that shop's window, and Foundry stays where it was
- [ ] Player: Chronicle tools → **Open the shop street** -> only shops players may see. Press one whose journal they can see -> it opens. With no GM logged in -> "The shop is closed"
- [ ] Hover an item -> its name and price; click the keeper -> their lines. In the wares, price and stock are right, sold-out goods are faded, hidden and GM-only goods are missing
- [ ] Drag a row from the wares onto a character sheet -> an item is made there. Change price or stock in Chronicle -> the open room updates
- [ ] **Show to players** -> the room opens on each player's screen without Arrange or Show buttons. **Stop showing** -> it closes there
- [ ] GM: open the wares, Add an item, pick who pays, Buy -> the coins drop on that sheet, the item appears in its inventory, and a whisper names character, goods and cost
- [ ] Player matched to a member, downtime open, shop shown -> the basket lists only their own characters; Buy works the same and the GM's whisper names the player
- [ ] Player while downtime is closed -> the button reads "Ask to buy"; pressing it charges nothing and the request waits on Chronicle's Stashes page
- [ ] Player whose Foundry user isn't matched -> no basket. GM stops showing the shop mid-basket -> Buy is refused with the reason
- [ ] Player with Observer on the shop's journal: **Open shop** -> the room opens on their screen only and stays open when the GM shows and stops showing that shop. With no GM logged in -> "The shop is closed"
- [ ] Player with no access to the journal -> no entry and no button. Player given Owner on it -> no button

## Direction and Sync now

The directions are in **Chronicle Sync → Settings → What syncs**; live sync and
Sync now are in **Settings → Advanced**.

- [ ] Set Journals to **From Chronicle** and save. Edit, rename and create journals in Foundry -> nothing reaches Chronicle. Edit the page in Chronicle -> the journal updates
- [ ] Set Journals to **From Foundry** and save. Edit the page in Chronicle -> the journal doesn't change, not even after a reload. Edit the journal -> the page updates. Characters behave the same with a sheet field and an inventory item
- [ ] Set Maps to **From Chronicle**, then add, move and delete a marker in the viewer -> each is refused with a notice, and Chronicle keeps its markers
- [ ] With Journals From Foundry, try **Bring in all**, **Sync all again** and one row's Bring in under Linked → Pages -> refused with a notice. With From Chronicle, try **Send all** and one row's Send -> refused
- [ ] Look at the choices -> Calendar offers only Both ways and From Chronicle; Shops offers none. With Calendar From Chronicle, set the date and add an event in Foundry -> refused with a notice
- [ ] Settings → Advanced: turn **Sync changes as they happen** off and save. Edit a journal and a character here and another page in Chronicle -> nothing moves and Advanced shows how many changes wait. The calendar and shops still update. Reload -> the count is still there
- [ ] **Sync now** -> both sides catch up and nothing is waiting. Edit again, then turn live sync back on and save -> it is sent by itself
- [ ] With live sync off, delete a synced journal -> nothing is asked yet. Sync now -> "Delete in Chronicle too?"

## Initial Sync

- [ ] Connect a fresh world to a campaign that already has pages and maps -> the pages arrive as journals and the maps in the "Chronicle Maps" folder, with their links in Linked → Pages reading "In sync"
- [ ] Reload Foundry -> nothing comes in twice

## Permission & Security

- [ ] Connect with an API key that may only read -> an edit in Foundry never reaches Chronicle, and Chronicle Sync says so
- [ ] Connect with campaign A's key and campaign B's ID -> refused, and nothing of campaign B arrives
- [ ] In Chronicle, take ownership of the campaign away from the person who made the key -> the key stops working, and Test connection shows it refused. Put it back afterwards
- [ ] Turn maps off in the Chronicle campaign -> no maps sync; pages and characters still do
- [ ] Sync a large campaign -> it finishes, pausing by itself when Chronicle says it is asked too often

## Character Sync (Actor ↔ Page)

### Before you start
- [ ] The game system matches a Chronicle system that is turned on for the campaign (Campaign settings → Game), and the campaign has a character page type
- [ ] Characters is on in Chronicle Sync → Settings → What syncs

### Pages and actors, both ways
- [ ] Create a character page in Chronicle -> an actor appears in Foundry. Create a character actor in Foundry -> a page appears in Chronicle with its fields
- [ ] Rename it, change a number and change its hit points on each side in turn -> the other side follows, once
- [ ] Delete the character page -> the actor stays, unlinked. Delete a linked actor -> asked "Delete in Chronicle too?"; No keeps the page, Yes deletes it
- [ ] Duplicate a linked character -> the copy gets a page of its own, and editing it never changes the original's page. Make a vehicle or an NPC of your own -> no page
- [ ] As a player on the character you claimed, with two GMs in the game, change hit points and an item's quantity -> Chronicle shows both, each sent once. A later change in Chronicle does not undo them
- [ ] As a player on a character nobody claimed, change hit points -> nothing changes in Chronicle, and the GM gets one notice saying it isn't claimed

### NPCs on character pages (Draw Steel)
A character page is a hero when a player has it, Chronicle marks it playable,
or it names a class, ancestry, culture, career or kit. Any other is an NPC.
- [ ] Make a character page with only a title and a faction -> a Draw Steel NPC appears in "Chronicle: NPCs" and opens on an NPC sheet. A GM-only page's token starts hidden
- [ ] Make a page with a class or ancestry, or one a player claims -> it arrives as a hero
- [ ] Rename the NPC on either side -> the other follows. Change its Stamina in Foundry -> nothing changes in Chronicle
- [ ] Reload a world where NPC pages came in as heroes -> one question "Make these Draw Steel NPCs?" lists them and no real hero. Yes -> each keeps its name, pictures, notes, folder, gear and link and loses its hero parts. No -> they stay heroes and it doesn't ask again
- [ ] Give an NPC's page a kit, or have a player claim it -> one question "Make these Draw Steel heroes?". Yes -> it opens as a hero with the page's hero details

### An NPC's stat block (Draw Steel)
- [ ] Open an NPC with "No stat block yet" and drag Human Brawler from the Monsters compendium onto the sheet -> a notice says it now fights as Human Brawler, saved on the Chronicle page too. The sheet has the Brawler's numbers and abilities; name, pictures and notes stay, and no new actor appears
- [ ] Open its page in Chronicle -> it says so too. Rename the NPC there -> the name follows, with no second copy of each ability
- [ ] Add an ability of your own to that NPC, then drop a different monster on it -> one question "Replace the stat block?". No changes nothing. Yes swaps all numbers, abilities and features, your own included
- [ ] On another NPC's page in Chronicle choose Fights as… → The book → Human Brawler -> its Foundry sheet follows within a few seconds. Press Stop -> "No stat block yet" again; its other items, and an ability you added in Foundry, stay
- [ ] Choose Fights as… for an NPC whose stat block you made by hand in Foundry -> Foundry asks "Replace the stat block?". **Keep mine** leaves the sheet alone, and it asks again only for a different monster
- [ ] Give the page a stat block of its own (Build its stat block, or Copy to edit) -> the sheet shows it. Drop a monster on that sheet -> a notice says the page has its own, and nothing changes
- [ ] With Creatures on, have an NPC fight as a creature page (Fights as… → This campaign) and change that creature's Stamina in Chronicle -> the NPC follows. Damage the creature's own token -> the NPC doesn't change
- [ ] Have a page name a monster this world doesn't have -> one notice says so; the sheet is unchanged
- [ ] Drop a monster on a creature page's actor -> a notice says its stat block comes from its Chronicle page; nothing changes. Drop a hero on an NPC, or drop a monster as a player who owns the NPC -> nothing happens
- [ ] In Chronicle as a player who can see the NPC's page -> no "Fights as" line and no borrowed stat block

### Ancestry, culture, career and kit (Draw Steel)
- [ ] In Chronicle, set a linked hero's ancestry to one in the compendium (Dwarf) -> within a few seconds the Foundry sheet has the Dwarf item in place of the old one, and Chronicle's value doesn't change. Culture, career and kit work the same
- [ ] Pick one that is an Item in the world's sidebar -> the world's item is used. Pick one that exists nowhere -> a plain item with that name
- [ ] Clear the value in Chronicle -> the Foundry item stays. Problems → History shows no swap coming back as a Foundry change

### Class or level changed in Chronicle on a built hero
Needs a hero with its class item on the Foundry sheet, a GM, and the hero's player logged in.
- [ ] Raise Level by one on the hero's page -> within a minute the player sees a card "Update <hero>" with the new class and level, what the sheet has now, **Update in Foundry** and **Later**. The class item itself is unchanged
- [ ] **Update in Foundry** -> in D&D 5e the level-up window opens; in Draw Steel the sheet opens with a notice to use the system's level-up. Finish it -> the sheet has the new level and nothing more is offered
- [ ] Press **Later** and reload -> the card comes once more, and the sheet has a line "Chronicle now has this hero as …" with the button. The GM sees only the line
- [ ] Change the class in Chronicle instead -> the card says the class differs, and **Update in Foundry** only opens the sheet with a notice. No class item is removed
- [ ] Level the hero up in Foundry first -> Chronicle's level follows and no card appears

### Level-up hold (D&D 5e world)
- [ ] As the player, press **Update in Foundry** on a hero with a level waiting. While its window is open, press it as the GM -> "Take over …'s level-up?" with **Take over** and **Wait**. Wait changes nothing
- [ ] **Take over** -> the GM's window opens, and within about 30 seconds the player's closes with "The level-up on … was stopped". Broken: both stay open
- [ ] Close the window without finishing -> the other side can press Update at once. Close the browser tab instead -> it can after about 2 minutes
- [ ] Stop Chronicle, then press Update -> "Chronicle did not answer…" and no window opens
- [ ] Start a level-up in Chronicle and open that hero's sheet in Foundry -> a bar says so, and changing the class item's level is refused. As the GM, press **Take over** in the bar -> it goes and the level can change here
- [ ] Against an older Chronicle without the level-up hold -> **Update in Foundry** still opens the window

### Skills, languages, perks and bought traits (Draw Steel)
- [ ] On a linked hero in Chronicle, tick two skills and add two languages, one from the book and one homemade -> within a few seconds the Foundry sheet lists all four
- [ ] Untick a skill the hero's career grants -> it stays on the Foundry sheet. Remove the career in Foundry -> the skill goes on both sides and doesn't come back
- [ ] Pick two perks in Chronicle, one the compendium lacks, and buy an ancestry trait -> the known perk arrives with its text, the other as a plain perk, the trait with its points; the signature trait isn't touched
- [ ] Untick a perk in Chronicle -> if sync added it, it leaves the Foundry sheet. If you added it by hand in Foundry, it stays, and comes back in Chronicle on the next Foundry edit
- [ ] Add or remove a perk or bought trait in Foundry -> Chronicle's sheet follows within a few seconds, and a removed one isn't added back by later edits in Chronicle

### Carried treasures (Draw Steel)
- [ ] In Chronicle's Items list press **Switch to Draw Steel fields**, fill an item's Type, Kind, Echelon, Keywords and Effect, reload Foundry and give a hero that item in Chronicle -> a treasure appears on the sheet with the same category, kind, echelon and keywords, and the Effect in its description
- [ ] Edit the Effect in Chronicle -> the treasure's description follows. Edit the treasure's words in Foundry -> nothing changes in Chronicle
- [ ] Change its quantity in Foundry -> Chronicle's inventory follows, and an item marked equipped there stays equipped
- [ ] Give a hero an item whose page only the Director team can see -> the treasure has its name only. "Copied from" (the Director's note) never appears on any treasure

### Chronicle hero sheet (Draw Steel)
Needs Draw Steel 1.1.0 or later; on an older one the sheet is not offered. Open
the hero, title bar menu (three dots) → Sheet → "Chronicle hero sheet" → Save.
Draw Steel's sheet stays the world's default.
- [ ] Open the hero -> portrait, name, "Level N · class · subclass", origin chips (a missing one says "Still to choose"), Level, XP and Victories; below them the characteristics, combat boxes, Stamina, recoveries, heroic resource, surges, potency, damage, conditions and skills; then the tabs, Abilities open
- [ ] Click a characteristic -> a small panel under it, such as "Might test", with the three results, a Skill list, **Edges and odds** and a Roll button. Escape, × or a click elsewhere closes it
- [ ] Pick a skill there -> the bonus goes up by 2. Open Edges and odds and step toward edge or bane -> each result shows its chance. Roll -> the test is in chat with that skill and edge, and Draw Steel's window shows only when it has something left to ask
- [ ] Abilities tab: **Roll** (or **Use**) on a row -> the ability is used. Click a name -> it opens in place with its text, Story, and Edges and odds; opening another closes the first. The three-dot menu, right click and dragging to reorder work
- [ ] Abilities tab: with nobody targeted, Roll on an area ability (a burst, cube or line) -> Draw Steel's own window opens so you can place the area first. Broken: a roll lands in chat before anything was placed. Target a creature first and Roll -> it rolls straight away
- [ ] Type a new Stamina, temporary Stamina, recoveries, heroic resource or surges -> it saves; the bar turns amber at or under the winded figure and red at 0 or less. The hero token, recovery, surge, Take Respite and Level up buttons work
- [ ] Rest the pointer on one of those numbers -> a − and + appear. Press + three times quickly -> the number moves at once and one line at the foot says, for example, "Piety 0 → 3" with Undo, which puts it back
- [ ] After a run of presses, look at the hero's page in Chronicle -> the number matches, and its History has one change for the run
- [ ] Press − and + to the ends -> recoveries stop at 0 and their maximum, Stamina at its maximum and at minus half of it, surges at 0; the heroic resource can go below 0
- [ ] As an Observer, in Edit mode, on the folded card, and on a number an active effect sets (greyed out) -> no − or +
- [ ] Open the Features, Equipment, Projects, Effects and Biography tabs, and Edit mode (padlock) -> they work as on Draw Steel's sheet; a treasure dropped on Projects becomes a project
- [ ] Open it as a player who owns the hero -> the same. As an Observer -> no rolling or changing. As a Limited viewer -> only the header, the tab row and Biography. Switch it back to Draw Steel's sheet -> nothing is lost

### Folded card, look menu and portrait menu
- [ ] **Fold** (two arrows, beside the padlock) -> a small card: picture, name, level and class, Stamina, recovery marks, the five characteristics, Abilities, Respite and Open. Damage the hero's token -> its Stamina follows without the card moving
- [ ] On the card, click a characteristic -> Draw Steel's roll dialog; Respite -> Draw Steel's respite; Abilities -> the full sheet on that tab; Open -> the full sheet at its old size and place
- [ ] Close the card and open the hero again -> the card, where it was left. A second player still gets the full sheet
- [ ] **Sheet look** (palette) -> "Sheet look for <hero>" lists the nine looks and "Draw Steel's own sheet", and "Draw Steel Plus" when that module is on. The current one is ticked, arrow keys move, Escape closes, and nothing of the sheet shows through. Picking another sheet opens the hero in it
- [ ] Configure Settings → "Default hero sheet look" -> a hero that never picked a look opens in it. "Lock hero sheet looks" on -> every hero shows the default and the menu greys out the others with a note; "Draw Steel's own sheet" still works
- [ ] Click the portrait -> "See the full picture", "See the token" (owners, when it has its own picture) and "Change picture or token", which opens the hero's Chronicle page. The last shows only on a linked hero, for the GM or a player linked to a Chronicle account
- [ ] As an Observer -> Fold but no Sheet look, and only "See the full picture". As a Limited viewer -> neither button, never the card, and the same one-row menu
- [ ] With the sheet open on a player's screen, change that player's permission -> the buttons follow; a player lowered to Limited loses the card at once
- [ ] Fold, open the menus and pick looks, then look at the hero's History in Chronicle -> no new entry

### Hero sheet looks: every look
Do these in each look, from the palette button.
- [ ] Pick the look -> the window grows to about 1100 by 760, with everything from the Chronicle look in it and Abilities open. All looks but Chronicle stay dark and readable in Foundry's light theme; Chronicle follows the theme
- [ ] Open the sheet with Motion on Full -> its opening plays once and ends by itself. Calm -> only short fades. Off, or the computer's reduce motion -> nothing moves
- [ ] Try a bright picture, a wide one, a hero with no picture and a name of about 20 letters -> the name stays readable and wraps between words, nothing stretches or overlaps, and a drawn stand-in shows when there is no picture
- [ ] Click a characteristic -> the test panel opens under it, inside the window. Rest the pointer on a number -> its − and + wear the look's style
- [ ] In every look but Chronicle, damage the hero from its token, heal it and level it up -> the look plays a move for each and settles. At or under the winded figure it says "Winded", at 0 or less "Dying"
- [ ] Drag the window narrower, down to about 640 wide -> the parts restack, nothing overlaps, and there is no sideways scroll
- [ ] Open every tab and scroll a long one -> each is in the look's colours, the tab row stays in place and the last line can be read. Change Stamina while scrolled -> the page doesn't jump
- [ ] Edit mode -> the fields and editors can be used. Fold -> the card wears the look, all five characteristic names readable. Press Tab through the sheet -> a clear ring shows on each thing you reach
- [ ] As a Limited viewer -> picture, name, class, origins, level, XP, victories, the tabs and Biography only. When the GM damages or heals the hero, nothing moves or flashes for them

### Hero sheet looks: each look's own marks
- [ ] The portrait hall -> black and gold, the picture filling the left, a Stamina ring, six-sided plaques (gold for 2 or more, bronze for 1, iron for 0 or less), tabs down a rail on the right. Damage jolts the picture; healing makes the ring glow
- [ ] Steel and banner -> dark steel, a red banner that sways, the picture in a gold shield, a red Stamina blade, five shields. Damage drops the blade in notches; healing runs a shine along it; the banner is grey at 0
- [ ] Arcane glass -> a frosted panel that blurs the grid behind it, a teal ring that is the Stamina gauge, five hexagons, a pill of tabs. Damage sends a rose ripple; healing makes the ring bloom. The folded card shows the map blurred through
- [ ] The gilded card -> navy and gold, the picture under an arch, a Stamina dial, five medallions reading "a master's gift" (2 or more), "a steady hand" (1) or "the weakest suit" (0 or less). Damage tilts it with a red crack; healing swells the dial's rays
- [ ] The gilded card: scroll a long tab to its end -> text fades out above the gold foot and nothing shows outside the border
- [ ] Night sky -> the picture in a round moon with a gold Stamina ring, five big numbers on one line, the characteristics as a constellation (3 or more is the biggest star, 0 or less the smallest). Damage reddens the horizon and eclipses the moon; healing sends an aurora
- [ ] The instrument -> iron and brass, a gauge with a needle and a red band up to the winded figure, five dials. Type Stamina values -> in the band the lamp lights red, and above the maximum the needle stops at the end. Damage knocks the needle; healing lets off steam
- [ ] The reliquary -> a dark chapel, ten candles for Stamina, a red thread at the winded figure, parchment tags. Type Stamina values -> the lit candles match the share of the maximum; 1 still lights one, 0 none. Damage gutters the flames; healing brightens them
- [ ] The war table -> leather and papers, wax seals, and a Stamina rope with a brass pin and a red thread at the winded figure. Type Stamina values -> the pin sits at the number and stops at the end. Damage jolts the rope; healing flares the lantern
- [ ] The last three on a hero with a very different maximum -> gauge, candles and rope are redrawn for it, and "Dead" shows at minus the winded figure. A hero of level 10 -> an Epic group beside the heroic resource

### Chronicle NPC and monster sheet (Draw Steel)
Needs Draw Steel 1.1.0 or later and a Chronicle connection. Open the NPC, title
bar menu (three dots) → Sheet → "Chronicle NPC and monster sheet" → Save. Have
an NPC from a character page with a negotiation (called Orsen below) and a
creature page's actor with villain actions (the war chief).

#### Monster (a creature page's actor)
- [ ] As the GM, open the war chief -> portrait, name, "Level N · organization · role", keywords, Level, EV, and Malice with an amber edge and "only you"; then characteristics, Speed, Stability, Size, Free strike, Stamina, Damage, Conditions and Villain actions; then the tabs, Abilities open
- [ ] Type a new Malice -> every open monster sheet and Draw Steel's own Malice show it
- [ ] Click a characteristic -> the small test panel, without a Skill list. Click Free strike -> Draw Steel's free strike. Type a new Stamina -> it saves
- [ ] Start a fight with it -> the villain actions show 1, 2, 3 with the first ringed as next. Click 1 -> it is crossed through, 2 is ringed, the line reads "2 of 3 left this fight", and that ability says "Used"
- [ ] Use villain action 2 from the Abilities tab -> it is crossed through once its chat card posts. Cancel the dialog on 3 -> it stays unmarked
- [ ] End the fight -> the marks are gone. Open a minion in a squad -> its Stamina box shows the squad's Stamina
- [ ] Fold -> a card with Stamina, characteristics, villain marks and Malice; clicking a mark works as on the sheet
- [ ] As an Observer -> no Malice anywhere, villain marks and Free strike can't be clicked, characteristics can't be rolled. As a Limited viewer -> only the header, tab row and Biography, no Malice and no Fold

#### NPC (a character page's actor)
- [ ] As the GM, open Orsen -> his faction and tags (never a Director-only tag), Impression with the amber edge and "only you", a Talking button, and the Talk tab open
- [ ] Look below the header -> his stat block, or "No stat block yet" with an Edit mode button; beside it Negotiation with Interest, Patience, "If they answered now:" and whether players see the numbers
- [ ] Talk tab -> each motivation and pitfall with its state in words, "Argument log (N)", and the page's open text. Nothing from the page's GM-only blocks is there
- [ ] People tab -> the pages he is linked to and how; a Director-only link has the amber edge and "only you"
- [ ] **Only you** at the end of the tabs -> a drawer with the page's secret text, what the party hasn't found, Impression, and what the players have. Escape, its close button or another tab closes it
- [ ] As a player -> no "Only you" button, and the page's secret text appears nowhere on the sheet
- [ ] Press **Talking** -> his token glows; press again -> it stops. Change Interest on his page in Chronicle -> the open sheet follows within a few seconds
- [ ] Edit mode → "Sheet shape": pick "Stat block first (monster)" -> the sheet redraws without Talk and People. Pick "Talk first (NPC)" to go back
- [ ] Clear Impression on his page -> it reads his level with "(level)", or "Not set" when he has no stat block. Fold -> a card with the negotiation, Talking, Talk and Open
- [ ] Stop Chronicle and open Orsen as the GM -> the sheet opens within about 4 seconds and the Talk tab says Chronicle couldn't be reached
- [ ] As an Observer, before the GM shows the numbers in Chronicle -> no Impression, tags, Talking or People; Interest and Patience are dashes with "The Director hasn't shown these yet"; Talk lists only what the party has found. As a Limited viewer -> only the header, tab row and Biography
- [ ] Show the numbers in Chronicle -> the player's open sheet has them within a few seconds. Hide them again -> dashes
- [ ] While they are hidden, as the player press F12 and run `game.actors.getName("Orsen Vey").toObject()` with his name -> no page text, no unfound motivation, no Impression, and Interest and Patience at 5, Draw Steel's starting values. The browser's Network tab shows no request from the sheet to the Chronicle server

#### Recording arguments from Foundry (as the GM)
Give Orsen a starting attitude, two motivations (Greed, Legacy) and a pitfall (Freedom) on his page. Keep the page open in a second tab.
- [ ] Talk tab → "New argument" -> "Appeals to" lists Greed, Legacy, No motivation, Touches Freedom and Caught in a lie; Record is greyed until you pick one
- [ ] Pick Greed and Tier 2 -> a line shows what Interest and Patience will become. **Record** -> the numbers change and Greed is struck through. Reload the Chronicle tab -> the same numbers, with the argument at the top of its log
- [ ] Pick Legacy, Tier 1, Record -> Patience drops by 1, Interest stays and Legacy is struck through; "Legacy again" is at the end of the list
- [ ] Pick No motivation -> "Same argument again…" and "Natural 19 or 20…" appear, and each changes the line. Pick Touches Freedom and Record -> no roll is asked, Interest and Patience drop by 1, and Chronicle shows Freedom found
- [ ] Turn Talking on and, as a player, roll a Presence test from the hero sheet -> under that roll the GM sees "Use as an argument to …" with the choices; the player sees none of it. A Might test, or Talking off -> no such words
- [ ] Pick a choice under that roll -> a notice confirms it, the words go for good, and Chronicle has the record with the roll's tier
- [ ] Bring Interest to 5 or Patience to 0 -> the form is gone and new rolls get no words

#### Looks and the rest
- [ ] Sheet look on Orsen and the war chief: pick The portrait hall, Steel and banner, Arcane glass, The gilded card and Night sky in turn -> the same figures in that look. Malice, Impression and "Only you" keep the amber edge and "only you" in every one. The other three looks draw as Chronicle
- [ ] In each look, open the "Only you" drawer, fold, and narrow the window to about 700 -> nothing is cut off or overlaps
- [ ] In each look, mark a villain action, take the war chief below winded and raise Orsen's Interest in Chronicle -> each plays a short move; a fade on Calm, nothing on Off
- [ ] Pick "Draw Steel's own sheet" -> it opens in that sheet. The Chronicle look reads cleanly in light and dark
- [ ] Open, fold, mark a villain action, press Talking and change the shape, then look at the page's History in Chronicle -> no new entry

### Characters tab (Chronicle Sync → Linked → Characters)
- [ ] A linked actor -> "In sync", a last-sync time and **Sync again**. An unlinked one -> "Not linked" and **Send**, which makes its page and links it; **Send all** is in the toolbar
- [ ] An actor that isn't linked, or whose Chronicle character is gone -> it is under "Needs a match" with a suggested character, **Match** and **Create new**
- [ ] No character actors, Characters off in Settings, or a system Chronicle doesn't have -> the tab says which, and in the last two characters don't sync

### Game systems
Which fields sync is set by the system's package in Chronicle.
- [ ] Open Problems → Health → For troubleshooting -> Field Mapping names the matched system, an adapter and a character type
- [ ] Change one number and one text field each way -> both arrive as the same kind of value. A field the package marks read-only for Foundry goes to Chronicle and is never written back
- [ ] Turn the system off for the campaign in Chronicle, then Settings → Connection → Test connection -> a line says the system is in Chronicle but not turned on for this campaign
- [ ] Load Foundry while Chronicle is down, then start Chronicle -> characters sync again by themselves

## Creature Sync (Draw Steel creature pages → NPC actors)

Needs Draw Steel in both Chronicle and Foundry. **Creatures** is on by default
(Chronicle Sync → Settings → What syncs).
- [ ] Connect -> every creature page is an NPC actor in the "Chronicle: Creatures" folder, and one notice says how many came in. A page matched in Chronicle to a monster Foundry already has gets no second actor
- [ ] Make a creature page in Chronicle with the world open -> within seconds its actor appears with a green **new** by its name and a notice. Open its sheet -> **new** goes, and the stat block is filled in. A keyword Foundry doesn't know, or the Swarm organization, is left blank
- [ ] Delete one of those actors -> a box asks. **Stop bringing it in** keeps it out after a reload (the page stays in Chronicle); **Bring it back next time** brings it back on the next reload; **Add to Foundry** on a stopped page in Chronicle brings it back
- [ ] First connect with more than 40 creature pages not in Foundry -> it asks **Bring them all in** or **Only when used in a fight** before making any. With the second, a page makes no actor until a fight or **Add to Foundry** uses it
- [ ] Edit the page in Chronicle -> the actor follows. Edit the stat block on its sheet -> Chronicle stays as it is; damage and conditions go back only if the page allows it. Delete the page, live or with Foundry closed -> the actor stays, unlinked
- [ ] The Abilities tab lists every ability and villain action. Use one on a hero -> one roll, the tier result in chat, Apply Damage and, where it has one, Apply Effect. A burst or cube offers Place Template
- [ ] Drag a compendium ability onto a synced actor, named like one of the page's, then edit the page -> the actor still has just that one, unchanged

## Building monsters and heroes

- [ ] GM, creature sync on: Actors tab -> "Build a monster" sits under Create Actor. Press it -> the first time it asks to allow building, in a Chronicle pop-up; after Allow the maker opens in a Foundry window. Save -> the monster appears in "Chronicle: Creatures", once
- [ ] In the same window press "Put on the map" -> the window folds up and a token follows the pointer. Press the scene -> it stands there. Esc puts it away. Close a window with unsaved work -> it asks first
- [ ] Open a synced monster's sheet -> "Pieces" in its header opens the list of parts beside it. Drag a part over the map -> the monsters it can go on are ringed. Drop on one -> "Only this one" or all of them. A hero or an unlinked monster takes nothing
- [ ] "Only this one" in a fight -> that token alone has the ability, with its own damage numbers, and it is usable from the sheet. End the fight -> it is gone. Damage and conditions on the token did not change
- [ ] "All" -> every one of its kind has it, and so does its page in Chronicle. Undo in the line at the top takes it off again
- [ ] During a practice fight -> only "Only this one" is offered
- [ ] A player matched to a campaign member, with no hero, in a campaign that lets players claim characters -> "Build your hero" opens the hero maker in a window. Make one -> with a GM connected it appears, is theirs, and the button goes
- [ ] Two players building at once -> a strip across the top shows both heroes and what each has left to pick, on every screen. It goes when both are done
- [ ] Repeat the first and last in Firefox with its strictest tracking protection
- [ ] Mark a class "Ask first" in Chronicle, then a player picks it for a new hero -> within seconds the DM Screen's **Waiting for you** says who asks for what. **Allow** puts it on the hero; **Suggest another** sends the note the player reads in Chronicle
- [ ] Switch creature sync off and reload -> "Build a monster" is gone. A player with a hero, or not matched -> no "Build your hero"

## Token Art on Hover

Needs a GM and a player client on the same scene, and a creature actor whose portrait differs from its token.

- [ ] As the player, rest the cursor on the token -> after a moment its full art appears by the cursor and follows it; leaving, clicking or dragging takes it away. A token whose portrait is the same picture shows nothing. Near a screen edge it flips to stay on screen; Motion **Calm** fades it in, **Off** shows it at once
- [ ] GM: right-click the token and press the portrait button -> the tooltip says off and the player gets no art for that token; again -> it is back. Hide the token or set it to Secret -> the player gets none; the GM still does
- [ ] Player: Configure Settings → Chronicle Sync, untick "Show token art on hover" -> off for that player only. A key bound to "Show or hide token art on hover" in Configure Controls switches it with a notice. GM: untick "Token art on hover" -> off for everybody
- [ ] A page with a framed picture (Chronicle: **Editor** on the picture → **Picture** tab) -> the art is the framed copy, unless you changed the actor's portrait by hand

### Draw Steel NPCs and monsters
- [ ] GM, cursor on a monster -> a card: picture, name, "Level N · organization · role", Stamina with the winded mark, Stability, Free strike, Immune, Weak, Conditions and characteristics; in a fight, also the villain actions left
- [ ] Player, same token -> only the picture, larger. With the nameplate on "Hover" or "Always" -> the name too. At half Stamina or below -> "Winded", never the number. A hidden or Secret monster -> nothing
- [ ] Turn Talking on for a Chronicle NPC -> a player's card shows the motivations and pitfalls found so far; once the GM shows the meters in Chronicle, Interest and Patience too. A Foundry-only NPC with motivations on its own sheet -> the player's card shows none. The token's portrait button and both art settings turn the card off too

### Moving tokens

Needs a creature page and a hero page, each with a still token and a moving one. In Chronicle press **Editor** on the page's picture; the **Token** tab has **Moving** and **Still**.

- [ ] Set the creature to Moving and sync it (or **Add to Foundry**) -> the token on the scene loops. Broken: a still, or a broken-image icon
- [ ] Set the page back to Still -> the token already on the scene shows the still without being placed again
- [ ] Give the token on the scene your own picture, then switch the page between Moving and Still -> that token keeps yours, and the actor's own token follows the page. A picture you gave the actor's own token stays too
- [ ] A loop that cannot be fetched (stop Chronicle, then add the creature again) -> the token shows the still, never a broken image
- [ ] Set a claimed hero to Moving and wait for a sync -> its token loops, and the hero's Chronicle page keeps its still.
- [ ] Pick a new token picture for the hero in Foundry -> it is sent to Chronicle. If the hero was on Moving, the page now says Still and the next sync keeps your picture

## Creature Forms (Change Form)

Needs creature sync on, a GM and a player client on the same scene, a Chronicle creature page with a second form (Draw Steel: **Add a form** on its stat block), and its token on the scene.

- [ ] GM: right-click the token -> a masks button "Change form" (none on a creature with one form). Press it -> a window lists the forms, the current one marked Now, with Quiet and Reveal (Reveal picked)
- [ ] Reveal -> on both clients the new art grows out of the token, holds and shrinks back; then sheet, portrait and token change, and position, conditions and tracker entry stay. Everyone reads "<name> becomes <form>"; only the GM gets the Stamina line
- [ ] "Damage carries over" on the form -> 95 damage taken still counts against the new maximum. "Starts at full Stamina" -> it is full
- [ ] Quiet, or Reveal on a hidden token -> players see no reveal and no chat line. A hidden creature's Chronicle page does not list the form for them; after a visible Reveal it does
- [ ] Change back -> everything returns. Edit the current form on the page -> the actor follows. Motion **Calm** -> the reveal fades

## NPC Tokens (Spotlight, Talking)

Needs a GM and a player client on the same scene, and an NPC page synced as a journal.

- [ ] Right-click a token named like an NPC page -> a star, a speech icon and a book; the book opens the page
- [ ] Drag a Chronicle journal onto any token -> a "linked" notice, no map note, and the book opens that page. Onto a synced hero -> only a warning; the hero keeps its own page
- [ ] Star on a visible token -> both clients glide to it and see the gold ring. The player sees the name only if the page is shown to players or the nameplate shows to everyone. On a hidden token -> only the GM gets a notice
- [ ] Speech icon -> the ring breathes and a speech mark shows on both clients; the GM's chat comes from the NPC with a bubble. A second NPC stops the first; two silent minutes or a reload turn it off. Leave a client idle a minute -> the glow goes still, and moves again on return
- [ ] Reveal a hidden NPC token whose page is hidden -> asked once "Show their Chronicle page?". Yes shows the page to players in Chronicle; No leaves it hidden
- [ ] Draw Steel: on the NPC's Chronicle page add a motivation and a pitfall without marking them found -> the actor's sheet does not list them, so a player with Limited can't read them. Mark one found -> it appears. Interest and patience arrive only after **Show to players**. Edits on the Foundry sheet are not sent back
- [ ] On the NPC's Chronicle page press **Show in Foundry** -> both clients play the same spotlight. With no token on the GM's scene, or only a hidden one -> only the GM gets a notice

## A talk with an NPC (Draw Steel)

Needs a Chronicle that has talks, and a player signed in on a second computer or browser whose
Foundry user is matched to their Chronicle account and owns a hero there.

- [ ] Open an NPC's sheet, tab Talk -> "The talk" with **Open the talk**, and no "New argument" form. The Chronicle screen's Cast panel has the same button on each NPC
- [ ] Press it -> a window with the NPC's picture, the two meters and **Start the talk**. Press Start -> the NPC stands over the map on both screens; the chat sidebar still works, and the Chronicle screen's bar stays on top
- [ ] The player's screen shows the picture, the candle, how the NPC seems and "Raise your hand to speak" -> no meter, no motivation and no link anywhere
- [ ] The player raises a hand -> "hand up" on their hero on the Director's screen
- [ ] Drag that hero onto a subject, then **Ask … to roll** -> the player's screen offers the roll; they roll -> the dice land on theirs and the result shows on the Director's
- [ ] The player steps away -> "Back to the talk" above the hotbar. Ask them for a roll -> the talk comes back by itself
- [ ] Change the picture, or what moves them, on the NPC's page in Chronicle while the talk is on -> the picture never blinks unless it changed
- [ ] End the talk -> it leaves every screen; a roll still on show stays until its player closes it
- [ ] Connect an older Chronicle -> the Talk tab has its "New argument" form as before, and no talk is offered

## Chronicle screen

Every user. Needs Foundry v13 or v14 and one player linked in Chronicle Sync → Settings → Players.

- [ ] The right sidebar has an open-book tab, "Chronicle", right after Combat. Its top row says **DM Screen** (GM) or **Players' screen** (player), with a pop-out icon
- [ ] A player who never pressed Allow opens it -> "Your Chronicle screen isn't connected to Foundry yet" and **Connect to Chronicle** -> Chronicle's Allow window -> Allow fills the tab with the players' screen, no border around it. A player who already connected the notebook skips this. The GM sees Chronicle's DM Screen, as on the website
- [ ] GM scene controls: two groups, **Chronicle Sync** (Open Chronicle Sync, Sync everything now, problems, settings) and **Director** (DM Screen, Encounters, Table tools and the rest). A player has one **Chronicle** group and neither of those. Broken: a button that looks pressed, or an empty slot. **Sync everything now** -> "Chronicle: synced. Nothing is waiting.", or that some changes are still waiting
- [ ] Sidebar folded away, press **Open the DM Screen** (player: **Open the players' screen**) -> the sidebar opens on the tab, not a floating window. Foundry v12 has no tab, so the buttons open a window
- [ ] **Find a rule**, or "/" with the cursor on the map -> the Rules card with the cursor in its search. "/" typed in chat is just a slash. For a GM "/" is quick roll while the screen's bar shows; the Rules panel has the search
- [ ] Switch Foundry between light and dark, or narrow the sidebar fully -> the screen follows, and keeps its icon bar down the side
- [ ] The pop-out icon, or a right-click on the sidebar tab -> the screen in its own window, edge to edge. Move and resize it, close it, reload, open it -> same place and size, for this person only
- [ ] Drag the **DM Screen** title row out over the map -> an outline follows the pointer, and the window opens where you let go. Let go over the sidebar, or press Escape -> nothing opens. Broken: the page inside takes the drag, or the outline stays behind
- [ ] Press **×** on that row -> the sidebar shows the tab you had before; if the sidebar was folded away when you opened the screen, it folds away again
- [ ] In the window's title bar press **Put back in the sidebar** -> the window closes and the sidebar tab opens. With the window open, **Open the DM Screen** brings the window forward and never opens a second copy
- [ ] Disconnect the app in Chronicle, then use the screen -> "Chronicle no longer accepts this connection" and a **Connect to Chronicle** button

## Table tools

GM only. The window for the tabs that act on Foundry's scenes and tokens. It is
the stand-in where the one screen could not run, so there is no button for it
in a normal game: check the same things in the screen's panels (Fight, Who is
here, Stashes, Rolling tables, Trackers, Waiting for you, Cards). To see the
window itself, block `screen-run.mjs` in the browser's Network tools and reload.

- [ ] The Director group has a **Table tools** button (a rook); a player has none. Click it -> a d20 rolls out and the window rises on its **Encounters** tab, with seven tabs in one row; a click or Escape skips that
- [ ] **DM Screen**, at the end of the tab row -> the sidebar opens on Chronicle's DM Screen, which has the world, the party, rules and reveals. Broken: any of those four still drawn in Table tools
- [ ] **Cast** lists the scene's tokens that belong to a Chronicle page and no player, hidden ones marked Hidden. **Spotlight**, **Talk as** (then **Stop talking**) and **Page** do what the token's own buttons do. A player's hero never appears
- [ ] **Party** shows each shared stash with its money and items; **Move things** opens a hero's Stashes window; a shop's **Open** opens its shop room. With stashes off in Chronicle, it says so
- [ ] A refused key, or Chronicle down -> each tab that needs Chronicle says so, with **Try again**; **Cast** still works

### Waiting for you

- [ ] GM: clear a hero's Stamina in Chronicle, then open **Waiting for you** on the screen -> the hero is listed with **Open the sheet here**, **Finish …** and **Not now**. **Finish** opens the page in Chronicle; fill it in and come back -> the line is gone
- [ ] On a sheet a sync emptied, press **Put them back** -> the values are listed first; **Cancel** writes nothing, **Put them back** fills the sheet in Chronicle and in Foundry
- [ ] A waiting Homebrew ask -> shown under the list with **Yes**, **No** and **Other**
- [ ] As a player -> no such panel

### Table tools: Tables, Trackers and Waiting

Needs an owner's or co-GM's key; a page with trackers (one Director-only, one for chosen players); rolling tables, one Director-only; a Homebrew rule with an "Ask the Director" step; two linked player clients.

- [ ] **Tables**: **Find a table** narrows the list; **Director only** marks the ones that are
- [ ] **Roll** -> the result shows under **Last roll** ("shown to players") and everyone gets a chat card. The eye button **Roll for me only** -> only the GM does. A Director-only table's **Roll** never reaches a player. **Roll again** repeats it the same way
- [ ] **Trackers** are grouped by page, the Director-only one with an amber edge. **Change in Chronicle** opens the page; change one there -> the open tab follows within a second
- [ ] Set off the asking rule -> **Waiting** shows a count badge and the ask with **Yes**, **No** and **Other**. **Other** opens a reply box; **Send** also works with it empty
- [ ] The same ask comes as a chat card whispered to GMs only (check as a player). Answer it on the card, in **Waiting** or in Chronicle -> it is cleared in all three. Reload mid-wait, or have two GMs in -> still one card per ask

### Satchel: Trackers (players)

- [ ] A player's Satchel has a **Trackers** tab; the GM's has none. It lists exactly the trackers that player may see in Chronicle, read-only, and no Director-only one. Change one in Chronicle -> the tab follows
- [ ] Unlinked player -> "Your GM hasn't linked you to Chronicle yet"; no GM in -> it says so, and fills in when the GM returns

### Card decks: Table tools Cards and Satchel Cards

Needs Card decks on in Chronicle, an event deck, a hero deck with a few cards in Mira's hand (one "ask first", one with an effect on Stamina), and the player clients above.

- [ ] Table tools → **Cards**: **Draw** on the event deck -> a card appears with its name and words. **Deal** with Mira's hero chosen -> it is in her hand. **To the table** -> face up for everyone. **Put back** -> back in the pile. A sixth undealt card is refused
- [ ] As Mira, the Satchel's **Cards** tab shows her hero's hand, face-down cards as backs. **Turn over** -> only Mira sees the face; the other player sees a count
- [ ] **Play** -> the card moves as its deck says, and an effect changes the hero's sheet within seconds. **Ask to play** -> "Waiting for the Director" and the ask in the GM's **Waiting**: Yes plays it, No returns it
- [ ] **Show the table** -> players who may see that deck see its face. **Draw a card** -> one card arrives and "draws left" goes down; at none, a line says so
- [ ] The **Cards** widget from the Widgets drawer shows the same hand on the table, and folds into a pile
- [ ] Card decks off in Chronicle -> the tab says so. Mira unlinked, or no GM in -> it says that

### Tracker ribbon

The stand-in where the one screen could not run (see Table tools for how to see
it). In a normal game there is no ribbon and no tile for one, and the key opens
the screen's Trackers.

Needs the setup above, a waiting Homebrew ask, and a GM and a linked player on two browsers.

- [ ] Off at first for both. The **Tracker ribbon** tile in the Widgets drawer, or a key bound to **Open the trackers**, turns it on for that person only. With no GM in, a player's reads "Trackers show while your GM is in the game"
- [ ] It rises in above the hotbar. Drag it, shrink it to a pill, reload -> it is as you left it, on screen, and the other person's has not moved. Motion **Off** -> no animation
- [ ] GM: one chip per tracker, the Director-only one with an amber edge; resting on it shows its name and meaning. Mira: only trackers she may see, no die and no asks chip. Change one in Chronicle -> both ribbons follow within a second
- [ ] More trackers than fit -> the last chip reads **+N**. Any chip opens Table tools → **Trackers** for the GM and the Satchel's **Trackers** for a player
- [ ] Shrink the ribbon, then click the small round pill, unlocked -> the ribbon opens again. Drag the pill -> it moves and stays small
- [ ] Pin two trackers with **Keep in view** in either Trackers tab -> only those two show, for you alone; unpin both -> all show
- [ ] GM: a waiting ask adds a chip with its count; it opens Table tools → **Waiting**, and goes once answered
- [ ] GM: the die, or "/" while not typing, opens quick roll. Type to narrow; **Enter** rolls for everyone; **Shift+Enter** only for the GM, as does any Director-only table; **Esc** closes it. A player gets none

## Encounters (the Fight panel)

GM only. Needs a key for the campaign owner or a co-GM, creature sync on, and a scene with a grid. Plan one fight in Chronicle with a creature of count 3, one planned hidden, one planned seen and one that arrives later.

- [ ] DM Screen → **Fight** with no fight running -> the planned fights are listed. During a fight, **The planned fight** under the turn order opens the same list on the fight whose creatures are on this scene, with its arrivals and stages; pressed again it folds away. A GM with no API key on this computer -> **Planned fights in Chronicle** opens the Fight card
- [ ] **Fight**: fights marked Ready come first; **Search planned encounters** finds others. A player's key -> a plain message
- [ ] Open the fight -> one row per copy ("Hobgoblin Soldier 1", "2", "3") with its group and planned start, all **Not placed**. A creature with no actor, page or compendium namesake -> "Not in Foundry yet" and Place greyed out
- [ ] A row naming a Chronicle page never used in Foundry -> Place works: it makes the page's actor in "Chronicle: Creatures" with its stat block and puts the token down
- [ ] **Set up the start**, click the scene -> seen and hidden creatures land on free squares round the click; the later ones stay off. A player sees no hidden token. Each token is named like its row, and damage to one leaves the others alone
- [ ] **Place** on a row, click the scene -> that one lands there, hidden. **Click the scene** again or Escape -> cancelled
- [ ] **Show** on a hidden row -> players see that token only; **Hide** hides it. Foundry's own visibility toggle changes the row too
- [ ] **Show all hidden (n)** asks first. **Cancel** reveals nothing; **Show them** reveals this fight's hidden tokens and no others on the scene
- [ ] **Add who's here to the tracker** -> a combat, not started, with the placed tokens and the players' heroes in the scene. Hidden ones are hidden from players in the tracker; rows not on the scene read **Pending** and join when placed. With a combat already running it asks first
- [ ] **Undo placing** asks, then removes only the tokens this fight placed
- [ ] Press **Place**, then switch scenes before clicking -> the waiting click is cancelled and the rows read **Not placed** there

Stages. Needs an encounter with stages and a creature with a second form.

- [ ] Damage the creature past half -> its "half Stamina" stage reads **Due**, with one notice. **Not yet** puts it off until the tracker's next round. A "round 3" stage is due at the start of round 3; a manual one never is, but starts any time
- [ ] **Start stage N** -> the creature changes form as the stage says, then one click on the scene lands the arrivals. The stage reads **Started**, also after the panel is reopened

## Spell effects (Draw Steel)

Needs a Draw Steel scene with a hero, an ally token and a monster token in view. Every choice named here is in Configure Settings → Chronicle Sync. Start with Motion and "Spell effects on my screen" on **Full**, and Spell look, Weapon blow look and First-level ability look on **Best for each ability**.

- [ ] A fire ranged ability on the monster -> a comet: a coal gathers at the hero, flies with a smoky tail, bursts and leaves a scorch that fades. Cold -> an ice lance; psychic, acid, poison or corruption -> a black orb; lightning, sonic or holy -> forked arcs
- [ ] A "line" ability -> a held beam for about a second. A "cube" ability -> a blast on the target. A "burst" ability with nobody targeted -> the same blast round the hero (in lightning, a spreading ring)
- [ ] The token that is hit rocks back a little and stands exactly where it stood. Marks never cover a token, no rectangle or darkening shows round the spell, and the map is as it was when it ends. Lightning never turns the screen white
- [ ] Zoom in and out between two casts -> a bolt stays about as wide as a token. Pan during one -> it stays on the hero and monster. Use several quickly -> they play one after another
- [ ] A monster the player can't see (behind a wall, hidden or Secret) casts at a hero -> the player sees no spell; the GM does
- [ ] "Spell effects on my screen": **Low** -> softer, **Off** -> none, on that screen only. Motion **Calm**, or a computer set to reduce motion -> a plain small bolt with no rock; Motion **Off** -> none
- [ ] "Spell look" on **Matter**, **Crisp light** or **Sigil first** -> every spell changes to that look. **Comet** -> all spells aimed at a target are comets
- [ ] "Spell look" on **Painted** -> fire, cold and corruption bolts look brush-painted, also on the first cast after loading the world. **Painted, long comet** -> the fire has a long brushed tail. Broken: a comet
- [ ] Rename the pictures in the installed module's `assets/fx` folder and reload -> painted bolts are comets, and everything else still plays, plainer, with no error toast. Put the names back. A computer without WebGL2 -> no spells and no error toast

Weapon blows.

- [ ] A hero's melee ability with a sword in its name, or no weapon named -> a steel blade swings round once and the blood fades in about 3 seconds. The monster's token doesn't move. A magic ability plays no blow
- [ ] Bite -> jaws; Claw -> three gashes; a hammer or fist -> a cracked floor; a bow -> an arrow stands in the target; a javelin or hand axe flies as one
- [ ] "Weapon blow look" on **Claw** -> every blow is a claw. Motion **Calm** or spell effects **Off** -> no blows and no first-level looks

First-level ability looks.

- [ ] Healing Grace on an ally -> a warm thread closes their wounds. Faith Is Our Armor -> iron shards ring the ally. Battle Cry -> three embers burn into the ally's edge. On an enemy these play nothing
- [ ] Staggering Curse on a monster -> a ring of thorns. Judgment or Mark -> a sigil drops onto the token and smoulders until the effect ends. Mind Spike -> rings, then a spike
- [ ] Abilities on Chronicle's list, played by a Conduit: Sacrificial Offer on a monster -> the curse, not a dark comet. Warrior's Prayer on a monster -> the bolt its damage draws. Defend with a monster targeted -> nothing on the monster. Broken: the hero's **Effects** tab previews one thing and the table shows another
- [ ] Black Ash Teleport, then move the caster's token within 10 seconds -> black ash is dragged to where it lands. Moving with no ability used -> nothing

Hero styles and shapes. Needs a hero linked to a Chronicle page. The campaign sets styles and shapes in Chronicle: Customize → **Tokens and effects** → **Hero styles**. A hero's own pick: their page → **Editor** on the picture → **Effects**. Each change shows the next time the ability is used.

- [ ] Pick **Void** on the hero's page -> violet light; **Wild** -> amber with leaves; **Hallowed** -> pale gold; **Grave** -> teal-grey. Blood stays red. Pick other shapes for healing, ward, judgment and blade -> each plays as named
- [ ] Offer only Ember and Void in the campaign while the hero has Wild -> the hero plays an offered style. Stop offering a shape -> a hero who never chose plays the first one still offered. Monsters always play the campaign's style
- [ ] Give an ability one spell pick in Chronicle for the campaign and another on the creature's page -> the creature's wins. A hero's own pick plays only if the campaign offers it to players


## Moves on the board (Draw Steel)

Same scene and settings as the spell effects above, Motion on **Full**, a player on a second computer.

- [ ] Use an ability called a leap or a charge, then move its token -> it flies or runs there and the floor cracks; the token stands exactly where it was put. Use one on someone beside it -> it plays at once
- [ ] A roar, a summons and a villain action -> the floor bends, hands open the floor, and a shadow with the action's name. Afterwards every token looks as it did and the map is not darker
- [ ] A villain's three actions, one after another -> a black sun rises with the action's name, then its chains take hold, then it falls. In Customize → **Tokens and effects** → Abilities, give one of them another look -> that look plays instead
- [ ] Give an ability **Torn up with the floor** -> the piece that rises looks like the map under the target. On a scene with no picture -> grey stone. Try it on an upper floor of a scene with levels -> that floor's picture
- [ ] During **The black sun takes hold**, drag a hero somewhere else -> the chain follows and the hero ends exactly where you put them
- [ ] An ability that turns a monster invisible, then hide the monster -> the player sees three of it fade alike, with nothing to say where it went
- [ ] **The plan on the floor** or **A gale** with a hidden monster near -> no arrow, wind or shadow touches it on the player's screen
- [ ] A move behind a wall or in fog -> the player sees none of it
- [ ] Place an area that lasts from an acid, web or fire ability -> the ground stays in exactly its squares, under the tokens (fog lies over them), until the area is removed. Move the area -> the ground follows
- [ ] Leave the board alone for ten seconds -> the ground stops moving and stays visible
- [ ] Right-click a monster → **Show your hand**, drag over squares, **Show the table** -> the player sees them. **Let it land** -> the blow falls on all of them. Mark again and end that monster's turn -> the marks go. Do it for a hidden monster -> only the Director sees them
- [ ] A player drops an enemy -> **How does it end?** with three choices on that player's screen only; everyone sees the one picked. Press nothing -> one plays by itself after six seconds. The enemy is at 0 as usual either way. Turn off "Heroes choose how an enemy goes" -> none of this
- [ ] A player right-clicks their hero → **Make this hero's own moves**, draws a line, **Try it on the map** -> the blade follows the line. Use a weapon ability beside an enemy -> everyone sees that line. Build a move for an ability and use it -> that move and its words
- [ ] A hero's ability gives an ally a strike, and that ally strikes an enemy near both -> the two play it as one, with both names
- [ ] Motion **Calm** or **Off** -> no moves, endings or swings; ground is a still picture; shown squares still show

## Conditions on tokens (Draw Steel)

On a Draw Steel scene with a hero and a monster, as the GM, with a player on a second browser. Turn conditions on from the token's right-click condition menu.

- [ ] **Bleeding** -> a dark cut, blood runs, drops fall and a small pool grows. **Dazed** -> three gold stars circle. **Slowed** -> clock ticks round the rim, one each second. Broken: nothing, or Foundry's icon only
- [ ] **Restrained** -> iron manacles. Configure Settings → Chronicle Sync → **Restrained look** -> Stone shackles, A soft net, Plain lines and Bound by the caster each show instead. The last has a thread to the caster, but none for a player who can't see the caster. An ability with "net" or "rope" in its name always throws the net
- [ ] **Weakened** -> the token loses its colour and dims, and grey motes drift off. Remove it -> the colour comes back fully
- [ ] A monster frightens the hero -> the hero recoils, a shadow stretches away from the monster and the token shivers now and then. A second monster frightens it -> the shadow swings round. Hide that monster -> on the player's screen the shadow falls straight down, never towards it
- [ ] Pass a save on a save-ends condition -> the look breaks off. Remove a condition from the menu -> it fades. Move the token -> the look travels with it. Reload -> looks show at once, with no arrival replayed
- [ ] Motion **Calm** -> looks fade in and hold still; **Off** -> they show at once. Mouse still for 10 seconds -> movement slows to a stop
- [ ] A Secret or hidden token with conditions -> the player sees no look

Looks chosen in Chronicle, under Customize → **Tokens and effects**. A change arrives without a reload.

- [ ] **Each condition**: set Dazed to **Halo** -> a dazed hero has a ring of light instead of stars
- [ ] **Abilities**: add "Dolabra and Net" with Restrained → Stone shackles -> that ability shows stone shackles, though its name says net. Turn **Guess restrained from the ability's name** off -> another ability with "net" in its name shows the campaign's look
- [ ] A boss creature's page → **Editor** on its picture → **Effects**: pick a soft net for one ability -> that ability shows the net; every other creature keeps the campaign look
- [ ] As a player, pick **Halo** for a dazing ability on your hero's page. Not offered to players in Customize -> the target shows the campaign look; offered -> the halo

## Combat tab and turn ribbon (Draw Steel)

Needs two player logins (one hero each), and a scene with both heroes and two monsters, one of them hidden.

- [ ] In a new world the Combat tab is Draw Steel's own tracker. Configure Settings → Chronicle Sync → **Use Chronicle's Combat tab** on, and reload -> Chronicle's tab replaces it. Off again, and reload -> the system's tracker is back, with no turn ribbon or flourishes
- [ ] No fight: the GM sees **Sudden fight**, **Practice fight** and the planned fights; a player sees "No fight right now." **Sudden fight** -> every token in sight joins; the hidden monster is left out
- [ ] Before round 1: **Roll for first** posts a d10 everyone sees and picks the side; **Begin round 1** stays greyed until a side is chosen
- [ ] A player presses **Go** on their hero -> it is Acting and its heroic resource rises by the turn gain once. **End turn** -> the pick moves to the Director. A player has no button to start another player's hero, a monster, or anyone out of turn
- [ ] GM: **Start now** on a hero out of order -> the pick doesn't move. Drag a hero card above another -> both players see the new order
- [ ] A hero whose ability lets them act when another hero's turn ends -> **Go next** shows right then and doesn't use up the heroes' pick. A whole group defeated -> it shows Down and the picks still alternate
- [ ] The Malice line reads "Malice N, +N next round", and the next round adds exactly that. At the sidebar's narrowest, Go, Ready and Done still show
- [ ] GM only: with goblins in the fight and Malice at 5 -> under the score, "N you can pay for now" with one line per feature, and "N more once Malice grows". A line opens its rules. Broken: a player sees any of it

Turn ribbon and explanations.

- [ ] Faces run in order: done, now, next. When the GM starts the hidden monster, players read "Someone unseen" with no picture. **Hero token: 2 surges** asks first; **Raise hand** moves the face. With Motion on Calm or reduce motion, the ribbon and its panels appear without sliding
- [ ] The `?`, then a click on a Recoveries number, a condition or an ability -> a card only you see. **Show the table** posts it to everyone; a secret block on an item stays out of what players see
- [ ] A hero's turn starts -> the class's flourish plays at the token; the player can pick another under "Your turn looks like". Motion **Calm** -> a plain ring; **Off** -> none

Practice is the Director's alone.

- [ ] With a player logged in on another scene, start a **Practice fight**, use a hero's and a monster's ability, damage the hero and give it a condition -> the player sees "No fight right now.", no ribbon, no rolls or cards in chat, no 3D dice and no change on their hero's token; Chronicle's rolls and the hero's Chronicle page show none of it
- [ ] Before Begin give a hero Bleeding (save ends). In practice remove it, add Dazed, take damage, spend a Recovery and change Malice -> **End practice** puts Stamina, Recoveries, resource, surges, Victories, conditions with their endings, Malice and hero tokens back, with no Victories dialog. Ending it from another GM's browser refuses and says why

Effects on the ribbon.

- [ ] GM: the + under a monster group's face -> pick a creature, **Slowed**, **EoT**, **Put it on** -> a circle under the face, on the token and on the Combat tab card ("Slowed, by <name>, EoT"). Its ring empties as turns pass, and it goes at the end of that creature's next turn
- [ ] Click a circle -> a bar shows how long it lasts, with **Save ends** and **Take it off**
- [ ] Player: the + shows only under your own hero. A monster's circles open but have no **Take it off**, except for an effect your hero caused. A hidden monster shows players no circles, and an effect it caused has no "by"

Abilities, targets and areas.

- [ ] Player with nobody targeted uses a melee strike -> enemies in reach get a soft ring, others a dim disc, and a bar reads "<ability>: pick 1". Only a lit one opens the system's roll. **Cancel** or Escape stops; **Without a target** rolls with none. On a hex scene the system's own dialog opens instead
- [ ] Targets show as a ring on the ground in each person's colour, with no Foundry arrows. Place a burst or cube -> every creature with any square inside is targeted
- [ ] Player rolls on a monster and presses **Apply damage** -> it loses that Stamina once, the button reads Applied for everyone, and the Director gets a toast naming player, hit, monster and ability. With no GM in -> it says a Director must be connected
- [ ] A player cannot apply another player's card, damage to another player's hero, or a part the Director added or re-rolled after the card was made. Applying a condition to an ally works

Summoned minions. Needs a hero with a Draw Steel summoning ability. Place a squad from its chat card, then **Add who's here to the tracker**.

- [ ] The squad has no card, no Go and no ribbon face of its own. The summoner's card has a line "N minions" with a dot per minion (a ring for each one down), and the summoner's face on the ribbon carries the same count
- [ ] The summoner's turn starts -> the line opens with names, Stamina and a face per minion; it folds when the turn ends. Click it -> it folds or opens. Click a face -> your view alone pans to that token
- [ ] The Director and the summoner's player see Stamina; other players see only dots. A hidden minion is not counted for players. Damage or defeat minions -> bar, dots and count follow
- [ ] During the summoner's turn a thin mint ring sits at the foot of the summoner and each standing minion, under any condition look, and none is left behind when the turn or fight ends or the scene changes. Off-turn, resting the cursor on a minion opens its summoner's strip. A player sees no ring on a hidden one
- [ ] A summons whose summoner is not in the fight -> its own card and its own turn
- [ ] End the fight with minions on the map -> the Director alone gets a box listing the ones that fought. **Keep them** leaves everything; **Remove their tokens** removes those tokens and keeps the actors. No box after a practice fight, or one that never reached round 1

### The Summoner's Minions tab (Draw Steel, Chronicle hero sheet)

Needs a Summoner hero with a circle picked, on the Chronicle hero sheet, and a second player login with another hero.

- [ ] Open the sheet in each look (**Sheet look** in the title bar) -> a Minions tab after Abilities, in that look's style. A hero of another class has none
- [ ] No minions out -> chips for the formation, "Minions 0", "Range N · 5 + Reason" and "Act on your turn"; Squads says none are out; Portfolio has a card per minion with its cost ("1 each", "3 for 2")
- [ ] Press a card -> Draw Steel's Call Forth dialog opens with that minion picked, then places the tokens. Essence drops by the cost, and the tab lists the minions with Stamina and a bar. A minion that falls in a fight dims
- [ ] A card the hero can't afford is dimmed and says "Not enough Essence." on hover. A player who may not create actors has every card dimmed, with the reason
- [ ] The other player sees the chips, faces and portfolio, no Stamina numbers or bars, and their cards do nothing

### Using an ability from the map

Needs a fight, a player in their own browser with a hero on the scene, and a foe.

- [ ] Player, on your turn: open the ability strip, press an ability and hold, then pull it onto the map -> a small card follows the pointer. Over a foe it turns and shows the chance, the dice and why ("Edge: above them"). Let go -> it is used on that foe. Broken: nothing follows, or the whole strip moves
- [ ] Pull one out and let go on the strip, or press Escape -> nothing is used and nothing is spent
- [ ] The same from the full screen, and from a hero sheet lying over the foe -> the screen or sheet fades while you hold the card, and letting go on the foe uses it. Director on the full screen -> a player's ask shows in the bottom right corner
- [ ] Press an ability instead of pulling it -> the foes in reach light up; resting on one shows the same card, a click uses it
- [ ] Phone or tablet: the first tap on a foe shows the card, the second uses it
- [ ] Hide a foe beside a ranged hero (Director), then the player points at another foe -> the player's card says nothing of it. After the roll, only the Director's chat line says a hidden creature changed it
- [ ] Player, off your turn or without enough of the resource: use an ability -> it says why, with **Ask your Director**. Press it -> the Director sees who asks, for what and why, with **Allow it** and **Not now**. Allow it -> the ability goes on, and its chat line says what was in the way and that the Director allowed it; the resource stops at its lowest, never below
- [ ] The same with no Director connected -> **Use it anyway** in place of asking
- [ ] Director: use a monster's ability that makes the heroes roll -> each hero's chance shows first, with **Use it** and **Cancel**. The player's screen shows the test and only their own hero's chance
- [ ] Out of a fight -> nothing is ever stopped

## Character claims

Needs Player Character Claiming on in Chronicle, a character linked to an actor, and two players linked to Chronicle members (Chronicle Sync → Settings → Players). Run as the GM.

- [ ] In Chronicle, give the character to player A -> within seconds A is **Owner** in the actor's Ownership settings and can edit the sheet. Nothing about ownership is sent back to Chronicle
- [ ] Give it to player B -> B is Owner, A still is too, and the GM gets one notice saying so. Unassign it -> Foundry ownership stays as it is
- [ ] Give it to a member with no Foundry user -> no change, one GM notice, and the Players pane shows "Owns a character, not linked". Link them, **Save**, reconnect -> they are Owner
- [ ] A linked player with no hero here claims a hero that has no actor -> the actor appears in the Heroes folder, theirs, and it is their character in Foundry's **User Configuration**. A player who already owns a hero here, or isn't linked -> no actor is made
- [ ] Claim a hero with no actor for a member not linked yet, then link them -> the actor appears, theirs. A player whose character you already chose keeps it. Reconnect -> no notice or ownership change for claims already applied

## Stashes

Needs the Armory add-on on in Chronicle, a character linked to an actor, and a linked player.

- [ ] A linked character's sheet has a **Stashes** button in its title bar: players on their own characters, the GM on all. With the Armory off there is none
- [ ] The window has the character on the left, a destination on the right, a downtime badge and Move and History tabs. The GM moves an item or money -> both sheets follow at once
- [ ] A player moves something -> "Sent to your GM", and the GM gets a whispered **Stash request** card. **Approve** -> both inventories change; **Turn down** -> nothing moves. The card and the player's window say who answered
- [ ] Move an item away from the character in Chronicle -> it leaves the Foundry sheet. Remove it from the character any other way in Chronicle -> the Foundry item is only unlinked, never deleted
- [ ] No GM in -> a player's move says "Stashes need your GM to be connected."

## Quest Board

Needs a category or place page in Chronicle with a board and a pinned notice, and the GM connected.

- [ ] The Satchel's **Quests** tab: the drop-down switches place and the arrows turn boards. Notices, sticky notes, pinned pages and red strings sit where Chronicle has them; one due soon or late says so
- [ ] Click a notice -> its quest opens as a paper sheet, with **Back to the board**; the GM also sees the ledger
- [ ] GM ticks a step, presses its eye and changes the status -> Chronicle's page shows the same. Edit it in Chronicle -> the open window follows
- [ ] GM: **Hand out** coins to two characters and an item to one -> each sheet gets its share, and the ledger reads "Handed out to the party"
- [ ] A player sees no hidden notice, no hidden step ("More steps the party has yet to learn" instead) and no ledger
- [ ] GM: pin a page players can't see -> **Page hidden from players** under it. Press its open-lock button -> the mark goes and "Players can see it now." shows. Broken: no mark, or a player's board shows one
- [ ] A journal synced from a quest page has **Open quest** in its header. No GM in -> a player's board says it needs the GM

## Crafting

Needs Chronicle's crafting add-on on, a character linked to an actor, a linked player, and two finds in the spoils tray (Chronicle: Crafting page → **Put in the tray**), one identified and one not.

- [ ] A linked character's sheet has a **Crafting** button (a flask), for its player and the GM. It opens the Satchel on **Crafting** with that hero's spoils, projects and recipes. With crafting off there is no button, and the tab says crafting is off
- [ ] Player: **Take** an identified find -> the item lands on the Foundry sheet and the GM gets a whisper "<hero> (<player>) took …". **Harvest** -> dice and tier show, and the sheet gets what the roll gave
- [ ] **Study it** on the unidentified find -> the test shows; a pass names it for everyone. A second try waits for the next respite
- [ ] Start a recipe, log a respite in Chronicle, roll -> the points go up; the finishing roll puts the item on the sheet
- [ ] **Try something new**, pick items, **Try it** -> the result shows at once and the sheet loses what was used. **Break one down** and **Help** on a party member's project each show their result, and the GM gets a whisper
- [ ] **Work at the bench on Chronicle** opens the hero's page there. In a narrow window the rows stack without overlapping
- [ ] A player only ever sees their own hero. No GM in -> "Crafting waits for your GM", and it fills in when the GM joins

### The end-of-combat spoils prompt

Needs drop lists on two creature pages (Chronicle: Crafting → Spoils), their actors from creature sync, and a planned encounter with a second stage.

- [ ] Fight both creatures, a token with no Chronicle page and a player's character. Defeat the first three and end the combat -> "The fight is over" lists both creatures with what they leave; the page-less one is greyed out; the character is not listed
- [ ] Untick one and press **Put in the tray** -> only the other's spoils show in the players' Satchel and on Chronicle's Spoils tab. **Not now** -> nothing goes in
- [ ] End the planned encounter before its second stage -> "Is the whole fight over?" **Hold for the next stage** puts nothing in; end the next combat -> the held creature is listed too, once. **The whole fight is over** -> the spoils window opens at once
- [ ] No drop lists, or crafting off -> no window. Two GMs in -> only one gets it

## Cut scenes

Needs Chronicle's Cut scenes add-on with one saved scene, a GM client, two linked players logged in, and a third linked player who is not.

- [ ] In Chronicle open the scene → **Show to…**, tick the first player, **Show** -> only that player's Foundry goes dark and plays it full screen; the GM's and the other player's don't change
- [ ] Escape or the small close control ends it, and a note says where to watch it again. Shown to both, then **Stop** in Chronicle -> both screens clear at once. A scene whose ending is a tap shows **Close** once its last layer has finished. With Motion **Calm**, no drifting particles
- [ ] Show it to the logged-out player and log them in within two minutes -> it plays once Foundry has loaded. Later than that -> it doesn't play, but it is in their Satchel
- [ ] Satchel → **Cut scenes** lists only the scenes shown to that player, each with "Until <time>" and **Watch again**. With a rewatch time of 1 hour, the row leaves an open Satchel when the hour is up
- [ ] A scene with a moment -> the player answers in the scene (their own words, **Leave it to your GM**, or a roll) and the GM reads it in Chronicle before it joins the story
- [ ] **Preview in Foundry** in Chronicle's workshop -> plays on the GM's screen only
- [ ] GM out -> the tab still plays the scenes shown this session, and fills in when the GM is back. A player who isn't linked reads "Not linked to Chronicle yet". Add-on off -> no tab
- [ ] Nothing of a scene is saved in the world: in the player's browser console, `game.journal.contents.some(j => JSON.stringify(j.flags).includes("Something"))` is `false` (use a word from the scene)

## Widgets drawer and default layouts

Needs a synced calendar, a GM and a linked player (Mira) on two browsers, and two scenes.

- [ ] Everyone has a **Widgets drawer** button in their Chronicle tools. It opens beside the tools with tiles for Calendar, Jot notes, Cards and Weather. A Tracker ribbon or Turn ribbon tile in a normal game is wrong: the screen has both. With calendar sync off there is no Calendar tile. The button again, the X or Escape closes it; Escape while typing in chat does not. A world not connected to Chronicle has none
- [ ] Drag a tile onto the table, or press **Put on table** -> the widget lands there for this person only. **Put away** takes it off. The drawer drags by its title bar and reopens where you left it
- [ ] Point at each widget -> round buttons fan out into the open table: lock, shrink (not on the small globe, the jot icon or a pill), × and, on the calendar, its look. Move onto a button -> the fan stays; move away -> it folds. At each screen edge it opens the other way.
- [ ] Lock -> the widget no longer drags; unlock -> it does. Locks and places survive a reload, per person. × -> it goes, and the drawer brings it back where it was
- [ ] Tab to a widget's button, or tap it on a touch screen -> its fan opens; Escape or a tap elsewhere closes it. Motion **Calm** -> the buttons fade in place
- [ ] GM on scene A: arrange the ribbon and calendar, **Save for this scene** -> on scene A, widgets Mira never moved go to the same part of her screen, even in a smaller window. Ones she moved herself stay, also after a second save
- [ ] GM: arrange a fight layout, **Save for any fight**, start a combat -> Mira's unmoved widgets go to it, and back when the combat ends
- [ ] **Clear this scene's** and **Clear the fight's** -> nothing moves on Mira's table. A default never moves the GM's own widgets
- [ ] With the drawer open, drag an actor onto the canvas -> a token is placed as usual and no widget moves

## Satchel and notebook

- [ ] Players have an **Open my Satchel** button (a briefcase). The GM opens it with a key bound to "Open my Satchel" in Configure Controls, or a hero sheet's **Crafting** button. It opens on the tab it was last on
- [ ] A player's **Stash** tab shows their character's Stashes. With no Chronicle character it says so; for the GM it points to the DM Screen's Stashes
- [ ] **Notebook**, first time: **Connect to Chronicle** → Allow -> the player's own Journal appears. A player who isn't linked reads "hasn't matched your Foundry login"; one who allows with another account reads "isn't the one your GM matched". Disconnect the player in Chronicle -> "no longer accepts this connection" with a Connect button
- [ ] Jot notes is a round pen icon near the bottom right. Click it -> the notes open and close. Drag it quickly, and the open panel by its top bar -> each stays under the pointer, and both are where you left them after a reload
- [ ] With no sheet open and no token selected -> "Jot on <hero>, your hero". Select a synced creature's token -> it names the creature, "your selected token". Open a linked journal -> that page, "the open sheet". Close it -> back to the token
- [ ] Type a line and press Enter -> it appears in the list and on that page's Jot notes in Chronicle. A letter such as J typed there never triggers a Foundry shortcut. Click the page name -> pick another page
- [ ] No token, no hero, and a scene whose notes journal belongs to a page Mira can't see -> "choose a page"; Enter opens the search and keeps her words
- [ ] A world that still has the old "Chronicle Notes" journal folder: load it as the GM -> the folder is in "Chronicle: removed", with everything still in it

## Rules at hand (Draw Steel)

- [ ] Open a monster's sheet, for example a Human Brawler from the compendium -> a book icon by the close button. Press it -> a drawer "Rules at hand" lists M < 2, Grabbed, Escape Grab, 1 Malice and Concealment, one line each.
- [ ] Press Grabbed -> the whole rule unfolds; again -> it folds. Escape closes the drawer. A player's own hero sheet has the same drawer, though their browser holds no API key

## Import Wizard

- [ ] Chronicle Sync → Settings → Connection → **Setup Wizard** -> steps Connect, Scan World, Map Types, Tags, Characters, Review inside the same window. Connect fills in its checks by itself. Without tags in Chronicle, or a matching game system, the Tags or Characters step is skipped
- [ ] Review lists what will be made and nothing is sent before **Start Import**; run it -> exactly those pages exist in Chronicle
- [ ] In a world with no connection -> "Set up Chronicle in this world" with five steps. **Connect and continue** opens the wizard in the same window; **Skip setup** shows the four sections, and the wizard doesn't come back on the next open

## Problem reports (privacy, module #94)

Needs a GM and a player client, on each of Foundry v12, v13 and v14.

- [ ] Player: open a character's Stashes window, **Report a problem**, send text -> "Sent to your GM". The GM reads "<name> reported a problem", and Problems shows a badge
- [ ] The GM's Journal sidebar, the Import Wizard and the Pages list show no "Chronicle: problem reports" entry, and Chronicle gets no such page
- [ ] In the player's browser console, `game.journal.contents.some(j => j.name.includes("problem reports"))` is `false`; in the GM's it is `true`
- [ ] Reload the GM -> the report is still under Problems → Player reports, once

## Error Recovery

- [ ] Stop Chronicle and edit a synced journal -> the GM gets a warning that it is queued, Problems → Health says a change is waiting. Start Chronicle -> it reconnects without a reload and the change is sent by itself
- [ ] The first sync after connecting fails -> it is tried again within 30 seconds, with no reload. One page that fails -> the others still sync

### Catch-up after a closed world
- [ ] Close Foundry. In Chronicle edit a page, a character and its inventory; reopen the world -> all three changes appear without **Sync all again**
- [ ] Delete a page in Chronicle while Foundry is closed, reopen -> its journal is in the "Chronicle: removed" folder, not deleted
- [ ] Against an older Chronicle with no change feed -> reopening still catches up, only slower
- [ ] A Chronicle that stops answering mid-request -> the request gives up after 30 seconds and later changes still sync

### Reconnect catch-up
- [ ] Pull the network until the status pill turns yellow or red, change a page in Chronicle, reconnect -> the change appears after a few seconds with no reload, and the activity log says the changes were fetched again. Several quick drops -> one catch-up

## Sync Dashboard

The Chronicle Sync window has a left rail of four sections: Overview, Linked
(Pages, Characters, Maps, Shops, Calendar), Problems (Health, Player reports,
History) and Settings.

### Access
- [ ] The **Open Chronicle Sync** button, or a click on the sidebar status icon while connected, opens the window; GM only. Disconnected: a click tries to reconnect, a right-click opens the window
- [ ] With no connection set -> "Set up Chronicle in this world", five steps, and one **Connect line** field
- [ ] Paste a connect line (Chronicle: **Campaign settings** → **Connections** → **Open Foundry**, under Connection) -> "Chronicle answers", "Key accepted", "Campaign found" and the game system tick by themselves and **Connect and continue** turns on. It goes straight to the Scan step, or asks for one reload first
- [ ] A wrong key -> a cross that says what to do, and the button stays off. "hello" -> "That is not a connect line". The line is never shown back
- [ ] Change a field in Settings while a player sends a report -> your change is still there. **Undo changes** puts the saved values back. **Open Chronicle Sync settings** in Configure Settings opens the window here

### Tabs
- [ ] **Overview**: a connection banner (with **Reconnect** when down); tiles that open their panes; "Needs Attention" lists only real problems, each row opening the pane that fixes it. **Sync Everything Now** works, and **Clear Log** empties Recent Activity
- [ ] **Pages**: one heading per type. Each row has the name, a lock only when hidden from players, a state, at most one button and a ⋯ menu. Search filters as you type, also inside folded types
- [ ] Fold a type, or open Linked → Maps, then close the window or reload -> it is as you left it, per person. A type's ⋯ menu turns its sync off -> "9 pages, sync off for this type"
- [ ] **New type** -> a box with name, plural, icon and colour. Make "Quest" -> its heading appears, and it is in **Change type**. Close the box without a name -> nothing is made
- [ ] A row's ⋯ menu: **Sync this page again**, **Show to players** / **Hide from players**, **Turn sync off for this page**, **Copy details for help**. The copied text has the name, state and recent errors, and none of the page's words and no key
- [ ] **Select**, tick pages -> **Change type**, **Show to players**, **Hide from players** and **Delete** turn on. **Delete** asks first, since it deletes in Chronicle for good. **Done selecting** forgets the ticks
- [ ] A page edited in Chronicle while its live update was missed -> "Catching up…", then "In sync", with no click. One made while Foundry was closed -> "Bringing in…", then its journal exists. With sync off for it -> "Only in Chronicle, sync off", left alone
- [ ] Chronicle down, edit a synced journal -> "Waiting to send"; once it is back it sends by itself. One that fails -> "Couldn't sync" or "Couldn't send" in red, the reason on hover, and **Try again**
- [ ] A journal made while Chronicle was down -> "Sending…", then "In sync", with its text in Chronicle and a notice. One hidden from players arrives hidden from players
- [ ] A journal in "Chronicle: removed" reads "Set aside" and is never sent by itself. **Turn sync off for this journal** -> "Sync off", and it stays in Foundry; on again -> it is sent
- [ ] A journal named like an unlinked Chronicle page -> neither is copied; both rows say so, with **Link**. **Link** asks first and says whose text is kept. Yes -> one row with that text on both sides. No -> nothing changes. A journal named like a page that already has one is sent only when you press **Send**
- [ ] Settings → Advanced → **Sync changes as they happen** off -> nothing in the list moves by itself, and a line above it says why. What syncs → Journals on **From Chronicle** -> journals are not sent; on **From Foundry** -> pages are not brought in
- [ ] **Bring in all** and **Send all** ask first and name what they leave out. Maps and calendar notes are never listed under "Only in Foundry"
- [ ] **Characters**: "Needs a match" comes first, with a count on the rail. **Match** or **Create new** -> the row links and leaves the list. **Calendar** and **Shops** say in words why they are empty

### Settings (in Chronicle Sync)
- [ ] **Players**: a row per Chronicle member with Linked or Not linked and a Foundry player to choose. Change one, **Save**, reopen -> it stuck and the others are unchanged. **Fetch members again** re-reads the list
- [ ] **What syncs**: pick a type under **New Foundry journals go to Chronicle as**, **Save**, make a journal -> its Chronicle page has that type
- [ ] Delete a synced page in Chronicle -> its journal moves to "Chronicle: removed" and Overview says "1 page removed in Chronicle was set aside". The row opens Pages, where it can be sent back or deleted. Deleting asks, and changes nothing in Chronicle

### Test Connection (Chronicle Sync → Settings → Connection)
- [ ] **Test connection** with the right details -> "Chronicle answers", "Key accepted", "Campaign found" and the game system. The API key field is always empty, and says "Saved in this browser"
- [ ] A wrong address, key or campaign, or a browser that blocks the address -> a cross that says which one it is and what to do. No matching game system -> which ones Chronicle has

### Problems
- [ ] **Health** is a checklist of plain sentences, problems first, each with at most one button. With changes waiting, **Show them** lists them and **Send them now** sends them
- [ ] **Copy a report for help** -> the clipboard has versions, connection, recent activity and errors, and no API key. **For troubleshooting** opens the error log and more
- [ ] A Chronicle with a different shop room than the module's -> "This module's shop room doesn't match your Chronicle" and what to update. With matching releases there is no such row
- [ ] **Player reports** shows what players sent, with a badge for new ones; **History** lists what synced, with a search and **Failures only**

## Dice mat

- [ ] Open it from the scene controls -> rows under the mat: Roll, Detail, Finish, Mat, Your tray, Others' dice. **Flat paper** -> the mat is paper, and Finish and Mat go away
- [ ] Detail **Detailed**, Finish **Oak**, Mat **Oxblood leather** -> the mat changes at once, in light and dark, and Configure Settings shows the same choices
- [ ] Pick d10 twice and + twice, **Roll** -> "2d10 + 2" in chat in your roll mode. A public roll's dice land on the mat in front of a tower whose roof is your colour
- [ ] Player: **Your tray** on **Bowl**, then roll publicly -> the GM's mat shows a bowl in their colour. **Others' dice** off -> only your own seat and dice show
- [ ] Type "r" in the chat box -> nothing rolls. Click a die on the mat and press R -> it rolls

## The one screen in ten minutes

Do this before the players arrive, on the computer you run the game from.

1. **It is there by itself.** After updating and reloading, a bar floats over the
   map with the date, your trackers and a few pieces, for you and for every
   player, whatever anyone had chosen before. Nowhere is there a "Try the new
   screen" or a "Go back to the old screen".
2. **The three sizes.** At the bar's right end, press the second small icon (at
   the side), then the third (the full screen), then the first (the bar). Press
   the line to fold it to a pill and the pill to bring it back.
3. **Open things.** Press the dice piece: the mat hangs under the bar. Press the
   map: it closes.
4. **A fight.** Put three tokens in a fight and press Begin. The bar turns to the
   turn order, and two arrows at its right swap between the two. Press a face,
   then End turn. End the fight: the arrows go. With Chronicle's Combat tab off,
   the bar has no turn order; that is a separate setting.
5. **A player.** In a second browser, join as a player. Press the hand at the
   bar's right end. On your screen their face shows with a hand and a small hand
   rises on their token. Press the face, then **Go ahead**: they are told so.

If the screen ever breaks, the separate strips and the page in the Chronicle tab
stand in until you reload, and no message appears. Then press F12, open Console
and copy the red lines for us. A reload tries the screen again.

## The one screen

Needs Draw Steel for the fight parts. Do it once as the Director and once as a player.

- Gone from a normal game, for the Director and for players: the dice button by
  the chat, the tracker ribbon, the turn ribbon (it floats only while the screen
  is in the sidebar behind another tab), and in the Director group Encounters,
  Respite, Night, Table tools, the dice mat and Find a rule. Broken: any of them
  still there, or the job of one not found on the screen.
- DM Screen → **The party** → **Victories and growth**, and the piece **At the
  benches** -> Chronicle's own cards open in the panel. A player's piece **Shown
  tonight** -> what was revealed this evening.
- A bar with a few pieces floats over the map. Press a piece: its
  panel hangs under it, and pressing away closes it. Press a second piece: the
  first closes.
- The icons at its right end swap the bar, the side and the full screen. The line
  folds it to a small pill; press the pill and it is back. Drag the bar by its
  dots, the pill, and the side panel by its sky: out onto the map, and back over
  the sidebar.
- A mock battle: **Fight** with no fight running -> **Practice fight**, then Begin.
  The panel says **Practice · nothing is kept**, players see no fight, and **End
  practice** puts Stamina, resources and Malice back. Where **Fight** offers **Turn
  it on** instead, press that first (it turns on Chronicle's Combat tab and reloads).
- At the side, press a line: its panel folds out over the map. "Keep open in the
  list" puts it inside the list instead.
- Start a fight with the Combat tab on: the bar turns to the turn order, as wide
  as before, and two arrows appear. Press a face, its effects and its actions, as
  on the old turn strip. End the fight: the arrows go.
- Press the pencil: pieces can be taken off, added and dragged, and a palette
  appears. Try each way to fill the bar, each full screen and each look. Another
  person's screen does not change. Reload: everything is as you left it.
- As a player, raise your hand in and out of a fight. A small hand rises on your
  token for everyone, and the Director sees your face with a hand, even with the
  screen at the side behind the chat (a notice then). Go ahead tells you so.
- As a player, look for anything that is the Director's: a hidden foe's name, a
  Director-only tracker, another hero's Stamina you can't open. None may show.
- With Chronicle open in a browser as the same player, press the hand there: it
  rises on their token here. Press Go ahead here: Chronicle says so too. Close
  the player's Foundry and raise it in Chronicle: you still see who.

## The players' screen (Draw Steel)

As a player with a hero in a started fight on a square grid:

- On your turn the strip lists main action, maneuver and move. Rest on an
  ability: who it reaches lights up. Press it: faces to pick appear in the
  strip, and no second bar floats over the map. Pick one: the roll's card shows
  in the strip, its buttons work, and that part is dimmed.
- Use a second maneuver: the main action dims too. Press Used to put a part back.
  Reload mid-turn: the same parts are still dimmed. End the turn: all are ready
  at the next one.
- On a foe's turn: the strip says who is acting and how many turns until yours.
  A hidden foe reads "Unseen".
- With a triggered ability that answers damage, have a hero in its reach take
  damage: an offer hangs from the screen with the ability's own words. It goes
  with Not now, with Use it, or when the turn moves on, and isn't offered when
  you are dazed or have used your triggered action this round.
- The Director asks you to draw from a deck: the ask hangs from the screen, and
  Draw sends the card into your hand.
- The party panel shows another hero's Stamina only if you can open that hero.
- The Director opens Ask for a roll, picks a test, a skill, a question and who
  rolls, and presses Ask them. Each of those players sees the ask hang from the
  screen and in the chat; Roll rolls it, the ask goes, and the Director's list
  shows the total. Nobody else is shown the ask. Stop asking takes it away.
- With the dice or another panel open, or the side screen behind the chat tab,
  an ask stands beside it instead of staying hidden.
- Shops lists the shops whose journal the player can see, and no others. Go in
  walks into the shop.
- Mysteries (needs the Chronicle add-on and a matched player) lists only what
  the Director has shown. Take a line back in Chronicle: it goes from the
  player's screen. Hide the page a line came from: its name goes within seconds.
- Open Dice: the mat holds its size from the start and nothing runs off screen.

## Companions and riding (Draw Steel)

Needs a creature page that players can see, owned by a player with a hero, its actor in Foundry (**Add to Foundry**), and a size 2 creature on the scene. As the GM, right-click the size 2 creature and press the horse-head button ("Mark <name> as a mount") first: only marked creatures can be ridden.

- [ ] That player right-clicks their hero -> "Bring out <name>" (a paw). Press it -> the companion lands on the nearest free square, also when players may not create tokens. With none free, that player is told. Again -> "Tuck away <name>". Another player sees neither
- [ ] A Tiny companion sits in one square, drawn at half size. A hero next to a creature of their own size gets no Mount button
- [ ] GM: the companion's Chronicle sheet -> a line "Spends <hero>'s Recoveries", and no EV or Malice. A creature that is no companion has EV and Malice and no such line
- [ ] Stand next to the size 2 mount and right-click -> "Mount <name>". Press it -> your token sits smaller on the mount's top-left square, above it. Move the mount -> the rider goes with it, on every client
- [ ] Right-click either -> "Dismount <name>" puts the rider beside the mount at full size. Dragging the rider off does the same. Delete the mount -> the rider stays on the map
- [ ] The marked mount shows a small saddle badge at its lower right, for players too. An unmarked size 2 creature has none and offers no Mount button
- [ ] As the player, drag your hero over the mount: a gold ring and a lit seat open on it. Drag away -> they close. Let go on it -> the hero climbs on and visibly shrinks into the seat (Foundry animating the size change is not yet proven: broken looks like a jump). Drag the hero over the unmarked creature, or over a marked one too small to carry it -> no ring, and letting go there leaves it standing. Walk the hero across the mount with the arrow keys -> it walks on past
- [ ] Director tools > Place a wagon: a plain wagon, two squares wide and three long, appears in the middle of the view (if it doesn't, or shows no picture, Foundry refused a token without an actor: right-click any cart token instead, press "Use this token as a wagon", and carry on with that one)
- [ ] Drag the wagon up beside the marked goat and let go: it turns to face the goat, stands just behind it, and two wooden shafts with a rope knot join them. Beside an unmarked creature nothing happens
- [ ] Move the goat a few squares, then round a corner: the wagon drives in the goat's tracks and takes the corner where the goat did (it doesn't cut across), and the shafts stay attached while both move, on every client. With Orrin riding the goat, both come along
- [ ] Right-click the wagon -> "Unhitch from <goat>", or the goat -> "Unhitch Wagon": the shafts vanish and the wagon stays. Hitch again, then drag the wagon away: it comes unhitched where you drop it. Hitch again and box-select both: dragging them together keeps the hitch
- [ ] As a player, drag your hero into the wagon's bed: it sits there, smaller, and rides along when the goat moves. Add a second token: both sit large. Add more: from three they sit two by two at about half size
- [ ] Put eight tokens (heroes and NPCs) in the wagon: six show in the bed and a "+2" shows at the back. Right-click the wagon -> "Aboard (8)" lists all eight, the last two marked "on the count"; press "Step off" on one -> it stands beside the wagon at full size and the count drops. A player sees their own hero's Step off and can use it
- [ ] Drag a rider out of the bed: it climbs down where you let go, at full size. Delete the wagon with riders in it: they stay on the map at full size
- [ ] Move the goat so the wagon would have to cross a wall: the wagon stays, the shafts vanish and you're told it stopped and came unhitched. The same if the goat goes up or down a floor. Move the goat, then press Ctrl+Z: the goat and the wagon both go back
- [ ] The mark is kept in Chronicle: unmark and re-mark with the horse-head button, reload Foundry -> the badge is as you left it. On a second scene with another token of the same creature, it is marked too
- [ ] In Chronicle, Game & features > Table rules > Riding, pick "A mount can be the same size as its rider, or bigger", with Foundry open as the GM. Without reloading, a hero next to a creature of their own size now gets "Mount <name>"; a smaller creature still doesn't. Foundry's Configure Settings > Chronicle Sync > Riding shows the same choice
- [ ] In Foundry, set Riding back to the book's rule and save. Reload Chronicle's Game & features page: Table rules shows the book's rule, and the Mount button for the same-size creature is gone

## The night's picture

Two browsers: a GM and a player who owns a hero.
- [ ] GM: **End the night** (moon) in the Director group, fill in where the party is, **End the night** -> both screens freeze into a picture of the map, each as that person saw it (the player's has no hidden tokens). Chat and the sidebar still work
- [ ] Both reload -> Foundry opens on the same picture, with the date, the line and the heroes; a hero whose player isn't here is grey and lights up when they join. The live map is never seen first
- [ ] **Go to the map**, or Escape -> the map, for this person only. GM: **Begin the night** -> the picture opens out and is gone for everyone, also after a reload
- [ ] A player on another computer -> the painted camp instead of a picture
- [ ] End a night by mistake -> **Keep playing after all** takes it away for everyone

### The evening panel

Needs a game night today in Chronicle, and a fight played or a test rolled since noon.
- [ ] GM: **The evening** on the DM Screen -> the fight and the test stand on a line in order, each asking how it went. In the side panel the line stands up
- [ ] Answer one -> the next is asked. Press a moment, **Leave it out of the recap** -> it is struck through. Reload -> both are kept
- [ ] **End the night** with nowhere written -> it asks for the place. Write it and end -> everyone's map is a picture, and Chronicle's calendar shows the night played. A weekly night has one next night, not two
- [ ] **Keep playing after all**, on the panel or the picture -> the picture goes and the panel asks again
- [ ] **Just mark it played** -> played in Chronicle, and no picture
- [ ] No game night today -> the panel says so and still offers just the picture

## The respite round the fire

Needs a game system with a respite (Draw Steel) and heroes in Chronicle's party.
- [ ] GM: **Take a respite round the fire** (tent) in the Director group, tick "Let each hero choose something to do", write an offer, **Light the fire** -> everyone sees the camp
- [ ] The player gets their hero's question: crafting projects in progress, the offer, something of their own, or rest. Their choice shows under their hero for all. **Back to the map** leaves a **Back to the fire** button
- [ ] GM: **Dawn breaks**, edit what each hero got done, **Take the rest** -> the picture turns to dawn, and the heroes' numbers change in Chronicle, then on their Foundry sheets. **Undo the rest** puts them back
- [ ] **Call it off** instead -> the camp closes and no number changes

## Letters one hero holds

Foundry on https or localhost, two players.
- [ ] GM: right-click a synced page in the Journal tab -> **Hand to a hero as a letter** -> it opens as paper for that hero's player only. The other sees "… is reading a letter" and its outside, never a word or the page's name. GM-only text is not in it
- [ ] The holder: a hero under **Pass it to** -> it opens there and closes here. **Show everyone** asks first, then opens for all. **Keep it in your Satchel** -> it is in the Satchel's Letters tab
- [ ] GM: Satchel, Letters -> who holds what, **Read** and **Take back**

## Montages (Draw Steel)

Needs a Chronicle page with a Tests block holding a montage.
- [ ] GM: **Run a montage** in the Director group -> the form lists montages only. Pick one, leave "Each hero says what they try, in turn" and the road, **Start**, click the map -> a dashed road runs from the party to that spot
- [ ] The player whose turn it is gets a prompt and a ring round their portrait. They type what they try and pick a characteristic -> the GM sees it, says how hard, and the player's **Roll** button rolls in chat
- [ ] The road lights a segment (or the bar fills), and the count in Chronicle's Tests block moves by one with the roll in its log. A player rolling for a hero they don't own counts nothing
- [ ] Reach the limit -> a banner shows the result and the Victories; **Record** -> the Chronicle block shows it
- [ ] "Everyone at once" with the bar -> every hero is asked together. A player who closes Foundry mid-montage and comes back sees the same state
