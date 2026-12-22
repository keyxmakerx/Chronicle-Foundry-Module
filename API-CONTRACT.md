# Chronicle API Contract

Every Chronicle REST endpoint and WebSocket message the Foundry module depends on.

## Authentication

All REST requests include a Bearer token:
```
Authorization: Bearer <api-key>
```

REST requests also carry the module's manifest version so Chronicle can tell
an owner when the module is out of date:
```
X-Chronicle-Module-Version: <module.json version>
```
Omitted when unreadable. An older Chronicle's CORS refuses the header; the
module retries that request once without it and stops sending it for the
session (`scripts/_module-version.mjs`). WebSocket connections do not send it.

A key belongs to one Foundry world. The module makes a random identity for the
world once (hidden world setting `worldIdentity`) and sends it on every request:
```
X-Device-Fingerprint: <32 hex characters>
```
The WebSocket upgrade cannot set headers, so it carries the same value as
`?device=<identity>`. Chronicle locks a key to the first identity it sees.
Afterwards a request with no identity or a different one is refused:
```
HTTP 403
{"error":"key_locked_to_other_world","message":"this key is locked to the Foundry world it was set up in; ..."}
```
A refused different identity is kept on the key for the campaign owner, who
presses Allow in Chronicle's Foundry settings to move the lock. A key that is
not locked yet still accepts requests with no identity (modules from before the
lock). The module shows one notification per session on this error
(`scripts/_world-identity.mjs`, `scripts/api-client.mjs`). Re-verify by:
2027-02-04 (Chronicle `internal/plugins/syncapi/service.go` `CheckDeviceLock`,
`internal/websocket/auth.go`)

`GET /api/version` is public and outside the campaign path: `{"version": "<build>"}`
(a release tag, a commit, or `unknown`). The module reads it on connect without
the key (`scripts/_chronicle-version.mjs`).

WebSocket connections authenticate via query parameter at connection time:
```
wss://chronicle.example.com/ws?token=<api-key>
```

API keys are scoped to a single campaign. The key determines:
- Which campaign's data is accessible
- Permission level: `read` (GET), `write` (POST/PUT/DELETE), `sync` (sync endpoints)
- A `sync`-level key covers read + write + sync
- Rate limit: 300 requests/minute by default, set per key. Over it: `429` with `Retry-After` in seconds; the module pauses all REST calls until then and resends the refused one at most twice

## Connect Line

Chronicle shows campaign owners a one-paste line that carries everything the
module needs:
```
chronicle://chronicle.example.net/c/<campaignId>?key=<apiKey>
chronicle+http://192.168.1.5:8080/sub/c/<campaignId>?key=<apiKey>
```
- Scheme `chronicle:` means `https://<host[:port]><path>`; `chronicle+http:`
  means `http://<host[:port]><path>` (plain-http instances).
- `<path>` is everything before the final `/c/<campaignId>` segment; it is
  empty unless Chronicle is served under a sub-path. The result is the `apiUrl`
  setting.
- `key` is the URL-decoded query parameter and becomes the API key.
- Any other scheme, a missing key or campaign id, or userinfo in the line is
  invalid and changes nothing.

The module parses it in `scripts/_connect-line.mjs` (`parseConnectLine`); a GM
pastes it into the Connect line field of Chronicle Sync's Settings (Connection),
which fills the URL, campaign ID and client-scoped API key and then clears itself.

## Base URL Pattern

All REST endpoints are prefixed with:
```
{chronicleUrl}/api/v1/campaigns/{campaignId}
```

The module's `api-client.mjs` constructs this from settings:
```javascript
const baseUrl = getSetting('apiUrl');     // e.g., "https://chronicle.example.com"
const campaignId = getSetting('campaignId'); // UUID
// Requests go to: baseUrl + "/api/v1/campaigns/" + campaignId + path
```

## Error Response Format

All error responses follow:
```json
{
  "error": "Human-readable error message"
}
```

HTTP status codes:
- `400` — Bad request (invalid input)
- `401` — Unauthorized (missing/invalid API key)
- `403` — Forbidden (insufficient permissions)
- `404` — Not found
- `409` — Conflict (optimistic concurrency via `expected_updated_at`)
- `429` — Rate limited
- `500` — Server error

---

### Structured errors on the syncapi group

Some syncapi endpoints invert the field roles above: `error` is a
machine-readable code, `message` is the human sentence.

```
HTTP 503
{"error":"calendar_rebuilding","message":"Chronicle's calendar is being rebuilt and is temporarily unavailable. Calendar sync is paused; maps, actors, items and notes are unaffected."}
```

- `503` — a subsystem is deliberately unavailable, distinct from `500`
  (fault) and `404` (route absent on this build). Never read it as an empty
  resource.
- `scripts/api-client.mjs` attaches `err.status`, `err.code`,
  `err.serverMessage` to the thrown error; callers key on the code. Message
  format stays stable (`Chronicle API error <status>: <body>`) as a regex
  fallback for transports that lose the status.

**Re-verify by: when calendar V5 ships.**

## REST Endpoints

### Systems

#### GET /systems
Lists all available game systems for this campaign.

**Used by:** `sync-manager.mjs` → `_detectSystem()`

**Response:**
```json
{
  "data": [
    { "id": "dnd5e", "name": "D&D 5th Edition", "status": "available",
      "enabled": true, "has_character_fields": true, "has_item_fields": true,
      "foundry_system_id": "dnd5e" }
  ]
}
```

#### GET /systems/:systemId/character-fields
Returns character preset field definitions with Foundry annotations.

**Used by:** `adapters/generic-adapter.mjs` → `createGenericAdapter()`

**Response:**
```json
{
  "system_id": "drawsteel", "preset_slug": "drawsteel-character",
  "preset_name": "Draw Steel Hero", "foundry_system_id": "draw-steel",
  "foundry_actor_type": "hero",
  "fields": [
    { "key": "might", "label": "Might", "type": "number",
      "foundry_path": "system.characteristics.might.value", "foundry_writable": true },
    { "key": "stamina_max", "label": "Stamina (Max)", "type": "number",
      "foundry_path": "system.stamina.max", "foundry_writable": false }
  ]
}
```

**Key fields:**
- `foundry_actor_type` — Actor type to create/filter (e.g., "character", "hero")
- `foundry_path` — Dot-notation path on `actor.system` (e.g., "system.abilities.str.value")
- `foundry_writable` — Whether this field can be written back to Foundry (false = read-only from Foundry)
- `foundry_entry_fields` — on a single-item field (a kit), where a campaign's own entry's properties go on the item sync makes for it: `{"stamina_bonus": {"path": "system.bonuses.stamina", "format": "number"}, "melee_damage_bonus": {"path": "system.bonuses.melee.damage", "format": "tiers"}}`. Formats are `number`, `text` and `tiers` (`"+0/+2/+4"` to `path.tier1`–`tier3`); a value that doesn't read is left out. A mapping may carry `"once": true`: written when the item is made, never on a refresh (a career's renown and wealth, which Draw Steel counts into the hero on create and subtracts on delete). Chronicle drops a mapping whose path is not under `system` (at most eight parts, each starting with a letter, never `constructor` or `prototype`), and the module checks the same again (`_campaign-entry-item.mjs` `usableEntryPath`). Re-verify by: 2026-12-27 (Chronicle `internal/systems/entry_fields.go`)
- `foundry_entry_effects` — on the same kind of field (an ancestry), which of a campaign's own entry's properties change the hero who has its item: `{"speed": {"path": "system.movement.value", "type": "upgrade", "format": "number"}, "size": {"path": "system.combat.size", "type": "override", "format": "size"}}`. Types are `override`, `add` and `upgrade` (Active Effect change types); formats are `number` and `size` (`"1S"` to `path.value` 1 and `path.letter` "S", only as an `override`). The path is under the hero's `system` data, with the same rules as `foundry_entry_fields`, checked by Chronicle and again by the module. Re-verify by: 2026-12-27 (Chronicle `internal/systems/entry_effects.go`)
- `foundry_entry_items` — on the same kind of field (an ancestry), which list properties of a campaign's own entry become items of their own beside its item: `{"signature_traits": {"type": "ancestryTrait"}}`. Each named object (`{name, description}`) in the list becomes one item of that type. Chronicle requires a plain identifier type; both refuse a type a single-item field syncs (a second ancestry or kit would be read as the hero's), and the module also requires a type the system defines (`game.documentTypes.Item`). Re-verify by: 2026-12-27 (Chronicle `internal/systems/entry_items.go`)
- `system_entry.changed` (WebSocket, GM sockets only): `{ "fieldKey": "kit" }` when one of the campaign's own entries for that field is made, saved or deleted. The field only, never the entry. The module re-reads `GET /system-entries?fieldKey=` and refreshes the items it made (`ActorSync._refreshMadeItems`); not in the change feed, so connect re-checks every field. Re-verify by: 2026-12-27 (Chronicle `internal/systems/entry_announce.go`, `internal/app/system_state_adapters.go`)
- `gm_only` — the value is the GM's alone. Such a field comes with no `foundry_path` or `foundry_collection`, so it is never written to or read from Foundry; the adapter also skips a `gm_only` field that does carry a path. `foundry_clear_path` is where the manifest put it: the connect pass and each hero apply empty that path while it still holds Chronicle's text, and tell the GM once about other text left there (`_gm-field-clear.mjs`, `tools/test-gm-field-clear.mjs`). The same holds on the creature and item field endpoints, and for a field the campaign's own category marks GM-only. A field one page marks GM-only (`field_overrides.added` on the page) is skipped for that page's actor (`pageGmOnlyKeys`)
- `owner_only` — only the GM and the page's player see it; the mapping is kept

Re-verify by: 2027-01-27 (Chronicle `internal/systems/manifest.go` `presetFieldsForAPI`, test `TestSystemManifest_FieldsForAPI_GMOnlyNeverMapped`)

#### GET /systems/:systemId/creature-fields
Returns the system's creature preset (the first preset with category
`creature`) in the character-fields shape, plus `foundry_pull_fields`. A
system with no creature preset answers `{ "system_id", "fields": [] }`; an
older Chronicle has no route (404). Both leave creature sync off.

**Used by:** `creature-sync.mjs` (with `_creature-fields.mjs`)

**Response (Draw Steel, trimmed):**
```json
{
  "system_id": "drawsteel", "preset_slug": "drawsteel-creature",
  "preset_name": "Draw Steel Creature", "foundry_system_id": "draw-steel",
  "foundry_actor_type": "npc",
  "foundry_pull_fields": ["stamina_current", "conditions_json"],
  "fields": [
    { "key": "organization", "label": "Organization", "type": "string",
      "foundry_path": "system.monster.organization",
      "foundry_choices": "DRAW_STEEL.monsters.organizations" },
    { "key": "keywords", "label": "Keywords", "type": "string",
      "foundry_path": "system.monster.keywords", "foundry_format": "set",
      "foundry_choices": "DRAW_STEEL.monsters.keywords" },
    { "key": "size", "label": "Size", "type": "string",
      "foundry_path": "system.combat.size", "foundry_format": "size" },
    { "key": "free_strike", "label": "Free Strike", "type": "string",
      "foundry_path": "system.monster.freeStrike", "foundry_format": "integer" },
    { "key": "stamina_current", "label": "Current Stamina", "type": "number",
      "foundry_path": "system.stamina.value" },
    { "key": "conditions_json", "label": "Conditions Data", "type": "string",
      "foundry_path": "statuses" }
  ]
}
```

**Creature-only keys:**
- `foundry_choices` — a path in Foundry's `CONFIG`; the page's value (a key
  or a label) is stored as that list's key. No match leaves the field unset.
- `foundry_format` — `set` (comma list to a Set, each entry through
  `foundry_choices`), `integer` (first whole number: "5 damage" is 5),
  `size` ("1S" is `{value: 1, letter: "S"}`). An unknown format is skipped.
- `foundry_pull_fields` — the only fields Foundry owns. They are written
  to Foundry only when the actor is made and when someone edits them in
  Chronicle, and they are the only ones sent back (just the ones that
  changed), through
  `PUT /entities/:id/fields`, and only while the page's `foundry` system
  state has `gm.sendBack === true` (see "What the module does with
  `system_state.updated`").

Re-verify by: 2026-11-11 (Chronicle `internal/systems/manifest.go` `CreatureFieldsForAPI`, `internal/plugins/syncapi/api_handler.go` `GetCreatureFields`; keyxmakerx/Chronicle#1311)

#### GET /systems/:systemId/rules-glossary

The system's `data/rules-glossary.json` as the package ships it: an array of
`{slug, name, summary, description, properties: {category}}`. `summary` is
the rule's one line, `description` the whole rule. An empty array when the
system ships none; 404 for an unknown system or a Chronicle older than the
route. The module keeps only rule categories, clamps every text and stores
it in world setting `rulesGlossary` for Rules at hand (`_rule-cards.mjs`
`trimGlossary`).

Re-verify by: 2027-01-06 (Chronicle `internal/plugins/syncapi/rules_glossary_api.go` `GetRulesGlossary`)

#### GET /systems/:systemId/data/:file

An installed system's raw `data/<file>.json`, the same file Chronicle's
widgets read (`file` is one plain name ending `.json`). A file the manifest
keeps for the Director (a `director` category or `director_data`) is served
only when the key's own user is the campaign owner or a Co-DM (installed
systems only, the file as shipped, with no campaign entries added); anyone else,
a missing file and a Chronicle older than the route all get 404. The Combat
tab reads Draw Steel's `malice-features.json` with the GM's key, holds it in
memory only (never in a saved document) and shows it to GMs only
(`fight-tab.mjs` `loadMaliceFeatures`).

Re-verify by: 2027-01-18 (Chronicle `internal/plugins/syncapi/system_data_api.go` `GetSystemData`)

#### GET /systems/:systemId/item-fields
Returns item preset field definitions. Same shape as character-fields, plus
`foundry_item_type` (Draw Steel: `"treasure"`), the Foundry item type a
carried item becomes. A preset that reaches a campaign only through the
owner's one-time switch (Draw Steel's treasure fields for Items) answers
`{"system_id": "...", "fields": []}` until the campaign's Items have switched,
and `has_item_fields` on `GET /systems` is false until then, so the module
keeps making plain items.

