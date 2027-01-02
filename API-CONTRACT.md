# Chronicle API Contract

Every Chronicle REST endpoint and WebSocket message the Foundry module depends on.
A `Re-verify by` line names the Chronicle code a claim was checked against; past
its date, treat the claim as unknown.

## Authentication

Every REST request carries the campaign's API key:
```
Authorization: Bearer <api-key>
```

**What a key may do**

- A key belongs to one campaign; another campaign's path is refused.
- It works only while the member who made it is a campaign Owner. After that
  every request and the socket answer 403 `key_owner_lost_access`. So a working
  key always reads and writes as an Owner. The role rules in this file matter
  for a signed-in browser on the same routes and for `actingUserId`.
- Permissions are separate and none implies another: `read` (GET), `write`
  (POST, PUT, PATCH, DELETE) and `sync` (everything under `/sync`). The connect
  line's key has all three.
- Rate limit: 300 requests a minute by default, set per key, at most 1000.
  Answers carry `X-RateLimit-Limit` and `X-RateLimit-Remaining`; over the limit
  is a 429 with `Retry-After` in seconds. The module pauses every REST call until
  then and resends the refused one at most twice (`scripts/_rate-limit-gate.mjs`).
- Wrong keys are limited too: 20 failures for one key and address, or 200 from
  one address, in 10 minutes answer 429 with `Retry-After`.
- A key may carry an IP allowlist, and Chronicle has an IP blocklist; both answer 403.

**Module version.** REST requests carry
`X-Chronicle-Module-Version: <module.json version>`, so Chronicle can tell an
owner when the module is out of date. Chronicle keeps a value of 1 to 32 letters,
digits, `.`, `+` and `-`. The module omits it when it can't read its version. An
older Chronicle's CORS refuses the header; the module retries that request once
without it and drops it for the session (`scripts/_module-version.mjs`). Only a
read is retried: a write that got no answer may have gone through, and its error
carries `unanswered`. The socket does not send it.

**One Foundry world per key.** The module makes a random identity for the world
once (hidden world setting `worldIdentity`) and sends it on every request:
```
X-Device-Fingerprint: <32 hex characters>
```
The socket carries the same value as `?device=<identity>`. More than 128
characters is a 400.

- Chronicle locks a key to the first identity it sees, and drops the key's open
  sockets when it does. A key not locked yet accepts requests with no identity.
- Afterwards a request with a different identity, or none, answers 403
  `key_locked_to_other_world`. The module shows one notification a session.
- The refused identity is kept on the key; the campaign owner moves the lock with
  **Allow** on Chronicle's Foundry page (Campaign settings, Connections, Open Foundry).

`GET /api/version` is public and outside the campaign path:
`{"version": "<release tag, commit or unknown>"}`. The module reads it on connect,
without the key (`scripts/_chronicle-version.mjs`).

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/middleware.go`, `service.go` `CheckDeviceLock`, `internal/websocket/auth.go`)

## Connect Line

Chronicle shows campaign owners one line to paste that carries everything the
module needs:
```
chronicle://chronicle.example.net/c/<campaignId>?key=<apiKey>
chronicle+http://192.168.1.5:8080/sub/c/<campaignId>?key=<apiKey>
```
- `chronicle:` means `https://<host[:port]><path>`; `chronicle+http:` means `http://`.
- `<path>` is everything before the final `/c/<campaignId>`; it is empty unless
  Chronicle is served under a sub-path. The result is the `apiUrl` setting.
- `key` is the URL-encoded API key.
- Any other scheme, a missing key or campaign id, or a user name or password in
  the line is invalid and changes nothing.

`scripts/_connect-line.mjs` (`parseConnectLine`) reads it; Chronicle builds it in
`internal/plugins/campaigns/foundry_connect.go` (`BuildFoundryConnectLine`). The
GM pastes it into the Connect line field of the module's Settings; it fills the
URL, the campaign id and the client-scoped API key, then clears itself.

## Base URL Pattern

Every REST path below is under:
```
{apiUrl}/api/v1/campaigns/{campaignId}
```
A request with a body is JSON and needs `Content-Type: application/json`; anything
else is a 415. `POST /media` takes a form instead. The module gives up on a
request after 30 seconds, and on an upload or download after 120.

## Error Response Format

Every error is:
```json
{ "error": "not_found", "message": "entity not found" }
```
`error` is a machine code and `message` a sentence for people. Key on the code
and the status, never on the sentence.

| Status | `error` | Meaning |
|---|---|---|
| 400 | `bad_request` | Invalid input |
| 401 | `unauthorized` | No key, or a wrong one |
| 403 | `forbidden` | Not allowed; also every write to an archived campaign |
| 403 | `sync_api_disabled` | The campaign's Sync API extension is off (REST and socket) |
| 403 | `addon_disabled` | The feature's extension is off for the campaign |
| 403 | `key_owner_lost_access`, `key_locked_to_other_world` | See Authentication |
| 404 | `not_found` | No such thing, or not one this caller may see; also a campaign in the trash |
| 409 | `conflict` | Stale `expected_updated_at` or version, or a duplicate |
| 410 | `calendar_route_retired` | A calendar route that is gone for good |
| 415 | `unsupported_media_type` | A body that is not JSON |
| 422 | `validation_error` | Read, but a value breaks a rule |
| 429 | `rate_limit_exceeded`, `too_many_requests` | Wait for `Retry-After` |
| 500 | `internal_error` | Fault |
| 503 | `service_unavailable` | A subsystem or a check is unavailable; never read it as an empty resource |

- A path Chronicle has no route for answers 404 with the HTTP status text as `error`.
- These need their extension on, else 403 `addon_disabled`: calendar, maps, shops,
  stashes, crafting, cut scenes, transformations, and quest pay and give.
- `scripts/api-client.mjs` puts `err.status`, `err.code` (from `error`) and
  `err.serverMessage` (from `message`) on the thrown error. Its text is
  `Chronicle API error <status>: <body>`.
- **Older Chronicles.** A Chronicle without a route answers 404. Unless a section
  says otherwise, the module then leaves that feature off and drops the entry
  from its error log.

Re-verify by: 2027-03-22 (Chronicle `internal/app/app.go`, `internal/apperror`)

## REST Endpoints

### Systems

#### GET /systems
The game systems this campaign can use. Reading it also turns on the add-on of
the campaign's chosen system when that is off.

**Used by:** `sync-manager.mjs` `_detectSystem()`

```json
{ "data": [ { "id": "dnd5e", "name": "D&D 5th Edition", "status": "available",
    "enabled": true, "has_character_fields": true, "has_item_fields": true,
    "foundry_system_id": "dnd5e" } ], "total": 1 }
```

#### GET /systems/:systemId/character-fields
The character preset's fields and where each one lives in Foundry. 404 for an
unknown system or one with no character preset.

**Used by:** `adapters/generic-adapter.mjs` `createGenericAdapter()`

```json
{ "system_id": "drawsteel", "preset_slug": "drawsteel-character",
  "preset_name": "Draw Steel Hero", "foundry_system_id": "draw-steel",
  "foundry_actor_type": "hero",
  "fields": [
    { "key": "might", "label": "Might", "type": "number",
      "foundry_path": "system.characteristics.might.value", "foundry_writable": true },
    { "key": "stamina_max", "label": "Stamina (Max)", "type": "number",
      "foundry_path": "system.stamina.max", "foundry_writable": false } ] }
```

| Key | Meaning |
|---|---|
| `foundry_actor_type` | Actor type to make and filter by |
| `foundry_path` | Dotted path on the actor (`system.abilities.str.value`) |
| `foundry_writable` | May sync write this field to Foundry. A collection field is `false` unless the system asks for writes |
| `foundry_collection` | The actor collection to read instead of a path (`items`, `effects`) |
| `foundry_item_type` | List of item types that collection is filtered to |
| `foundry_item_fields` | What to read off each item: output key to path. Absent: id, name and type |
| `foundry_item_single` | Read the first matching item's name as plain text (a class, a kit) |
| `foundry_item_join` | With `foundry_item_single`: every matching name, joined |
| `foundry_item_added` | On a written list: values an item sync adds starts with, by item path: `{"system.prepared": {"value": 1, "when": "system.level"}}`. `when` names a path that must hold something other than 0, `""` or false. What the list itself says of the item comes first; an item already on the hero is never touched |
| `foundry_choices`, `foundry_format` | See creature-fields |
| `gm_only` | The value is the GM's alone. See below |
| `owner_only` | Only the GM and the page's own player see it; the mapping is kept |

Beside `fields`, `foundry_item_prefer` (`{"system.source.rules": "2024"}`) says which of
several same-named items to take when a system ships two editions side by side: the first
compendium item holding those values, else the first of that name. A world's own item of the
name comes before any compendium.

**GM-only fields.**

- They come with no `foundry_path` and no `foundry_collection`, so sync never
  writes them to Foundry or reads them from it. The adapter also skips a
  `gm_only` field that does carry a path.
- `foundry_clear_path` is where the manifest put the field. On connect and on each
  hero apply the module empties that path while it still holds Chronicle's text,
  and tells the GM once about other text left there (`_gm-field-clear.mjs`).
- The same holds for creature and item fields, and for a field the campaign's own
  category marks GM-only or owner-only. A campaign can add a restriction, never
  lift the manifest's.
- A field one page marks GM-only (`field_overrides.added`) is skipped for that
  page's actor (`pageGmOnlyKeys`).

**Entry mappings.** On a single-item field (an ancestry, a kit) these say what a
campaign's own entry (`GET /system-entries`) puts on the item sync makes for it.
Each holds at most 32 properties.

| Key | Example | Rule |
|---|---|---|
| `foundry_entry_fields` | `{"stamina_bonus": {"path": "system.bonuses.stamina", "format": "number"}}` | Written on the item. Formats: `number`, `text`, `tiers` (`"+0/+2/+4"` to `path.tier1` to `tier3`). A value that doesn't read is left out |
| `foundry_entry_effects` | `{"speed": {"path": "system.movement.value", "type": "upgrade", "format": "number"}}` | Changes the hero who has the item, as an Active Effect. Types: `override`, `add`, `upgrade`. Formats: `number`, and `size` (`"1S"` to `path.value` 1 and `path.letter` "S", only as `override`) |
| `foundry_entry_items` | `{"signature_traits": {"type": "ancestryTrait"}}` | Each named object (`{name, description}`) in the list becomes its own item of that type |

- `"once": true` on an entry field writes it when the item is made and never on a
  refresh. Draw Steel counts a career's renown and wealth into the hero on create
  and takes them back on delete, so a later rewrite would take back a different amount.
- A path must be under `system`, with at most eight parts after it, each starting
  with a letter, and never `constructor` or `prototype`. Chronicle drops a bad
  mapping and the module checks again (`_campaign-entry-item.mjs` `usableEntryPath`).
- `foundry_entry_items` never names a type that a single-item field syncs: a
  second ancestry or kit would be read as the hero's. The module also requires a
  type the game system defines (`game.documentTypes.Item`).

Re-verify by: 2027-03-22 (Chronicle `internal/systems/manifest.go` `presetFieldsForAPI`, `entry_fields.go`, `entry_effects.go`, `entry_items.go`, `internal/plugins/syncapi/field_restrictions.go`)

#### GET /systems/:systemId/creature-fields
The creature preset in the character-fields shape, plus `foundry_pull_fields`. A
system without one answers `{ "system_id", "fields": [] }`, which leaves creature
sync off; an unknown system is a 404.

**Used by:** `creature-sync.mjs`, `npc-stat-block.mjs`, `_creature-fields.mjs`

```json
{ "system_id": "drawsteel", "preset_slug": "drawsteel-creature",
  "foundry_system_id": "draw-steel", "foundry_actor_type": "npc",
  "foundry_pull_fields": ["stamina_current", "conditions_json"],
  "fields": [
    { "key": "keywords", "label": "Keywords", "type": "string",
      "foundry_path": "system.monster.keywords", "foundry_format": "set",
      "foundry_choices": "DRAW_STEEL.monsters.keywords", "foundry_writable": true },
    { "key": "stamina_current", "label": "Current Stamina", "type": "number",
      "foundry_path": "system.stamina.value", "foundry_writable": true } ] }
```

- `foundry_choices` is a path in Foundry's `CONFIG`. The page's value, a key or a
  label, is stored as that list's key. No match leaves the field unset.
- `foundry_format` says how a value is converted. An unknown format is skipped.
  - `set`: a comma list to a Set, each entry through `foundry_choices`.
  - `integer`: the first whole number ("5 damage" is 5).
  - `size`: "1S" is `{value: 1, letter: "S"}`.
  - `fraction`: a challenge rating, so "1/4" is 0.25.
  - `ac_flat`: `{calc: "flat", flat: <number>}`.
  - `type_subtype`: "Humanoid (goblinoid)" is `{value, subtype}`, the type through
    `foundry_choices`.
- `foundry_pull_fields` are the only fields Foundry owns. They are written to
  Foundry when the actor is made and when someone edits them in Chronicle. They
  are the only ones sent back, just those that changed, through `PUT
  /entities/:id/fields`, and only while the page's `foundry` system state has
  `gm.sendBack === true` (see "System state").

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/api_handler.go` `GetCreatureFields`)

#### GET /systems/:systemId/rules-glossary
The installed system's `data/rules-glossary.json` as shipped: an array of
`{slug, name, summary, description, properties: {category}}`. `summary` is the
rule's one line and `description` the whole rule. Empty when the system ships
none or the file is over 4 MB; 404 for an unknown system, a campaign's own
uploaded one included.

The module trims it into the world setting `rulesGlossary` (`_rule-cards.mjs`).

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/rules_glossary_api.go` `GetRulesGlossary`)

#### GET /systems/:systemId/data/:file
An installed system's raw `data/<file>.json` as shipped, without campaign entries.
`file` is one plain name ending `.json`; the cap is 16 MB. A file the manifest
keeps for the Director (a Director-only category or `director_data`) goes only to a
key whose own user is the Owner or a Co-DM. Everyone else, and a missing file, get
the same 404.

Read in Foundry by the Combat tab: Draw Steel's `malice-features.json`, held in
memory only, never in a saved document, and shown to GMs only (`fight-tab.mjs`
`loadMaliceFeatures`).

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/system_data_api.go` `GetSystemData`)

#### GET /systems/:systemId/item-fields
The item preset in the character-fields shape, plus `foundry_item_type`, the
Foundry item type a carried item becomes (Draw Steel: `treasure`). 404 for an
unknown system.

- It answers `{"system_id", "fields": []}` when there is no item preset, and also
  when the preset needs the owner's one-time switch and the campaign's items have
  not switched. `has_item_fields` is false then too, and the module makes plain items.
- Item fields use the formats `set` and `integer`, and two more.
  `treasure_keywords` is a comma list looked up in `CONFIG.DRAW_STEEL.equipment`:
  the shared keywords, "Light Weapon" or "Medium Armor" in their kind's list, then
  the item's own kind and category lists. `html_section` is the text as a headed
  section of `system.description.value`; several fields share that path.
- An `integer` project goal is set only when the text is one number. A value
  Foundry has no equivalent for is left out and logged. A field without
  `foundry_path` never reaches Foundry.

**Used by:** `item-sync.mjs`, `_treasure-item.mjs` (at init and on each connect)

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/api_handler.go` `GetItemFields`, `itemPresetFor`)

#### GET /system-entries?fieldKey=ancestry
The campaign's own pick-list entries (a homebrew ancestry, kit, culture):
`{"data":[{fieldKey, slug, name, summary, description, properties, updatedAt}],"total":N}`.

- Always the player view, whoever holds the key: Directors-only entries are left
  out and secret spans are stripped, because the module writes this into items
  players can open.
- `properties` holds text, numbers, yes or no, lists of words, lists of
  `{name, cost?, description?}`, and at most four abilities.
- An ability is an object of text parts: `name`, `flavor`, `type`, `action_type`,
  `cost` (text or a whole number), `keywords` (a list), `distance`, `target`,
  `trigger`, `power_roll`, `tier1` to `tier3`, `effect` and `special`.
  `_entry-abilities.mjs` makes these into ability items.

**Used by:** `actor-sync.mjs` `_campaignEntries`, `_campaign-entry-item.mjs`,
`_entry-abilities.mjs`

`system_entry.changed` on the socket says one of these entries for a field was
made, saved or deleted: `{ "fieldKey": "kit" }`, the field only, never the entry.
The module re-reads that field and refreshes the items it made
(`ActorSync._refreshMadeItems`). It is not in the change feed, so a connect
re-checks every field.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/system_entries_api.go`, `internal/systems/entry_ability.go`, `entry_announce.go`)

### Entities

#### GET /entities
**Used by:** `journal-sync.mjs`, `actor-sync.mjs`, `creature-sync.mjs`, `sync-dashboard.mjs`

Query: `page`, `per_page` (1 to 100, anything else is 20), `type_id`, `q` (search;
one letter is refused). There is no "changed since" filter; catch-up uses
`/sync/changes` and `/sync/pull`.

```json
{ "data": [ {
      "id": "uuid", "name": "Entity Name", "slug": "entity-name",
      "entry": "{ProseMirror JSON}", "entry_html": "<p>HTML content</p>",
      "player_notes": "{ProseMirror JSON}", "player_notes_html": "<p>Player-facing</p>",
      "image_path": "<media id>", "entity_type_id": 1, "type_name": "Character",
      "parent_id": "uuid", "parent_node_id": "uuid", "sort_order": 0,
      "is_private": false, "visibility": "default", "is_template": false,
      "owner_user_id": "uuid", "tags": [],
      "fields_data": { "hp_current": 45, "str": 18 }, "field_overrides": {},
      "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-15T12:00:00Z" } ],
  "total": 120, "page": 1, "per_page": 50 }
```

- `parent_id` (a page) and `parent_node_id` (a sidebar folder) are never both set.
  Optional keys are absent when empty.
- `type_dm_only: true` marks a page in a category only the DM team may see
  (Adventures). Chronicle hides it from players whatever `is_private` and
  `visibility` say, so the module treats it as private: the journal is hidden and
  sits in its category folder only, and an item linked to it is not added to a
  character players can see (`_dm-only-category.mjs`, which also reads the
  category's `preset_category: "adventures"`).

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/entities/model.go` `Entity`)

#### POST /entities
Creates a page. 201 with the entity, or only `{id, name}` when the acting member
may not read it back.

```json
{ "name": "Entity Name", "entity_type_id": 1, "is_private": false }
```

- `entity_type_id` is required (400).
- Optional: `type_label`, `fields_data`, `owner_user_id` (a campaign member, else
  400) and `actingUserId` (the member the create is for; below Scribe is a 403).
- An absent `is_private` takes the campaign's default for new pages.
- There is no text field; the text goes in a following `PUT` as `entry`.

#### GET /entities/:entityId
One entity in the same shape. Also read for the Chronicle NPC sheet on the
Director's screen, where it stays in memory: nothing from it is saved to a Foundry
document, and players' screens never call it.

#### PUT /entities/:entityId
Any subset of `name`, `type_label`, `parent_id`, `is_private`, `entry` (HTML),
`player_notes`, `fields_data` (merged, as on `/fields`), `expected_updated_at` and
`actingUserId` (judged as on `/fields`, and the answer may carry `held`). A stale
`expected_updated_at` is a 409.

##### The partial-update contract

Every JSON update endpoint in Chronicle reads a request body three ways:

| what the body does with a key | what happens to the stored value |
|---|---|
| **absent** | **preserved** |
| present with a **value** | replaced |
| present and **explicitly `null`** | cleared (nullable columns only) |

- Where a column has no empty state (`is_private`, `player_notes`), an explicit
  `null` preserves the stored value.
- `{ "parent_id": null }` unparents a page; leaving `parent_id` out keeps the parent.
- Send only the fields you mean to change. A server without this contract writes
  zero values for absent fields: a rename that sent only `name` would set
  `is_private` to false and publish a hidden character.
  `ChronicleMarkerConfigDialog` still spreads the stored marker under its edits
  for such a server.

#### DELETE /entities/:entityId
Deletes a page. Owner only; 204.

#### PUT /entities/:entityId/fields
Updates only `fields_data`. The sent keys are merged into the stored set and
`null` removes a key. An older Chronicle replaces the whole set, so the module
always sends the stored set with its changes laid over it.

**Used by:** `actor-sync.mjs`, `creature-sync.mjs`, `npc-stat-block.mjs`

```json
{ "fields_data": { "stamina": 30, "class": "Wizard" }, "actingUserId": "<member id>" }
```

**A player's change.** The module sends a player's edit with the GM's key and adds
`actingUserId`, the Chronicle member the player is matched to (`userMappings`),
only after checking the character is that member's.

- Chronicle judges the write as that member, with the checks its own sheet applies
  to hero choices: pick lists, choice rules, typed text on a limited step, required
  steps. It stores what passes and answers the rest:
  ```json
  { "status": "ok", "held": [ { "key": "class", "reason": "\"Wizard\" is not on the class list" } ] }
  ```
- `held` is absent when nothing was held.
- A member who is not in the campaign, or does not own the page, is a 403. A page
  the member can't see is a 404. A Scribe, Co-DM or Owner, or no `actingUserId`,
  has nothing held.
- A number the game system keeps for the Director during play is held too, unless
  sent back unchanged. Chronicle files it under the Director's "Waiting for review"
  (one per hero and field, the newest wins) and answers it with
  `"forReview": true`. Approved, it arrives as an ordinary entity update.
- A key held with `forReview` is the only one the module writes back: it puts the
  sheet at Chronicle's number and tells the player once. For any other held key it
  leaves the player's change in Foundry and tells the GM the `reason` once.
- While Chronicle holds a hero's level-up (`/entities/:id/levelup-hold`), class and
  level are held.
- An older Chronicle ignores `actingUserId` and stores everything unchecked.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/acting_player.go` `judgeActingPlayer`, `internal/plugins/entities/owner_picks_check.go` `PlayerPicksHeld`)

#### PUT /entities/:entityId/image
Sets the page picture to a media id of this campaign, the `id` that `POST /media`
answers; `""` clears it. Any other id or a path is a 400 ("invalid image path").

**Used by:** `actor-sync.mjs` `_pushPictures`

```json
{ "image_path": "<media id>", "actingUserId": "<member id>" }
```
`actingUserId` works as on `/fields`. Answers `{"status":"ok"}` and sends
`entity.updated`. The new `updated_at` is not returned, so the module reads the page back.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/api_handler.go` `UpdateEntityImage`)

**`kept_from_players`** comes to an owner or co-DM, on a page, in a list and on the
`entity.*` messages: the parts of `picture`, `words`, `notes` and `fields` the page's layout
shows only to the Director's team, `[]` for none. Absent from an older Chronicle. Other
readers get the page without those parts and without the key.

#### GET /entities/kept-from-players
Owner or co-DM key only (403). `{"data":[{"id", "parts":[…]}],"total":N}`: every page that
keeps something. A layout change leaves `updated_at` alone, so the module asks on connect
and on `entity_type.updated`. 404 on an older Chronicle.

Re-verify by: 2027-04-02 (Chronicle `internal/plugins/syncapi/egress_sanitize.go`, `internal/plugins/entities/layout_audience.go`)

#### GET /entities/:entityId/permissions
`{visibility, is_private, permissions, tag_grants}`. Owner or Co-DM only.
`permissions` is `[]` unless `visibility` is `custom`.

A `role` grant covers that role and above: `subject_id` `"1"` reaches Players,
Scribes and the Owner; `"2"` reaches Scribes, Co-DMs and the Owner, never Players.
`subject_type` is `role`, `user`, `group` or `public`.

#### PUT /entities/:entityId/permissions
Owner only.

```json
{ "visibility": "custom", "is_private": false,
  "permissions": [ { "subject_type": "role", "subject_id": "1", "permission": "view" } ] }
```

- Answers `{"status":"ok","updated_at":"<RFC 3339>"}`. The `entity.updated` it sends
  can still carry the previous `updated_at`, so the module pushes only when the body
  differs from the last one it sent for that journal, reads the page back, and never
  moves a journal's recorded version backwards.
- A `custom` save replaces every grant on the page and a `default` save clears them
  all. Before sending Foundry's sharing, the module reads the page's grants and sends
  back unchanged the ones Foundry can't hold (role grants above Player, group
  grants), keeping the page `custom` while any remain. If that read fails, it sends nothing.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/api_handler.go` `SetEntityPermissions`, `internal/plugins/entities/repository.go` `GetEffectivePermission`)

#### POST /entities/:entityId/reveal
Shows or hides a page. Body `{ "is_private": <bool> }`, required (400). Owner or
Co-DM only. Answers `{entity_id, is_private, visibility}`; a value it already has
changes nothing. Use this route rather than `PUT /entities/:id`: it works on every
Chronicle the module supports.

**Used by:** `actor-sync.mjs`, `sync-dashboard.mjs`

### Entity Types

#### GET /entity-types
`{"data":[…],"total":N}`, each `{id, name, name_plural, slug, icon, color,
preset_category, parent_type_id, fields, sort_order, enabled, …}`. Categories only
the DM team may see are left out for anyone else.

#### GET /entity-types/:typeId
One of the same.

#### POST /entity-types
**Used by:** `import-wizard.mjs`

```json
{ "name": "Quest", "name_plural": "Quests", "icon": "fa-solid fa-scroll", "color": "#fbbf24" }
```
Owner only. `name` is required, at most 100 characters. The rest have defaults: a
plural made from the name, `fa-circle`, `#6b7280`. `color` is a hex value. 201 with
the new type.

#### GET /folders
The campaign's sidebar folders, so journals nest the way pages do. Folders in a
category the caller can't see are left out.

**Used by:** `journal-sync.mjs` `_loadTree`, on every connect

`{"data":[{"id":"…","entity_type_id":1,"name":"Waterdeep","parent_id":"…","sort_order":0}],"total":N}`.
`parent_id` is another folder or a page, and absent at the top of the category. On
an older Chronicle the module files pages by category only.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/folders_api.go`)

### Addons

#### GET /addons
`{"data":[{"slug":"calendar","name":"Calendar","category":"worldbuilding","enabled":true}],"total":N}`,
every extension with its state in this campaign.

**Used by:** `import-wizard.mjs`, `_cutscene-relay.mjs`

### Vendored assets

#### GET /vendored-assets
The digest of each Chronicle file the module keeps an unchanged copy of in
`vendor/chronicle/`, by file name: the first 12 hex characters of the sha256 of
the bytes Chronicle serves. A file Chronicle can't read is left out.

```json
{ "assets": { "shop_room.js": "d0bcb3b739f2", "sky_gl.js": "1f2e3d4c5b6a" } }
```

**Used by:** `sync-manager.mjs` once per connect, through `_vendor-check.mjs`. It keeps
at most 100 entries and ignores a file it holds no copy of. A difference is a warning in
the Health pane, never a reason to load code from Chronicle.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/vendored_assets.go`)

### Tags

All three are used by `import-wizard.mjs`.

#### GET /tags
`{"data":[{"id":1,"name":"Important","color":"#ef4444","dm_only":false}],"total":N}`.
`dm_only` tags are left out for anyone but the Owner and Co-DMs.

#### POST /tags
`{ "name": "NPCs", "color": "#60a5fa", "dm_only": false }`. Only the Owner or a
Co-DM may set `dm_only` (403). 201 with the tag.

#### POST /entities/bulk-tags
At most 200 entities in one request (400); the module splits larger sets.

```json
{ "entity_ids": ["uuid1", "uuid2"], "tag_ids": [1, 2], "action": "add" }
```
`action` is `add`, `remove` or `set` (replace all). Answers per page:
```json
{ "status": "ok", "processed": 2,
  "results": [ { "entity_id": "uuid1", "status": "ok" }, { "entity_id": "uuid2", "status": "error", "error": "…" } ] }
```

### Bulk Operations

#### POST /entities/bulk-update
Moves pages to another category: `{ "entity_ids": ["uuid1"], "entity_type_id": 5 }`,
at most 200 pages. Answers `{ "status": "ok", "updated": 1 }`.

**Used by:** `sync-dashboard.mjs`

### Relations

A character's inventory, a shop's stock and the ties between pages are all
relations. Requests are snake_case; answers and socket payloads are camelCase.

#### GET /entities/:entityId/relations
A bare array, without rows that name a page the caller can't view and, below the DM team,
without `dmOnly` rows:
```json
[ { "id": 42, "sourceEntityId": "uuid", "targetEntityId": "uuid",
    "relationType": "Has Item", "reverseRelationType": "In Inventory Of",
    "metadata": { "quantity": 2, "equipped": true }, "dmOnly": false,
    "targetEntityName": "Longsword", "targetEntityIcon": "fa-khanda",
    "targetEntityColor": "#888888", "targetEntityType": "Item" } ]
```