Item fields use the creature formats `set` and `integer`, and two more:
`treasure_keywords` (a comma list resolved against
`CONFIG.DRAW_STEEL.equipment`: the shared keywords, "Light Weapon" or
"Medium Armor" in their kind's list, then the item's kind and category lists)
and `html_section` (the field's text as a headed section of
`system.description.value`; several fields share that path). An `integer`
project goal is set only when the text is one number. A value with no
Foundry equivalent is left out and logged. A field without `foundry_path`
(the Director's "Copied from") never reaches Foundry.

**Used by:** `item-sync.mjs`, `_treasure-item.mjs` (loaded at init and on each
connect)

Re-verify by: 2026-12-22 (Chronicle `internal/plugins/syncapi/api_handler.go` `GetItemFields` and `itemPresetFor`, `internal/systems/manifest.go` `presetFieldsForAPI`; the Draw Steel package's `drawsteel-item` preset)

#### GET /system-entries?fieldKey=ancestry
The campaign's own pick-list entries (a homebrew ancestry, kit, culture...),
as `{"data":[{fieldKey, slug, name, summary, description, properties, updatedAt}],"total":N}`.
Always the player view, whoever holds the key: Directors-only entries are left
out and secret spans are stripped, because the module writes this into items
players can open. `properties` holds scalars, lists of `{name, cost?, description?}`,
and abilities: objects of text parts (`name`, `flavor`, `type`, `action_type`, `cost`,
`keywords`, `distance`, `target`, `trigger`, `power_roll`, `tier1`–`tier3`, `effect`,
`special`), at most four an entry, which `_entry-abilities.mjs` makes into ability items.
404 on a Chronicle without the route; the module then stops asking for the
session and leaves made items name-only.

**Used by:** `actor-sync.mjs` `_campaignEntries`, `_campaign-entry-item.mjs`, `_entry-abilities.mjs`

Re-verify by: 2026-12-27 (Chronicle `internal/plugins/syncapi/system_entries_api.go`, `internal/systems/entry_ability.go`)

---

### Entities

#### GET /entities
Lists entities in the campaign. Supports pagination and filtering.

**Used by:** `journal-sync.mjs` → initial sync

**Query params:** `?page=1&per_page=50&type_id=X&q=text`. `per_page` is 1 to 100
and defaults to 20; `q` searches. There is no `updated_since` filter; catch-up
uses `/sync/pull` and `/sync/changes`.

**Response:**
```json
{
  "data": [
    {
      "id": "uuid", "name": "Entity Name",
      "entry": "{ProseMirror JSON}", "entry_html": "<p>HTML content</p>",
      "player_notes": "{ProseMirror JSON}", "player_notes_html": "<p>Player-facing</p>",
      "entity_type_id": 1, "parent_id": null, "is_private": false,
      "visibility": "default",
      "fields_data": { "hp_current": 45, "str": 18 },
      "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-15T12:00:00Z"
    }
  ],
  "total": 120, "page": 1, "per_page": 50
}
```

`type_dm_only: true` (absent otherwise) marks a page in a category only the DM
team may see (Adventures). Chronicle hides such a page from players whatever
its own `is_private` and `visibility` say, so the module treats it as private:
the journal is hidden, it sits in its category folder only, and an item linked
to it is not added to a character players can see (`scripts/_dm-only-category.mjs`;
the category's `preset_category: "adventures"` is read too, for a copy sent
without the mark).
Re-verify by: 2027-02-27 (Chronicle `internal/plugins/entities/model.go` `TypeDMOnly`)

#### POST /entities
Creates a new entity.

**Used by:** `journal-sync.mjs` → push new journal to Chronicle

**Request:**
```json
{ "name": "Entity Name", "entity_type_id": 1, "is_private": false }
```

`entity_type_id` is required (400 without it). Optional: `type_label`,
`fields_data`, `owner_user_id` (must be a campaign member). An absent
`is_private` takes the campaign's default visibility. The create request has no
text field; the text goes in a following `PUT` as `entry`.

**Response:** The created entity object (same shape as GET).

#### GET /entities/:entityId
Returns a single entity with full content. The Chronicle NPC sheet reads it
on the Director's screen for the page's text, faction and tags, in memory
only (see "What the module does with `system_state.updated`").

#### PUT /entities/:entityId
Updates an entity. **PARTIAL update** — see the contract below.

##### The partial-update contract

Every JSON update endpoint in Chronicle reads a request body three ways:

| what the body does with a key | what happens to the stored value |
|---|---|
| **absent** | **preserved** |
| present with a **value** | replaced |
| present and **explicitly `null`** | cleared (nullable columns only) |

Request structs bind `patch.Field[T]`, which records presence, so absent and
`null` differ. Non-nullable columns have no cleared state: an explicit `null`
there preserves. A server without this contract writes zero values for absent
fields (a `{name}`-only rename would set `is_private = false` and publish a
hidden character), so send only the fields you mean to change.

**Request:** any subset of `name`, `type_label`, `parent_id`, `is_private`,
`entry` (HTML), `player_notes`, `fields_data` and `expected_updated_at`:

```json
{ "name": "Renamed Character" }
```

```json
{ "parent_id": null }
```
&nbsp;&nbsp;↑ explicitly unparents. Omitting `parent_id` leaves the parent alone.

> **Version skew.** A pre-partial-update Chronicle replaces the whole row.
> `ChronicleMarkerConfigDialog.#onSave` spreads the stored marker under the
> edited fields: harmless on a merging server, load-bearing on an older one.

#### DELETE /entities/:entityId
Deletes an entity.

#### PUT /entities/:entityId/fields
Updates only `fields_data`. Chronicle with keyxmakerx/Chronicle#927 merges the sent keys into the stored set (`null` removes a key); an older one replaces the whole set, so the module always sends the stored set with its changes laid over it.

**Used by:** `actor-sync.mjs` → push character stats to Chronicle

**Request:**
```json
{ "fields_data": { "hp_current": 45, "str": 18, "level": 5 } }
```

**A player's change.** The module sends a player's edit under the GM's key. It adds `actingUserId`, the Chronicle member id the player is matched to (`userMappings`), only after checking the character is that member's:
```json
{ "fields_data": { "stamina": 30, "class": "Wizard" }, "actingUserId": "<member id>" }
```
Chronicle then judges the write as that member with the web door's hero-choice check (pick lists, hero-choice rules, typed text on a limited step, required steps; an ask-first pick is held, not stored). It stores the keys that pass and answers the rest:
```json
{ "status": "ok", "held": [ { "key": "class", "reason": "\"Wizard\" is not on the class list" } ] }
```
A number the game system keeps for the Director during play (its play block says `edit: "gm"`) is held too, unless sent back unchanged: Chronicle does not store it, files it in the Director's "Waiting for review" list (one waiting change per hero and field, a newer one replacing the older) and answers `{ "key": "gp", "reason": "sent to your GM for review", "forReview": true }`. `forReview` is absent on every other held key. A Director's yes stores the number through the ordinary entity update, so it comes back to Foundry through the change feed and WebSocket like any edit; a no leaves it. Numbers with no play block, or ones the owner may change in play, are stored as before. A held key with `forReview` is the one case where the module does write back: it puts the sheet at Chronicle's stored number and tells the player once. `held` is absent when nothing was held. Any other held key is not an error: the module leaves the player's change in Foundry, tells the GM the `reason` once, and never writes anything back for it. A member who does not own the page, or is not in the campaign, is a 403; a Scribe, Director or Co-DM author, or no `actingUserId`, is judged as the key's own user and holds nothing. A Chronicle from before this field ignores it and stores everything, so a player's picks there are not checked.

Re-verify by: 2027-01-15 (Chronicle `internal/plugins/syncapi/acting_player.go` `judgeActingPlayer`, `internal/plugins/entities/owner_picks_check.go` `PlayerPicksHeld`)

#### PUT /entities/:entityId/image
Sets the page picture (`image_path`) to a media id of this campaign, the `id` that `POST /media` answers. A media id from another campaign, one that does not exist, or a path is a 400 ("invalid image path") and nothing changes.

**Used by:** `actor-sync.mjs` → a hero's portrait chosen in Foundry (`_pushPictures`)

**Request:**
```json
{ "image_path": "<media id>", "actingUserId": "<member id>" }
```
`actingUserId` is sent for a player's change, as on `PUT /entities/:entityId/fields`: a member who does not own the page, or is not in the campaign, is a 403. Answers `{"status":"ok"}` and broadcasts `entity.updated`; the new `updated_at` is not returned, so the module reads the page back. A Chronicle without this route answers 404 or 405, which the module logs; the portrait stays in Foundry.

Re-verify by: 2027-01-15 (Chronicle `internal/plugins/syncapi/api_handler.go` `UpdateEntityImage`, `internal/plugins/entities/service.go` `CheckImagePath`)

#### GET /entities/:entityId/permissions
Returns entity permission/visibility settings: `{visibility, is_private,
permissions, tag_grants}`. Owner or Co-DM only (403 below). A `role` grant
covers that role and above: `subject_id` `"1"` reaches Players, Scribes and
the owner, `"2"` Scribes (Co-DMs included) and the owner, never Players.

#### PUT /entities/:entityId/permissions
Updates entity permissions. Owner only.

**Request:**
```json
{ "visibility": "default", "is_private": false, "permissions": [ { "subject_type": "role", "subject_id": "1", "permission": "view" } ] }
```

Answers `{"status":"ok"}`. The save stamps a new `updated_at` it does not
return, and its `entity.updated` broadcast can carry the previous one. So the
module pushes only when the body differs from the last one sent for that
journal, reads the page back afterwards, and never lets a journal's recorded
version move backwards.

A `custom` save replaces every grant on the page and a `default` save clears
them all. So before sending Foundry's sharing the module reads the page's
grants and sends back the ones Foundry cannot hold (role grants above Player,
group grants) unchanged, keeping the page `custom` while any remain; if that
read fails, nothing is sent.

Re-verify by: 2027-01-15 (Chronicle `entities/service.go` `SetEntityPermissions`, `entities/repository.go` `GetEffectivePermission`)

#### POST /entities/:entityId/reveal
Flips an entity's visibility (NPC reveal). Body is exactly
`{ "is_private": <bool> }`; a matching value is a no-op. Use this route, not a
bare `PUT /entities/:id`, which works on every Chronicle version the module supports.

**Request:**
```json
{ "is_private": true }
```

**Used by:** `actor-sync.mjs`; `sync-dashboard.mjs` (single + bulk visibility toggles)

---

### Entity Types

#### GET /entity-types
Lists all entity types in the campaign.

**Response:**
```json
{
  "data": [
    { "id": 1, "name": "Character", "slug": "dnd5e-character", "icon": "fa-user", "color": "#7C3AED" }
  ]
}
```

#### GET /folders
The campaign's sidebar folders, for nesting journals the way pages sit in
Chronicle. Folders in a category the key cannot see are left out.

**Used by:** `journal-sync.mjs` (`_loadTree`, on every connect)

**Response:** `{"data":[{"id":"…","entity_type_id":1,"name":"Waterdeep","parent_id":"…","sort_order":0}],"total":N}`.
`parent_id` is another folder or a page, absent at the top of the category.
An older Chronicle answers 404; the module then files pages by category only.

Re-verify by: 2026-11-19 (Chronicle `internal/plugins/syncapi/folders_api.go`)

#### GET /entity-types/:typeId
Returns a single entity type with field definitions.

#### POST /entity-types
Create a new entity type in the campaign.

**Used by:** `import-wizard.mjs` → "Create new type" in Step 3

**Request** (all 4 fields required):
```json
{ "name": "Quest", "name_plural": "Quests", "icon": "fa-solid fa-scroll", "color": "#fbbf24" }
```

**Response:** The created entity type object (same shape as GET /entity-types items).

---

### Addons

#### GET /addons
Lists addons with their enabled/disabled state for the campaign.

**Used by:** `import-wizard.mjs` → Step 1 addon discovery

**Response:**
```json
{
  "data": [
    { "slug": "calendar", "name": "Calendar", "category": "worldbuilding", "enabled": true },
    { "slug": "maps", "name": "Maps", "category": "worldbuilding", "enabled": true },
    { "slug": "bestiary", "name": "Bestiary", "category": "worldbuilding", "enabled": false }
  ]
}
```

---

### Vendored assets

#### GET /vendored-assets
The digest of each Chronicle file the module keeps an unchanged copy of in
`vendor/chronicle/`, keyed by the copy's file name: the first 12 hex
characters of the sha256 of the bytes Chronicle serves.

**Used by:** `sync-manager.mjs` once per connect, through `_vendor-check.mjs`

**Response:**
```json
{ "assets": { "shop_room.js": "d0bcb3b739f2", "sky_gl.js": "1f2e3d4c5b6a" } }
```

The module keeps at most 100 entries, each a file name of at most 64
characters with a 12-hex value, and compares them with
`scripts/_vendor-manifest.mjs`; a copy Chronicle doesn't list is ignored.
A differing engine (cut scene player, shop room, Sky Clock, crafting) is a
warn row in the Health pane, never a reason to load code from Chronicle. A
Chronicle without the route answers 404: no list, no notice, and the entry
is dropped from the error log.

Re-verify by: 2027-01-27 (Chronicle `internal/plugins/foundry_vtt/vendored_assets.go` and its syncapi route; not on Chronicle main when this was written)

---

### Tags

#### GET /tags
Lists all tags in the campaign.

**Used by:** `import-wizard.mjs` → Step 4 tag detection

**Response:**
```json
{
  "data": [
    { "id": 1, "name": "Important", "color": "#ef4444", "dm_only": false }
  ]
}
```

#### POST /tags
Create a new tag.

**Used by:** `import-wizard.mjs` → Step 6 (Review) tag creation during import

**Request:**
```json
{ "name": "NPCs", "color": "#60a5fa", "dm_only": false }
```

**Response:** The created tag object.

#### POST /entities/bulk-tags
Bulk assign or remove tags on multiple entities. Maximum 200 entities per
request — the Foundry module auto-batches larger sets.

**Used by:** `import-wizard.mjs` → bulk tag assignment after import

**Request:**
```json
{ "entity_ids": ["uuid1", "uuid2"], "tag_ids": [1, 2], "action": "add" }
```

`action` must be `"add"`, `"remove"`, or `"set"` (replace all tags).

**Response:**
```json
{
  "status": "ok", "processed": 2,
  "results": [ { "entity_id": "uuid1", "status": "ok" }, { "entity_id": "uuid2", "status": "ok" } ]
}
```

---

### Bulk Operations

#### POST /entities/bulk-update
Bulk update entity type for multiple entities.

**Used by:** `sync-dashboard.mjs` → bulk Change Type action

**Response:** `{ "status": "ok", "updated": 5 }`

**Request:**
```json
{ "entity_ids": ["uuid1", "uuid2"], "entity_type_id": 5 }
```

---

### Relations

#### GET /relations/types
Lists predefined relation types for the campaign. Types are immutable
forward/reverse string pairs (17 built-in pairs like "parent of" / "child of").

**Used by:** nothing (`ChronicleAPI.getRelationTypes` has no caller)

**Response:** `{"data": [...], "total": 17}`
```json
{ "data": [ { "forward": "parent of", "reverse": "child of" }, { "forward": "owns", "reverse": "owned by" } ], "total": 17 }
```

#### POST /entities/:entityId/relations
Create a relation. Identifies the type by forward label string, not a
numeric ID. Write body is **snake_case** (`target_entity_id` /
`relation_type` / `reverse_relation_type`), `target_entity_id` **required**
(empty → 400). Read/WS payload is camelCase — deliberately asymmetric.
`metadata` is a raw object (`json.RawMessage`), not a JSON-encoded string.

**Request:**
```json
{ "target_entity_id": "uuid", "relation_type": "parent of", "reverse_relation_type": "child of", "metadata": {} }
```

`item-sync.mjs` skips the create when the item has no linked Chronicle target
entity (a custom Foundry item has nothing to relate to).

#### GET /entities/:entityId/relations
List all relations on an entity.

**Used by:** `item-sync.mjs` → pull inventory relations for actors;
`npc-looks.mjs` → the Chronicle NPC sheet's People tab (Director only)

#### DELETE /relations/:relationId
Delete a relation (and its reverse). `relationId` is the numeric relation id.
The route is flat, never nested under `/entities`.

**Used by:** `item-sync.mjs` → remove item from actor inventory

#### PUT /relations/:relationId
Update relation metadata (e.g., item quantity, equipped state). Body is
`{ "metadata": { ... } }` only (`json.RawMessage`); relation type and target
are immutable via this route. Flat route, no `/metadata` suffix.

**Used by:** `item-sync.mjs` → update inventory item metadata

---

### Members

#### GET /members
Lists campaign members with their display names and roles.

**Used by:** `sync-manager.mjs` → auto-match Chronicle users to Foundry users (`_member-match.mjs`: display name, and `character_entity_id` with the Foundry owner of that character's actor)

**Response:** a bare array. The sync API sends no email address. `character_entity_id` and `character_name` appear only for a member with a character.
```json
[
  {
    "campaign_id": "uuid", "user_id": "uuid", "role": 1, "display_name": "Alice",
    "character_entity_id": "uuid", "character_name": "Vex",
    "joined_at": "2026-01-01T00:00:00Z",
    "avatar_url": "/media/<uuid>/thumb/300?expires=...&sig=...&campaign=<campaign id>"
  }
]
```
`avatar_url` is a signed 300px thumbnail path, valid 15 minutes and only while
the member belongs to the key's campaign; absent without a picture. The path
holds the picture's media id, which changes with the picture. Fetch it
cookieless, without redirects, on the `apiUrl` host.

**Used by (avatar):** `avatar-sync.mjs` → copies the picture into the world's
files and sets it as the matched Foundry user's avatar.

Re-verify by: 2026-12-01 (Chronicle `internal/plugins/syncapi/api_handler.go` `ListMembers`, `plugins/media/handler.go` `avatarLinkAllowed`)

---

### Shared rolls

#### POST /rolls
Records a roll made in Foundry chat so Chronicle shows it. Bearer key with
write permission. One request per roll.

```json
{ "originId": "<chat message id>", "foundryUserId": "<Foundry user id of the roller>",
  "rollerName": "<speaker alias or user name>", "label": "<flavor, may be empty>",
  "formula": "<roll.formula>", "dice": [{"sides": 20, "value": 14}],
  "total": 17, "mode": "public", "critTags": ["main-action"] }
```

`critTags` is optional and sent only for a Draw Steel ability roll whose ability
is a main action (never for a test, maneuver or any other roll); Chronicle's
crit rule gates on the tag and judges the natural 19 or 20 itself. A lowered
crit number (a strained talent's 17) is not sent. Leave the field out and the
roll is judged untagged.

`dice` is every die result still counting toward the total (not discarded or
rerolled away): `sides` 2 to 1000, `value` 1 to `sides`, at most 100.
`mode` is `public`, `gm` or `blind`; the module never sends `self` (Chronicle
answers 400 to it) and leaves out rolls it cannot describe in these terms
(no dice, a die outside those limits, more than 100 dice, a non-whole total).
A message with several rolls sends `originId` `<messageId>` for the first and
`<messageId>:<index>` for later ones. Chronicle maps `foundryUserId` to a
member through the players the module reports with `POST /sync/players`.

Answers `201 {"id", "duplicate": false}`, or `200 {"id", "duplicate": true}`
when that `originId` was already recorded, so a replay is harmless. `400` is a
refusal (logged, never retried); `404` means this Chronicle has no route, and
the module stops sending rolls for the session.

**Used by:** `roll-relay.mjs`, rules in `_roll-relay.mjs`

#### WebSocket `roll.made`
Envelope `{type, campaignId, resourceId: <roll id>, payload}`, payload:

```json
{ "id": "<uuid>", "origin": "chronicle|foundry", "originId": "<only when origin is foundry>",
  "source": "table|crafting|foundry", "rollerId": "<Chronicle user id or empty>",
  "rollerName": "Mara", "label": "Brutal Slam", "formula": "2d10+2",
  "dice": [{"sides": 10, "value": 7}, {"sides": 10, "value": 9}], "modifier": 2,
  "total": 18, "outcome": "Tier 3", "why": "", "from": "",
  "mode": "public|gm|blind|self", "hidden": true, "characterId": "<hero page id, optional>",
  "rollerDice": {"set": "<dice set slug>", "colour": "<colour id>", "critSucc": "<crit id>", "critFail": "<crit id>", "own": true},
  "createdAt": "<RFC3339>" }
```

Each die may carry `"crit": "succ"|"fail"`, Chronicle's verdict under the
campaign's game system (Draw Steel: both d10 on a natural 19 or 20); the module
throws the roll with those crits and the `rollerDice` look. Re-verify by:
2027-01-15 (Chronicle `internal/plugins/rolls/model.go` `Die`, `DiceLook`).

Chronicle filters the audience: the module's socket gets public, gm and blind
rolls in full, and self rolls only when the key's owner made them. `hidden`
marks a blind roller's own stub (no dice, modifier, total or outcome). Rolls
are not in `/sync/changes`, so a reconnect never replays them. The allowlist
includes the `roll.` prefix. On the **active GM's client only**, a roll with
`origin` `chronicle`, not `hidden` and not `self` is posted to chat as a real
Roll built from the given dice (never re-rolled, so the dice
land as Chronicle threw them), speaker `rollerName` or, when `characterId` is set and an actor's
`entityId` flag matches it, that actor (Foundry's `ChatMessage.getSpeaker`),
flavor `label` (and `outcome`), flag
`flags["chronicle-sync"].roll = {id, origin: "chronicle"}`. `public` is an
ordinary public message; `gm` is whispered to the GM users and the Foundry
user linked to `rollerId`; `blind` is a blind whisper to the GM users. Each
roll id posts once (a bounded in-memory set, and an existing message with the
flag). `characterId` comes only on a Table roll of a hero's own numbers
(Chronicle's hero sheet, the Table's power roll line), after Chronicle
checked the roller has claimed that hero or is a Director, and, for a public
roll, that every player may see the page; it is not in the roll log. `tools/test-roll-relay.mjs`.

The **Dice mat** panel (`dice-mat.mjs`, rules in `_dice-mat.mjs`) also reads
this payload on any GM client holding the socket. Fields used: `id`, `mode`,
`hidden`, `rollerId`, `rollerName`, `formula`, `dice[{sides, value}]`,
`modifier`, `total`, `rollerDice.set` and `rollerDice.colour`; everything else
is dropped. Only `mode` `public`, not `hidden`, with at least one die of 4, 6,
8, 10, 12 or 20 sides is drawn (gm, blind, self and stub rolls never are), at
most 10 dice per roll. The active GM's client relays the rebuilt roll to
players over the module socket (`dice-mat` message); a player's client takes it
only from a GM and judges it again. `mine` is always false on the broadcast;
each client sets it from the matched Foundry user. Chronicle's tray script
(`dice_tray_art.js`, `dice_tray_core.js`) is vendored from
`internal/plugins/rolls/static/js/`. `tools/test-dice-mat.mjs`.

Re-verify by: 2027-02-28 (Chronicle's rolls route and `roll.made` broadcast, `rollerDice`; keyxmakerx/Chronicle-Foundry-Module#240)

### Fight records

The active GM's client keeps a compact record of each real fight while it is
played and sends the whole of it, so the campaign AI can tell what happened
after the Combat is gone. **Used by:** `scripts/fight-record.mjs` (active GM
only; rules in `scripts/_fight-record.mjs`).

| Method | Path | Notes |
|---|---|---|
| PUT | `/fights/:fightKey` | Replaces the record for that fight. `fightKey` is the Foundry Combat id (`^[A-Za-z0-9]{1,40}$`). The module sends once the fight starts (round 1), when each round ends and when the Combat is deleted (`status` `ended`); sends never overlap for one fight, a failed one is logged and the next send carries everything, and a finished record is tried twice before it is let go. A 404 stops sending for the session (an older Chronicle). The roster and each combatant's `hidden` are refreshed right before every send. A finished record that fails twice is kept in the GM's client setting (the newest 5) and sent again when the recorder next starts. |

Body (camelCase JSON):

```json
{
  "name": "the planned encounter's name when one planned the fight, else the scene's, else 'A fight' (at most 120)",
  "encounterId": "optional: the one Chronicle encounter whose tokens fought (left out for none or several)",
  "scene": "optional, at most 120",
  "status": "running | ended",
  "startedAt": "RFC 3339", "endedAt": "RFC 3339, ended only",
  "round": 3,
  "outcome": "ended only: 'The heroes won' when there are enemies and every one is down, else empty (at most 200)",
  "combatants": [{"key": "combatant id", "name": "at most 100", "side": "heroes|enemies|others", "hidden": false, "pageId": "Chronicle page id when the actor is linked, else empty", "down": false}],
  "events": [{"round": 1, "turn": "combatant key whose turn it was, or empty", "kind": "turn|ability|damage|heal|condition|condition_end|down|up|malice|note", "who": "key or empty", "target": "key or empty", "label": "plain text, at most 120", "amount": null, "left": null, "tier": null, "total": null}]
}
```

Caps and what is in it:

- At most 200 combatants. At most 3000 events: the module keeps the first 2999
  and ends a cut record with one `note` saying the rest was cut, so a body
  never has more than 3000.
- Plain text only (tags removed). `amount`, `left`, `tier` (1 to 3) and `total`
  are whole numbers or `null`.
- Kinds: `turn` (a round begins, with `who` empty, or `who`'s turn begins),
  `ability` (one per target when the card names several; `total` is the first
  roll's, `tier` a power roll's tier), `damage` and `heal` (`amount` the size of
  the Stamina change, `left` the new Stamina), `condition` and `condition_end`
  (`label` the condition), `down` (Stamina at 0 or below, or marked defeated)
  and `up` (back above 0), `malice` (`amount` the new Malice), `note`.
- The module marks nothing GM-only. It sets `hidden` truthfully at each send
  (token or combatant hidden); Chronicle's server removes Malice, hidden
  creatures and non-hero Stamina before a player sees any of it.
- Every combatant always carries an explicit boolean `hidden`. A combatant
  that left the table (a token deleted mid-fight) stays in `combatants` with
  its last name, side, `hidden` and `down`, so its events are not orphaned
  (current ones first, within the 200).
- One client records a fight. If the active GM changes mid-fight, or a client
  first sees a Combat already past round 1, that client records nothing for
  it rather than send a partial record over the real one; the earlier client's
  record stays as last sent (a fight that then ends is not marked ended).
- `ability` events are made only from chat cards that carry a Draw Steel
  ability; a plain roll is already in Chronicle's roll log. A linked actor
  shared by several tokens gets one `damage`/`heal`/`condition` event, on its
  first combatant.
- Never recorded: practice fights, whispered or blind chat messages, and fights
  while the world setting `fightRecords` is off.

Re-verify by: 2027-02-28 (Chronicle's `PUT /campaigns/:id/fights/:fightKey` route, which was written against this body)

---

### Sync Mappings

#### GET /sync/mappings
Lists all sync mappings for the campaign.

**Used by:** `sync-manager.mjs` → initial sync setup

**Query:** `?limit=` (max 1000) and `?offset=`.

**Response:** full `SyncMapping` objects (same shape as `/sync/lookup` below)
plus paging fields.
```json
{
  "data": [
    { "id": "mapping-uuid", "campaign_id": "campaign-uuid",
      "chronicle_type": "entity", "chronicle_id": "entity-uuid",
      "external_system": "foundry", "external_id": "foundry-doc-id",
      "sync_version": 1, "last_synced_at": "2026-01-15T12:00:00Z",
      "sync_direction": "both", "sync_metadata": {},
      "created_at": "2026-01-15T12:00:00Z", "updated_at": "2026-01-15T12:00:00Z" }
  ],
  "total": 1, "limit": 50, "offset": 0
}
```

#### POST /sync/mappings
Creates a new sync mapping. Body shape is `CreateSyncMappingInput`.

**Request:**
```json
{
  "chronicle_type": "entity", "chronicle_id": "entity-uuid",
  "external_system": "foundry", "external_id": "foundry-doc-id",
  "sync_direction": "both", "sync_metadata": {}
}
```

- `chronicle_type` — one of `entity, map, marker, drawing, token, calendar_event, fog, layer`
- `external_system` — `foundry`
- `sync_direction` — `both | push | pull` (defaults to `both`)
- `sync_metadata` — optional object

Returns **409 Conflict** (`message: "sync mapping already exists for this object"`)
if a mapping already exists for the object.

#### DELETE /sync/mappings/:mappingId
Removes a sync mapping.

#### GET /sync/lookup
Looks up a mapping by **Chronicle identity** OR **external (Foundry) identity**.

**Used by:** all sync modules (`sync-manager.mjs` → `findMapping` /
`findMappingByExternal`) to find existing mappings before create.

**Query:** `?chronicle_type=entity&chronicle_id=<uuid>`
&nbsp;— or —&nbsp; `?external_system=foundry&external_id=<foundry-doc-id>`

**Response:** the full `SyncMapping`
```json
{
  "id": "mapping-uuid", "campaign_id": "campaign-uuid",
  "chronicle_type": "entity", "chronicle_id": "entity-uuid",
  "external_system": "foundry", "external_id": "foundry-doc-id",
  "sync_version": 1, "last_synced_at": "2026-01-01T00:00:00Z",
  "sync_direction": "both", "sync_metadata": {},
  "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-01T00:00:00Z"
}
```

Returns **404** (`{"error":"Not Found","message":"sync mapping not found"}`) when no
mapping exists. This is the normal "not yet mapped" signal callers use to decide to
create one — **not** an error (the client scrubs it from the diagnostics error log).

#### GET /sync/pull
Pulls the sync mappings modified after a timestamp, oldest first.

**Used by:** `sync-manager.mjs` → initial sync, through `_sync-pull-walk.mjs`

**Query:** `?since=2026-01-01T00:00:00Z&limit=1000` (`since` RFC 3339 and strict;
`limit` defaults to 100, max 1000)

**Response:** full `SyncMapping` objects; `has_more` is true when another page
exists. There is no cursor, so the module resumes from just before the last
row's `updated_at`.
```json
{ "server_time": "2026-01-01T00:00:00Z", "mappings": [ ], "has_more": false }
```

#### GET /sync/changes
Change feed: ids of what changed after a cursor. Keys of the owner or of members the owner
has given DM access only (403 otherwise); absent on older Chronicle (404).

**Used by:** `sync-manager.mjs` → initial sync (`_readChangeFeed`): journals, characters and inventories

**Query:** `?since=<seq>&limit=1000` (default 500, max 1000)

**Response:**
```json
{ "changes": [ { "seq": 12, "type": "entity", "resourceId": "uuid", "op": "created" } ], "next": 12, "hasMore": false, "resetRequired": false, "types": ["entity", "relation", "..."] }
```

- `op` is `created`, `updated` or `deleted`; content is refetched through the
  normal reads, so visibility filtering still applies.
- `resetRequired: true` means `since` is older than the feed keeps (30 days):
  do a full rescan and resume from `next`.
- Rows younger than 2 s are held back, so a cursor never passes a change
  still committing; the module reads at least 2.5 s after its socket opened.
- A `relation` change's `resourceId` is the relation's **source entity**: "this
  entity's relations changed". Item sync refetches `GET /entities/:id/relations`.
- `types` lists the resource types the server records (absent on an older
  Chronicle). The module saves it with the cursor; inventories use the delta
  only when the cursor was saved while `relation` was recorded, else every
  linked character is reconciled.

Re-verify by: 2026-11-17 (Chronicle `internal/plugins/syncapi/sync_changes_handler.go`, `sync_change_repository.go`)

#### GET /sync/history
The campaign's sync history, both directions, newest first. Owner keys and
keys of members with DM access only (403 otherwise); absent on older
Chronicle (404).

**Used by:** `sync-history-tab.mjs` → the dashboard's History pane, under Problems

**Query:** `?limit=50&before=<id>&direction=to_chronicle|to_foundry|link&failed=1&q=<text>` (limit default 50, max 200; a filter matches a run when any of its steps does)

**Response:**
```json
{ "data": [ { "id": 42, "at": "2026-10-03T19:41:40.017Z", "direction": "to_chronicle", "reportedBy": "chronicle", "kind": "page", "resourceId": "uuid", "name": "Port Ashwick", "action": "page updated", "call": "PUT /entities/:entityID", "status": "200", "ok": true, "durationMs": 38, "who": "Ren", "children": [] } ], "nextBefore": 41 }
```

- `reportedBy: "chronicle"` rows are every write a sync key made, recorded by
  Chronicle with its result; `"client"` rows are what the module reported.
- `nextBefore` is present whenever the page is full, so one extra, possibly empty, read can follow.

#### POST /sync/history
The module reports what only it sees: changes it applied in Foundry
(`to_foundry`), its connects and problems (`link`), and how each sync
conflict was settled. Same access as the read.

**Used by:** `sync-manager.mjs` → `_history` (`scripts/_history-report.mjs`), every 15 s and on connect

**Body:** `{ "events": [ { "at", "direction", "kind", "resourceId", "name", "action", "call", "status", "ok", "durationMs", "message", "children" } ] }`, at most 50 events of 200 steps. Returns `{ "stored": n }`.

- A time more than 5 min ahead or 7 days back is replaced by the server's.
- Chronicle names a page the module sent by id only, and for a `to_foundry`
  page row names who last changed it in Chronicle.
- 403 or 404 stops reporting for the session; other failures retry on the
  next flush.
- A settled conflict (a page or a hero's rename that Chronicle answered with
  409) is one event: `status: "conflict"`, `ok: true`, `call: "foundry
  conflict"`, `action` `"Chronicle kept"` or `"Foundry kept"`, `direction`
  toward the side that lost (`to_foundry` when Chronicle is kept,
  `to_chronicle` when Foundry is), `kind` `"page"` or `"character"`,
  `resourceId` the Chronicle page. `message` says why that side won (the
  conflict setting, the newest edit, or the part set to From Foundry) and
  names the fields the Foundry edit sent, never their values (`conflictEvent`).

Re-verify by: 2026-12-27 (Chronicle `internal/plugins/syncapi/sync_history_handler.go`, `sync_history_recorder.go`)

#### POST /sync/players
The GM's client reports the world's Foundry users. Chronicle sees only the
GM's key, so this is how it learns which Foundry player is linked to which
member, who is online, and who last changed or failed. The campaign owner's
Foundry page shows it as "Players in Foundry".

**Used by:** `sync-manager.mjs` → `_players` (`scripts/_player-report.mjs`), sent from the GM client only, with the GM's own key

**Body:** `{ "players": [ { "foundryUserId", "name", "memberId", "online", "lastChangeAt", "lastFailedAt", "lastFailure", "failedCount" } ] }`

- At most 100 players, GMs first; a full snapshot, so each report replaces the server's list.
- `name` at most 100 chars; `memberId` is the Chronicle user id from `userMappings`, `""` when unlinked.
- `lastChangeAt` / `lastFailedAt` are RFC 3339 or `null`; `lastFailure` is a short status line (e.g. `HTTP 500 Internal Server Error`, at most 200 chars), never page text; `failedCount` counts failures over the last 7 days.
- No emails or other account details are sent.

**Response:** `{ "stored": n }`

**Errors:** 403 when the key is not the owner's or a DM-access key; 404 on an older Chronicle; both stop reporting for the session. 400 is a bad body: logged once, reporting continues.

**When:** on connect, shortly after a Foundry user logs in or out or is edited, or the mappings change, and otherwise at most every 5 min while connected, only when the snapshot changed.

Re-verify by: 2026-12-01 (Chronicle `internal/plugins/syncapi`, the players handler)

#### POST /sync/link-code
Redeems the code a player typed in Foundry's Link to Chronicle window. The
player got it in Chronicle on the hero they claimed (only they see it); their
client sends it, sealed to a key the active GM's client made for the session,
over the module socket, and the GM's client redeems it here.

**Used by:** `player-link.mjs` → `answer`, GM client only, with the GM's own key

**Body:** `{ "code": "K7Q2MX" }` (dashes, spaces and case are ignored)

**Response:** `{ "userId", "displayName" }`: the member the code was made for. The module then links the Foundry user who sent the code (the socket's sender, never a field in the message) to that member in `userMappings`, dropping the member's earlier link and any other member's link to that user, and claims apply at once.

**Errors:** 404 for a wrong, used, expired or other campaign's code, or a member who has left; 429 after 10 wrong codes for the campaign in 10 minutes (all redeems wait); 403 when the key is not the owner's or a DM-access key.

**When:** once per code; a code works once and for 10 minutes.

Re-verify by: 2026-12-19 (Chronicle `internal/plugins/syncapi`, `link_codes.go` and `link_code_handler.go`)

#### POST /sync/monsters
The GM's client reports the monsters the world can place: its actors of the
system's creature type and the entries of its Actor compendiums. Chronicle's
AI connection reads the list (its `foundry_monsters` tool) so it builds fights
from monsters Foundry has instead of writing copies, and the AI review warns
when a fight names a creature Foundry can't place.

**Used by:** `sync-manager.mjs` → `_monsters` (`scripts/monster-report.mjs`, pure parts in `scripts/_monster-report.mjs`), GM client only

**Body:** `{ "monsters": [ { "name", "pack", "level", "role", "organization", "ev", "linked", "page" } ], "truncated": false }`

- World actors first, then compendium entries; `pack` is the compendium's label, left out for a world actor. `linked` and `page` (the page's id) are set on an actor creature sync made from a Chronicle page; Chronicle uses `page` to tell a page already in play.
- `level`, `role`, `organization` and `ev` are read from the paths of the system's creature fields with those keys (`GET /systems/:id/creature-fields`), choices as their localized labels; a field the system lacks is left out. A system with no creature fields sends nothing.
- At most 5000 entries; past that `truncated` is true. Names and packs are cut to 120 chars, the rest to 40.
- A full snapshot: each report replaces the server's list.

**Response:** `{ "stored": n }`

**Errors:** 403 when the key is not the owner's or a DM-access key; 404 on an older Chronicle; both stop reporting for the session. 400 is a bad body: logged once.

**When:** on connect (compendium indexes read again then) and 10 s after actors are created, deleted or renamed, only when the list changed.

Re-verify by: 2026-11-08 (Chronicle `internal/plugins/syncapi/foundry_monsters.go`)

#### GET, POST, PUT, DELETE /entities/:id/levelup-hold
One side at a time levels a hero up. Foundry takes the hold before it opens a level-up and gives it up when the window closes.

**Used by:** `level-up-hold.mjs` (`takeHold`, `LevelUpHoldSync`; pure parts in `_level-up-hold.mjs`), called from `finish-hero.mjs` `runChange`. Every call names `actingUserId` for a player's request (the GM's own call names none).

**Request:** POST takes it and PUT renews it (every 30 s while the window is open): `{ "actingUserId"?, "side": "foundry", "takeover"?: true }`, `takeover` only from the GM. DELETE releases: `{ "actingUserId"? }`. GET: `?actingUserId=`.

**Response:** `{ "held", "side"?, "userId"?, "expiresAt"?, "mine", "ttlSeconds" }`; DELETE answers 204.

**Errors:** 409 someone else holds it (the module tells the player to wait; the GM is asked whether to take over). 403 the caller is neither the hero's claimed player nor a Director. 404 an older Chronicle: carry on with no hold. No answer or a 5xx: the level-up is not started. A hold lapses `ttlSeconds` (120) after its last renewal; a renewal answered 409 or 403 means it was taken over, and the window is closed with nothing saved.

Re-verify by: 2027-01-04 (Chronicle `internal/plugins/syncapi/levelup_hold_api_handler.go`, branch of keyxmakerx/Chronicle#3018, not merged)

#### GET /foundry-matches, GET /entities/:id/foundry-match
Which monster in Foundry each creature page is. Chronicle matches each
creature page to the monster of the same name in the latest report (never an
actor creature sync made), and the DM chooses on the page whose numbers play.

**Used by:** `creature-sync.mjs` (`_loadMatches` on connect, `_refreshMatch` before a page's actor follows an edit, `ensureActor`) and `encounters.mjs` (`_readMatches` when a fight opens); pure parts in `scripts/_creature-matches.mjs`

**Response:** list `{ "data": [match], "total", "truncated", "reportedAt" }`; one page `{ "match": match, "reportedAt" }`. A match is `{ "entityId", "entityName", "state", "monster"?: { "name", "pack", … }, "use"?: "foundry"|"page", "useChosen", "confirmed", "inPlay" }`; `state` is `matched`, `suggested`, `missing`, `none` or `not_reported`.

- `matched` with `use: "foundry"`: creature sync makes and updates no actor for the page (one made earlier is left as it is), and a fight row for it places a world actor of the monster's name that no page made, else brings it in from the monster's compendium (that compendium first).
- `use: "page"` (`matched` or `missing`): a fight row for it takes only the page's own actor, asking creature sync to make it when missing; never a same-named world or compendium monster.
- Every other state plays as before matching existed.

**Errors:** 404 on an older Chronicle (or, for one page, a page that is not a creature page): everything plays as before. 403 for a key without owner or DM access. Another failure keeps the last answer (creature sync) or plays as before (a fight).

Re-verify by: 2026-11-08 (Chronicle `internal/plugins/syncapi/foundry_matches.go`)

#### POST /sync/scenes
The GM's client reports the world's scenes, so the owner and the owner's AI
can tell which maps already exist in Foundry. Chronicle's AI reads them with
its `scenes` lookup (Directors only).

**Used by:** `sync-manager.mjs` → `_scenes` (`scripts/_scene-report.mjs`), sent from the GM client only, with the GM's own key

**Body:** `{ "scenes": [ { "id", "name", "folder", "active", "navigation" } ], "truncated": false }`

- A full snapshot in the order Foundry's Scenes sidebar shows (in each folder its subfolders, then its scenes), which Chronicle keeps; each report replaces the server's list. At most 2000 scenes; `truncated` is true when the world has more.
- `name` and `folder` at most 255 chars; `folder` is the folder path, outermost first (`Act 1 / Caves`), `""` at the top level.
- `active` is the scene players are on; `navigation` is whether it is in the scene bar.
- No pictures or other scene data are sent.

**Response:** `{ "stored": n }`

**Errors:** 403 when the key is not the owner's or a DM-access key; 404 on an older Chronicle; both stop reporting for the session. 400 is a bad body: logged once, reporting continues.

**When:** on connect, and 2 s after a scene or a folder is made, changed or removed, only when the snapshot changed.

Re-verify by: 2026-11-25 (Chronicle `internal/plugins/syncapi/foundry_scenes.go`, `foundry_scenes_handler.go`)

#### POST /sync
Generic sync endpoint for batch operations.

---

### Maps

#### GET /maps
Lists all maps in the campaign the key's owner may see. A Scribe or above
sees every map. A Player sees only the maps a character they own carries:
the map's handout item, an item page named `Map: <name>` whose `map_id` is
the map and whose `fields_data.chronicle_map_handout` is the same id. Every
other map route answers **404** for a map the key's owner may not see.

> **Note:** the module renders a Chronicle map as a JournalEntry image page
> with an SVG overlay (`MapViewerSheet`), not a Foundry Scene. Drawing, token,
> fog and layer endpoints below are read-only for that overlay; only markers
> are editable and pushed back.

`player_image_url` is set on every map row (list and single) whose map has a
picture and either a shadow area or hex fog that hides part of it, whatever
the key's role:
`/api/v1/campaigns/:id/maps/:mapId/player-image?v=<version>`. That route
returns the picture as JPEG with the shadowed and fogged areas smudged in; the
version changes whenever the picture, a shadow or the fog does. The owner's key still gets the
original in `image_id`/`image_url`, so the module fetches the player copy,
stores it in Foundry, and points the page every player reads at that file
only (`scripts/_map-player-image.mjs`). A missing field means nothing is
hidden (also what an older Chronicle sends). `drawing_type` also includes `shadow`
(exactly two corner points).

Re-verify by: 2026-12-01 (Chronicle `internal/plugins/syncapi/map_api_handler.go` `PlayerImage`, `playerImageAPIURL`; `internal/plugins/maps/player_image_service.go` `PlayerImageVersion`)

Each map row carries `display_settings` (nullable object): the map's own
look. The module reads `frame.style`/`frame.tint` and `pins.style`
(`drop|seal|flag|dot|shield|tack|diamond|plaque`), `pins.size` (`s|m|l`),
`pins.labels` (`always|hover|never`); absent means "follow the campaign" /
the default. An older Chronicle sends only the first four pin shapes and the
first six frames below. A value the module does not know draws as the
default (`drop`, or the campaign frame) rather than failing.
Resolved by `scripts/_map-look.mjs` `resolveMapLook` into the page meta
(`chronicleMapMeta.look`) so players never need campaign settings.

Re-verify by: 2026-12-19 (Chronicle `internal/plugins/maps/display_settings.go` `FrameStyles`, `PinStyles`; keyxmakerx/Chronicle#2430)

#### GET /maps/look
The campaign map look: `{campaign_frame, frames[], kinds[{id,label,color}],
icons[{id,label,category}], default_icon}`. `campaign_frame` is one of
`atlas|arcane|old|modern|futuristic|gilded|blueprint|stone|verdant|illuminated|corkboard|terminal`
and is what a map without its own frame wears. Fetched once per full sync; a 404 (older Chronicle) keeps
the Atlas default. Marker `icon` is a Font Awesome class from `icons`; the
viewer draws any well-formed `fa-` class and falls back to `default_icon`.
The marker dialog's icon picker offers `icons` grouped by `category` and
sends only an `id` from that list; without the list (older Chronicle) the
picker is hidden and a marker keeps its icon.
Re-verify by: 2026-12-01 (Chronicle `internal/plugins/syncapi/map_api_look.go`, keyxmakerx/Chronicle#1017)

#### GET /maps/:mapId/holders
The Players a map is given to: those who own a character holding a line a
Director's give recorded for that map, by Chronicle's own rule (the same
people who may see the map there). The handout page's fields play no part. Owner or co-DM key only; others get **403**.

**Used by:** `item-sync.mjs` `_carryMaps` → a carried handout opens the map's
journal only when every player who owns the actor is linked to a member on
this list (`_map-handout.mjs` `ownersHoldMap`). A failed read shares nothing
and takes nothing back until the next reconcile.

**Response:** `{"holders": ["uuid"]}` (empty array when no one holds it), read
fresh on every call, so a give or take-back a moment ago counts.

Re-verify by: 2027-01-28 (Chronicle `internal/plugins/syncapi/map_api_handler.go` `MapHolders`; `internal/app/map_grants_adapter.go` `CurrentHolders`)

#### GET /maps/:mapId/drawings
All coordinates are percentage-based (0–100), not pixels. `drawing_type` is
one of `freehand`, `rectangle`, `ellipse`, `polygon`, `text`, `shadow`, `image`,
the annotations `arrow`, `highlight`, `step`, `callout`, and the diagram boxes
`room`, `area`, `water`, `wall`, `danger`. The viewer skips types it does not draw.

```json
{
  "id": "drw_001", "map_id": "map_001", "layer_id": null, "drawing_type": "rectangle", "points": [],
  "stroke_color": "#ff0000", "stroke_width": 2, "fill_color": "#00ff00", "fill_alpha": 0.5,
  "text_content": null, "font_size": null, "rotation": 0, "visibility": "everyone", "visibility_rules": null,
  "created_by": "user_001", "foundry_id": null
}
```

#### GET /maps/:mapId/tokens
Coordinates are percentage-based (0–100); `width`/`height` are grid units.

```json
{
  "id": "tok_001", "map_id": "map_001", "layer_id": null, "entity_id": "ent_goblin01",
  "name": "Goblin Archer", "image_path": "/uploads/tokens/goblin.png",
  "x": 45.2, "y": 67.8, "width": 5.0, "height": 5.0, "rotation": 0, "scale": 1.0,
  "is_hidden": false, "is_locked": false,
  "bar1_value": 15, "bar1_max": 15, "bar2_value": null, "bar2_max": null,
  "aura_radius": null, "aura_color": null,
  "light_radius": null, "light_dim_radius": null, "light_color": null,
  "vision_enabled": false, "vision_range": null, "elevation": 0, "sort_order": 0,
  "status_effects": null, "flags": null, "foundry_id": null
}
```

#### GET /maps/:mapId/fog
Fog regions use percentage coordinates; `points` is a JSON string of
`[{x, y}, ...]`. `is_explored: true` renders semi-transparent, `false` fully
opaque.

```json
{ "id": "fog_001", "map_id": "map_001",
  "points": "[{\"x\":10,\"y\":10},{\"x\":30,\"y\":10},{\"x\":30,\"y\":30}]",
  "is_explored": false }
```

#### GET /maps/:mapId/layers
`layer_type` is one of `background`, `drawing`, `token`, `gm`, `fog`.

```json
{ "id": "lyr_001", "map_id": "map_001", "name": "Tokens",
  "layer_type": "token", "sort_order": 1,
  "is_visible": true, "opacity": 1.0, "is_locked": false }
```

#### GET /maps/:mapId/markers
Lists map markers (pins/notes on the map).

**Players' view.** `GET /maps/:mapId/markers`, `/drawings`, `/tokens` and `/layers`
take `?audience=players`: Chronicle answers as a plain player with no per-user
grants (hex fog, shadow areas, Director layers, hidden tokens, per-user allow
and deny lists, links to pages and maps a player cannot open), whatever the
key's role. It only narrows, and any other `audience` value is a 400. An answer
filtered this way carries the header `X-Chronicle-Audience: players` (exposed to
browsers through CORS). An older Chronicle ignores the parameter and answers the
key's own list without the header, so only the header proves the filter ran;
the module never takes a 200 alone for it. The hex fog's explored cells are not
otherwise on this API, so the module writes positioned items into the flags
players read from these answers only; for a list with no such answer (the
header missing, a 400 or 404, any failure) a hex map, or a map not known to be
square, gets none, and a square map is filtered by the module's own rules. The
module's own filters also run on the filtered answer. **Used by:**
`MapSync._refreshSubResources` (`_fetchPlayersList`), token drags
(`_scheduleTokenFlags`).
Re-verify by: 2027-01-04 (Chronicle `internal/plugins/syncapi/map_api_handler.go` `mapViewer`, `internal/middleware/cors.go`)

#### POST /maps/:mapId/markers
Creates a map marker.

#### PUT /maps/:mapId/markers/:markerId
Updates a map marker. **PARTIAL update** — absent preserves, an explicit
`null` clears, a present value replaces (see "The partial-update contract"
under `PUT /entities/:entityId`).

`foundry_id` is this module's pairing key. It stays clearable HERE — send
`{"foundry_id": null}` to unpair — while Chronicle's web marker form, which
never sends the key, can no longer NULL it by omission.

#### DELETE /maps/:mapId/markers/:markerId
Deletes a map marker.

---

### Calendar

> ### Calendar routes: live, retired, and older servers
>
> Chronicle's date and event routes are live. Current Chronicle answers the
> retired routes (old structure, settings, import, export, advance) with
> `410 {"error":"calendar_route_retired"}`; the module calls none of them. An
> older Chronicle, mid-rebuild, answers calendar routes with `503
> {"error":"calendar_rebuilding"}`, which arms the module's push pause. See
> CLAUDE.md → "Rules the code must keep" (the calendar rule). A route marked
> Retired below answers 410.
>
> **Re-verify by: when calendar V5 ships.**

All calendar endpoints require the calendar addon to be enabled.

#### GET /calendar
Returns the full calendar with all sub-resources eager-loaded: months, weekdays,
moons, seasons, eras, event_categories, cycles, festivals.

**Response:**
```json
{
  "id": "uuid", "campaign_id": "uuid", "mode": "fantasy",
  "name": "Calendar of Harptos", "description": "...", "epoch_name": "DR",
  "current_year": 1492, "current_month": 1, "current_day": 15,
  "current_hour": 14, "current_minute": 30,
  "hours_per_day": 24, "minutes_per_hour": 60, "seconds_per_minute": 60,
  "leap_year_every": 4, "leap_year_offset": 0,
  "months": [{ "id": 1, "name": "Hammer", "days": 30, "sort_order": 0, "is_intercalary": false, "leap_year_days": 0 }],
  "weekdays": [{ "id": 1, "name": "First Day", "sort_order": 0, "is_rest_day": false }],
  "moons": [{ "id": 1, "name": "Selûne", "cycle_days": 30.0, "phase_offset": 0.0, "color": "#c0c0ff" }],
  "seasons": [{ "id": 1, "name": "Winter", "start_month": 11, "start_day": 1, "end_month": 2, "end_day": 28, "color": "#a0c4ff" }],
  "eras": [{ "id": 1, "name": "Dale Reckoning", "start_year": 1, "end_year": null, "color": "#6366f1", "sort_order": 0 }],
  "event_categories": [{ "id": 1, "slug": "holiday", "name": "Holiday", "icon": "⭐", "color": "#f59e0b", "sort_order": 0 }],
  "cycles": [{ "id": 1, "name": "Zodiac", "cycle_length": 12, "type": "yearly", "sort_order": 0, "entries": [] }],
  "festivals": [{ "id": 1, "name": "Midsummer", "month": 7, "day": null, "after_month": 7, "sort_order": 0 }]
}
```

#### GET /calendar/date
Returns current date/time with computed state: current season, moon phases, era, weather.

**Used by:** `_realtime-date-guard.mjs` →
fetch-before-push real-time check (see below)

**Response:**
```json
{
  "mode": "fantasy", "year": 1492, "month": 1, "day": 15, "hour": 14, "minute": 30,
  "tracks_real_time": false,
  "current_season": { "id": 1, "name": "Winter", "color": "#a0c4ff" },
  "current_moon_phases": [
    { "moon_id": 1, "moon_name": "Selûne", "phase_name": "Full Moon", "phase_position": 0.5, "phase_icon": "moon" }
  ],
  "current_era": { "id": 1, "name": "Dale Reckoning", "start_year": 1, "color": "#6366f1" },
  "current_weather": {
    "preset_id": "rain", "preset_label": "Rain", "icon": "cloud-rain", "color": "#6b9bd2",
    "temperature_celsius": 12.0,
    "wind": { "speed_kph": 25.0, "speed_tier": "moderate", "direction": "NW", "direction_degrees": 315 },
    "precipitation": { "type": "rain", "intensity": 0.6 },
    "zone_id": "temperate", "zone_name": "Temperate", "description": "Steady rainfall"
  }
}
```

**Key:** `current_season`, `current_moon_phases`, `current_era`, and `current_weather` are
computed server-side. They may be `null`/absent if no data is configured.

**`tracks_real_time`**: the composed `UsesRealTime()` predicate (`mode == reallife AND` the real-time flag).
Read defensively — `payload?.tracks_real_time === true` — never assume it's
present (older deployments and `GET /calendar` never carry it). When `true`,
dates are **read-only**: the module skips `PUT /calendar/date` pushes
(fetch-before-push check via `scripts/_realtime-date-guard.mjs`, re-probed
each push so a mid-session enable self-heals) and shows one GM notice per
session. Pull and event sync are unaffected.

#### PUT /calendar/date
Sets current calendar date/time to an absolute value. Rejected with **422**
(Chronicle's W3 guard) when the target calendar's `tracks_real_time` is true —
the module treats a 422 here identically to a pre-emptive `tracks_real_time`
read (sets the same session guard, shows the same one-time notice), never as
a retryable sync error.

**Request:**
```json
{ "year": 1492, "month": 3, "day": 1, "hour": 8, "minute": 0 }
```

#### POST /calendar
Creates the campaign's calendar. Answers `201 {"created": …, "warnings": […]}`;
`409` when the campaign already has a calendar. The module does not call it.

#### POST /calendar/date/confirm
**Optional** (newer Chronicle only). Confirms Foundry *applied* a pulled date to
a local calendar, not merely fetched it; drives the sync chip's "SAW" (the
`GET /calendar/date` beacon) vs "APPLIED".

**Used by:** `_applied-date-confirm.mjs`, only after a date was applied to a Foundry
calendar. No Foundry calendar is integrated, so nothing calls it yet (TODO(#95)).

**Request:**
```json
{ "year": 1492, "month": 3, "day": 1 }
```

**Response:** `204 No Content`

A Chronicle without the endpoint returns 404 or 405; the module tolerates both
(one `console.debug`, no retries). Any other failure is debug-logged and
swallowed: a missed confirmation only leaves the applied beacon stale
(`_applied-date-confirm.mjs::isConfirmNotSupported`).

#### POST /calendar/advance — retired
Answers `410 {"error":"calendar_route_retired"}`.

#### POST /calendar/advance-time — retired
Answers `410 {"error":"calendar_route_retired"}`.

---

#### Calendar Sub-Resources

Each resource has a `GET` that returns all its definitions. Its `PUT`
(bulk-replace) is retired and answers `410 {"error":"calendar_route_retired"}`.

| Resource | Routes | Notes |
|---|---|---|
| Seasons | `GET /calendar/seasons` | |
| Moons | `GET /calendar/moons` | |
| Eras | `GET /calendar/eras` | |
| Event categories | none | `GET` and `PUT /calendar/event-categories` both answer 410; event kinds replaced categories |
| Cycles | `GET /calendar/cycles` | zodiac/elemental cycles |
| Festivals | `GET /calendar/festivals` | fixed calendar entries |

---

#### Calendar Events

#### GET /calendar/events
Lists events for a month. Query: `?year=1492&month=3` or `?entity_id=uuid`.

**Used by:** `calendar-sync.mjs` → `fetchEvents`, one request per month across the
current year ±1, and the built-in calendar's month window (current month ±1).

**Day weather.** `GET /calendar/weather/days?year=&month=` returns `{data,total}` of
that month's day readings (`year`, `month`, `day`, `icon`, `preset_label`, …); below
the Director only days up to today. **Used by:** the built-in calendar's month view.

**Players' view.** `GET /calendar`, `GET /calendar/date`, `GET /calendar/events` and
`GET /calendar/weather/days` take `?audience=players`: Chronicle filters the read for an anonymous player
(hidden moons, secret eras, GM-only, per-player and unannounced events left out)
whatever the key's role, and the date, events and day-weather answers carry
`"audience": "players"`. An older Chronicle ignores the parameter and answers
with the GM's view; without the echo the module leaves moons, era, events and
day weather out of the players' snapshot. **Used by:** `CalendarSync.publishPlayerSnapshot`.
Re-verify by: 2026-11-04 (Chronicle `internal/plugins/syncapi/calendar_api_handler.go` `readViewer`; lands with Chronicle #1084)

**Weather at one place.** `GET /calendar/weather/place/:entityId` answers today's
weather where a page is: the region whose climate covers it, or the world's.
`{"date":"Ches 7","party_here":true,"reading":{…day reading…},"region_id":"…"}`;
`reading` is absent when there is none, `region_id` for the GM's view only.
With `?audience=players` it answers as a player sees it, echoing
`"audience":"players"`: a reading only when the party's weather today is
that place's (the world counting as one place), and never the zone or lock.
A day of one of the owner's own kinds of weather carries that kind's extras
as `reading.extras` (`{"lightning":true,"dark":true}`, each left out when
off) for every viewer: the module flashes forked lightning for `lightning`
and deepens the frame for `dark`. A Chronicle from before them sends none.
404 when the page is not in the campaign, and from a Chronicle without the
route. **Used by:** `scene-weather.mjs`, which sends players only the
players' answer, and nothing without the echo.
Re-verify by: 2027-01-05 (Chronicle `internal/plugins/syncapi/calendar_api_handler.go` `GetPlaceWeather`, `internal/plugins/calendar/place_weather.go` `PlaceWeatherNow`)

#### POST /calendar/events
Creates a calendar event. **Used by:** the built-in calendar's Add event (GM), sending `name`, `year`, `month`, `day`, `all_day`, `start_hour`/`start_minute` when timed, and `visibility` (`everyone` or `gm-only`).

**Request:**
```json
{
  "name": "Festival of the Moon",
  "description": "ProseMirror JSON or plain text",
  "description_html": "<p>Rendered HTML</p>",
  "entity_id": "optional-entity-uuid",
  "year": 1492, "month": 11, "day": 30, "start_hour": 8, "start_minute": 0,
  "end_year": 1492, "end_month": 12, "end_day": 1, "end_hour": 23, "end_minute": 59,
  "is_recurring": true, "recurrence_type": "yearly", "recurrence_interval": 1,
  "recurrence_end_year": null, "recurrence_end_month": null, "recurrence_end_day": null,
  "recurrence_max_occurrences": null,
  "visibility": "everyone", "category": "festival",
  "color": "#ffd700", "icon": "star", "all_day": true
}
```

**Fields:** `color` (hex), `icon` (FontAwesome/custom id),
`all_day`, `recurrence_interval` (periods between recurrences),
`recurrence_end_year/month/day`, `recurrence_max_occurrences`.

#### PUT /calendar/events/:eventId
Updates a calendar event. Same fields as POST; **PARTIAL update** — absent
preserves, an explicit `null` clears, a present value replaces (see "The
partial-update contract" under `PUT /entities/:entityId`).

The module does not call it. A future push of a Foundry note edit must keep
the body narrow: the name, the date and the body, nothing else
(`tools/test-partial-put-contract.mjs`).

#### DELETE /calendar/events/:eventId
Deletes a calendar event.

#### GET /calendar/events/:eventId
Returns a single event by ID.

---

#### Calendar Settings & Structure

| Route | Behavior |
|---|---|
| `GET /calendar/structure` | Returns the calendar structure |
| `GET /calendar/weather` | Returns the party's weather today, or `{}` if none set. An owner's kind adds `extras` (`lightning`, `dark`); `?audience=players` answers as a player sees it and echoes `"audience":"players"`, also on `{}`. **Used by:** `scene-weather.mjs` for every scene that follows the party (players get it only with the echo). Re-verify by: 2027-01-19 (Chronicle `internal/plugins/syncapi/calendar_api_handler.go` `GetWeather`) |
| `PUT /calendar/settings`, `/months`, `/weekdays` | Retired: answer 410 |
| `PUT /calendar/weather` | Retired: answers 410; weather is set per day in Chronicle's calendar |
| `GET /calendar/export` | Retired: answers 410; calendars are in the campaign export |
| `POST /calendar/import` | Retired: answers `410 {"error":"calendar_route_retired"}`; use `POST /calendar` |

---

### Media

#### POST /campaigns/:id/media
Uploads a media file (image, etc.). Full path
`/api/v1/campaigns/:id/media`.

**Used by:** `api-client.mjs` (`uploadMedia`)

**Request:** Multipart form data with `file` field.

**Response:** `201` with the same media object `GET /media/:mediaId` returns.

#### GET /media/:mediaId
Returns media metadata: `mime_type`, `file_size`, and `url`, a signed
`/media/<id>?expires=…&sig=…` link valid for about 15 minutes. Journal sync
uses it to copy pictures inside page text into the world's files
(`scripts/picture-store.mjs`); a saved signed link would expire.

`?audience=players` answers only for a file any player could open with their
own session, with `"audience":"players"` in the answer, and 404 otherwise. The
shop room asks this way for the owner's picture (`PictureStore.playersLink`)
before sending its link to players, and sends none when the answer lacks the
echo, since an older Chronicle ignores the parameter. The GM's own screen uses
the plain read. Re-verify by: 2026-12-28 (Chronicle
`internal/plugins/syncapi/media_api_handler.go` `GetMedia`,
`internal/plugins/media/player_audience.go`, from Chronicle PR #2978)

**Moving tokens.** For a token loop the answer has `usage_type` `token_loop`,
`mime_type` `video/webm`, and `url` is the signed `/media/loops/<id>?expires=…&sig=…`
link, not `/media/<id>`. Chronicle serves it only on that route, as exactly
`Content-Type: video/webm`, at most 2 MiB (2,097,152 bytes), with the EBML magic
`1A 45 DF A3`. The module (`PictureStore._copyLoop`) refuses a copy unless the
record says `token_loop` and `video/webm`, the link is the `/media/loops/<id>`
path of that id on the `apiUrl` host (`isChronicleLoopUrl`), the response type is
exactly `video/webm`, the declared and the actual size are within the cap and the
first four bytes are the magic; it stores the file as `<id>.webm` and the token
keeps its still when any check fails. A loop is never uploaded by the module:
`POST /media` answers 400 for `usage_type=token_loop`, and hero picture push
skips every `.webm`. Re-verify by: 2027-01-05 (Chronicle
`internal/plugins/syncapi/media_api_handler.go` `apiMediaFileResponse`,
`internal/plugins/media/signed_url.go` `SignFile`, `internal/plugins/media/handler.go`
`ServeLoop`)

#### Token fields in `fields_data`
Read from an entity's `fields_data` for creatures and heroes
(`scripts/_creature-pictures.mjs`, `scripts/_hero-pictures.mjs`): `token_image`
(media id of the still token, never a loop), `token_loop` (media id of the
moving token), `token_motion` (`"moving"` or `"still"`; absent means still; a loop
is used only when this is `"moving"`) and `framed_image` (media id of the page
picture's framed copy, which hover art prefers to the raw picture). `token_framing`
is the token maker's own reopening state and is not read by the module. Ids that
are not 36-character UUIDs are ignored. Re-verify by: 2027-01-05 (Chronicle
`internal/plugins/entities/token_fields.go`)

`token_effects` is the page's own looks for the conditions its abilities cause:
`{"<ability key>": {"<condition>": "<look>"}}`, where the key is the ability's name
in lower case with runs of spaces made one (at most 80 characters) and condition
and look are lower-case slugs. Creature and hero sync copy it to the actor flag
`effectLooks` (`scripts/_condition-variants.mjs` `pageLooks`); unknown looks are
ignored where the look is drawn. Re-verify by: 2027-01-14 (Chronicle
`internal/plugins/entities/token_effects.go`)

#### GET / (the campaign)
`GET /api/v1/campaigns/:id` answers the campaign. The module reads only
`effect_looks`, absent when the owner chose nothing: `defaults` (condition to look),
`offered` (condition to the looks players may pick; an absent condition offers every
look, an empty list none), `abilities` (ability key as above, to condition to look),
`kinds` (`weapon`, `magic`, `psionic` or `other`, to condition to look: the look for
every ability of that kind, below an ability's own and above the name guess; the
module takes an ability's kind from its keywords, `abilityKind`), `no_guess` (true turns off guessing a restrained look from the ability's name) and
`token_frame` (Chronicle's default token frame; not read). The GM's sync reads it on
every connect, and again on each `effect_looks.changed`, into the world setting
`effectLooks` (`SyncManager.fetchEffectLooks`), so a saved change reaches tokens at once. Re-verify by:
2027-01-14 (Chronicle `internal/plugins/syncapi/api_handler.go` `GetCampaign`,
`internal/plugins/campaigns/effect_looks.go`)

#### Stand-in picture (`standin`)
An entity in `GET /entities` and `GET /entities/:id` may carry
`"standin": {"image_path": "<media id>", "tag": "<tag name>", "others": ["<tag name>"]}`
when the page has no `image_path` of its own
and one of its tags has a picture: the first such tag in the page's tag order.
`others` names later tags that also have one. Only public tags count, whatever
the key's role, because the module saves the stand-in where players see it. The module uses `standin.image_path` for both portrait and token
only after the page's own art and token (`_creature-pictures.mjs` `standInChoice`);
the hero picture push never sends it back because it is a file sync wrote.
When no tag has a picture, an NPC or creature page instead carries
`"standin": {"image_path": "", "tag": "", "figure": "<name>"}`: one of the drawn
silhouettes, picked from the page's public fields, tags and name. The module
takes only a name in `STAND_IN_FIGURES` and uses its own copy,
`assets/standins/<name>.svg` (copied unchanged from Chronicle's
`static/img/standins/`); it is a stock picture, so it is replaced freely and
never pushed. Absent means no stand-in. Re-verify by: 2027-01-09 (Chronicle
`internal/plugins/syncapi/stand_in.go`, `internal/plugins/entities/stand_in.go`,
`internal/plugins/entities/drawn_stand_in.go`)

#### DELETE /media/:mediaId
Deletes a media file.

---

### Relations (Shops/Inventory)

#### GET /entities/:entityId/relations
Lists an entity's relations, minus those naming a page the key cannot view.
The Owner key sees them all, so on an actor any player can see the module adds
no item for a `dmOnly` Has Item link or one whose page players cannot view; an
item already linked to a `dmOnly` one is unlinked (kept) and named to the GM.

**Response:** a bare array of camelCase rows (the module also accepts `{data}`):
```json
[
  { "id": 12, "campaignId": "uuid", "sourceEntityId": "char-uuid", "targetEntityId": "item-uuid",
    "relationType": "Has Item", "reverseRelationType": "In Inventory Of",
    "metadata": { "quantity": 5, "equipped": false }, "dmOnly": false,
    "targetEntityName": "Longsword", "createdAt": "…", "createdBy": "uuid" }
]
```

#### GET /armory/shops/:entityId/room
The shop room window's read (`scripts/shop-room-window.mjs`). Needs the armory
addon. 404 when the shop is missing, not a shop, or hidden from the key.

**Response:**
```json
{ "layout": { "...": "saved room, or null to generate one" },
  "goods": [ { "id": 7, "relationType": "sells", "targetEntityId": "item-uuid",
               "targetEntityName": "Rope", "metadata": { "price": 1, "currency": "gp", "quantity": 3 } } ] }
```
`goods` are the shop's `sells` relations a plain player can see (no `dmOnly`
rows, no items hidden from players), so the room can be shown to every player.

#### GET /armory/shops/:entityId/buyers?actingUserId=
#### POST /armory/shops/:entityId/buy
The shop room's buying calls (`scripts/shop-room-window.mjs`), made by the
GM's client: for the GM, or for a player as the Chronicle member the player
is matched to (`actingUserId`, a query parameter on GET and a body field on
POST). Only an Owner key, or the key of a member the owner has given DM
access, may name someone else (403); the name must
be a current member (404); the call then has that member's rights only. Needs
the armory addon.

**Buyers response:** `{"downtimeOpen": true, "canBuyNow": true, "buyers": [{"id": "char-uuid", "name": "Brin", "moneyKey": "gp", "money": 50}]}`

**Buy body:** `{"actingUserId": "member-uuid", "buyerEntityId": "char-uuid", "items": [{"relationId": 7, "quantity": 2}]}`
(at most 50 lines, quantity 1–99; prices come from the listing, never the body)

**Buy response:** `{"status": "bought", "spent": 6, "currency": "gp", "moneyLeft": 44}`.
A player while downtime is closed gets `{"status": "requested"}` instead: the
basket is stored as a request the GM approves on Chronicle's Stashes page, and
nothing is charged yet (`canBuyNow` is false in the buyers response then).
Refusals are `{"message": "..."}`: 400 (empty basket, no coin field, a Wealth
sheet, not enough coin, mixed currencies), 403 (not their character), 404
(shop or good hidden), 409 (prices changed, or the item could not be added).

Re-verify by: 2026-12-01 (Chronicle `internal/plugins/syncapi/shop_api_handler.go`)

---

### DM Screen

The GM's DM Screen window (`dm-screen.mjs`, parsed by `_dm-screen-view.mjs`).
The body is Chronicle's `dmscreen.View`, the same data its own panel draws.
A Chronicle without these routes answers 404; the window then says to update
Chronicle. Players are refused (403) and the downtime switch is owner-only;
the GM's sync key counts as the owner.
Re-verify by: 2026-11-16 (Chronicle `internal/plugins/syncapi/dm_screen_api.go`, `internal/plugins/dmscreen/model.go`; added in Chronicle PR #1021)

#### GET /dm-screen
Used by: `dm-screen.mjs`. Scope: read.

**Response:** sections Chronicle can't fill are left out (`downtime`, `world`, `night`, `presence`, `requests`) or empty. `presence`, `requests` and `party[].player_here` came with Chronicle PR #1206; the window draws them read-only (Allow and Refuse are web routes; the sync routes are keyxmakerx/Chronicle#1425).
```json
{
  "campaign_id": "uuid",
  "downtime": { "open": false, "can_toggle": true, "pending": 2 },
  "world": { "calendar_id": "uuid", "date_label": "3 Frostfall 1204", "time_label": "14:00", "weather": "Light snow" },
  "night": { "name": "Session 12", "when": "Fri 3 Oct, 7pm", "going": 3, "maybe": 1, "cant": 0, "no_answer": 2 },
  "presence": { "here": 3, "total": 4, "here_names": ["Ana", "Bo", "Cy"], "away_names": ["Dee"] },
  "requests": { "items": [ { "kind": "move", "id": 4, "text": "Bren: move 2 × Rope from A to B", "created_at": "2026-10-03T15:00:00Z" } ], "more": 3 },
  "foundry": { "connected": true, "never_seen": false, "last_seen": "2026-10-03T15:00:00Z" },
  "system_name": "Draw Steel",
  "party_filled": true,
  "party": [
    { "id": "uuid", "name": "Vex", "player_name": "Sam", "player_here": true, "subtitle": "Shadow", "conditions": ["Bleeding"],
      "meters": [ { "label": "Stamina", "current": "12", "max": "30", "has_max": true, "percent": 40, "low": true } ] }
  ],
  "hidden": [ { "id": "uuid", "name": "The Baron", "type_name": "Character", "revealed": false } ],
  "conditions": [ { "name": "Bleeding", "text": "Plain rule text." } ]
}
```

#### POST /dm-screen/reveal/:entityId
Used by: `dm-screen.mjs`. Scope: write. Body `{}`. Makes one hidden character visible to players.

**Response:** `{ "id": "uuid", "name": "The Baron", "revealed": true }`

#### POST /dm-screen/downtime
Used by: `dm-screen.mjs`. Scope: write. Body `{ "open": true }` or `{ "open": false }`; a missing `open` is a 400.
404 when the campaign has no Armory.

**Response:** `{ "open": true, "applied": 2, "failed": 0 }` (waiting requests that went through or failed on opening)

---

### Encounters

The DM Screen's Encounters tab (`encounters.mjs`, parsed by
`_encounter-list.mjs` and `_encounter-roster.mjs`). Read-only: the module never
writes an encounter. Both routes are for the campaign owner or a co-DM; any
other key gets 403. A Chronicle without them answers 404 and the tab says to
update Chronicle. Re-verify by: 2026-11-12 (Chronicle `internal/plugins/syncapi/encounter_api_handler.go`, `internal/plugins/encounters/model.go`; added in Chronicle PR #1386)

#### GET /encounters
Used by: `encounters.mjs`. Scope: read. Query: `q` (matches the encounter or its page name), `limit` (default 50, max 100).

**Response:** envelope `{"data":[...],"total":N}`, ready encounters first, then the most recently changed. The module also accepts a bare array.
```json
{
  "data": [
    { "id": "uuid", "page": { "id": "uuid", "name": "The Siege of Harrowmere" }, "name": "Ramparts fight",
      "ready": true, "creatureCount": 7, "updatedAt": "2026-10-12T20:00:00Z" }
  ],
  "total": 1
}
```

#### GET /encounters/:encounterID
Used by: `encounters.mjs`. Scope: read.

**Response:** `entityId` is the creature's page, `""` for a creature typed by name with no page. `group` is `A` to `H` (or empty). `start` is `seen`, `hidden` or `later`; the module treats anything else as `later`, which places nothing. `count` is how many copies the row stands for.
```json
{
  "id": "uuid", "page": { "id": "uuid", "name": "The Siege of Harrowmere" }, "name": "Ramparts fight", "ready": true,
  "heroes": [ { "id": "uuid", "name": "Vex" } ],
  "creatures": [
    { "id": "uuid", "entityId": "uuid", "name": "Hobgoblin Soldier", "count": 2, "group": "B", "start": "seen" }
  ],
  "stages": [
    { "id": "uuid", "when": { "kind": "stamina", "row": "<creature row id>", "percent": 50 },
      "forms": [ { "row": "<creature row id>", "form": "unmasked", "formName": "Unmasked" } ],
      "arrive": [ "<creature row id>" ], "how": "reveal", "note": "" }
  ],
  "version": 4, "updatedAt": "2026-10-12T20:00:00Z"
}
```

`stages` (absent on an older Chronicle, read as none): `when.kind` is
`manual`, `stamina` (`row`, `percent` 1 to 99: due when that row's lowest
placed token is at or below it) or `round` (`round`: due from the start of
that round of the fight's started tracker). `forms[].form` is a form id from
the creature page's forms, `""` for its first form; `how` is `quiet` or
`reveal`. The module drops references to rows the encounter doesn't have
(`_encounter-stages.mjs` `parseStages`). Re-verify by: 2026-11-17 (Chronicle
`internal/plugins/encounters/model.go` `Stage`; keyxmakerx/Chronicle#1504)

---

## Chronicle-served Module Distribution

The install/update contract: the URLs Foundry hits to fetch the module's
manifest and zip from Chronicle (not GitHub), codified in
`chronicle-package.json` at this repo's root (`serving.manifestEndpoint`,
`serving.downloadEndpoint`). Hit by **Foundry itself** (install, every update
check) and by the Update Source diagnostic dialog
(`scripts/update-info.mjs`), which also hits the manifest endpoint manually
so the operator can confirm reachability.

> Install-time URL storage, rotation effects, and `update-info.mjs` error
> classification: `.ai.md` → "Chronicle Integration — Install & Updates".

### Authentication

Per-campaign signed token in the query string — not the Bearer-token API key.
Chronicle rotates it on request from the campaign owner. Generated when the
owner first opens the campaign's Foundry page (Manage → Foundry).

```
?token=<signed>
```

### Token rotation behavior

The owner rotates their token any time from the Foundry page's Install in
Foundry card (Rotate token → `token/rotate` below). After rotation:

- The old token is **immediately invalidated**: a pre-rotation install gets
  `403` with `{ "error": "invalid_token", "category": "auth", ... }` on its
  next update check.
- The new token is embedded in URLs Chronicle emits going forward;
  reinstalling via the freshly-displayed URL works again.
- Recovery is **reinstall**, not repair — Foundry stores the install-time URL
  with no supported way to swap it from the module. The Update Source dialog
  detects this (`auth` category) and suggests reinstalling.

### GET /api/v1/campaigns/:campaignId/foundry-vtt/module.json

Returns the resolved `module.json` for whichever version the campaign is
pinned to (or the auto-latest version if no pin is set), with `manifest` and
`download` fields rewritten to per-campaign Chronicle URLs.

**Used by:**
- Foundry's Install Module dialog (operator pastes this URL).
- Foundry's native Setup → Modules → Update All on every check.
- `scripts/update-info.mjs` for the manual "Check Chronicle for updates".

**Success response (200):** A standard Foundry `module.json` body. The fields
named in the descriptor's `serving.rewriteFields` array (currently `manifest`
and `download`) carry Chronicle URLs:

```json
{
  "id": "chronicle-sync", "version": "0.1.11",
  "manifest": "https://chronicle.example.com/api/v1/campaigns/<cid>/foundry-vtt/module.json?token=<signed>",
  "download": "https://chronicle.example.com/api/v1/campaigns/<cid>/foundry-vtt/module.zip?token=<signed>",
  "...": "all other fields unchanged from the on-disk module.json"
}
```

**Error response shape:** Structured JSON body so clients (including
`update-info.mjs`) can surface actionable messages. Three fields, all
strings:

```json
{ "error": "invalid_token", "category": "auth", "message": "The install-time token was rotated by the campaign owner..." }
```

- `error` — code from the catalog below. **Opaque**, logs/debugging only.
  Foundry MUST NOT branch on it — that couples Foundry to Chronicle's
  internal naming. Branch on `category` instead.
- `category` — one of `auth`, `config`, `not_found`, `validation`, `internal`
  (wire field `category`; `update-info.mjs`'s `chronicleCategory` is a local rename).
- `message` — human-readable, operator-actionable. Render verbatim.

**Authoritative catalog:** `error-catalog.json` in the Chronicle repo:

```
https://raw.githubusercontent.com/keyxmakerx/Chronicle/main/internal/plugins/foundry_vtt/error-catalog.json
```

The catalog carries `"schemaVersion": 1`. CI (`tools/check-error-catalog.mjs`,
`.github/workflows/check-error-catalog.yml`) fetches it on every PR, push to
`main` and weekly, and fails when the table below or `update-info.mjs`'s
`CHRONICLE_CATEGORIES` no longer match it, or when `schemaVersion` changes.

| `error` code | `category` | Description | HTTP |
|---|---|---|---|
| `campaign_not_found` | `not_found` | Campaign id in the URL doesn't exist (deleted, or never existed) | 404 |
| `descriptor_invalid` | `validation` | Release zip's `chronicle-package.json` failed schema validation (`PostInstallHook`) | 422 |
| `invalid_token` | `auth` | Token signature doesn't match (rotated, forged, truncated) | 403 |
| `module_json_missing` | `internal` | Release zip is missing `module.json` at the descriptor's `moduleJsonPath` (Chronicle packaging bug) | 500 |
| `no_package_registered` | `config` | No package registered for this campaign's Foundry serving slot — install / re-pin a release | 503 |
| `no_version_available` | `config` | No pinned version and no auto-latest available (catalog empty) | 503 |
| `pinned_version_not_installed` | `config` | Pinned version isn't in Chronicle's installed catalog (race after unpublish, or stale pin) | 503 |
| `token_not_initialized` | `config` | Owner has never opened the campaign's Foundry page, so no token exists yet | 503 |

`error-catalog.json` also lists a catch-all `ErrInternal` constructor:
`wildcard: true`, category `internal`, HTTP 500. Its catalog `code` is the
placeholder `<dynamic>`; the wire `error` value is the actual Go error
message. Treat wildcard codes as valid but **opaque** — never enumerate or
branch on the runtime `error` value; `category` (`internal`) is authoritative
for routing, `message` renders verbatim.

**Fallback when `category` is missing or unrecognized:**
`categorize()` in `scripts/update-info.mjs` trusts `body.category` if it's in
the local `CHRONICLE_CATEGORIES` set, else derives one from HTTP status
(401/403 → `auth`, 404 → `not_found`, else → `internal`). No
code-to-category lookup exists by design — branching on `error` would
reintroduce cross-repo drift; a new Chronicle category needs a paired
Foundry-side update first.

### GET /api/v1/campaigns/:campaignId/foundry-vtt/module.zip

Streams the release zip for the resolved pinned version. Same token auth as
the manifest endpoint.

**Used by:** Foundry's install/update flow, after reading the `download` URL
from the manifest response.

**Response:** `application/zip` body. The embedded `module.json` carries
Chronicle URLs (not the source zip's GitHub URLs), so subsequent update
checks go to Chronicle. Rewritten at download time per-campaign, so two
campaigns hitting the same source zip get differently-addressed zips.

**Error response:** Same JSON error shape as the manifest endpoint (same
`error` / `message` / `category` triple, same code catalog).

### Owner-side endpoints (Chronicle web app)

Part of Chronicle's web UI, **not** called by Foundry or this module.
Documented because they affect the contract: token rotation invalidates
installs, and the owner's update choice changes the version served to Foundry.
Their paths are under `/campaigns/:campaignId/foundry-vtt/`, not `/api/v1`.

#### POST /campaigns/:campaignId/foundry-vtt/token/rotate

Owner-only. Rotates the per-campaign signed token. After rotation, all
existing Foundry installs of this campaign's module get `invalid_token`
errors on their next update check (see "Token rotation behavior" above).

**Used by:** the Rotate token button on the owner's Foundry page.

**Response (200):** The new signed token. Owner-side UI re-renders the
per-campaign install URL with the new token embedded.

#### POST /campaigns/:campaignId/foundry-vtt/update, `/update/later`, `/update/switch`, `/update/mode`

Owner-only form posts behind the Module version card on the Foundry page. The
owner picks how the campaign takes new versions (`automatic`, `approve_first`
or `pinned`) and moves to a version with Update or Use another version. There
is no route that writes the version directly.

**Effect on Foundry:** installed instances see the new version on their next
`module.json` check: an update offer if the served version is greater, a
downgrade prompt if lower (Foundry's native behavior), nothing if equal.

### Serving descriptor

`chronicle-package.json` at this repo's root tells Chronicle how to serve
this module. Schema v1:

```jsonc
{
  "schemaVersion": 1,
  "package": {
    "id": "chronicle-sync",       // must match module.json#/id
    "kind": "foundry-module",
    "moduleJsonPath": "module.json"
  },
  "serving": {
    "rewriteFields": ["manifest", "download"],
    "manifestEndpoint": "/api/v1/campaigns/{campaign_id}/foundry-vtt/module.json?token={token}",
    "downloadEndpoint": "/api/v1/campaigns/{campaign_id}/foundry-vtt/module.zip?token={token}",
    "perCampaignSignedToken": true,
    "zipContentRoot": ""
  }
}
```

This is the **contract between this repo and Chronicle's `packages` plugin**.
Chronicle reads it from the extracted zip via `PostInstallHook`; an absent or
invalid descriptor falls back to hardcoded defaults matching the schema
above. `tools/check-package-descriptor.mjs` validates it on every push.

If Chronicle's URL shape changes, update all three together:

1. `chronicle-package.json` (`serving.manifestEndpoint` / `downloadEndpoint`)
2. `scripts/update-info.mjs` (`CHRONICLE_MANIFEST_RE` classifier)
3. This section of `API-CONTRACT.md`

---

### Stashes

Move items and money between characters and stashes. All routes need the
Armory addon; an older Chronicle, or a campaign with the addon off, answers
**404** and the module simply does not offer Stashes (it probes
`GET /stashes/downtime` once per session, caches a definitive answer, and keeps
that 404 out of the error log). JSON is camelCase, money is a number in whole
currency units, ids are strings (a stash id may arrive as a number).

**Used by:** `scripts/stash-sync.mjs` (GM client only), reached by players
through the module socket (`scripts/stash-client.mjs`).

**Acting member.** Every call may carry `actingUserId` (query on GET, body on
POST/PUT): the Chronicle user id of a current member. The call then runs under
THAT member's role and rules. Only an Owner key, or the key of a member the owner has given DM
access, may name someone else (403 otherwise), so naming a player only narrows what the call may do.
The module sends it only when relaying for a player, and takes the member from
the Foundry user id the socket layer attached to the request, never from the
request body.

| Method | Path | Notes |
|---|---|---|
| GET | `/stashes/view?characterId=&actingUserId=` | `{downtimeOpen, canApprove, character:{id,name,moneyKey,money,items:[{itemId,name,quantity}]}, stashes:[{id,name,money,items}], destinations:[{kind,id,name}]}`. `characterId` is the Chronicle entity id (the actor's `entityId` flag). `moneyKey` is empty when the system has no money field. |
| POST | `/stashes/give` | Body `{actingUserId, characterId, itemId \| mapId, quantity}`. The Owner's give, the same as the character page's: an Armory item, or a map as its handout item (made once per map, reused after). `quantity` defaults to 1. Answer `{move, itemId, itemName, characterName}`; the character's Has Item line arrives as the usual relation event. Used by `giveMapToActor` (`scripts/map-sheet-items.mjs`) for a linked character. |
| POST | `/stashes/moves` | Body `{actingUserId, kind:"item"\|"money", itemId, quantity, amount, from:{kind,id}, to:{kind,id}}`, endpoint kinds `character`\|`stash`. Items send `itemId`+integer `quantity`; money sends a number `amount` (at most two decimals). Answer `{status:"applied"\|"pending", move}`. 403 not your character, 404 unseen stash, 409 not enough / not applicable. |
| GET | `/stashes/history?characterId=&actingUserId=` | Exactly one of `characterId` or `stashId` (else 400). `{history:[line]}`, newest first, at most 50. A line has `id, kind, status, quantity, amount, itemName, fromName, toName, requesterName, summary, createdAt`; a sheet money edit has both ends the same character and reads e.g. "Wealth changed 2 → 3 · in Foundry". |
| GET | `/stashes/requests` | `{requests:[line]}`, pending only; the actor must be able to approve. |
| POST | `/stashes/requests/:moveId/approve`, `/decline` | Body `{actingUserId}` optional; the actor must be able to approve. Answer `{status, move}` (`applied`, `declined` or `failed`). |
| GET | `/stashes/downtime` | `{open}`. |
| PUT | `/stashes/downtime` | `{open, actingUserId}`; approver only. The module does not call it. |

Known limits: only the active GM client answers players, posts request cards and
refreshes actors; the Stashes button treats any Chronicle-linked actor as a
character. Replies to players travel encrypted on the module socket; a refresh
never deletes a Foundry item except the one an applied move took from a
character.

Lists are unwrapped defensively (`{history}`/`{requests}`/`{data}` or a bare
array): `scripts/_stash-model.mjs`.

Re-verify by: 2026-12-01 (Chronicle `internal/plugins/syncapi/stash_api_handler.go`, `internal/plugins/armory/stash_api.go`, `docs/api/openapi.yaml` Stashes tag; Chronicle PR #1022)

### Quests

Chronicle's quest boards and quest sheets. Every route needs a key of the
campaign owner or a co-DM (403 otherwise). Players have no key: the active GM's
client reads for them and always adds `?audience=players`, which answers as a
plain player would see it. Pay and give also need the Armory addon (404 when
it is off).

| Method | Path | Notes |
|---|---|---|
| GET | `/quests/homes` | `[{kind:"category"\|"page", id, name?}]`, the places with boards; categories first. `id` is the entity type id (as a string) for a category, the page id for a page; only pages carry `name`. With `?audience=players`, pages a player may not open are left out. |
| GET | `/quests/boards?category=<typeId>` or `?page=<entityId>` | `{canManage, me, looks:{board, ledger}, boards:[{id, name, who, canChange, items:[…]}], mapsOn}`. An item has `id, kind (notice\|note\|page\|map\|string), x, y, w, r` (percentages and degrees) plus, by kind: notice `questId, title, kicker, blurb, reward, status, daysLeft?`; note `text, ownerName`; page or map `entityId\|mapId, name, typeName, concealed, imageUrl` (a Chronicle-relative link, signed for the API key so Foundry can load it without a session); string `from, to`. `hidden` and `unseen` appear only in the DM view; `unseen` says why players can't see a notice or page pin the board shows (`page`: the page is hidden from players; `notice`: the notice is hidden on its quest page). Exactly one of `category`, `page` (400 otherwise). |
| GET | `/quests/:entityID` | DM view `{version, notice, status, handedOut, steps:[{id,text,done,shown}], rewards:[{id,kind,text,amount,entityId,name}], foes, links, layout, looks, due?}`; players' view `{notice (null when hidden), status, handedOut, steps (shown ones), hiddenSteps, due?:{label, daysLeft}, …}`. `status` is `not_started`, `active`, `done` or `failed`. |
| PUT | `/quests/:entityID` | Partial: `{version, …changed fields}`; `steps` is sent whole. 409 when `version` is stale (the module reloads). Answers the DM view. Body at most 256 KiB. |
| GET | `/quests/party` | `[{id, name, player?, imageUrl?}]`, the characters rewards can go to. DM only: `?audience=players` is refused (403), and the module never relays it. |
| POST | `/quests/pay` | `{characterId, amount, reason}`, `amount` in the sheet's main unit (two decimals). One call per character; the module splits coin rewards itself. |
| POST | `/quests/give` | `{characterId, itemId}`, one reward item to one character. Answers `{itemName, characterName}`. |

The module sends hand-out steps one at a time and remembers the ones that
worked, so a retry after a failure never pays or gives twice; the quest is then
saved with `handedOut: true` (and `status: "done"` when asked).

Re-verify by: 2026-11-09 (Chronicle `internal/plugins/syncapi/quest_api_handler.go`, `internal/app/quests_api_adapter.go`, `internal/plugins/quests/model.go`)

### Crafting

A hero's crafting and the spoils tray, for the Satchel's Crafting tab. Every
route needs the crafting addon; an older Chronicle answers **404** and a
campaign with the addon off answers **403** `{"error":"addon_disabled"}`. The
module probes `GET /crafting/spoils` once per session, shares a definitive
answer in world setting `craftingAvailable`, and keeps those answers out of the
error log; any other failure leaves the stored answer alone.

**Used by:** `scripts/crafting-relay.mjs` (GM client), reached by players
through the module socket, and `scripts/spoils-prompt.mjs` (the active GM's
end-of-combat prompt). The tab runs Chronicle's own Crafting block
(`vendor/chronicle/crafting_block.js`), so the answers below are exactly what
the block reads on the hero's Chronicle page.

**Acting member.** As for Stashes: `actingUserId` goes in the query on GET and
DELETE, in the body on POST, only when relaying for a player, and is taken from
the socket sender's member link, never the request. Chronicle then applies
crafting's own rules: a player reads and works only on characters they claimed
(404 for any other), the server rolls every die, and only the Owner or a co-DM
reads the tray or ends a fight (403). Bodies are at most 32 KiB.

| Method | Path | Notes |
|---|---|---|
| GET | `/crafting/characters/:entityId` | The block's view of one hero: `{character, pack, projects, recipes, benches, settings, spoils, director, …}`. |
| POST | `/crafting/characters/:entityId/projects` | `{recipeId, picks:{"<slot>":"<itemId>"}, use?:{"<slot>":[{id, n}]}}` (`use` names remembered copies to put in first) → the new project (201). 422 when a pick is missing or wrong. |
| POST | `/crafting/projects/:projectId/roll` | `{work, bench, version}`; `work` is `clean`, `botched`, `steady`, or `skipped` for a roll made without the bench; `bench` is `""` or a bench id. → `{project:{status, name, makes, hero, version, …}, dice, total, finished, made?, …}`. 409 when `version` is stale or the project has no roll ready; 422 for a bad `work`. |
| DELETE | `/crafting/projects/:projectId` | Sets the project aside (204). 409 when it is already over. |
| POST | `/crafting/projects/:projectId/help` | `{characterId, version}`; `characterId` is the hero helping, `projectId` a party member's project. → the roll's answer, as for `roll`. Once per hero, project and respite. |
| POST | `/crafting/characters/:entityId/experiment` | `{items:[{itemId, qty}]}`, at most 6 things and 20 of each (422 past that). → `{outcome, recipe?, recipeId?, hint?, learned?, party?, cost, used, back}`; `outcome` is `found`, `close` or `nothing`. 409 when the hero has tried since the last respite. |
| POST | `/crafting/characters/:entityId/break-down` | `{recipeId, copy}`; `copy` is a remembered copy's id, 0 for a plain one. → `{item, back, notes}`. |
| GET | `/crafting/spoils` | The Director's tray. The module reads it only as the probe. |
| POST | `/crafting/spoil-lines/:lineId/take` | `{characterId}` → `{hero, item, got, qty, dice?, total?, tier, …}`; `dice` is present when the take was a harvest test. 409 when someone took it first; 422 while the find is unidentified. |
| POST | `/crafting/spoil-lines/:lineId/study` | `{characterId}` → `{hero, dice, total, tier, known, lost?, item?, …}`. 409 when the hero studied it since the last respite. |
| POST | `/crafting/fights` | `{name, encounterId?, creatures:[{pageId, name, down, copies}]}` → `{lines, spoils}`. The module sends one per confirmed prompt and never retries a failed one (`scripts/spoils-prompt.mjs`). `encounterId` is the one planned encounter the combat ran (left out for none or several): within 12 hours of that encounter's spoils dropping, on Chronicle's Fight tab or an earlier call, Chronicle drops only the copies past those already in. Without it, each call drops again. The drop lists the prompt shows come from `GET /crafting/spoils` (`drops[{pageId, page, alsoName, lines[{itemId, mode, qty, study}]}]`, `items[{id, name}]`). |

Errors carry `{message}`; the tab shows it as the block does. A take, start,
break down, a try that used something or a finished project re-reads the actor
whose pack changed (`refreshCharacters`); the GMs get a whispered line for each
take, harvest, study, discovery, break down and finished project.

Re-verify by: 2026-11-14 (Chronicle `internal/plugins/syncapi/crafting_api_handler.go`, `internal/app/crafting_sync_adapter.go`, `internal/plugins/crafting/spoils.go`, `projects.go`, `docs/api/openapi.yaml` Crafting tag; Chronicle issue #1915)

### Cut scenes

The Director shows a saved scene from Chronicle's Cut scenes page; players who
are in Foundry get it there too (see `cutscene.foundry` below) and can watch it
again from the Satchel while its rewatch window is open. Needs the `cutscenes`
add-on; with it off the route answers **403** `{"error":"addon_disabled"}`, and
an older Chronicle answers **404**. The module learns whether the add-on is on
from `GET /addons` (slug `cutscenes`) once per connect and shares it in world
setting `cutscenesAvailable`, which decides whether players' Satchels show the
Cut scenes tab; a failed read leaves the stored answer alone.

**Used by:** `scripts/cutscenes.mjs` (GM client), reached by players through
the module socket.

| Method | Path | Notes |
|---|---|---|
| GET | `/cutscenes/showings?user=<chronicleUserId>` | That member's showings still inside their rewatch window, newest first: `{"data":[{showingId, name, shownAt, rewatchUntil, scene, holding?, released?, answers?}],"total":N}` (a bare array is read too). `shownAt` and `rewatchUntil` are RFC 3339 times; `scene` is the scene as shown (below). `holding` is true while the showing waits on the Director at a moment; `released` lists the moments let go; `answers` are that member's own, `[{moment, way, text}]`, and a roll's also `total`, `tier`, `crit`, `line`. The module asks only for the member the asking Foundry user is matched to (`userMappings`, looked up by the socket's sender id), never one named in the request. |
| POST | `/cutscenes/showings/:shid/moments/:m/answer` | A player's answer at moment `m`, relayed by the GM's client: `{user, way, text}`, `way` one of `write` (text 1–280 characters) or `director` (no text); for a moment that asks for a roll, `{user, way: "roll", total, crit}`: the total of the player's own Draw Steel test (a whole number, −100 to 100) and whether its two d10s made 19 or 20. Owner or co-DM key, `PermWrite`. Answers `{moment, way, text}`, or for a roll `{moment, way: "roll", total, tier, crit, line}`, which the module hands the player's scene unchanged (a roll already made is answered again, not replaced); 404 when `user` is not one of the showing's viewers, 409 once the moment is let go, the showing is stopped, or the Director already decided that answer, 400 for an empty or unoffered answer, each with a `message` a player may read. The module sends only the member the sending Foundry user is matched to. |

A scene (camelCase JSON): `{id, name, background:{kind, seconds, params}, overlays:[{kind, at, seconds, params}], text:[{say, at, seconds, style}], moments?:[{at, ask, ways:[{kind}], to?, roll?:{test, difficulty, picks}}], ending:{kind, after?}}`. A moment never carries the Director's note. A moment with a `roll` (`test` one of might, agility, reason, intuition, presence; `difficulty` easy, medium or hard) offers the one way `roll`; the scene never carries the tiers' lines, only the answer does. A tap scene ends by itself after a wait (the engine's `onClose('wait')`). The module passes it unchanged (keeping only these keys) to Chronicle's engine, vendored at `vendor/chronicle/cutscene_engine.js`, which draws nothing for a kind it does not know and sets `say` as text, never markup.

Re-verify by: 2027-01-28 (Chronicle `internal/plugins/cutscenes/`, the syncapi routes for showings and answers, `static/js/cutscene_engine.js`)

### Page trackers

The DM Screen's Trackers tab and the Satchel's Trackers tab. One read, for
the owner's or a co-DM's key: with no `user` it is the Director's full view; with
`user` it is exactly what that member may see. Players hold no key, so the
Satchel's tab asks the active GM's client (`trackers:list`), which reads the
board for the member the asking Foundry user is matched to (`userMappings`,
looked up from the socket's sender id), never one named in the request.

**Used by:** `scripts/dm-trackers.mjs` (GM client), `scripts/trackers-relay.mjs`
(the GM client's answer to players), `scripts/trackers-tab.mjs` (the player's
tab).

| Method | Path | Notes |
|---|---|---|
| GET | `/trackers/board[?user=<chronicleUserId>]` | `{"data":[{"page":{"id","name"},"trackers":[{id, kindId, name, shape, visibility, value, min, max, steps:[{name, text}], bands:[{at, text}], now, logCount, canChange, players?}]}],"total":N}` (a bare array is read too). `shape` is `count`, `steps` or `clock`; `visibility` is `directors`, `everyone` or `players`. `value` is the current number, for `steps` the index of the current step; `min` and `max` are null when unbounded, and a clock's `max` is its number of segments. `now` is what the value means, in words. `players` (the chosen players, Director's view only) is read for the "Shown to N players" line when present. An unknown shape reads as a count and an unknown visibility as `directors`. The module draws only name, shape, visibility, value, min, max, steps and `now`; the log, bands and change rights are never kept. |

What a player's client is given is rebuilt on the GM's client from those drawn
fields only and drops every `directors` tracker, whatever the answer holds;
the Satchel tab never offers a control.

Re-verify by: 2027-01-04 (Chronicle `internal/plugins/trackers/`, the syncapi board route; built alongside this module)

### Montage tests

Montages run in Foundry against a Tests block on a Chronicle page. Owner's or
co-DM's key only; a player's key is refused. Players hold no key, so their rolls
count through the active GM's client: the GM's client tallies each landed roll.

**Used by:** `scripts/montage.mjs` (GM client).

| Method | Path | Notes |
|---|---|---|
| GET | `/tests` | `{"data":[Test],"total":N,"truncated":bool}`; the module lists only `kind` `montage`. |
| GET | `/tests/:testID` | One `Test`: `{id, page:{id,name}, name, kind, shown, needed, limit, successes, failures, results:[{result,label}], recorded, rolls:[{hero,what,total,result,side,at}], offer, version, updatedAt}`. |
| POST | `/tests/:testID/tally` | Body `{"side":"success"\|"failure","step":1\|-1,"version":N,"roll":{hero,what,total,result}?}`. Answers the new `Test`. `version` is required (400 without it). A stale `version` is 409: the module re-reads and tries once more. A roll is logged only when the count moved (newest 60 kept). |
| POST | `/tests/:testID/record` | Body `{"result":"<result id>","reset":bool,"version":N}`. Records the ending; `reset` clears the count and the roll log. |

Re-verify by: 2027-01-10 (Chronicle `internal/plugins/pagetests/`, `internal/plugins/syncapi/tests_api_handler.go`, `internal/app/sync_tests.go`; keyxmakerx/Chronicle#3200)

### Rolling tables

The DM Screen's Tables tab. Every roll goes through Chronicle, so there is one
copy of each table; the GM client posts the result as a Foundry chat message
saying it was rolled in Chronicle, whispered to the GMs for a roll "for me
only" and for any `dm_only` table, public otherwise.

**Used by:** `scripts/dm-tables.mjs` (GM client only).

| Method | Path | Notes |
|---|---|---|
| GET | `/roll-tables` | `{"tables":[{id, name, visibility, lines, credit?}]}` (a bare array or `{data}` is read too). `visibility` is `everyone`, `dm_only` or empty (everyone); `lines` is how many lines the table has. A table with no id or no name is not listed. |
| POST | `/roll-tables/:tableID/roll` | Body `{}`. Answers `{"table":{id, name, visibility}, "entry":{name, brief}, "index", "of"}`. `index` is the rolled line's 0-based place among the table's stored lines and `of` counts them all (zero-weight lines included); the module shows it as "line index+1 of `of`", and a value outside `0..of-1` is not shown. Day conditions (`when`) are ignored on a hand roll. A table answered as `dm_only` here rolls for the GMs only even if the list said otherwise. |

All text is escaped before it is put in chat or the panel.

Re-verify by: 2027-01-04 (Chronicle `internal/plugins/rolltables/`, the syncapi roll-tables routes; built alongside this module)

### Card decks

The DM Screen's Cards tab and the Satchel's Cards tab. Owner or co-DM keys
only; `?user=<chronicleUserId>` runs a read or a move as that member, under the
decks plugin's own rules for them. Every route answers 404 while Card decks is
off for the campaign.

**Used by:** `scripts/dm-cards.mjs` and `scripts/card-hand.mjs` (GM, as the key's user),
`scripts/decks-relay.mjs` (GM client, for a player's ask, with `?user=` of the sender's own member).

| Method | Path | Notes |
|---|---|---|
| GET | `/decks/hand[?user=]` | `{"decks":{id:{name, kind?, kinds:[{key, name, colour}], look, discard}}, "mine":[{heroId, name, acts, hand:[{deckId, copy}], play:[…]}], "party":[{deckId, pile, hand, used}], "table":[{deckId, cards:[{copyId, face}]}], "others":[{heroId, heroName, deckId, count, faces}], "draws":[{deckId, pile, kinds, drawsLeft, canDraw, invited, heroes:[{id, name}]}], "asks":[{deckId, deckName, heroId, key}]}`. `asks` are the Director's asks to draw waiting for the member read as (always a list); `key` is new for each ask, and the asked deck is also in `draws` with `invited: true`. A `copy` is `{id, deckId, faceUp, waiting, open?, askFirst?, face?}`; a face-down copy has only the first four. `face` is `{cardId, name, kindKey, words, picture, corner, rare, when?}`; the module draws name, kind, words, corner, rare and when, and drops the picture. A deck's `look` is its card look as Chronicle's card markup reads it (`{shape, border, turn, window, name, lettering, corner, marker, finish, back:{pattern, colour, picture, words, sign}, kinds:[{key, name, colour, sign}]}`); `discard` is true when this player may put a card from it back. |
| GET | `/decks/screen` | The Director's decks: `{"decks":[{id, name, kind, kinds, look, pile, drawn:[{copyId, face}], picked, askable:[{heroId, userId, hero, player}], asked:[{userId, player}]}], "heroes":[{id, name}], "total"}`. `?user=` is refused (400). |
| POST | `/decks/:deckID/draw[?user=]` | Body `{count}` for the Director (1 to 5, to the shown spot), `{heroId}` for a player (one card into that hero's hand; count ignored). Answers `{"copyIds":[…]}`. 409 with Chronicle's sentence when nothing is left, no draws are left or five are already shown. |
| POST | `/decks/:deckID/ask` | Director only (the key's own user; `?user=` is 400, a player's key 403). Body `{heroId, cardId?}`: asks that hero's player to draw one card from this deck; it spends none of their draws. The module sends `heroId` alone. |
| DELETE | `/decks/:deckID/ask/:userID` | Director only, as above: takes the ask to that player back. |
| POST | `/decks/:deckID/copies/:copyID/:verb[?user=]` | As a player: `turn`, `show`, `play`, `discard` (the module offers a discard, as "Put back", only on a deck whose `discard` is true, and Chronicle checks it again); as a Director also `deal` (`{to: "hand"\|"table", heroId}`), `put-back`, `another`, `take-off`, `take-back`. Any other verb is 404. Answers `{"copyIds":[copyID]}`; 409 or 422 carries Chronicle's sentence, which the module shows under the card. An ask-first card played by a player waits for the Director and shows as an ask in the Waiting tab. |

A played card's effect on a hero is applied by Chronicle; the change reaches
the hero's actor through the normal actor sync, not through these routes.

Re-verify by: 2027-01-13 (Chronicle `internal/plugins/syncapi/decks_api_handler.go`, `internal/app/sync_decks.go`, `internal/plugins/decks/hand.go` `HandView`, `screen.go` `ScreenView`; `look` and `discard` need Chronicle PR #3195 deployed; `asks`, `askable`, `asked` and the ask routes need #3197; `userId` on `askable` needs #3204, and without it open asks are matched by name)

### Homebrew asks

A Homebrew rule can stop at an "Ask the Director" step. The Waiting tab and a
whispered GM chat card (one per ask, from the active GM's client) answer it.
Owner or co-DM key only; anything else answers 403.

**Used by:** `scripts/homebrew-asks.mjs` (every GM client keeps the list; the
active GM posts the card), `scripts/dm-waiting.mjs`,
`scripts/homebrew-asks-chat.mjs`.

| Method | Path | Notes |
|---|---|---|
| GET | `/homebrew/asks` | `{"data":[run view…],"total":N}`, oldest first. A run view is `{id, recipe, what, status:"held", lines, at, waits, kind, steps?, recipeId?, scope?, ask?, roll?}`. `kind` is `"ask"` (a Director's answer; `ask` is set) or `"roll"` (waiting on a player's roll; `roll` is set, no `ask`). The module keeps only runs with an `ask` and `kind` other than `roll`, and reads `id`, `recipe`, `ask.asker` (who asked), `ask.ask` (what they want to do, the recipe author's words), and `ask.later[].label` (the steps an answer may change). The card reads "<asker> wants to <ask>", "Homebrew rule “<recipe>” asks you first." and "After Yes: <later labels>". |
| POST | `/homebrew/asks/:runID/answer` | `{"answer":"yes"\|"no"\|"other", "reply"?}`; `reply` (at most 200 characters) is sent only with `other`. Answers the run as it now stands; **409** when it was already answered, 404 when the run is gone. The module sends no `steps` edits: a Yes runs the rule as written. |

The live messages `homebrew.ask` and `homebrew.answered` carry `{id, state}`
only (`state` is `waiting` or `roll` for `homebrew.ask`; `yes`, `no`, `other`,
`taken_back`, `rolled`, `missed` or `set_aside` for `homebrew.answered`), so
the module reads the list again on each, and on every connect catch-up. The
ask's words go to the GMs' cards and the DM Screen only, never to a player and
never into a document players can read.

Re-verify by: 2027-01-04 (Chronicle `internal/plugins/homebrew/ask.go`, `run.go` `RunView`, `internal/plugins/syncapi/homebrew_ask_api_handler.go`, `internal/app/homebrew_ask.go`)

### Player notebook pages

Not part of the REST API: the notebook (`scripts/player-notebook.mjs`,
checks in `scripts/_notes-grant.mjs`) frames Chronicle web pages and never
uses the GM's sync key. Everything crosses `postMessage`, and each side checks
the other's origin (Chronicle's, taken from `apiUrl`) before acting.

| Page | Address | Purpose |
|---|---|---|
| Allow window | `/campaigns/:id/notes/allow-app?origin=<Foundry origin>` | A pop-up where the player presses Allow. Replies `{type:"chronicle:notes-grant", token, userId, campaignId}` (token starts `cnt_`) or `{type:"chronicle:notes-grant-declined"}`. |
| Notebook frame | `/embed/campaigns/:id/notes/journal` | The player's Journal. |
| Jot frame | `/embed/campaigns/:id/notes/jots` | Jot notes for the page in view. |
| Calendar frame | `/embed/campaigns/:id/notes/calendar` | The campaign's default calendar, Chronicle's own page, as this player sees it (same grant; the frame reads `/api/notes-app/campaigns/:id/calendars/…`). An older Chronicle answers 404. |
| Screen frame | `/embed/campaigns/:id/screen` | Chronicle's own screen: the DM Screen for a Director, the players' screen for a player, chosen by Chronicle from the grant holder's live role (same grant; the frame reads `/api/notes-app/campaigns/:id/screen/embed`, `/dm-screen…`, `/player-screen…`, `/player-groups`). A Chronicle without it answers 404; the module then says Chronicle needs updating. Re-verify by: 2026-12-27 (Chronicle `internal/widgets/notes/routes.go`, `internal/plugins/dmscreen/app_routes.go`) |

The module keeps a grant only when `campaignId` matches and the GM has matched
the returned `userId` to this Foundry login (Chronicle Sync → Settings → Players); an unmatched or
mismatched account is refused. Frame to module: `chronicle:embed-ready` (the
module answers `chronicle:notes-token` with the token and current `entityId`),
`chronicle:grant-rejected` (the stored grant is dropped), `chronicle:open-note`
with `noteId`. Module to frame: `chronicle:notes-token`, `chronicle:jots-page`
with `entityId`, `chronicle:jot-target` with `entityId` and `source`
(`sheet`, `token`, `scene`, `hero`, or both empty: where the jot window's
writing line files a new jot; an older Chronicle ignores it), `chronicle:open-note`;
to the screen frame only, after the token: `chronicle:theme` with `dark` (a
boolean: the theme of the Foundry tab or window the frame sits in; sent again
when Foundry's theme changes) and `chronicle:screen-open` with `section` (a card
id such as `fight` or `rules`, `^[a-z-]{1,32}$`) and optional `focus: "search"`
(the cursor goes to that card's search). A Chronicle without them ignores them;
until `chronicle:theme` arrives the frame is dark.

Re-verify by: 2027-01-05 (Chronicle `internal/widgets/notes/app_grants_handler.go`, `static/js/notes_embed.js` for the screen messages, `allow_app.templ`, `static/js/notes_embed.js`, `static/js/widgets/jot_capture.js`, `internal/plugins/calendar/routes.go` `RegisterAppRoutes`)

---

## WebSocket Protocol

> **Every `calendar.*` message type below is dormant:** Chronicle's calendar
> event publisher is gone, so none reach the wire. A structure-mismatch pause
> cannot be cleared by its recovery path (`calendar.structure.updated`) until
> V5; reload the world. **Re-verify by: when calendar V5 ships.**

### Connection
```
GET /ws?token=<api-key>
Upgrade: websocket
```

Authentication happens at connection time via the `token` query parameter.
If the token is invalid, the server rejects the upgrade.

### Message Format (Server → Client)
```json
{ "type": "entity.updated", "campaignId": "uuid", "resourceId": "uuid", "senderId": "…", "payload": { }, "seq": 12 }
```
`resourceId`, `senderId`, `payload` and `seq` are optional. The "Data Payload"
column below describes `payload`. A type whose prefix is not in the client's
allowlist (`api-client.mjs`) is ignored. `page.changed` (no content, for
Chronicle's own open pages) is known and ignored without a console warning.

### Message Types

| Type | Data Payload | Description |
|---|---|---|
| `entity.created` | Full entity object | New entity created |
| `entity.updated` | Full entity object | Entity modified |
| `entity.deleted` | `{ id: "uuid" }` | Entity deleted |
| `entity_type.created` | Full entity type object | Entity type created |
| `entity_type.updated` | Full entity type object | Entity type modified |
| `entity_type.deleted` | `{ id: "uuid" }` | Entity type deleted |
| `marker.created` | Full marker object | Map marker created |
| `marker.updated` | Full marker object | Map marker modified |
| `marker.deleted` | The deleted marker (with `map_id`) | Map marker deleted |
| `drawing.created` / `.updated` / `.deleted` | Full drawing (`map_id`, `visibility`, …) | Map drawing changed |
| `token.created` / `.updated` / `.deleted` | Full token (`map_id`, `x`, `y`, `is_hidden`, …) | Map token changed |
| `token.moved` | `{ x, y }`; `resourceId` is the token id (no `map_id`); GM-only for a hidden token | Token dragged |
| `layer.created` / `.updated` / `.deleted` | Full layer (`map_id`, …) | Map layer changed |
| `fog.created` / `.updated` / `.deleted` | `{ event, map_id, region? }`; `resourceId` is the map; GM-only. A fog reset arrives as `fog.updated` | Fog changed |
| `note.created` | `{ noteId, entityId }` — ids only; the module fetches the note. An older Chronicle sends the full note object instead | Note created |
| `note.updated` | `{ noteId, entityId }` — ids only; the module fetches the note. An older Chronicle sends the full note object instead | Note modified |
| `note.deleted` | `{ noteId, entityId }` (an older Chronicle sends the full note object; only the id is read) | Note deleted |
| `relation.created` | Full relation row (`id`, `sourceEntityId`, `targetEntityId`, `relationType`, `metadata`, …); `resourceId` is the source entity | Relation row created (one message per direction) |
| `relation.deleted` | Same | Relation row deleted |
| `relation.metadata_updated` | Same | Relation metadata changed (quantity, equipped, stash moves) |
| `shop.changed` | none; `resourceId` is the shop page. Players' sockets get it only for a shop page everyone may read and a listing that is not GM-only | A shop's wares changed (a listing added, removed, bought or repriced); the module refreshes that shop's open window |
| `calendar.event.created` | Full event object | Calendar event created |
| `calendar.event.updated` | Full event object | Calendar event modified |
| `calendar.event.deleted` | `{ id }` | Calendar event deleted |
| `calendar.date.advanced` | `{ year, month, day, hour, minute }` | Date/time changed |
| `calendar.season.changed` | `{ id, name, color }` — **or `null`** when the date left a season without entering another | Season boundary crossed |
| `calendar.moon.phase_changed` | `{ moon_id, moon_name, phase_name, phase_position }` | Moon phase changed |
| `calendar.weather.changed` | merged `WeatherInput` (FLAT snake_case) — **or `null`** from the weather-zone paths, where it is a "refetch me" ping | Weather set or generated |
| `calendar.structure.updated` | `null` | Calendar structure modified |
| `calendar.cycle.changed` | `null` | Cycle edited (always fires alongside `structure.updated`) |
| `calendar.festival.changed` | `null` | Festival edited (always fires alongside `structure.updated`) |
| `calendar.era.changed` | `{ id, name, color }` | Era boundary crossed |
| `calendar.worldstate.changed` | `{ date: {year, month, day}, moodTint: {color, intensity} }` | World state changed — dormant along with every other `calendar.*` type during the blackout |
| `stash.requested` | `{ moveId, requestedBy, summary }` — ids and a size summary only | A player asked to move something; the GM client fetches `GET /stashes/requests` and posts a card |
| `stash.settled` | `{ moveId, status, decidedBy }` | A request was answered (here or on the website); the card is rewritten |
| `stash.moved` | `{ moveId, status, characterIds, stashIds }` | A move ran; the touched linked actors are re-pulled |
| `stash.money_changed` | `{ characterId, moveId }` | A character's money changed (including a sheet edit); the actor is re-pulled |
| `downtime.changed` | `{ open }` | Downtime was opened or closed; relayed to players' open windows |
| `npc.spotlight` | none; `resourceId` is the NPC's entity id | "Show in Foundry" pressed on a Chronicle NPC page |
| `system_state.updated` | `{ systemId, key }`; `resourceId` is the page's entity id; DM-equivalent sockets only | A system widget saved a page's per-system state (Draw Steel negotiation tracker: `systemId` `drawsteel`, `key` `negotiation`) |
| `hero_layers.changed` | no payload; `resourceId` is the page's entity id; DM-equivalent sockets only; recorded in the change feed as `hero_layers` | The Director put a transformation layer on that page or took one off |
| `creature_add.requested` | no payload; `resourceId` is the creature page's entity id; DM-equivalent sockets only; recorded in the change feed as `creature_add` (op `created`) | "Add to Foundry" pressed on a creature page |
| `quest.updated` | `{ version }`; `resourceId` is the quest page's id. Sent only to DM sockets when the change is DM-only | A quest sheet was saved; open quest windows refetch |
| `notice_boards.updated` | `{ home }` (`page` or `category`); `resourceId` is the page id or the type id | A home's boards changed; open board windows refetch |
| `cutscene.foundry` | `{ showingId, viewers:[chronicleUserId…], scene, rewatchUntil }`; sent only to the campaign's Foundry-module socket; not in the change feed | The Director showed a cut scene to those members |
| `cutscene.foundry_stop` | `{ showingId }`; the same audience | The Director stopped a showing; watching it again still works |
| `cutscene.foundry_preview` | `{ previewId, director: chronicleUserId, scene }`; the same audience; nothing is stored on either side | The Director pressed Preview in Foundry on an unsaved or saved scene. One GM client plays it on its own screen (the GM `director` is matched to when that GM is playing, else the active GM) and never relays it to other clients |
| `cutscene.foundry_answering` | `{ showingId, moment, userId, name, viewers:[chronicleUserId…] }`; the same audience; never the answer's words | A viewer answered at a moment; the module tells the showing's other viewers in Foundry who is adding to the story |
| `cutscene.foundry_go` | `{ showingId, moment, lines:[{line, from}], viewers:[chronicleUserId…] }`; the same audience | The Director let a moment go; `lines` are what joined the story there |
| `trackers.changed` | `{ campaignId }`; the Foundry-module socket | A page tracker changed; open tabs read the board again |
| `effect_looks.changed` | `{ campaignId }`; Directors only; not in the change feed | The owner saved Customize's Tokens and effects; the GM's client reads `GET /` again for `effect_looks` |
| `homebrew.ask` | `{ id, state }` (the run id; `waiting` or `roll`); Directors and the asker | A Homebrew rule stopped at "Ask the Director" or at a player's roll; the list is read again and a card posted |
| `homebrew.answered` | `{ id, state }` (`yes`, `no`, `other`, `taken_back`, `rolled`, `missed`, `set_aside`) | An ask was answered, taken back, or its roll made or set aside; the card is settled and the list read again |
| `roll.made` | A roll (see "Shared rolls" below); `resourceId` is the roll id. Public, gm and blind rolls in full; a self roll only to its owner's key | A roll was made at Chronicle's table or crafting, or recorded from Foundry |
| `sync.status` | `{ connected: bool }` | Connection state change |
| `sync.error` | `{ message }` | Synchronization error |
| `sync.conflict` | Conflict details | Data conflict detected |

Every `calendar.*` message goes to DM-equivalent sockets only. An event Chronicle stores as `dm_only` goes out with `visibility: "gm-only"`; the module treats anything but `"gm-only"` as public. Players get the calendar from the GM client's republished snapshot.

`relation.*` messages go to the owner's socket and sockets of members the owner has
given DM access only (a relation can
name a private entity). Item sync treats any of them for a linked character
as "reconcile this character's inventory" (`scripts/_inventory-plan.mjs`),
so a missed or repeated message cannot leave it wrong. A removed relation
only unlinks its Foundry item; the module deletes it only when a stash
move the GM just applied took it off that character. Re-verify by:
2026-12-01 (Chronicle `internal/widgets/relations/service.go`,
`internal/app/routes.go` `relationEventPublisherAdapter`; sent since
keyxmakerx/Chronicle#1025).

### What the module does with `stash.*` and `downtime.changed`

These reach DM-equivalent sockets only, with ids and statuses, never names.
Handled in `scripts/stash-sync.mjs` `onMessage`, by the **active GM client
only** (`game.users.activeGM`), and only once the Stashes probe said yes. The
module's WebSocket allowlist includes the `stash.` and `downtime.` prefixes.

Re-verify by: 2026-12-01 (Chronicle `internal/websocket/.ai.md`, `internal/plugins/armory/stash_events.go`)

### What the module does with map items

Every map item change arrives as one of the messages above, so the module
never polls. `marker.*`, `drawing.*`, `token.*`, `layer.*` and `fog.*`
refetch that map's items (`GET /maps/:id/{markers,drawings,tokens,layers,fog}`)
and rewrite the player-safe copy on the map page. `token.moved` is
patched into the GM's cached token instead, many per drag, and the stored
token positions are rewritten once the drag settles. Chronicle answers an
empty item list as `null`, which the module reads as an empty list; only a
failed fetch leaves the drawings, and so the shadows, unknown.

Chronicle also sends `map.items.changed` `{map_id, kind}` (`kind` is
`markers`, `drawings` or `shadows`) just before each marker or drawing event,
and `hex.changed` `{map_id, version, party_path?}` for hex-layer writes; the
module does not handle either yet, since the per-item events above already
refetch. Chronicle sends no message for a map row itself (`map.updated` is
defined but never published), so every connect still reads `GET /maps`. On connect the change feed also
names map items changed while Foundry was closed: fog entries name their
map, other entries name the item, which the module places from what it has
stored, refreshing every map once when it cannot. Re-verify by: 2026-12-01
(Chronicle `internal/app/routes.go` `mapEventPublisherAdapter`,
`internal/plugins/syncapi/map_api_handler.go`).

### What the module does with `npc.spotlight`

Sent to DM-equivalent sockets only, with the page id and nothing else, when
the owner or a member given DM access presses "Show in Foundry" on an NPC
page. It is not in the change feed, so a missed one is simply gone. The
module's allowlist includes the `npc.` prefix; `scripts/npc-presence.mjs`
`npcSpotlightRelay` acts on the **active GM client only**: it finds a token
on the GM's current scene linked to that page (shown before hidden) and runs
the same spotlight as the token HUD star. No such token, or a hidden one,
only tells the GM. `tools/test-npc-presence.mjs`.

Re-verify by: 2026-12-01 (Chronicle `internal/plugins/foundry_vtt/npc_spotlight.go`, `internal/app/npc_spotlight_adapters.go`; keyxmakerx/Chronicle#1039)

### What the module does with `cutscene.foundry` and `cutscene.foundry_stop`

Sent only to the Foundry module's socket, and not recorded in the change feed:
a showing missed while the GM's Foundry was closed is not replayed, and
players find it in the Satchel's watch-again list instead. The module's
allowlist includes the `cutscene.` prefix; `scripts/cutscenes.mjs`
`CutsceneRelay` acts on the **active GM client only**. For `cutscene.foundry`
it matches each viewer to a Foundry user (`userMappings`) and, for each one
logged in now, sends that client a knock carrying the showing id alone. The
client answers with a one-off public key and gets the scene encrypted to it
(`_stash-crypto.mjs`), so no other client can read it even if Foundry sends
the socket message everywhere; the GM's client hands a scene only to a user
matched to one of the showing's viewers, while the showing is live and inside
its window. A viewer matched to the GM's own Foundry user plays it on the GM's
screen. A viewer who logs in to Foundry within two minutes of the showing still
gets it live. `cutscene.foundry_stop` sends the clients it reached a bare stop
with the showing id. Nothing of a scene is written to a Foundry document; each
client keeps what it received in memory for the session. The module does not
mark a showing watched in Chronicle (the sync API has no route for it).

At a moment the player answers in the scene. The answer goes on the module
socket sealed to the active GM client's answer key (a session key pair whose
public half comes with the scene and the watch-again list), and the GM's
client posts it to `POST /cutscenes/showings/:shid/moments/:m/answer` for the
member the sender is matched to; a stale key is answered with the new one.
`cutscene.foundry_answering` goes on to the showing's other viewers logged in
now (`cutscene:status`: id, moment, member id and name). For
`cutscene.foundry_go` each viewer logged in now gets a knock with the id and
moment, and fetches the lines sealed to a one-off key, only if matched to a
viewer. A viewer who logs in while a showing holds on a moment is knocked again
however long ago it began, and their client gets the moments let go and their
own answers with the scene; a GM client that never heard of the showing reads
them from `GET /cutscenes/showings?user=`.
`tools/test-cutscene-relay.mjs`, bench `fvtt-cutscene-moment`.

Re-verify by: 2027-01-28 (Chronicle `internal/websocket/message.go` `cutscene.foundry*`, `Sources`; `internal/plugins/cutscenes/`)

### What the module does with `trackers.changed`, `homebrew.ask` and `homebrew.answered`

The GM's client reads the list again on each (the board for the open DM
Screen, `GET /homebrew/asks` for the Waiting tab and the cards). On
`trackers.changed` the active GM's client also sends players' clients a notice
on the module socket (`trackers:changed`, no data) so an open Satchel tab asks
again; the notice is trusted only from a GM. On `homebrew.ask` and on connect
the active GM's client posts one whispered card per ask that has none (found
again from the chat log after a reload, so a replay never posts twice);
`homebrew.answered` settles that run's card. Nothing here is sent to players.
`tools/test-homebrew-asks-card.mjs`, `tools/test-trackers-relay.mjs`.

Re-verify by: 2027-01-04 (Chronicle `internal/websocket/message.go`, `internal/app/homebrew_ask.go`)

### What the module does with `decks.changed`

`decks.changed` carries no payload. The GM's client reads the open Cards tab
again, and the active GM's client sends players' clients `decks:changed` on the
module socket (no data, trusted only from a GM) so an open Satchel Cards tab
asks again. A Director's socket gets every `decks.changed`, including ones
Chronicle addresses to named players, because Directors bypass a message's user
list. `tools/test-decks-relay.mjs`.

Re-verify by: 2027-01-04 (Chronicle `internal/app/decks_adapters.go` `decksLivePublisher`, `internal/websocket/hub.go` `DeliversTo`)

### What the module does with `system_state.updated`

Sent to DM-equivalent sockets only, with ids and nothing of the state
itself. The module's allowlist includes the `system_state.` prefix;
`scripts/negotiation-mirror.mjs` acts on the **active GM client only**, on
worlds where `game.system.id` is `draw-steel`, and only for `systemId`
`drawsteel` with `key` `negotiation`. It reads

`GET /entities/:entityId/system-state/:system/:key` →
`{ "systemId", "key", "public": {...}, "gm": {...}, "isGm": true, "updatedAt" }`

(the `gm` half is present only for an owner-level key; a 404 means an older
Chronicle or no such page and is ignored quietly) and copies only what
players may know onto `system.negotiation`, because an actor document
reaches players' browsers: the motivations and pitfalls in `gm.found` that
are still on the NPC's lists (`higher-authority` becomes the system's
`authority`; unknown slugs are dropped), and interest and patience (clamped
0 to 5) only when `gm.shown` is true. Impression and unfound entries stay in
Chronicle. It also sets the actor flag `negotiationShown` to `gm.shown`,
which is not a secret: it tells a player's sheet whether the meters are real
or Draw Steel's starting values. The update goes to the NPC actors made from
or linked to that page (actor flag `entityId` on an NPC actor character sync
made from the page, or `npcEntityId`, else a unique NPC name match; heroes
never), and carries `syncOptions()`, so character sync doesn't send it back.
It runs once more when a GM links a page by dropping its journal on a token.
Every GM client then fires the Foundry hook `chronicleSyncNegotiation` with
the page id, so an open Chronicle NPC sheet reads the page again. It also writes
the Draw Steel `npc` actor's starting 5 and 5 back while the meters are hidden,
so numbers shown earlier don't stay on the actor.

`scripts/negotiation-argument.mjs` writes the tracker when the Director records
an argument in Foundry (the Talk tab, or a word under a test in chat): it reads
`GET /entities/:entityId/system-state/drawsteel/negotiation` fresh, applies the
argument by the Draw Steel package's rules (`widgets/negotiation-tracker.js`,
the parity test runs both), and sends
`PUT /entities/:entityId/system-state/drawsteel/negotiation` with
`{ "gm": <whole GM half, only the argument's fields changed>, "public": <derived as the package derives it> }`.
It needs an owner-level key (403 otherwise, shown as a notice); 404 is "no
negotiation on this page". Chronicle's `system_state.updated` then drives the
mirror above. Two writers (Foundry and an open Chronicle page) are not merged:
the last save wins, as between two Chronicle tabs.

Re-verify by: 2027-01-05 (Chronicle `internal/plugins/syncapi/system_state_api.go` `PutSystemState`, `bindSystemStateBody`; Chronicle-Draw-Steel `widgets/negotiation-tracker.js` `derivePublic`)
`tools/test-negotiation-mirror.mjs`.

`scripts/npc-looks.mjs` (the Chronicle NPC sheet, Director's screen only)
reads the same `negotiation` state, `GET /entities/:entityId` (its
`entry_html`, `fields_data.faction` and `tags`) and
`GET /entities/:entityId/relations` for an NPC actor's page, all three at
once, waiting at most 4 seconds and reusing the answer for 30 seconds; a 404
on any of them is "nothing there", anything else shows what the actor holds
with an "offline" note. It keeps what it read in memory only: nothing it
reads is saved on a Foundry document. It shows the page's open text (secret
spans, `section.secret` blocks and GM-only pictures left out), the faction
and tags without `dmOnly` ones, and the relations, `dmOnly` ones marked.
Players' screens never call these. `tools/test-npc-looks-contract.mjs`.

`scripts/creature-sync.mjs` acts on `key` `foundry` for any system: it
forgets its cached answer for that page, and reads
`GET /entities/:entityId/system-state/<detectedSystem>/foundry` again before
the next send-back. Only `gm.sendBack === true` lets a creature's
`foundry_pull_fields` go back to Chronicle; no state (404) means off.

For `key` `forms` or `form-<id>` it forgets that page's cached forms and, when
the page's actor is in that form (actor flag `creatureForm`), applies the page
again. A creature's forms are read from
`GET /entities/:entityId/system-state/<detectedSystem>/forms`
(`gm.order`, `public.shown`, `public.current`) and `…/form-<id>` (`gm` is the
form; the shape is the Draw Steel package's, see its `docs/monster-builder.md`).
Changing form at the table writes only public halves:
`PUT /entities/:entityId/system-state/<detectedSystem>/form-<id>` with
`{ "public": <form> }` when players first see it, then
`PUT …/forms` with `{ "public": { …, "shown": [ids], "current": id } }`.
The PUT needs an owner-level key; an older Chronicle without it answers 404 or
405 and the module only logs (`tools/test-creature-forms.mjs`).

Re-verify by: 2026-12-01 (Chronicle `internal/plugins/systemstate`, `internal/plugins/syncapi/system_state_api.go`; keyxmakerx/Chronicle#1051)

### What the module does with `hero_layers.changed`

A transformation layer (a vampire's bite, rising as a revenant) changes a
hero's sheet fields in Chronicle without writing them. The module's
allowlist includes the `hero_layers.` prefix; `scripts/actor-sync.mjs`
reads, for the hero actor linked to that page,

`GET /entities/:entityId/layers` →
`{ "layers": [ { "id", "entityId", "name", "source", "note", "changes": [ { "field", "op", "value", "label"? } ], "createdAt" } ], "canEdit", "tokenLook": { "state", "name", "tokenImage" } | null }`

(oldest first; `op` is `set`, `add`, `append` or `remove`; `"@level"` in a
value is the hero's level) and keeps exactly one Active Effect per layer on
the actor (`scripts/_layer-effects.mjs`). A `set` or `add` on a field with a
`foundry_path` under `system.` becomes an override or an add on that path; a
`set` of an object becomes one override per member; anything else is listed
in the effect's description. Effects carry the flag `layer`; only those are
ever changed or deleted. Fields an effect changes are left out of pushes
while it is on. At connect the module reads the layers of the heroes the
change feed lists under `hero_layers`, or every linked hero without the
feed. A 403 `addon_disabled` (the campaign's Transformations add-on is off)
or a 404 (an older Chronicle) stops the reads until the next message.
`tools/test-layer-effects.mjs`, bench `chr-layer-effect`, `chr-layer-offline`.

`tokenLook` names the player's look for a state that is on now: the media id
of a still token the hero wears while it lasts. Chronicle works it out only
from the layers the page's owner is shown as a player, so a hidden state is
never named; `null` (or absent, on an older Chronicle) means the everyday
token. The module keeps it on the actor (flag `tokenLook`) and redraws the
token from the page's pictures when it changes; the look is sync's own write
and is never sent back as `token_image`. `tools/test-hero-pictures.mjs`,
bench `chr-token-state-look`.

Re-verify by: 2026-12-15 (Chronicle `internal/plugins/transformations`, `internal/plugins/syncapi/layers_api.go`, `internal/app/transformations_adapters.go`; keyxmakerx/Chronicle#2025, #3126)

### What the module does with `creature_add.requested`

Every creature page comes into Foundry on its own unless the GM chose
"only when used" or stopped the page by deleting its actor; then it comes in
when used: a fight places one, or the DM presses "Add to Foundry" on the
page (Chronicle's
`POST /campaigns/:id/foundry-vtt/creature-add/:eid`, a web route; the button
shows only on a creature page of a campaign Foundry has connected to).
`scripts/creature-sync.mjs` makes that page's actor when it has none (a page
playing Foundry's own monster makes none). The same request is a change-feed
row of type `creature_add`, so a world that was closed makes the actor from
the delta on connect; a full rescan cannot see them. The highest `seq` acted
on per page is kept in the world setting `creatureAddsHandled`, so a replay
or the live copy of a handled request never brings back an actor the GM
deleted. Using a stopped page takes it off the stop list.
`tools/test-creature-add.mjs`, bench `chr-creature-add-offline`.

Re-verify by: 2026-12-19 (Chronicle `internal/plugins/foundry_vtt/creature_add.go`, `internal/app/creature_add_adapters.go`, `internal/plugins/syncapi/sync_change_bus.go`)

### What the module does with `note.*`

Nothing reads them. The player notebook frames Chronicle's own Journal and Jot
pages, so notes never become Foundry journals. A leftover "Chronicle Notes"
folder is set aside on the GM's world load (`_notes-folder.mjs`).

### What the module does with each `calendar.*` type

Handled in `calendar-sync.mjs` `onMessage` and `_calendar-subresources.mjs`.
Display-only: no branch writes into Foundry. Chat announcements are GM
whispers only, so a DM-gated payload never becomes player-visible.

| Type | Module behavior |
|---|---|
| `calendar.date.advanced` | Updates the cached date the dashboard shows and re-reads the month window. TODO(#95): apply it to the built-in calendar and confirm it back |
| `calendar.event.created/updated/deleted` | Re-reads the month window (`scheduleRefresh`); nothing is written into Foundry documents |
| `calendar.weather.changed` | Updates the dashboard world-state panel and whispers a GM chat line (`calendarAnnounceWeather`). `null` payload → one `GET /calendar/weather` refetch |
| `calendar.season.changed` | Panel + GM chat line (`calendarAnnounceSeasonEra`, default **on**) |
| `calendar.era.changed` | Panel + GM chat line (`calendarAnnounceSeasonEra`, default **on**) |
| `calendar.moon.phase_changed` | Panel + GM chat line (`calendarAnnounceMoon`, default **off** — moons change phase every few in-world days) |
| `calendar.worldstate.changed` | Panel + GM chat line (`calendarAnnounceWorldstate`, default **on**). Wired and tested, unreachable during blackout |
| `calendar.structure.updated`, `calendar.cycle.changed`, `calendar.festival.changed` | Refetches `GET /calendar` into the cache |
| any other `calendar.*` | `default:` logs one `console.debug` line **per type per session** — no silent drops |

### Reconnection

The client reconnects forever with exponential backoff (1 s start, 30 s cap)
and replays queued messages.

---

## CORS Requirements

Chronicle must whitelist the Foundry VTT server's origin in its CORS configuration.
The module makes cross-origin requests from the Foundry server (typically
`http://localhost:30000` or a custom domain) to the Chronicle server.

CORS origins are managed in Chronicle's admin panel:
**Admin > API Settings > CORS Origin Whitelist**

Required CORS headers from Chronicle:
```
Access-Control-Allow-Origin: <foundry-origin>
Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS
Access-Control-Allow-Headers: Authorization, Content-Type
Access-Control-Allow-Credentials: true
```