**Used by:** `item-sync.mjs` (a character's items), `npc-looks.mjs` (the Chronicle
NPC sheet's People tab, Director only)

An Owner's key sees every row. So on an actor any player can see, the module adds
no item for a `dmOnly` link or one whose page players can't view. An item already
linked to a `dmOnly` row is unlinked, kept, and named to the GM.

#### POST /entities/:entityId/relations
```json
{ "target_entity_id": "uuid", "relation_type": "parent of", "reverse_relation_type": "child of", "metadata": {} }
```
- `target_entity_id` and `relation_type` are required (400), each type at most 100
  characters. An absent `reverse_relation_type` repeats `relation_type`. `dm_only`
  is optional.
- `metadata` is a JSON object, not a string holding JSON.
- Both pages must be in the campaign and visible to the caller (404). A page can't
  relate to itself (400). 201 with the relation; Chronicle makes the reverse row too.
- `item-sync.mjs` skips the create for a Foundry item with no linked page.

#### PUT /relations/:relationId
`{ "metadata": { … } }` only, required (400). Type and target can't change here.

#### DELETE /relations/:relationId
Deletes the relation and its reverse; 204. `relationId` is the numeric id. Both of
these paths are flat, never under `/entities`.

#### GET /relations/types
`{"data":[{"forward":"parent of","reverse":"child of"}],"total":17}`: the built-in
pairs. Nothing in the module calls it.

### Members

#### GET /members
A bare array, one entry per campaign member. No email address is sent.

**Used by:** `sync-manager.mjs`, to match members to Foundry users by display name
and by the Foundry owner of the member's character (`_member-match.mjs`)

```json
[ { "campaign_id": "uuid", "user_id": "uuid", "role": 1, "display_name": "Alice",
    "character_entity_id": "uuid", "character_name": "Vex",
    "joined_at": "2026-01-01T00:00:00Z",
    "avatar_url": "/media/<uuid>/thumb/300?expires=...&sig=...&campaign=<campaign id>" } ]
```
- `display_name`, `character_entity_id`, `character_name` and `avatar_url` are
  absent when there is nothing to say.
- `avatar_url` is a signed 300px picture path, valid 15 minutes and only while the
  member is in the key's campaign. Its media id changes with the picture. Fetch it
  on the `apiUrl` host without cookies and without following redirects.
  `avatar-sync.mjs` copies it into the world's files as the matched user's avatar.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/api_handler.go` `ListMembers`, `internal/plugins/media/handler.go` `avatarLinkAllowed`)

### Shared rolls

#### GET /rolls/settings
The campaign's dice:
`{"diceSet":"<slug>","diceColour":"<colour id>","critSucc":"<crit id>","critFail":"<crit id>"}`.
A crit kept to another set's theme reads empty. An older Chronicle answers only the
first two.

**Used by:** `dice-look-sync.mjs`, active GM only: the look for a roller with none
of their own

#### GET /rolls/dice
The members who picked their own dice, a bare array (`{"data":[…]}` is read too):
`[{"userId":"<Chronicle user id>","set":"","colour":"","critSucc":"","critFail":""}]`.
A member not listed throws the campaign's. A 404 (older Chronicle) leaves the module
using the look learned from each player's rolls.

**Used by:** `dice-look-sync.mjs`, active GM only, on connect and every 5 minutes;
`userId` is matched to a Foundry user through `userMappings`

#### POST /rolls
Records a roll made in Foundry chat so Chronicle shows it. One request per roll,
at most 16 KB, and only a key may send one (a signed-in browser gets 403).

**Used by:** `roll-relay.mjs`, rules in `_roll-relay.mjs`

```json
{ "originId": "<chat message id>", "foundryUserId": "<Foundry user id of the roller>",
  "rollerName": "<hero, speaker alias or user name>", "label": "<ability or test name, then any flavor; may be empty>",
  "formula": "<roll.formula>", "dice": [{"sides": 20, "value": 14}],
  "total": 17, "mode": "public", "critTags": ["main-action"], "outcome": "Tier 3" }
```

- `originId` is required, at most 80 characters. A message with several rolls sends
  `<messageId>` for the first and `<messageId>:<index>` for the rest.
- `dice` is every die still counting toward the total, not discarded or rerolled
  away: at most 100, `sides` 2 to 1000, `value` 1 to `sides`. `total` is a whole
  number within 1,000,000 either way.
- `mode` is `public`, `gm` or `blind`. Anything else, `self` included, is a 400, so
  the module never sends a self roll. It also leaves out a roll it can't describe
  in these terms.
- Chronicle cuts `rollerName` at 100 characters, `label` at 160 and `formula` at 120.
- `critTags` is at most 4 tags of lowercase letters, digits and dashes. The module
  sends it only for a Draw Steel ability roll whose ability is a main action.
  Chronicle's crit rule judges the natural 19 or 20 itself. A lowered crit number
  (a strained talent's 17) is not sent. Without tags the roll is judged untagged.
- `outcome` is the result in the game system's words, cut at 160 characters. The module
  sends it for a Draw Steel roll of two d10. Blind rolls hide it with the total. A
  Chronicle that doesn't know the field ignores it.
- Chronicle maps `foundryUserId` to a member through `POST /sync/players`.

Answers 201 `{"id", "duplicate": false}`, or 200 `{"id", "duplicate": true}` when
that `originId` is already recorded, so a replay is harmless. A 400 is logged and
never retried. A 404 stops rolls for the session. The answer carries no dice look:
the module takes that from the `roll.made` Chronicle then sends.

#### WebSocket `roll.made`

```json
{ "id": "<uuid>", "origin": "chronicle|foundry", "originId": "<only when origin is foundry>",
  "source": "table|crafting|shop|foundry", "rollerId": "<Chronicle user id>",
  "rollerName": "Mara", "label": "Brutal Slam", "formula": "2d10+2",
  "dice": [{"sides": 10, "value": 9, "crit": "succ|fail"}], "modifier": 2,
  "total": 18, "outcome": "Tier 3", "why": "", "from": "", "bent": "",
  "mode": "public|gm|blind|self", "hidden": true, "characterId": "<hero page id>",
  "rollerDice": {"set": "<dice set slug>", "colour": "<colour id>", "critSucc": "<crit id>", "critFail": "<crit id>", "own": true},
  "createdAt": "<RFC 3339>" }
```

- Empty keys are left out. `resourceId` on the envelope is the roll id.
- `crit` is Chronicle's verdict under the campaign's game system (Draw Steel: both
  d10 on a natural 19 or 20). `bent` is the public line a fate card left on the
  roll; the dice and total already show it.
- **Who gets it.** Public goes to everyone, gm to the DM team and the roller, blind
  to the DM team, self to the roller only. So the module's socket gets public, gm
  and blind rolls in full, and self rolls only when the key's maker rolled them.
- `hidden` marks the stub a blind roller gets: no dice, modifier, total or outcome.
- `characterId` comes only on a roll of a hero's own numbers, after Chronicle checked
  that the roller claimed that hero or is a Director and, for a public roll, that
  every player may see the page. It is not in the roll log.
- `rollerDice` is on every roll, whichever app made it, when Chronicle can read the
  campaign's dice. A themed set's crits (Vampire, Singularity) are picked at random
  once, when the roll is made, unless the roller picked their own; the Vampire crits
  come only with set `vampire`.
- Rolls are not in the change feed, so a reconnect never replays them.

**In Foundry.** The active GM's client posts a roll with `origin` `chronicle`, not `hidden`
and not `self`, as a real Roll built from the given dice, once per id and never rolled
again. A fate card that changes a roll sends it again under the same id with `bent`, and
that chat message is updated. `gm` is whispered to the GMs and the roller, `blind` to the
GMs only. Only a `public` roll also goes to players' Dice mats, which take it only from a GM.

For a roll with `origin` `foundry`, the module relies on `originId` (as it sent it)
and `rollerDice`: the GM's client writes the look on that chat message, and every
client throws a crit roll in it, waiting up to 2.5 seconds. The GM's socket must get
the `roll.made` for every roll the module posts.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/rolls_api.go`, `internal/plugins/rolls/model.go`, `service.go` `Report`, `publish`, `CampaignDice`, `MembersDice`)

### Fight records

#### PUT /fights/:fightKey
The active GM's client keeps a compact record of each real fight while it is
played and sends the whole of it, so the campaign's AI can tell what happened once
the Combat is gone. Owner or Co-DM only.

**Used by:** `fight-record.mjs`, rules in `_fight-record.mjs`

`fightKey` is the Foundry Combat id, 1 to 40 letters and digits. A report replaces
the one under that key, and a fight already ended never goes back to running.
Answers `{"id", "status"}`.

```json
{ "name": "Ramparts fight", "encounterId": "uuid", "scene": "The ramparts",
  "status": "running|ended", "startedAt": "RFC 3339", "endedAt": "RFC 3339, ended only",
  "round": 3, "outcome": "The heroes won",
  "combatants": [ { "key": "combatant id", "name": "Hobgoblin", "side": "heroes|enemies|others",
    "hidden": false, "pageId": "uuid", "down": false } ],
  "events": [ { "round": 1, "turn": "<key>", "kind": "damage", "who": "<key>", "target": "<key>",
    "label": "Brutal Slam", "amount": 7, "left": 12, "tier": 2, "total": 15 } ] }
```

**What Chronicle accepts.** Anything over a limit is a 400, never cut.

- The body is at most 1 MB, with at most 200 combatants and 3000 events. Chronicle
  keeps the campaign's newest 100 records.
- `name` is required, at most 120 characters. `scene` 120, `outcome` 200, `label` 120,
  a combatant's `name` 130. Tags are removed. `round` is 0 to 9999.
- `startedAt` is required. An ended fight without `endedAt` ended when it was told.
- Every combatant must say `hidden` true or false, because Chronicle removes hidden
  creatures, Malice and non-hero Stamina before a player reads any of it. Two
  combatants never share a key.
- `amount`, `left` and `total` are whole numbers or `null`, within 1,000,000 either
  way; `tier` is 1 to 3 or `null`. An event naming a key no combatant has is dropped.
- Event kinds: `turn` (`who` empty when a round begins), `ability`, `damage` and
  `heal` (`amount` the change, `left` the Stamina left), `condition` and
  `condition_end` (`label` names it), `down`, `up`, `malice` (`amount` the new
  Malice) and `note`.

**What the module sends.**

- It sends when the fight starts, when each round ends and when the Combat is deleted
  (`ended`), each time the whole record. A failed send is made good by the next; a finished
  record that fails twice is kept in the GM's client (the newest 5) and sent later. A 404
  stops sending for the session.
- `encounterId` is set only when one encounter's tokens fought. `outcome` is "The heroes
  won" when there are enemies and all are down, else empty.
- Past 2999 events the record ends with one `note` saying the rest was cut.
- A client that first sees a Combat past round 1 records nothing, so a partial record never
  replaces the real one.
- Never recorded: practice fights, whispered or blind chat, plain rolls, and anything while
  the world setting `fightRecords` is off.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/encounters/fight_record.go`, `internal/plugins/syncapi/encounter_api_handler.go`)

### Ending a game night

Owner or co-DM keys only, always as the key's own user; the campaign needs the
Calendar and Game nights switched on. An older Chronicle answers 404. Every
change answers `{"evening": …}` as it now is.

#### GET /evening

The night under way: `{"evening": null}` when there is none today, else
`sessionId`, `date`, `name`, `number`, `endedAt` (left out while open), `open`
(how many moments have no answer), `rolls`, `where`, `forNextTime` and
`moments`, in order: `key`, `kind` (`fight`, `test` or `lines`), `name`, `at`,
`to`, `choices`, `answer`, `count` (for `lines`) and `leftOut`. A moment
without `choices` asks nothing.

#### /game-nights/:sessionId/evening

- `GET ?date=` reads one night; `PUT {date, leftOut?, where?, forNextTime?}` changes only what it names
- `POST …/answer {date, key, answer}`: one of the moment's `choices`, or `""` to take it back
- `POST …/end {date}` marks the night played and makes a series' next night. Safe to repeat: `already` is true when it had ended before
- `POST …/keep-playing {date}` opens the evening again. The night stays played, because its series has gone on

### Sync Mappings

Everything under `/sync` needs a key with the `sync` permission. The change feed,
history and reports below are also for the Owner or a member with DM access (403).

A mapping ties one Chronicle object to one Foundry document:
```json
{ "id": "mapping-uuid", "campaign_id": "campaign-uuid",
  "chronicle_type": "entity", "chronicle_id": "entity-uuid",
  "external_system": "foundry", "external_id": "foundry-doc-id",
  "sync_version": 1, "last_synced_at": "2026-01-15T12:00:00Z",
  "sync_direction": "both", "sync_metadata": {},
  "created_at": "2026-01-15T12:00:00Z", "updated_at": "2026-01-15T12:00:00Z" }
```

#### POST /sync/mappings
Creates one from `chronicle_type`, `chronicle_id`, `external_system`, `external_id`,
`sync_direction` and `sync_metadata`. 201 with the mapping.

- `chronicle_type` is `entity`, `map`, `marker`, `drawing`, `token`,
  `calendar_event`, `fog` or `layer`; `external_system` is `foundry`.
- `sync_direction` is `both` (default), `push` or `pull`. `sync_metadata` is an
  optional object.
- 400 for a bad or missing value, 404 when an entity or map is not in this campaign,
  409 `sync mapping already exists for this object`.

#### GET /sync/lookup
Finds a mapping by either side: `?chronicle_type=entity&chronicle_id=<uuid>`, or
`?external_system=foundry&external_id=<foundry-doc-id>`. Neither pair is a 400.

**Used by:** `sync-manager.mjs` (`findMapping`, `findMappingByExternal`) before any create

A 404 is the normal "not mapped yet" answer, and the client keeps it out of its
error log.

#### GET /sync/pull
The mappings modified after a time, oldest first.

**Used by:** `sync-manager.mjs` on connect, through `_sync-pull-walk.mjs`

`?since=<RFC 3339>&limit=1000` (`limit` defaults to 100, max 1000). Answers
`{ "server_time", "mappings": [], "has_more": false }`. There is no cursor, so the
module resumes from just before the last row's `updated_at`.

#### GET /sync/mappings, DELETE /sync/mappings/:mappingId
The list, `?limit=` (default 50, max 1000) and `?offset=`, as
`{data, total, limit, offset}`; and removing one (204). Nothing in the module calls
either.

#### GET /sync/changes
The change feed: ids of what changed after a cursor.

**Used by:** `sync-manager.mjs` `_readChangeFeed` on connect, for journals, characters
and inventories

`?since=<seq>&limit=1000` (`limit` defaults to 500, max 1000)
```json
{ "changes": [ { "seq": 12, "type": "entity", "resourceId": "uuid", "op": "created" } ],
  "next": 12, "hasMore": false, "resetRequired": false, "types": ["entity", "relation"] }
```

- `op` is `created`, `updated` or `deleted`. Content is read through the normal
  routes, so visibility filtering still applies.
- `resetRequired: true` means the feed can't answer from `since`: it is older than
  the 30 days kept, ahead of the feed (a restored backup), or a change went
  unrecorded. Do a full rescan and resume from `next`.
- Rows younger than 2 seconds are held back, so a cursor never passes a change still
  being saved. The module reads at least 2.5 seconds after its socket opened.
- `types` lists what the server records: entities, entity types, notes, markers,
  drawings, tokens, layers, fog, maps, relations, calendar events, stashes,
  downtime, transformations and creature adds. The module saves it with the cursor
  and uses the inventory delta only when `relation` was recorded then.
- A `relation` change's `resourceId` is the relation's source entity: "this page's
  relations changed".

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/sync_changes_handler.go`, `sync_change_repository.go`, `sync_change_bus.go`)

#### GET /sync/history
The campaign's sync history, both directions, newest first.

**Used by:** `sync-history-tab.mjs`, the dashboard's History pane

`?limit=50&before=<id>&after=<id>&direction=to_chronicle|to_foundry|link&failed=1&q=<text>`
(`limit` max 200, `q` max 100 characters; a filter matches a run when any of its
steps does)
```json
{ "data": [ { "id": 42, "at": "2026-10-03T19:41:40.017Z", "direction": "to_chronicle",
  "reportedBy": "chronicle", "kind": "page", "resourceId": "uuid", "name": "Port Ashwick",
  "action": "page updated", "call": "PUT /entities/:entityID", "status": "200", "ok": true,
  "durationMs": 38, "who": "Ren", "message": "", "was": "", "children": [] } ], "nextBefore": 41 }
```
- `reportedBy` is `chronicle` for a write a sync key made, recorded with its result,
  and `client` for what the module reported.
- `nextBefore` is present whenever the page is full, so one empty read can follow.

#### POST /sync/history
What only the module sees: changes it applied in Foundry (`to_foundry`), connects and
problems (`link`), and how each sync conflict was settled.

**Used by:** `_history-report.mjs`, every 15 seconds and on connect

`{ "events": [ { "at", "direction", "kind", "resourceId", "name", "action", "call",
"status", "ok", "durationMs", "message", "children" } ] }`, at most 50 events of 200
steps. Answers `{ "stored": n }`.

- `direction` must be one of the three (400). A time more than 5 minutes ahead or 7
  days back becomes the server's. `ok` defaults to true.
- Longer text is cut: `kind` 20, `resourceId` 64, `name` 200, `action` 80, `call` 200,
  `status` 16, `message` 500. A `durationMs` outside an hour becomes 0.
- Chronicle names a page sent by id only, and for a `to_foundry` page row says who
  last changed it.
- A settled conflict is one event with `status` `"conflict"`, `ok` true, `call`
  `"foundry conflict"` and `action` `"Chronicle kept"` or `"Foundry kept"`.
  `direction` points at the side that lost. `message` says why that side won and names
  the fields the Foundry edit sent, never their values (`conflictEvent`).
- 403 or 404 stops reporting for the session; other failures are sent again next time.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/sync_history_handler.go`, `sync_history_recorder.go`)

#### The world reports

The GM's client tells Chronicle what is in the world, with the GM's own key. Each
report is a full snapshot that replaces the last one, is sent only when it changed,
and answers `{ "stored": n }`. Chronicle keeps players and monsters for 30 days.

- 403 and 404 stop that report for the session. A 400 is logged once.
- No email, account detail, picture or scene data is sent.

#### POST /sync/players
How Chronicle learns which Foundry user is which member, who is online, and who last
changed or failed. The owner's Foundry page shows it as "Players in Foundry".

**Used by:** `_player-report.mjs`: on connect, 2 seconds after a user logs in or out,
is edited or is matched, and otherwise at most every 5 minutes

`{ "players": [ { "foundryUserId", "name", "memberId", "online", "lastChangeAt",
"lastFailedAt", "lastFailure", "failedCount" } ] }`

- At most 100 players, GMs first. `foundryUserId` is at most 64 characters, `name`
  100, `lastFailure` 200.
- `memberId` is the Chronicle user id from `userMappings`, `""` when unlinked. One not
  in the campaign is dropped.
- The times are RFC 3339 or `null`. `lastFailure` is a short status line ("HTTP 500
  Internal Server Error"), never page text. `failedCount` covers the last 7 days.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/foundry_players_handler.go`)

#### POST /sync/monsters
The monsters the world can place: its actors of the system's creature type and the
entries of its Actor compendiums. Chronicle's AI connection reads the list so it
builds fights from monsters Foundry has, and creature pages are matched against it.

**Used by:** `monster-report.mjs`, `_monster-report.mjs`: on connect, and 10 seconds
after actors are made, deleted or renamed

`{ "monsters": [ { "name", "pack", "level", "role", "organization", "ev", "linked", "page" } ], "truncated": false }`

- At most 5000 (400 over); past that the module sets `truncated`. World actors come
  first. `name` and `pack` are cut to 120 characters, the rest to 40.
- `pack` is the compendium's label, left out for a world actor. `linked` and `page`
  are set on an actor creature sync made from a page.
- `level`, `role`, `organization` and `ev` come from the paths of the creature fields
  with those keys, choices as their localized labels. A system with no creature fields
  sends nothing.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/foundry_monsters.go`)

#### POST /sync/scenes
The world's scenes, so the owner and the owner's AI can tell which maps already exist
in Foundry (Directors only).

**Used by:** `_scene-report.mjs`: on connect, and 2 seconds after a scene or folder changes

`{ "scenes": [ { "id", "name", "folder", "active", "navigation" } ], "truncated": false }`

- At most 2000 (400 over), in the order Foundry's Scenes sidebar shows. `name` and
  `folder` are at most 255 characters.
- `folder` is the folder path, outermost first (`Act 1 / Caves`), `""` at the top.
  `active` is the scene players are on; `navigation` is whether it is in the scene bar.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/foundry_scenes.go`, `foundry_scenes_handler.go`)

#### POST /sync/link-code
Redeems the code a player typed in Foundry's Link to Chronicle window. The player got
it in Chronicle on the hero they claimed. Their client sends it to the active GM's
client, sealed to a key made for the session, over the module socket.

**Used by:** `player-link.mjs` `answer`, GM client only

Body `{ "code": "K7Q2MX" }` (dashes, spaces and case are ignored); answers
`{ "userId", "displayName" }`, the member the code was made for.

- A code works once and for 10 minutes, and a new one cancels the old.
- The module links the Foundry user who sent the code, taken from the socket's sender
  and never from the message, to that member in `userMappings`. It drops the member's
  earlier link and any other member's link to that user.
- 404 for a wrong, used, expired or other campaign's code, or a member who has left.
  429 after 10 wrong codes for the campaign in 10 minutes; all redeems then wait.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/link_codes.go`, `link_code_handler.go`)

#### GET, POST, PUT, DELETE /entities/:id/levelup-hold
One side at a time levels a hero up. Foundry takes the hold before it opens a level-up
and gives it up when the window closes.

**Used by:** `level-up-hold.mjs`, called from `finish-hero.mjs` `runChange`

- POST takes it and PUT renews it, every 30 seconds while the window is open:
  `{ "actingUserId"?, "side": "foundry", "takeover"?: true }`. `side` is `foundry` or
  `chronicle`; `takeover` counts only from a Director.
- GET reads it (`?actingUserId=`). DELETE releases it (`{ "actingUserId"? }`, 204).
- `actingUserId` is sent for a player's request, not for the GM's own.
- Answers `{ "held", "side"?, "userId"?, "expiresAt"?, "mine", "ttlSeconds" }`. A hold
  lapses 120 seconds after its last renewal.
- 409: someone else holds it. The player is told to wait; the GM is asked whether to
  take over. 403: neither the hero's claimed player nor a Director. A renewal answered
  409 or 403 was taken over, and the window closes with nothing saved.
- A 404 means carry on with no hold. On no answer or a 5xx the level-up does not start.
- While Chronicle holds the hero, class and level sent by `PUT /entities/:id/fields`
  are held.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/levelup_hold_api_handler.go`, `internal/plugins/entities/hero_levelup_lease.go`)

#### GET /foundry-matches, GET /entities/:id/foundry-match
Which Foundry monster each creature page is. Chronicle matches a page to the monster
of the same name in the latest report, never to an actor creature sync made, and the
DM chooses on the page whose numbers play. Owner or DM access only.

**Used by:** `creature-sync.mjs`, `encounters.mjs`, `npc-stat-block.mjs`; pure parts in
`_creature-matches.mjs`

The list is `{ "data": [match], "total", "truncated", "reportedAt" }`; one page is
`{ "match": match, "reportedAt" }`. A match is `{ "entityId", "entityName", "state",
"monster"?: { "name", "pack", … }, "use"?: "foundry"|"page", "useChosen", "confirmed", "inPlay" }`.
`state` is `matched`, `suggested`, `missing`, `none` or `not_reported`.

- `matched` with `use: "foundry"`: creature sync makes and updates no actor for the
  page, and leaves one it made earlier. A fight row places a world actor of that name
  that no page made, else brings it in from the monster's compendium.
- `use: "page"`: a fight row takes only the page's own actor, made when missing, never a
  same-named monster.
- Every other state plays as if there were no matching. So does a 404 (an older
  Chronicle, or a page that is not a creature) and a 403.
- Another failure keeps the last answer in creature sync, and plays as unmatched in a fight.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/foundry_matches.go`, `foundry_matches_handler.go`)

#### POST /sync
A batch of changes and pulls in one call (at most 2000 changes). Nothing in the module
calls it.

---

### Maps

All map routes need the `maps` add-on. The module draws a Chronicle map as a
JournalEntry image page with an overlay (`MapViewerSheet`), and uses only the read
routes and the marker writes below. The drawing, token, layer and fog write routes
exist but have no caller here.

**Who sees a map.** An Owner or Scribe key sees every map. A Player key sees only
maps given to a character of theirs. Every map route answers **404** for a map the
key may not see, and **403** for a map of another campaign.

#### GET /maps
A bare array of `{id, campaign_id, name, description?, image_id?, image_url?,
player_image_url?, image_width, image_height, background_color?,
display_settings?, sort_order, created_at, updated_at}`.

- A map's handout is the item page named `Map: <name>` whose `map_id` is the map and
  whose `fields_data.chronicle_map_handout` is the same id.
- `player_image_url` is
  `/api/v1/campaigns/:id/maps/:mapId/player-image?v=<version>`. It is set, whatever the
  key's role, on a map that has a picture and either a shadow area or hex fog hiding
  part of it.
- That route answers a JPEG with the hidden areas smudged in. The version changes with
  the picture, a shadow or the fog. A failure is an error, never the original.
- An Owner key still gets the original in `image_id`. The module must point the page
  players read at the player copy only (`scripts/_map-player-image.mjs`). A missing
  field means nothing is hidden.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/map_api_handler.go` `PlayerImage`, `playerImageAPIURL`; `internal/plugins/maps/player_image_service.go` `PlayerImageVersion`)

`display_settings` is the map's own look. An absent group follows the campaign or
the default, and a value the module does not know draws as the default.

| Group | Read by the module |
|---|---|
| `frame` | `style`, `tint` |
| `pins` | `finish` (`piece` default, `enamel`, `medal`, `stamp`, `metal`, `flat`), `style` (`drop`, `seal`, `flag`, `dot`, `shield`, `tack`, `diamond`, `plaque`; used only with `flat`), `size` (`s`, `m`, `l`), `labels` (`always`, `hover`, `never`) |
| `kinds` | Per pin kind: a label (at most 30 characters) and a hex colour. Ids: `location`, `city`, `town`, `party`, `danger`, `treasure`, `quest`, `note` |
| `grid` | `type` (`none`, `square`, `hex`), `size` 10–300, `strength` 5–80 |

`open`, `draw`, `hexes`, `measure` and `picture` are also sent and not read here.
`scripts/_map-look.mjs` `resolveMapLook` saves the result on the page, so players
never need campaign settings.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/maps/display_settings.go` `FrameStyles`, `PinStyles`)

#### GET /maps/:mapId
The same map, plus `markers` when it has any the key may see.

#### GET /maps/look
The campaign's map look: `{campaign_frame, frames[], kinds[{id,label,color,icon}],
icons[{id,label,category}], default_icon}`. The module fetches it once per full sync.

- `campaign_frame` is what a map without its own frame wears: `atlas` (default),
  `arcane`, `old`, `modern`, `futuristic`, `gilded`, `blueprint`, `stone`, `verdant`,
  `illuminated`, `corkboard`, `terminal`.
- A marker `icon` is a Font Awesome class. The viewer draws any well-formed `fa-`
  class and falls back to `default_icon` (`fa-map-pin`). The marker dialog offers and
  sends only ids from `icons`; with no list, the picker is hidden and a marker keeps
  its icon.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/map_api_look.go`)

#### GET /maps/:mapId/holders
`{"holders": ["<userId>"]}`: the Players who own a character holding a line that a
Director's give recorded for this map, read fresh on every call. The handout page's
fields play no part. Owner or co-DM key only (**403**).

The module opens the map's journal for an actor's owners only when every one of them
is on this list (`_map-handout.mjs` `ownersHoldMap`). A failed read shares nothing and
takes nothing back until the next reconcile.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/map_api_handler.go` `MapHolders`; `internal/app/map_grants_adapter.go` `CurrentHolders`)

#### GET /maps/:mapId/markers, /drawings, /tokens, /layers, /fog
Bare arrays. All positions are percentages of the picture, 0–100, not pixels.

| List | Fields |
|---|---|
| `markers` | `id, map_id, name, description, x, y, icon, color, pin_category, entity_id, linked_map_id, visibility, visibility_rules, created_by, foundry_id, created_at, updated_at`, and for display `entity_name, entity_icon, linked_map_name` |
| `drawings` | `id, map_id, layer_id, drawing_type, points, stroke_color, stroke_width, fill_color, fill_alpha, text_content, font_size, rotation, visibility, visibility_rules, image_id, crop, sort_order, created_by, foundry_id, created_at, updated_at` |
| `tokens` | `id, map_id, layer_id, entity_id, name, image_path, x, y, width, height, rotation, scale, is_hidden, is_locked, bar1_value, bar1_max, bar2_value, bar2_max, aura_radius, aura_color, light_radius, light_dim_radius, light_color, vision_enabled, vision_range, elevation, sort_order, status_effects, flags, foundry_id, created_by, created_at, updated_at`. `width` and `height` are grid units; `image_path` is always a local reference |
| `layers` | `id, map_id, name, layer_type, sort_order, is_visible, opacity, is_locked, created_at, updated_at`. `layer_type` is `background`, `drawing`, `token`, `gm` or `fog` |
| `fog` | `id, map_id, points, is_explored, created_at, updated_at`. Owner key only (403). `is_explored: true` draws semi-transparent, `false` opaque |

- `visibility` is `everyone` or `dm_only`. `visibility_rules` is a JSON string of
  `{allowed_users, denied_users}`.
- `points` is an array of `{x, y}`. The module also accepts it as a JSON string.
- `drawing_type` is one of `freehand`, `rectangle`, `ellipse`, `polygon`, `text`,
  `image`; `shadow` (exactly two corner points); the lines `road`, `trail`,
  `river_route`, `sea_lane` (2 to 100 stops, a name of at most 80 characters); the
  annotations `arrow`, `highlight`, `step`, `callout`; and the diagram boxes `room`,
  `area`, `water`, `wall`, `danger`. The viewer skips a type it does not draw.

**Players' view.** The first four lists take `?audience=players`. Chronicle then
answers as a plain player with no per-user grants, whatever the key's role: hex fog,
shadow areas, Director layers, hidden tokens, per-user allow and deny lists and links
to pages or maps a player cannot open are all applied.

- It only narrows. Any other `audience` value is **400**.
- The answer carries the header `X-Chronicle-Audience: players`, exposed through CORS.
  An older Chronicle ignores the parameter, so only the header proves the filter ran.
  The module never takes a 200 alone for it.
- The module writes positioned items into the flags players read only from these
  answers. With no such answer, a hex map, or a map not known to be square, gets none,
  and a square map is filtered by the module's own rules, which also run on a filtered
  answer (`MapSync._refreshSubResources`, `_scheduleTokenFlags`).

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/map_api_handler.go` `mapViewer`, `internal/middleware/cors.go`)

#### POST /maps/:mapId/markers
Scribe or above. Fields: `name` (required), `description`, `x`, `y` (0–100), `icon`,
`color` (hex), `pin_category` (a kind id), `entity_id`, `linked_map_id`, `visibility`
(default `everyone`), `visibility_rules` (Owner only), `foundry_id`. A bad value is
**422**.

Answers **201** with the marker, or **200** with the existing one when that
`foundry_id` is already on the map, so a retry never makes a second marker.

#### PUT /maps/:mapId/markers/:markerId
Partial update (see "The partial-update contract"). Answers **204**. An optional
`expected_updated_at` that is out of date is **409**; the module does not send one.
`{"foundry_id": null}` unpairs a marker.

#### DELETE /maps/:mapId/markers/:markerId
Answers **204**. `expected_updated_at` is optional, as query or body. A Scribe may
delete only their own markers.

---

### Calendar

All calendar routes need the calendar add-on and act on the campaign's default
calendar. With no calendar, or one the key may not see, they answer **404**.

**Retired routes** answer `410 {"error":"calendar_route_retired"}` and the module
calls none of them: `POST /calendar`; `GET /calendar/world-state`; `GET` and `PUT
/calendar/event-categories`; `PUT` of `settings`, `months`, `weekdays`, `moons`,
`eras`, `seasons`, `cycles`, `festivals` and `weather`; `POST /calendar/advance` and
`/advance-time`; `GET /calendar/export`; `POST /calendar/import`. Weather is set per
day in Chronicle, and calendars travel in the campaign export.

**The blackout guard.** Only a 503 whose `error` is `calendar_rebuilding` pauses the
module's calendar pushes. Current Chronicle never sends it; the guard is for older
servers.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/routes.go`, the calendar group)

**Players' view.** The date, events, weather, day-weather and place-weather reads take
`?audience=players`, and so does `GET /calendar`. Chronicle then answers as an
anonymous player sees it, whatever the key's role: hidden moons, secret eras and
GM-only, per-player and unannounced events are left out.

- Every such answer except `GET /calendar` carries `"audience":"players"`, also on an
  empty `{}`.
- An older Chronicle ignores the parameter. Without the echo the module leaves moons,
  era, events and weather out of the players' snapshot
  (`CalendarSync.publishPlayerSnapshot`).

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/calendar_api_handler.go` `readViewer`)

#### GET /calendar
The calendar with everything on it:

- `id, campaign_id, mode` (`fantasy` or `reallife`), `name, description, epoch_name,
  is_default, visibility, visibility_rules, sort_order, hemisphere, created_at,
  updated_at`
- `current_year, current_month, current_day, current_hour, current_minute`
- `hours_per_day, minutes_per_hour, seconds_per_minute, leap_year_every,
  leap_year_offset, month_starts_new_week, forecasts_enabled, ask_when_day_passes`
- `tracks_real_time`: the stored flag only. Read the working answer from
  `GET /calendar/date`.
- `months [{id, name, days, sort_order, is_intercalary, leap_year_days}]`
- `weekdays [{id, name, sort_order, is_rest_day}]`
- `moons [{id, name, cycle_days, phase_offset, color, hidden_from_players, …}]`
- `seasons [{id, name, start_month, start_day, end_month, end_day, color, …}]`
- `eras [{id, name, start_year, end_year?, color, sort_order, …}]`
- `event_kinds [{id, slug, name, icon, color, sort_order, …}]`
- `cycles [{id, name, cycle_length, type, sort_order, entries}]`
- `festivals [{id, name, month?, day?, after_month?, sort_order, …}]`
- `weather`, `sky_land`, `era_look`, `sun`
- `sky_seasons [{season, start_month, start_day, end_month, end_day}]`: when the land behind
  the sky wears its `autumn` or its `winter`; absent where it is always warm
- `sky_place {id, label, when?, weather?, event?}`: the sky the party's place always has,
  absent for the world's own; like `sky_now` below it changes only what the sky draws
- `sky_now {label, weather?, event?, moons?, hour?, minute?, ends_at}`: the sky the Director
  is showing everyone right now, absent when none. It changes what the sky draws, never
  the date or the weather, and the sky drops it by itself after `ends_at`

`GET /calendars` answers `{data, total}` with every calendar the key may see; the
module does not call it.

#### GET /calendar/date
```json
{
  "mode": "fantasy", "year": 1492, "month": 1, "day": 15, "hour": 14, "minute": 30,
  "tracks_real_time": false,
  "current_season": { "id": 1, "name": "Winter", "color": "#a0c4ff" },
  "current_era": { "id": 1, "name": "Dale Reckoning", "start_year": 1, "color": "#6366f1" },
  "current_moon_phases": [
    { "moon_id": 1, "moon_name": "Selûne", "phase_name": "Full Moon", "phase_position": 0.5, "phase_icon": "moon" }
  ],
  "current_weather": {
    "preset_id": "rain", "preset_label": "Rain", "icon": "cloud-rain", "color": "#6b9bd2",
    "temperature_celsius": 12.0,
    "wind": { "speed_kph": 25.0, "speed_tier": "moderate", "direction": "NW", "direction_degrees": 315 },
    "precipitation": { "type": "rain", "intensity": 0.6 },
    "zone_id": "temperate", "zone_name": "Temperate", "description": "Steady rainfall"
  }
}
```

- The four `current_*` values are worked out by the server and may be null or absent.
- `tracks_real_time` is true only when `mode` is `reallife` and the flag is on. Read it
  as `=== true`; an older Chronicle leaves it out.
- While it is true, dates are read-only: the module skips every date push, checks again
  before each one, and shows one GM notice per session
  (`scripts/_realtime-date-guard.mjs`). Pulls and events go on.
- A read with a key records that Foundry has seen this date.

#### PUT /calendar/date
`{year, month, day, hour, minute}`, an absolute value. Owner only (**403**). A calendar
that tracks real time is **422**, which the module treats as the read above. It never
retries a 400, 403 or 422, and shows one notice. Answers `{status, year, month, day,
hour, minute}`.

#### POST /calendar/date/confirm
`{year, month, day}`, **204**. Says that Foundry applied a pulled date to a local
calendar, where the date read says only that it was fetched. A signed-in web session is
refused (403); only a key may call it.

The module sends it only after applying a date to a Foundry calendar. No Foundry
calendar is connected, so nothing calls it yet (TODO(#95)). A 404 or 405 means an older
Chronicle; any failure is logged quietly and dropped.

#### Lists and structure
- `GET /calendar/seasons`, `/moons`, `/eras`, `/cycles` and `/festivals` each answer
  `{"data": […]}`.
- `GET /calendar/structure` answers `{id, name, mode, hours_per_day,
  minutes_per_hour, seconds_per_minute, epoch_name, months, weekdays,
  leap_year:{every, offset}}`.

#### GET /calendar/events
Query `year` and `month`; without them, the current month. Answers `{data, total}`.
There is no filter by page. The module asks one month at a time: the current year ±1
for journal sync, the current month ±1 for its own calendar window.

An event has:

- `id, calendar_id, entity_id, name, description, description_html, payload, all_day,
  color, icon, tier, status, outcome, announced, created_by, created_at, updated_at`
- `year, month, day, start_hour, start_minute, end_year, end_month, end_day, end_hour,
  end_minute`, and `moved_from_year`, `_month`, `_day`
- `is_recurring, recurrence_type, recurrence_interval, recurrence_end_year`, `_month`,
  `_day`, `recurrence_max_occurrences, recurrence_day_of_week, recurrence_rule`
- `visibility` (`everyone` or `gm-only`), `visibility_rules`
- `kind_id, kind_name, kind_slug, kind_icon, kind_color, entity_name, entity_icon,
  entity_color`
- `occurrences [{year, month, day, skipped?, moved_from?}]` on a repeating event, and
  `occurrences_truncated`. The module expands these
  (`_calendar-view-model.mjs` `expandOccurrences`).

`GET /calendar/events/:eventId` answers one event.

#### POST /calendar/events
**201** with the event. Takes the writable fields above, `kind_id`, `announced`, `tier`
and `visibility_rules` included; `visibility` may be sent as `gm-only` or `gm_only`.
There is no `category` field.

The module's own calendar sends `name` (cut to 200 characters), `year`, `month`,
`day`, `all_day`, `start_hour` and `start_minute` when timed, and `visibility`.

#### PUT and DELETE /calendar/events/:eventId
`PUT` is a partial update (see "The partial-update contract") and answers
`{"status":"ok"}`. An event the key cannot see is 404; a visibility change it may not
make is 403. `DELETE` is Owner only and answers 204.

The module calls neither. A future push of a Foundry note edit must send only the name,
the date and the body (`tools/test-partial-put-contract.mjs`).

#### Weather reads
| Route | Answer |
|---|---|
| `GET /calendar/weather` | The party's weather today, shaped as `current_weather` above, or `{}`. Used for every scene that follows the party |
| `GET /calendar/weather/days?year=&month=` | `{data, total}` of that month's day readings: the weather fields plus `year, month, day, source, place?`. Below the Director, only days up to today |
| `GET /calendar/weather/place/:entityId` | `{date, party_here, reading?, region_id?}`: today's weather at a page, from the region whose climate covers it or the world's |

- `extras` (`{"lightning":true,"dark":true}`, each left out when off) comes from an
  owner's own kind of weather: on the weather itself in the first route, inside
  `reading` in the third. The module flashes lightning and darkens the frame.
- `look` (`{"like":"sandstorm","effect":"dust-wall","tint":"#a03020"}`, `effect` and `tint`
  left out when not picked) is how the sky draws an owner's own kind: on every weather
  above that is one. The module hands it, with `wind`, to its copy of Chronicle's sky.
- A place's `reading` is absent when there is none. `region_id`, the zone and the lock
  are in the GM's view only. With `audience=players` there is a reading only when the
  party's weather today is that place's.
- The place route is 404 when the page is not in the campaign.
- `scene-weather.mjs` sends players only an answer that carries the echo.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/calendar_api_handler.go` `GetWeather`, `GetPlaceWeather`; `internal/plugins/calendar/place_weather.go` `PlaceWeatherNow`)

---

### Media

#### POST /media
Multipart form with `file` and an optional `usage_type`: `attachment` (default) or
`entity_image`. `token_loop` is refused (**400**), and the module never uploads a loop.
A file may be 10 MB by default (the server's `MAX_UPLOAD_SIZE`), the whole body 11 MB. Answers **201** with the media object.

#### GET /media/:mediaId
Scribe or above; anyone else gets 404. The media object is `{id, campaign_id,
uploaded_by, original_name, mime_type, file_size, usage_type, url, thumbnail_url,
thumbnails, created_at}`.

- `url` is a signed link that lasts 15 minutes. A saved one would expire, so the module
  copies the file into the world (`scripts/picture-store.mjs`).
- `?audience=players` answers only for a file any player could open with their own
  session, with `"audience":"players"` in the answer, and 404 otherwise. The module
  sends players no link when the echo is missing.

**Token loops.** A loop has `usage_type` `token_loop`, `mime_type` `video/webm` and a
signed `/media/loops/<id>?expires=…&sig=…` link. Chronicle serves loops only on that
route, never at `/media/<id>`, as exactly `Content-Type: video/webm`, at most 2 MiB
(2,097,152 bytes), starting with the bytes `1A 45 DF A3`. The module checks every one of
these and that the link is on the `apiUrl` host; if any check fails, the token keeps its
still picture (`PictureStore._copyLoop`).

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/media_api_handler.go` `GetMedia`, `apiMediaFileResponse`; `internal/plugins/media/player_audience.go`, `signed_url.go` `SignFile`, `webm_loop.go`, `handler.go` `ServeLoop`)

#### DELETE /media/:mediaId
Owner only (403). Answers 204.

#### Token fields in `fields_data`
Read for creatures and heroes (`scripts/_creature-pictures.mjs`,
`scripts/_hero-pictures.mjs`). The media ids must be this campaign's, and the module
ignores one that is not a 36-character UUID.

| Key | Meaning |
|---|---|
| `token_image` | Media id of the still token, never a loop |
| `token_loop` | Media id of the moving token |
| `token_motion` | `moving` or `still`; absent means still. A loop is used only with `moving` |
| `framed_image` | Media id of the page picture's framed copy, which hover art prefers |
| `token_framing`, `token_source` | The token maker's own state (`token_framing` at most 2,048 bytes); not read |
| `token_effects` | The page's looks for what its abilities cause, below |

`token_effects` is `{"<ability key>": {"<condition>": "<look>"}}`, at most 80 abilities.

- The key is the ability's name in lower case, runs of spaces made one, at most 80
  characters.
- Conditions and looks are lower-case slugs (`^[a-z][a-z0-9-]{0,23}$`). A look the
  module does not know is not drawn.
- Two reserved names set how a hero's effects are drawn: `style` (`ember`, `hallowed`,
  `grave`, `wild`, `void`) and `shape`. The key `*` is the hero's style for every ability.
- Sync copies the whole map to the actor flag `effectLooks`.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/entities/token_fields.go`, `token_effects.go`; `internal/plugins/campaigns/hero_styles.go`)

#### GET / (the campaign)
`GET /api/v1/campaigns/:id` answers `{id, name, slug, description, is_public,
created_at, updated_at, effect_looks?, table_rules}`. The module reads `effect_looks` and
`table_rules` on every connect (held pulls included) and on each `effect_looks.changed` or
`table_rules.changed`, into the world settings `effectLooks` and `rideRule`. `effect_looks`
is absent when the owner chose nothing. `table_rules` is always sent by a Chronicle that
has Game & features > Table rules: `{ride_same_size: bool}`, true when a mount may carry a
rider of its own size (the book says it must be bigger). An older Chronicle sends none and
the setting stays as it is.

`PUT /table-rules` `{ride_same_size: bool}` saves a GM's change to the module's Riding
setting back to Chronicle (owner key; a missing field is a 400). It answers the stored
`{ride_same_size}`. On a refusal the module puts the setting back to Chronicle's rule.

A creature page's `fields_data.rideable` is the mount mark: `true` or absent. It is a core
key no category declares, so `PUT /entities/:id/fields` takes it on any page (false is
stored as absent; anything else is a 400). The module copies it to the actor flag
`rideable` on every creature pull and saves the Director's saddle button with
`PUT /entities/:id/fields {fields_data: {rideable: true|null}}`. An older Chronicle
refuses the key as undeclared; the flag then holds in that world only.

| Key | Meaning |
|---|---|
| `defaults` | Condition to look; `style` is the campaign's style |
| `offered` | Condition (or `style`, `shape`) to the looks players may pick. Absent offers every look, an empty list none |
| `abilities` | Ability key to condition to look, at most 400 |
| `kinds` | `weapon`, `magic`, `psionic` or `other`, to condition to look. Ranks below an ability's own look and above a guess from its name. The module takes the kind from the ability's keywords |
| `no_guess` | True turns off guessing a restrained look from the ability's name |
| `token_frame` | Chronicle's default token frame; not read |

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/api_handler.go` `GetCampaign`; `internal/plugins/campaigns/effect_looks.go`, `table_rules.go`)

#### Stand-in picture (`standin`)
An entity in `GET /entities` and `GET /entities/:id` may carry `standin` when its page
has no `image_path` of its own. Only public tags and fields count, whatever the key's
role, because the module saves the stand-in where players see it. Absent means none.

- `{"image_path":"<media id>", "tag":"<name>", "others":["<name>"]}`: the first of the
  page's tags, in the page's order, that has a picture. `others` names later ones.
- `{"image_path":"", "tag":"", "figure":"<name>"}`: on an NPC or creature page with no
  such tag, one of the drawn silhouettes.

The module uses a stand-in only after the page's own art and token, replaces it freely,
and never pushes it back. It accepts only figure names in `STAND_IN_FIGURES`, drawn from
its own copies in `assets/standins/`.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/stand_in.go`; `internal/plugins/entities/stand_in.go`, `drawn_stand_in.go`)

---

### Shops

These routes need the Armory add-on. A shop that is missing, hidden from the key or not
a shop is **404**. Has Item lines come from the relation routes above.

#### GET /armory/shops/:entityId/room
```json
{ "layout": { "...": "the saved room, or null to generate one" },
  "goods": [ { "id": 7, "relationType": "sells", "targetEntityId": "item-uuid",
               "targetEntityName": "Rope", "metadata": { "price": 1, "currency": "gp", "quantity": 3 } } ] }
```
`goods` are the `sells` relations a plain player can see, whatever the key's role: no
`dmOnly` rows and no items hidden from players. The room may be shown to every player.

#### GET /armory/shops/street?audience=players&shop=
```json
{ "open": true, "truncated": false,
  "shops": [ { "id": "uuid", "name": "The Gilded Anvil", "url": "/campaigns/…",
               "townId": "uuid", "townName": "Harrowgate", "saved": true, "front": { "...": "the storefront" } } ],
  "looks": { "town-uuid": { "place": "city", "weather": "rain", "hour": "dusk", "follow": true } } }
```
- Answers as the key's own viewer, or with `audience=players` as any player sees it, so
  that answer may go to every player.
- `shop` keeps that shop, the dealers beside it and its town's look. One the viewer can't
  see leaves `shops` empty.
- An older Chronicle answers 404.

#### GET /armory/shops/:entityId/buyers?actingUserId=
`{"downtimeOpen": true, "canBuyNow": true, "buyers": [{"id": "char-uuid", "name": "Brin", "moneyKey": "gp", "money": 50}]}`

#### POST /armory/shops/:entityId/buy
`{"actingUserId": "member-uuid", "buyerEntityId": "char-uuid", "items": [{"relationId": 7, "quantity": 2}]}`

- At most 50 lines, quantity 1 to 99 and 32 KB in all. Prices come from the listing,
  never from the body.
- Bought: `{"status": "bought", "spent": 6, "currency": "gp", "moneyLeft": 44}`.
- A player while downtime is closed: `{"status": "requested"}`. The basket waits for the
  GM on Chronicle's Stashes page and nothing is charged. `canBuyNow` is false then.
- Refusals: 400 (empty basket, no coin field, a Wealth sheet, not enough coin, mixed
  currencies), 403 (not their character), 404 (shop or good hidden), 409 (prices
  changed, or the item could not be added).

`actingUserId` follows the rule under Stashes.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/shop_api_handler.go`; `internal/plugins/armory/shop_buy_model.go`)

---

### Encounters

Read-only for the Encounters tab (`encounters.mjs`). Owner or co-DM key only (403).

#### GET /encounters
Query `q` (matches the encounter's or its page's name) and `limit` (default 50, max
100). Answers `{data, total}`, ready encounters first, then the most recently changed.
A row is `{id, page:{id,name}, name, ready, creatureCount, updatedAt}`.

#### GET /encounters/:encounterID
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

- `entityId` is the creature's page, or `""` for one typed by name. `count` is how many
  copies the row stands for. `group` is `A` to `H`, or empty.
- `start` is `seen`, `hidden` or `later`. The module reads anything else as `later`,
  which places nothing.
- `when.kind` is `manual`; `stamina` (`row`, `percent` 1–99: due when that row's lowest
  placed token is at or below it); or `round` (`round`, 2 or later: due from the start
  of that round).
- `forms[].form` is a form id from the creature's page, `""` for its first form. `how` is
  `quiet`; anything else reads as `reveal`.
- The module drops a reference to a row the encounter does not have, and a stage left
  with nothing to do (`_encounter-stages.mjs` `parseStages`).

Also sent and not read here: `kind`, `showCount`, `versions`, `shows`, `picked`.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/encounter_api_handler.go`; `internal/plugins/encounters/model.go`)

---

### Stashes

Moving items and money between characters and stashes. Needs the Armory add-on. The
module asks `GET /stashes/downtime` once per session; when it is refused because the
add-on is off or Chronicle is older, Stashes is not offered.

JSON is camelCase, money is a number in whole currency units, and ids are strings (a
stash id may arrive as a number).

**Acting member.** Every call may carry `actingUserId`, the Chronicle user id of a
current member (404 otherwise): in the query on GET, in the body on POST and PUT.

- The call then runs under that member's role and rules, so it only ever narrows what
  the key may do.
- Only an Owner key, or the key of a member with DM access, may name someone else
  (**403**).
- The module sends it only when relaying for a player, and must take the member from the
  Foundry user id the socket layer attached to the request, never from the request body.

| Method | Path | Notes |
|---|---|---|
| GET | `/stashes/view?characterId=` | `{downtimeOpen, canApprove, character:{id,name,moneyKey,money,items:[{itemId,name,quantity}]}, stashes:[{id,name,money,items}], destinations:[{kind,id,name}]}`. `characterId` is the page id. `moneyKey` is empty when the system has no money field |
| POST | `/stashes/moves` | `{kind:"item"\|"money", itemId, quantity, amount, from:{kind,id}, to:{kind,id}}`, ends `character` or `stash`. An item sends `itemId` and a whole `quantity`; money sends `amount`, at most two decimals. Answers `{status:"applied"\|"pending", move}`. 403 not your character, 404 unseen stash, 409 not enough or not possible |
| POST | `/stashes/give` | `{characterId, itemId \| mapId, quantity}`. Owner only. Exactly one of the two ids; a map goes as its handout item, made once per map. `quantity` defaults to 1. Answers `{move, itemId, itemName, characterName}`; the Has Item line arrives as a relation message |
| GET | `/stashes/history?characterId=` or `?stashId=` | Exactly one of the two (400). `{history:[line]}`, newest first, at most 50 |
| GET | `/stashes/requests` | `{requests:[line]}`, waiting ones only. The member must be able to approve |
| POST | `/stashes/requests/:moveId/approve`, `/decline` | The member must be able to approve. Answers `{status, move}`: `applied`, `declined` or `failed` |
| GET | `/stashes/downtime` | `{open}` |
| PUT | `/stashes/downtime` | `{open}` (400 when missing); approvers only. Answers `{open, applied?, failed?}`. Not called by the module |

- A **move** is `{id, kind, itemId, quantity, amount, from, to, status, reason,
  requestedBy, decidedBy, createdAt}`.
- A **line** is a move plus `itemName, fromName, toName, requesterName, summary`. A sheet
  money edit has the same character at both ends.
- The module accepts `{history}`, `{requests}`, `{data}` or a bare array
  (`scripts/_stash-model.mjs`).
- Only the active GM's client answers players, posts request cards and refreshes actors.
  Replies to players travel encrypted on the module socket. A refresh deletes a Foundry
  item only when an applied move took it from that character.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/stash_api_handler.go`, `internal/plugins/armory/stash_api.go`)

### Quests

Quest boards and quest sheets. Owner or co-DM key only (403). The active GM's client
reads for players and must always add `?audience=players`, which answers what a plain
player would see. Pay and give also need the Armory add-on.

| Method | Path | Notes |
|---|---|---|
| GET | `/quests/homes` | `[{kind:"category"\|"page", id, name?}]`, categories first. `id` is the entity type id as a string, or the page id; only pages carry `name`. For players, pages they may not open are left out |
| GET | `/quests/boards?category=<typeId>` or `?page=<entityId>` | Exactly one of the two (400). `{canManage, me, looks:{board, ledger}, boards:[{id, name, who, canChange, fill, full?, items}], mapsOn, places?}`; items below |
| GET | `/quests/:entityID` | One quest sheet, below |
| PUT | `/quests/:entityID` | Partial: `{version, …changed fields}`; `steps` is sent whole. **409** when `version` is out of date (the module reloads). Answers the DM view. Body at most 256 KiB |
| GET | `/quests/party` | `[{id, name, player?, imageUrl?}]`, who rewards can go to. DM only: `audience=players` is 403, and the module never relays it |
| POST | `/quests/pay` | `{characterId, amount, reason, questId, rewardId}`, `amount` in the sheet's main unit, two decimals, 0.01 to 1,000,000. One character per call |
| POST | `/quests/give` | `{characterId, itemId, questId, rewardId}`: one item to one character. Answers `{itemName, characterName}` |

**A board item** has `id, kind, x, y, w, r` (percentages and degrees), `mine`, `byDm`,
`ownerName`, `ownerInitial`, and by kind:

- `notice`: `questId, title, kicker, blurb, reward, status, hasSheet?, daysLeft?, auto?`
- `note`: `text`
- `page` or `map`: `entityId` or `mapId`, `name, typeName, url?, concealed?, imageUrl?`.
  `imageUrl` is a Chronicle-relative link, signed so that Foundry can load it without a
  session. A concealed page carries no name or id.
- `string`: `from, to`
- In the DM's view only: `hidden`, and `unseen`, which says why players cannot see a piece
  the board shows (`page`: the page is hidden; `notice`: the notice is hidden).

**A quest sheet**, DM's view: `{canEdit, version, notice, status, handedOut,
steps:[{id,text,done,shown}], rewards:[{id,kind,text,amount,entityId,name}], foes, links,
paid, mapId, mapName, layout, looks, mapsOn, dueCalendar, due}`.

Players' view: `{canEdit, notice` (null when hidden)`, status, handedOut, steps:[{text,
done}]` (shown ones)`, hiddenSteps, showTag, layout, looks, map, due:{label, daysLeft, …}}`.

`status` is `not_started`, `active`, `done` or `failed`.

The module reads the quest again, leaves out what `paid:[{rewardId,characterId,amount?}]`
already holds, then sends hand-outs one at a time. One that worked, or got no answer and may
have worked, is not sent again; only a 4xx is. With `questId` and `rewardId` Chronicle
records the step in `paid` before it pays, and answers `{alreadyPaid: true}` for one it
already recorded; an older Chronicle ignores both and pays. Recording moves the quest's
`version` on, so the module reads the quest again. It then saves the quest with
`handedOut: true`, and
`status: "done"` when asked.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/quest_api_handler.go`, `internal/app/quests_api_adapter.go`, `internal/plugins/quests/model.go`)

### Crafting

A hero's crafting and the spoils tray, for the Satchel's Crafting tab. Needs the
Crafting add-on. The module asks `GET /crafting/spoils` once per session and shares a
definite answer in the world setting `craftingAvailable`; any other failure leaves the
stored answer alone. The tab runs Chronicle's own block
(`vendor/chronicle/crafting_block.js`), so answers are what that block reads.

**Acting member.** As for Stashes; on DELETE it goes in the query. A player reads and
works only on characters they claimed (404 for any other). The server rolls every die.
Only the Owner or a co-DM reads the tray or ends a fight (403). Bodies are at most
32 KiB.

| Method | Path | Notes |
|---|---|---|
| GET | `/crafting/characters/:entityId` | One hero: `{character, pack, projects, recipes, benches, settings, spoils, director, party, try?, …}` |
| POST | `/crafting/characters/:entityId/projects` | `{recipeId, picks:{"<slot>":"<itemId>"}, use?:{"<slot>":[{id, n}]}}`; `use` names remembered copies to put in first. **201** with the project. 422 when a pick is missing or wrong |
| POST | `/crafting/projects/:projectId/roll` | `{work, bench, version}`. `work` is `clean`, `botched`, `steady`, or `skipped` for a roll without the bench; `bench` is `""` or a bench id. Answers `{project:{status, name, makes, hero, version, …}, dice, total, finished, made?, …}`. 409 when `version` is out of date or no roll is ready; 422 for a bad `work` |
| DELETE | `/crafting/projects/:projectId` | Sets the project aside (204). 409 when it is already over |
| POST | `/crafting/projects/:projectId/help` | `{characterId, version}`: the hero helping, on a party member's project. Answers as `roll`. Once per hero, project and respite (409) |
| POST | `/crafting/characters/:entityId/experiment` | `{items:[{itemId, qty}]}`, at most 6 things and 20 of each (422). Answers `{outcome, recipe?, recipeId?, hint?, learned?, party?, cost, used, back}`; `outcome` is `found`, `close` or `nothing`. 409 when the hero has tried since the last respite |
| POST | `/crafting/characters/:entityId/break-down` | `{recipeId, copy}`; `copy` is a remembered copy's id, 0 for a plain one. Answers `{item, back, notes}` |
| GET | `/crafting/spoils` | The Director's tray, with the drop lists the fight prompt shows: `drops[{pageId, page, alsoName, lines[{itemId, mode, qty, study}]}]`, `items[{id, name}]` |
| POST | `/crafting/spoil-lines/:lineId/take` | `{characterId}`. Answers `{hero, item, got, qty, dice?, total?, tier, …}`; `dice` is there for a harvest test. 409 when someone took it first; 422 while the find is unidentified |
| POST | `/crafting/spoil-lines/:lineId/study` | `{characterId}`. Answers `{hero, dice, total, tier, known, lost?, item?, …}`. 409 when the hero studied it since the last respite |
| POST | `/crafting/fights` | `{name, encounterId?, creatures:[{pageId, name, down, copies}]}`. Answers `{lines, spoils}` |

- The module sends one `/crafting/fights` per confirmed prompt and must never retry a
  failed one: without `encounterId` each call drops again.
- `encounterId` is the one planned encounter the fight ran, left out for none or several.
  Within 12 hours of that encounter's spoils dropping, Chronicle drops only the copies
  past those already in.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/crafting_api_handler.go`, `internal/app/crafting_sync_adapter.go`, `internal/plugins/crafting/spoils.go`, `projects.go`, `turns.go`)

### Cut scenes

A scene the Director shows from Chronicle also plays for viewers in Foundry (see
`cutscene.foundry`), who can watch it again from the Satchel until its window closes.
Needs the `cutscenes` add-on and an Owner or co-DM key (403). The module reads whether
the add-on is on from `GET /addons` on each connect, into the world setting
`cutscenesAvailable`.

For both routes the module must name only the member the asking Foundry user is matched
to (`userMappings`, looked up by the socket's sender id), never one named in the request.

#### GET /cutscenes/showings?user=<chronicleUserId>
That member's showings still in their window, newest first: `{"data":[{showingId, name,
shownAt, rewatchUntil, scene, holding?, released?, answers?}],"total":N}`.

- `holding` is true while the showing waits on the Director at a moment. `released` lists
  the moments let go.
- `answers` are that member's own: `[{moment, way, text}]`, and for a roll also `total,
  tier, crit, line`.

#### POST /cutscenes/showings/:shid/moments/:m/answer
One viewer's answer at moment `m`.

- `{user, way:"write", text}`, 1 to 280 characters.
- `{user, way:"director"}`: leave it to the Director.
- `{user, way:"roll", total, crit}`, for a moment that asks for a roll: the total of the
  player's own Draw Steel test (a whole number, -100 to 100) and whether its two d10s made
  19 or 20.

Answers `{moment, way, text}`, or for a roll `{moment, way:"roll", total, tier, crit,
line}`. A roll already made is answered again, not replaced. Refusals carry a `message` a
player may read: 404 when `user` is not a viewer; 409 when the moment is let go or not
reached, the showing has stopped, someone else is answering, or the answer was already
decided; 400 for an empty, over-long or unoffered answer.

**A scene** is `{id, name, background:{kind, seconds, params, in?}, overlays:[{kind, at,
seconds, params}], text:[{say, at, seconds, style, layout?, in?, out?}], moments?:[{at,
ask, ways:[{kind}], to?, roll?:{test, difficulty, picks}}], ending:{kind, after?, wait?}}`.

- A moment never carries the Director's note. `test` is `might`, `agility`, `reason`,
  `intuition` or `presence`; `difficulty` is `easy`, `medium` or `hard`. The scene never
  carries the tiers' lines; only the answer does.
- The module hands the scene to Chronicle's own engine
  (`vendor/chronicle/cutscene_engine.js`), which draws nothing for a kind it does not know
  and sets `say` as text, never markup.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/cutscene_api_handler.go`, `internal/plugins/cutscenes/model.go`, `answers.go`, `service_moments.go`)

### Page trackers

#### GET /trackers/board[?user=<chronicleUserId>]
Owner or co-DM key only (403). Without `user` it is the Director's full view; with it,
exactly what that member may see (404 when not a member).

`{"data":[{"page":{id,name},"trackers":[{id, kindId, name, shape, visibility, value, min,
max, steps:[{name, text}], bands:[{at, text}], now, logCount, canChange, players?,
alsoSeenBy?, layoutKeeps?}]}],"total":N}`

- `shape` is `count`, `steps` or `clock`. For `steps`, `value` is the index of the current
  step; a clock's `max` is its number of segments. `min` and `max` are null when
  unbounded.
- `visibility` is `directors`, `everyone` or `players`. `now` is the value in words.
- `layoutKeeps` comes to a Director only: the page's layout keeps its trackers, so no player
  sees this one whatever `visibility` says.
- The module reads an unknown shape as a count and an unknown visibility as `directors`.
- For a player, the GM's client asks for the member the sender is matched to. It rebuilds
  the answer from `name, shape, visibility, value, min, max, steps, now` only and must drop
  every `directors` tracker, whatever the answer holds.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/trackers_board_api_handler.go`, `internal/plugins/trackers/model.go`)

### What players have worked out (Mysteries)

#### GET /worked-out?user=<chronicleUserId>
Owner or co-DM key only (403). `user` is required (400). Exactly what Chronicle's "What we've
worked out" block shows that member, by their own role.

`{"data":[{"heading", "lines":[{"body", "page"?, "at"}]}]}`

- `page` is a page's name, and only when that member can open it.
- 404 for anyone who is not a member, and when the Mysteries add-on is off; an older
  Chronicle answers 404 too. The module clears the player's panel on any of them.
- There is no count of what is still hidden, and the module must not invent one.
- For a player, the GM's client asks for the member the sender is matched to and seals the
  answer to that player's one-off key. It is kept in memory only.

Re-verify by: 2027-04-02 (Chronicle `internal/plugins/syncapi/worked_out_api_handler.go`, `internal/app/sync_worked_out.go`)

### What a character may say in passing

Owner or co-DM key only (403). There is no `?user=`, and the module never asks for a player. An
older Chronicle answers 404 and the module then offers nothing.

| Route | Answer |
|---|---|
| `GET /sayings?pages=<id>,<id>` | `{"pages":[{entityId, way, sayings:[{id, line, moment, once, said, lastSaid?}]}]}`; at most 100 pages a call (400), and a page with nothing is left out |
| `POST /sayings/:id/said` | 204, one more time said; 404 when the line is gone |

- `line` is plain text. Foundry draws a bubble as HTML, so the module escapes it.
- `moment` is `any`, `near` or `fight`. `once` with `said` above 0 is used up. `way` is how the
  character speaks: `near` (a hero walks past, and now and then), `overheard` (the same, and the GM's
  client sends each player only the words their heroes are close enough to catch) or `press` (only
  when a Director presses a line). Anything else reads as `near`.
- The list is the Directors'. Players' clients are sent one line at a time, as it is said.

Re-verify by: 2027-04-02 (Chronicle `internal/plugins/syncapi/sayings_api_handler.go`, `internal/plugins/sayings/model.go`)

### A talk with an NPC

Owner or co-DM key only (403). Every route answers 404 when the campaign's game system has no
negotiation rules, and an older Chronicle answers 404 too. The module then offers no talk.

| Route | Answer |
|---|---|
| `GET /talk` | `{"entityId"}`: the page of the talk that is on, or `""` |
| `GET /talk/player?user=` | That member's view |
| `POST /talk/hand?user=` `{"hero","up"}` | That member's view |
| `POST /talk/roll?user=` `{"ask","stat","skill"}` | `{"roll":{dice,stat,statValue,skill?,skillValue?,total},"row","words","talk"}`. Chronicle throws the dice |
| `GET /talk/npc/:eid` | The Director's view, whether or not the talk is on |
| `POST /talk/npc/:eid` `{"rev","do",...}` | The Director's view after one move; 409 when `rev` is old |
| `POST /talk/npc/:eid/start` `{"showHidden"}` | The Director's view |
| `POST /talk/end` | 204 |

- `?user=` is required on a player's route (400) and refused on the Director's (400). A member is
  always answered as a player, whatever their role.
- A member's view is `{"on":false}`, or `on, name, short, link?, picture?, near, candle, manner, over?,
  known?:[{name, offends?, text}], heroes?:[{id, name, hand}], ask?:{id, hero, reading?,
  stats:[{key, label, value}], skills?:[{name, talking}], skillValue?, rows:[{range, words}]}`. The
  module passes on those fields only, and drops `link`.
- The Director's view is drawn by Chronicle's own `npc_talk_view.js`; the module reads only
  `entityId` and `picture` from it.
- `picture` is a path on the Chronicle host, `/talk-pictures/<campaign>?...`. It needs no sign-in,
  lasts 15 minutes, and Chronicle checks at every fetch that the talk still shows it to that member.
  It differs at every read, so the module keeps the one on screen while `npc` and `v` are the same.

Re-verify by: 2027-04-02 (Chronicle `internal/plugins/syncapi/talks_api_handler.go`, `internal/plugins/talks/view.go`, `internal/plugins/talks/picture_link.go`)

### Montage tests

Montages run in Foundry against a Tests block on a page (`scripts/montage.mjs`). Owner or
co-DM key only (403). The GM's client counts the players' rolls.

| Method | Path | Notes |
|---|---|---|
| GET | `/tests` | `{"data":[Test],"total":N,"truncated":bool}`. The module lists only `kind` `montage` |
| GET | `/tests/:testID` | One `Test`: `{id, page:{id,name}, name, kind, shown, needed, limit, successes, failures, results:[{id,label,on}], recorded, rolls:[{hero,what,total,result,side,at}], offer, version, updatedAt}` |
| POST | `/tests/:testID/tally` | `{"side":"success"\|"failure","step":1\|-1,"version":N,"roll":{hero,what,total,result}?}`. Answers the new `Test`. 400 without `version`; **409** when it is out of date, and the module reads again and tries once more. A roll is logged only when the count moved; the newest 60 are kept |
| POST | `/tests/:testID/record` | `{"result":"<result id>","reset":bool,"version":N}`. Records the ending; `reset` clears the count and the rolls |

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/tests_api_handler.go`, `internal/app/sync_tests.go`, `internal/plugins/pagetests/model.go`)

### Respite

The DM Screen's respite, taken from Foundry (`scripts/respite.mjs`). Owner or co-DM only
(403). 404 when Chronicle is older or the campaign's game system has no respite.

| Method | Path | Notes |
|---|---|---|
| GET | `/dm-screen/respite` | What it would do: `{"heroes":[{id,name,changes:[string]}],"projects":N,"has_projects":bool,"days":N,"date_label"}`. `changes` are lines for the GM, such as `Stamina 12→34` |
| POST | `/dm-screen/respite` | `{"leave":["<hero id>"],"moveDate":bool}`. Answers what happened: `message`, `rested` (names), `failed`, `warnings`, `undo`. Not safe to repeat: projects get their roll and the date moves each time, so the module never queues or resends it |
| POST | `/dm-screen/respite/undo` | `{"undo":[…]}` exactly as the POST above answered it. A value changed since is left alone |
| GET | `/dm-screen/hands` | The raised hands, oldest first: `{"hands":[{userId,name,hero,heroId,portrait,at}]}`. Kept in memory, two hours at most |
| PUT | `/dm-screen/hands/:userID` | `{"up":bool,"go":bool}`: a player's hand moved here; `go` with a lowered one tells them to go ahead. Saying what is already so changes nothing and sends no message |

Re-verify by: 2027-03-30 (Chronicle `internal/plugins/syncapi/dm_screen_api.go`, `internal/plugins/dmscreen/respite.go`)

### Rolling tables

Owner or co-DM key only (403). Every roll is made by Chronicle, so there is one copy of
each table.

| Method | Path | Notes |
|---|---|---|
| GET | `/roll-tables` | `{"tables":[{id, name, visibility, lines, credit?}]}`. `visibility` is `everyone`, `dm_only` or empty (everyone); `lines` is a count |
| POST | `/roll-tables/:tableID/roll` | Body `{}`, read permission. Answers `{"table":{id, name, visibility}, "entry":{name, brief}, "index", "of"}`. `index` is the line's 0-based place among all `of` stored lines, zero-weight ones included. Day conditions are ignored. 404 for an unknown table, **409** when no line can come up |

The module whispers the result to the GMs when either answer says `dm_only`, or for a roll
"for me only". It escapes all text before showing it.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/roll_tables_api_handler.go`, `internal/plugins/rolltables/roll.go`)

### Card decks

Owner or co-DM key only (403). `?user=<chronicleUserId>` runs a read or a move as that
member, under the decks' own rules for them. Every route is **404** while Card decks is off
for the campaign. The GM's client relays a player's ask with the sender's own member.

| Method | Path | Notes |
|---|---|---|
| GET | `/decks/hand[?user=]` | What the member holds and sees, below |
| GET | `/decks/screen` | The Director's decks: `{"decks":[{id, name, kind, kinds, look, pile, drawn:[{copyId, face}], picked, askable:[{heroId, userId, hero, player}], asked:[{userId, player}]}], "heroes":[{id, name, player}], "asks":[{deckId, userId, heroId, words, cards:[face]}], "out":[{heroId, name, cards:[{deckId, copyId, face, status, canReveal}]}], "total", "peeks", "sameRoom"}`. `peeks` says some deck lets players peek; `sameRoom` that the group plays in one room, which stops every peek. `player` says somebody plays the hero; `out` with no `heroId` is the party's hand and what everyone sees. `?user=` is 400 |
| POST | `/decks/:deckID/draw[?user=]` | Director: `{count}`, 1 to 5, to the shown spot. Player: `{heroId}`, one card into that hero's hand; `count` is ignored. Answering an ask that offers cards adds `pick` (the offered card's `place`) and `askKey` (the ask's `key`). 409 when nothing is left, no draws are left or five cards are already shown |
| POST | `/decks/:deckID/ask` | `{heroId, cardId?, offer?}`: asks that hero's player to draw one card, spending none of their draws. `cardId` is the card they will get, never told to them; `offer: 3` lets them pick one of three. The key's own user only (`?user=` is 400) |
| GET | `/decks/:deckID/chooser` | The whole deck face up: `{"cards":[{cardId, face, left, where}]}`; `where` says where a card with none left is. Key's own user only |
| POST | `/decks/:deckID/deal-card` | `{cardId, to, heroId?}`: a card by name from the pile, `to` `hand`, `table` (every player) or `me` (the shown spot). Key's own user only |
| POST | `/decks/:deckID/gather` | Every card back in the pile, open asks withdrawn. Key's own user only |
| DELETE | `/decks/:deckID/ask/:userID` | Takes that ask back; same rule |
| PUT | `/decks/room` | `{sameRoom}`, 204. Key's own user only |
| POST | `/decks/:deckID/copies/:copyID/:verb[?user=]` | A player may `turn`, `peek`, `show`, `play` or `discard`; a Director also `deal` (`{to:"hand"\|"table", heroId}`), `put-back`, `another`, `take-off`, `take-back`, `reveal` (turns a held card over for every member). Any other verb is 404 |

Every write answers `{"copyIds":[…]}`, empty for the ask routes; a `peek` adds the card's `face` and
`look`, for its holder only, and the card stays face down. A 409 or 422 carries a
sentence the module shows as it is.

**The hand** is `{decks, mine, party, table, others, draws, asks}`, every list present:

- `decks`: `{id:{name, kind?, kinds:[{key, name, colour}], look, discard, canPeek, showAll}}`. `look` is the
  deck's card look, read by Chronicle's card markup. The module offers "Put back" only
  where `discard` is true and "Peek" on a face-down card where `canPeek` is, and Chronicle
  checks again. `showAll` means the holder's `show` reaches every member.
- `mine`: `[{heroId, name, acts, hand:[{deckId, copy}], play:[…]}]`
- `party`: `[{deckId, pile, hand, used}]`; `table`: `[{deckId, cards:[{copyId, face}]}]`
- `others`: `[{heroId, heroName, deckId, count, faces}]`
- `draws`: `[{deckId, pile, kinds:[{kindKey, count}], drawsLeft, canDraw, invited,
  heroes:[{id, name}]}]`
- `asks`: `[{deckId, deckName, heroId, offer, key, cards:[{place, gone, face?}]}]`, the asks
  waiting for this member; `cards` are the offered ones, empty for a blind draw. `key` is
  new for each ask, and the asked deck is in `draws` with `invited: true`.
- A **copy** is `{id, deckId, faceUp, waiting, open?, askFirst?, face?}`; a face-down one
  has only the first four.
- A **face** is `{cardId, name, kindKey, words, picture, corner, sign?, rare, when?,
  effects?}`. The module drops the picture.

A played card's effect on a hero is applied by Chronicle and reaches the actor through
actor sync.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/decks_api_handler.go`, `internal/app/sync_decks.go`, `internal/plugins/decks/model.go`)

### Waiting for you

What somebody has to fix or answer. Owner or co-DM key only (403); an older Chronicle answers 404.

| Method | Path | Notes |
|---|---|---|
| GET | `/waiting` | `{"lines":[line],"total":N}`. A line is `{key, title, why, count, actions:[{kind, label, url?}]}`; `kind` is `link`, `remind`, `putback` or `hide`. `url` is a path on Chronicle's own site |
| POST | `/waiting/hide` | `{"key"}`, 204. "Not now" |
| POST | `/waiting/remind` | `{"key"}`, 204. Asks the hero's player |
| GET | `/waiting/put-back/:entityID/:row` | `{"name", "values":[{"label","value"}]}`: what a put-back would write |
| POST | `/waiting/put-back/:entityID/:row` | 204. Writes it; a value changed since the sync is left alone |

The module reads the page a line is about from its `key` (`hero:<id>`, `creature:<id>`) and the
two path parts from a `putback` action's `url`. It leaves out the line `request:asks`, because the
asks below are answered in the same panel. The list names every hero, so it is never stored or
sent to players.

Re-verify by: 2027-04-02 (Chronicle `internal/plugins/syncapi/waiting_api.go`, `internal/plugins/waiting/lines.go`, `model.go`)

### Homebrew asks

A Homebrew rule can stop and ask the Director. Owner or co-DM key only (403).

| Method | Path | Notes |
|---|---|---|
| GET | `/homebrew/asks` | `{"data":[run],"total":N}`, oldest first. A run is `{id, recipe, what, status:"held", lines, at, waits?, kind, steps?, recipeId?, scope?, ask?, roll?}`. `kind` is `ask` (a Director's answer; `ask` is set) or `roll` (waiting on a player's roll) |
| POST | `/homebrew/asks/:runID/answer` | `{"answer":"yes"\|"no"\|"other", "reply"?, "steps"?}`, at most 64 KiB. `reply` is at most 200 characters. Answers the run as it now stands; **409** when already answered, 404 when gone |

The module keeps only runs with an `ask`, and reads `id`, `recipe`, `ask.asker`, `ask.ask`
and `ask.later[].label`. It sends `reply` only with `other`, and never `steps`. The ask's
words go to GMs only, never into a document players can read.

Hero picks marked "Ask first" wait in the same tab. Owner or co-DM key only.

| Method | Path | Notes |
|---|---|---|
| GET | `/hero-requests` | `{"data":[{id, entryName, fieldLabel, playerName, entityName, …}],"total":N}` |
| POST | `/hero-requests/:requestID/allow` | `{"heroUpdated":bool}`; **409** when already answered |
| POST | `/hero-requests/:requestID/suggest` | `{"message"?}`, at most 300 characters; **204**, or **409** when already answered |

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/homebrew_ask_api_handler.go`, `hero_request_api_handler.go`, `internal/plugins/homebrew/ask.go`, `run.go` `RunView`)

### System state

A page's per-system state, kept by a system package's widgets.

#### GET /entities/:entityId/system-state/:system/:key
`{systemId, key, public, gm?, isGm, updatedAt}`. `gm` is there only for an Owner-level
key. A page with nothing saved answers empty halves. **404** when the key may not see the
page.

#### PUT /entities/:entityId/system-state/:system/:key
`{"public"?: {…}, "gm"?: {…}}`, answering the same shape. A half that is left out is kept;
a half that is sent is replaced whole. Owner-level key only (**403**). Each half is at most
16 KiB. A `null` half or any other member is refused. Writes are not merged: the last save
wins.

| State | Read or written by | What for |
|---|---|---|
| `drawsteel` / `negotiation` | `negotiation-mirror.mjs`, `npc-looks.mjs`, `negotiation-argument.mjs` | The negotiation tracker. An argument recorded in Foundry sends the whole `gm` half with only the argument's fields changed, and `public` derived by the package's own rules (`widgets/negotiation-tracker.js`) |
| `<system>` / `foundry` | `creature-sync.mjs`, `npc-stat-block.mjs` | `gm.sendBack` must be exactly `true` for a creature's `foundry_pull_fields` to go back to Chronicle |
| `<system>` / `forms`, `form-<id>` | `creature-sync.mjs` | A creature's forms: `gm.order`, `public.shown`, `public.current`, and one form per `form-<id>`. Changing form at the table writes only `public` halves |

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/system_state_api.go`, `internal/plugins/systemstate/service.go`)

### Transformation layers

#### GET /entities/:entityId/layers
Needs the `transformations` add-on. A layer changes a hero's fields without writing them.

`{"layers":[{id, entityId, name, source, note, changes:[{field, op, value, label?}],
createdAt}], "canEdit", "tokenLook":{state, name, tokenImage} | null}`

- Oldest first. `op` is `set`, `add`, `append` or `remove`. `"@level"` in a value is the
  hero's level.
- The module keeps one Active Effect per layer on the actor. A field an effect changes is
  left out of pushes while the effect is on, so a layer never becomes the stored value.
- `tokenLook` is the still token the hero wears while a state lasts. Chronicle works it out
  only from the layers the page's owner is shown as a player, so it never names a hidden
  state. The module never sends it back as `token_image`.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/syncapi/layers_api.go`, `internal/plugins/transformations/model.go`, `internal/app/transformations_adapters.go`)

### Player notebook pages

Not part of the REST API. The notebook (`scripts/player-notebook.mjs`, checks in
`scripts/_notes-grant.mjs`) frames Chronicle web pages under the player's own grant and
must never use the GM's sync key.

| Page | Address |
|---|---|
| Allow window | `/campaigns/:id/notes/allow-app?origin=<Foundry origin>`: a pop-up where the signed-in player presses Allow. `&build=1` asks for a grant that may also build; it ends that player's older grants at this origin |
| Notebook | `/embed/campaigns/:id/notes/journal` |
| Jot notes | `/embed/campaigns/:id/notes/jots` |
| Calendar | `/embed/campaigns/:id/notes/calendar`, the default calendar as this player sees it |
| Monster builder | `/embed/campaigns/:id/notes/monster`, for the owner and co-DMs |
| Hero builder | `/embed/campaigns/:id/notes/hero` |
| Screen | `/embed/campaigns/:id/screen`, the Director's or the players' screen, chosen by Chronicle from the grant holder's live role |

- The origin must be on Chronicle's allowed list (see "CORS Requirements"), both to get a
  grant and to frame a page. Turning off the campaign's Sync API ends every grant's use.
- The frames show nothing until they have the token. They then read
  `/api/notes-app/campaigns/:id/…` with it.
- A frame accepts messages only from its parent window. The module accepts one only from
  Chronicle's origin (taken from `apiUrl`) and the window it opened.

| Message | From, to | Fields |
|---|---|---|
| `chronicle:notes-grant` | Allow window to module | `token` (starts `cnt_`), `userId`, `campaignId`. `mayBuild` is sent too and not read: the frame says `build-needed` |
| `chronicle:notes-grant-declined` | Allow window to module | none |
| `chronicle:embed-ready` | frame to module | `mode`; answered with the token |
| `chronicle:grant-rejected` | frame to module | none; the stored grant is dropped |
| `chronicle:open-note` | both ways | `noteId` |
| `chronicle:notes-token` | module to frame | `token`, `entityId?`; `view: "pieces"` for the builder's list of parts alone |
| `chronicle:jots-page` | module to frame | `entityId`, the page in view |
| `chronicle:jot-target` | module to frame | `entityId`, `source` (`sheet`, `token`, `scene`, `hero`, or both empty): where a new jot goes |
| `chronicle:theme` | module to screen frame | `dark`, a boolean. Until it arrives the frame is dark |
| `chronicle:screen-open` | module to screen frame | `section` (`^[a-z-]{1,32}$`), `focus?: "search"`, `alone?: boolean` (that card fills the frame; an older Chronicle ignores it) |

The builder frames add these:

| Message | From, to | Fields |
|---|---|---|
| `chronicle:build-needed` | frame to module | none; the grant may not build, so the window asks for one that may |
| `chronicle:built` | frame to module | `kind`, `entityId`, `name` |
| `chronicle:build-dirty` | frame to module | `dirty`, whether closing would lose work |
| `chronicle:build-close` | frame to module | none |
| `chronicle:hero-draft` | frame to module | `name`, `picks: [{key, label, name, hidden}]`, `knows`, `left`, `picture` (a small `data:` picture) |
| `chronicle:piece` | frame to module | `phase` (`lift`, `move`, `drop`, `cancel`, `plus`), `id`, `name`, `kind`, `from`, `picture`, `x`, `y` in the frame's own pixels |
| `chronicle:build-ask` | module to frame | `key`, `act`: `save`, `for {entityId}`, `fit {piece, entityId}`, `give {piece, entityId}`, `undo {of}` |
| `chronicle:build-answer` | frame to module | `key`, `ok`, `text`, and the act's own fields (`save`: `entityId`, `name`; `fit`: `figures`; `give`: `written`) |

`from` says where the part's words are: `{book: slug}` in the system's ability list,
`{book, field, name, nth}` for a book monster's own part, or `{page, field, name, nth,
print}` on a campaign page, where `print` is a checksum of the words the GM saw.

The module keeps a grant only when `campaignId` matches and the GM has matched the
returned `userId` to this Foundry login (Chronicle Sync → Settings → Players).

Re-verify by: 2027-03-22 (Chronicle `internal/widgets/notes/app_grants_handler.go`, `routes.go`, `allow_app.templ`; `static/js/notes_embed.js`; `internal/plugins/dmscreen/app_routes.go`; `internal/systems/build_handler.go`; `internal/plugins/syncapi/build_handler.go`)

---

## Chronicle-served Module Distribution

The addresses Foundry itself uses to install and update the module from Chronicle. The
Update Source window (`scripts/update-info.mjs`) also reads the manifest one.

**Access** is a signed token in the query string (`?token=<signed>`), one per campaign,
not the API key. It does not expire. It exists once the owner has opened the campaign's
Foundry page (Campaign settings → Connections → Open Foundry). Both routes allow 300
requests a minute per address.

**Rotation.** The owner may rotate the token on that page. The old one stops at once: an
installed module gets `403 invalid_token` at its next update check. Foundry keeps the
address it was installed from, so the only recovery is to reinstall with the new one.

### GET /api/v1/campaigns/:campaignId/foundry-vtt/module.json
The `module.json` of the version this campaign uses, with the fields named in the
descriptor's `rewriteFields` pointing at Chronicle:

```json
{
  "id": "chronicle-sync", "version": "0.1.11",
  "manifest": "https://chronicle.example.com/api/v1/campaigns/<cid>/foundry-vtt/module.json?token=<signed>",
  "download": "https://chronicle.example.com/api/v1/campaigns/<cid>/foundry-vtt/module.zip?token=<signed>",
  "...": "all other fields unchanged"
}
```

### GET /api/v1/campaigns/:campaignId/foundry-vtt/module.zip
The release as `application/zip`. Its `module.json` is rewritten the same way, so later
update checks go to Chronicle too.

### Error code catalog
Both routes answer errors as `{error, category, message}`:

- `category` is `auth`, `config`, `not_found`, `validation` or `internal`. Branch on it.
- `error` is for logs only. The module must not branch on it.
- `message` is written for the person reading it. Show it as it is.

Chronicle's `internal/plugins/foundry_vtt/error-catalog.json` is the source, with
`"schemaVersion": 1`. `tools/check-error-catalog.mjs` runs in CI and fails when this table
or `CHRONICLE_CATEGORIES` in `update-info.mjs` no longer matches it.

| `error` code | `category` | Description | HTTP |
|---|---|---|---|
| `campaign_not_found` | `not_found` | No such campaign | 404 |
| `descriptor_invalid` | `validation` | The release's `chronicle-package.json` failed its checks | 422 |
| `invalid_token` | `auth` | Token missing, rotated, forged or cut short | 403 |
| `module_json_missing` | `internal` | The release has no `module.json` where the descriptor says | 500 |
| `no_package_registered` | `config` | No module package is registered for this campaign | 503 |
| `no_version_available` | `config` | No version is chosen and none is installed | 503 |
| `pinned_version_not_installed` | `config` | The chosen version is not installed | 503 |
| `token_not_initialized` | `config` | The owner has never opened the campaign's Foundry page | 503 |

The catalog also has one wildcard entry: category `internal`, HTTP 500, code `<dynamic>`.
Its real `error` value is a Go error message, so never list or match it.

With no known `category`, the module uses the status: 401 or 403 is `auth`, 404 is
`not_found`, anything else is `internal`. A new category in Chronicle needs a module
update first.

### Owner's pages
Chronicle web routes under `/campaigns/:campaignId/foundry-vtt/`, Owner only. The module
never calls them, but they change what the routes above answer.

- `POST token/rotate` rotates the token and answers `{install_url}`.
- `POST update`, `update/later`, `update/switch` and `update/mode` choose how new versions
  arrive (`automatic`, `approve_first` or `pinned`) and move to one. No route writes the
  version directly.
- Installed worlds see the chosen version at their next check. Foundry offers an update
  when it is newer and a downgrade when it is older.

### Serving descriptor
`chronicle-package.json` at this repo's root, `schemaVersion` 1, tells Chronicle how to
serve the module: `package` (`id`, which must match `module.json`, `kind`,
`moduleJsonPath`) and `serving` (`rewriteFields`, `manifestEndpoint`, `downloadEndpoint`,
`perCampaignSignedToken`, `zipContentRoot`). A release without the file gets Chronicle's
defaults, which match it; a release with a broken one fails to install.

`tools/check-package-descriptor.mjs` checks it on every push. If Chronicle's addresses
change, update `chronicle-package.json`, `CHRONICLE_MANIFEST_RE` in
`scripts/update-info.mjs` and this section together.

Re-verify by: 2027-03-22 (Chronicle `internal/plugins/foundry_vtt/routes.go`, `handler.go`, `token.go`, `descriptor.go`)

---

## WebSocket Protocol

### Connection
```
GET /ws?token=<api-key>&client=foundry-module&device=<identity>
Upgrade: websocket
```

- A bad token refuses the upgrade. Chronicle closes the socket when the key expires or is
  revoked.
- `client=foundry-module` marks the module's own socket. Without it the `cutscene.foundry*`
  messages never arrive and Chronicle does not count the world as connected.
- The socket has the key owner's role; the GM's key counts as Owner.
- Messages go one way. Chronicle discards anything a client sends.
- The module reconnects for ever, waiting 1 second and doubling to at most 30, then reads
  the change feed.

### Message format
```json
{ "type": "entity.updated", "campaignId": "uuid", "resourceId": "uuid", "senderId": "…", "payload": { }, "seq": 12, "requiresDm": true }
```

- `resourceId`, `senderId`, `payload`, `seq` and `requiresDm` are optional. `seq` is the
  change-feed number, only on types the feed records (see `GET /sync/changes`).
- Chronicle decides who gets a message. One whose sender chose no audience goes to
  Directors' sockets only: the Owner and members with DM access.
- A type must match a prefix in the module's allowlist (`ALLOWED_WS_TYPE_PREFIXES` in
  `api-client.mjs`). Any other is dropped with a console warning. `page.changed` is dropped
  silently.

### Message types
"DM" means Directors' sockets only. A payload described as "none" is a signal to read again.

**Pages and lists**

| Type | Payload | Who | What happens here |
|---|---|---|---|
| `entity.created`, `.updated` | The full entity | DM | Journals, actors and items sync it. No message for a shop's own goods |
| `entity.deleted` | An entity with only `id` and `campaign_id` set | DM | Linked documents are set aside, never deleted |
| `entity_type.created`, `.updated`, `.deleted` | The full type | Everyone, or DM for a DM-only type | Folders follow; on a delete, moved pages are checked again |
| `relation.created`, `.deleted`, `.metadata_updated` | The full relation row; `resourceId` is the source page. One message per direction | DM | "Check this character's inventory again", so a missed or repeated message cannot leave it wrong. A removed relation only unlinks its item |
| `note.created`, `.updated`, `.deleted` | `{noteId, entityId?}` | The note's own readers | Nothing. The notebook shows Chronicle's own pages |
| `system_state.updated` | `{systemId, key}`; `resourceId` is the page | DM | The state is read again |
| `hero_layers.changed` | none; `resourceId` is the page | DM | The hero's layers are read again |
| `creature_add.requested` | none; `resourceId` is the creature page | DM | The page's actor is made if it has none |
| `npc.spotlight` | none; `resourceId` is the NPC page. Not in the feed | DM | The active GM's client spotlights that NPC's token on the current scene |
| `npc.say` | `{sayingId}`, never the words; `resourceId` is the page. Not in the feed | DM | The active GM's client says that line over the character's token on the current scene |
| `sayings.changed` | none; `resourceId` is the page. Not in the feed | DM | That page's lines are read again |
| `system_entry.changed` | `{fieldKey}`. Not in the feed | DM | That field's entries are read again |
| `effect_looks.changed` | `{campaignId}`. Not in the feed | DM | `GET /` is read again |
| `table_rules.changed` | `{campaignId}`. Not in the feed | DM | `GET /` is read again |

**Maps**

| Type | Payload | Who |
|---|---|---|
| `marker.created`, `.updated`, `.deleted` | The full marker, also on a delete | Those who may see it |
| `drawing.created`, `.updated`, `.deleted` | The full drawing | Those who may see it |
| `token.created`, `.updated`, `.deleted` | The full token | DM when hidden, shadowed or fogged |
| `token.moved` | `{x, y}`; `resourceId` is the token. No `map_id` | As above |
| `layer.created`, `.updated`, `.deleted` | The full layer | DM for a `gm` layer |
| `fog.created`, `.updated`, `.deleted` | `{event, map_id, region?}`; `resourceId` is the map. A reset arrives as `fog.updated` | DM |
| `map.items.changed` | `{map_id, kind}`, `kind` being `markers`, `drawings` or `shadows`; sent just before a marker or drawing message | Not used here |
| `hex.changed` | `{map_id, version, party_path?}` | Not used here |

Chronicle never sends `map.updated`, so every connect reads `GET /maps`. The module answers
the other map messages by reading that map's items again; `token.moved` only patches the
cached token until a drag settles. It reads a `null` list as empty, and only a failed read
leaves the drawings, and so the shadows, unknown.

**Calendar.** All are DM only. An event stored as `dm_only` goes out with `visibility:
"gm-only"`, and the module treats any other value as public, so that word must not change.
Players get the calendar from the snapshot the GM's client writes. Chat announcements
are whispers to the GMs, never public.

| Type | Payload | What happens here |
|---|---|---|
| `calendar.date.advanced` | `{year, month, day, hour, minute}`, for the default calendar only | The date and the months around it are read again |
| `calendar.event.created`, `.updated` | The full event; `resourceId` is the event | The months are read again |
| `calendar.event.deleted` | `{id}` | As above |
| `calendar.sky.changed` | none; the Director shows everyone another sky for a while, or stops | `GET /calendar` is read again; the sky itself is its `sky_now` |
| `calendar.weather.changed` | none | One `GET /calendar/weather`, then a GM whisper (`calendarAnnounceWeather`, on) |
| `calendar.structure.updated` | none | `GET /calendar` is read again |
| `calendar.cycle.changed`, `calendar.festival.changed` | none; always followed by `structure.updated` | As above |
| `calendar.season.changed`, `calendar.era.changed`, `calendar.moon.phase_changed`, `calendar.worldstate.changed`, `calendar.weather.zones.changed` | Chronicle has the names but sends none of them | Handlers wait for the first four, with whispers `calendarAnnounceSeasonEra` (on), `calendarAnnounceMoon` (off) and `calendarAnnounceWorldstate` (on) |

**The table**

| Type | Payload | Who |
|---|---|---|
| `stash.requested` | `{moveId, requestedBy, summary}` | DM |
| `stash.settled` | `{moveId, status, decidedBy}` | DM |
| `stash.moved` | `{moveId, status, characterIds, stashIds}`; those actors are read again | DM |
| `stash.money_changed` | `{characterId, moveId}` | DM |
| `downtime.changed` | `{open}` | DM; the GM's client tells players' open windows |
| `shop.changed` | none; `resourceId` is the shop page | Everyone, when the page is open to all and the listing is not DM-only; else DM |
| `quest.updated` | `{version}`; `resourceId` is the quest page | Everyone, or DM for a DM-only change |
| `notice_boards.updated` | `{home}` (`page` or `category`); `resourceId` is the page or type id | As above |
| `trackers.changed` | `{campaignId}` | DM; the active GM's client tells players' clients to ask again |
| `hand.changed` | `{userId, up, go}` | DM and that player; the active GM's client moves the same hand here |
| `talk.changed` | none; `requiresDm` when only Directors' screens differ | DM; the active GM's client tells players' clients to ask again, unless `requiresDm` |
| `worked_out.changed` | `{campaignId}` | DM; the active GM's client tells players' clients to ask again |
| `decks.changed` | none | Everyone, named players and Directors, or DM; relayed the same way |
| `homebrew.ask` | `{id, state}`, `state` being `waiting` or `roll` | DM and the asker |
| `homebrew.answered` | `{id, state}`: `yes`, `no`, `other`, `taken_back`, `rolled`, `missed` or `set_aside` | As above |
| `roll.made` | A roll (see "Shared rolls"); `resourceId` is the roll id | As described there |

**Cut scenes.** Sent only to the Foundry module's socket, DM only, and never in the change
feed. `viewers` are Chronicle user ids.

| Type | Payload | Meaning |
|---|---|---|
| `cutscene.foundry` | `{showingId, viewers, scene, rewatchUntil, replaces?}` | The Director showed a scene to these members. `replaces` is the showing it carries on from after a split, which is then over; `scene.from` is the second the screens carry on at |
| `cutscene.foundry_stop` | `{showingId}` | The showing was stopped; it can still be watched again |
| `cutscene.foundry_preview` | `{previewId, director, scene}` | Play it on the one Director's own screen. Never pass it to other clients |
| `cutscene.foundry_answering` | `{showingId, moment, userId, name, viewers}` | A viewer is answering. Never the answer's words |
| `cutscene.foundry_go` | `{showingId, moment, lines:[{line, from}], viewers}` | A moment was let go; `lines` joined the story there |

**Not read here:** `table.shown`, `decks.moment`, `levelup.ready`, `entity_note.*`, and
`cutscene.show`, `.stop` and `.moment_*`, which are for Chronicle's own pages. `sync.status`,
`sync.error` and `sync.conflict` are defined and never sent; the module raises its own
`sync.status` inside Foundry.

Re-verify by: 2027-03-22 (Chronicle `internal/websocket/message.go`, `hub.go` `DeliversTo`, `auth.go`; `internal/app/routes.go` the event publisher adapters; `internal/app/calendar_event_publisher.go`; `internal/plugins/calendar/event_publisher.go`)

### What the module does with `cutscene.*`

- Only the active GM's client acts. It gives a scene only to a Foundry user matched
  (`userMappings`) to one of the showing's viewers, while the showing is in its window.
- Scenes, lines and answers travel sealed on the module socket (`_stash-crypto.mjs`),
  because Foundry may hand a socket message to every client. Nothing of a scene is written
  to a Foundry document.
- A showing missed while the GM's Foundry was closed is not replayed; players find it in the
  Satchel's watch-again list. A viewer who logs in within two minutes, or while it waits at a
  moment, still gets it live.
- The module cannot mark a showing as watched; the API has no route for it.

### What the module does with `system_state.updated`

An actor document reaches players' browsers. So from `drawsteel` / `negotiation` the active
GM's client copies only what players may know: the motivations and pitfalls in `gm.found`
that are still on the NPC's lists, and interest and patience (0 to 5) only when `gm.shown`
is true. While it is not, Draw Steel's starting 5 and 5 are written back, so shown numbers
do not stay on the actor. What is not yet found stays in Chronicle.

### What the module does with `creature_add.requested`

The same request is a `creature_add` row in the change feed, so a world that was closed makes
the actor on connect; a full rescan cannot see it. The highest `seq` handled per page is
kept, so a replay never brings back an actor the GM deleted.

---

## CORS Requirements

The module calls Chronicle from the browser, across origins, so the address Foundry is opened
at must be on Chronicle's list: **Site admin → API & access → Requests → CORS Origin
Whitelist** (`/admin/api`), one origin per line, for example `http://localhost:30000`.
Chronicle's own address is always allowed. An origin not on the list gets no CORS headers.

| Header | Value |
|---|---|
| `Access-Control-Allow-Origin` | The Foundry origin, exactly |
| `Access-Control-Allow-Methods` | `GET, POST, PUT, PATCH, DELETE, OPTIONS` |
| `Access-Control-Allow-Headers` | Includes `Authorization`, `Content-Type`, `X-Device-Fingerprint` and `X-Chronicle-Module-Version` |
| `Access-Control-Expose-Headers` | Includes `Retry-After`, `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-Chronicle-Audience` |

`Access-Control-Allow-Credentials` is never sent: the module uses its key, not cookies. A
browser may keep a preflight answer for an hour.

Re-verify by: 2027-03-22 (Chronicle `internal/middleware/cors.go`, `internal/plugins/syncapi/admin_dashboard.templ`)
