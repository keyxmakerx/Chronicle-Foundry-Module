# Chronicle Sync: constants and fixed values

Values the sync code depends on. All files are in `scripts/`.

## Timing

| What | Value | Where |
|------|-------|-------|
| Request timeout | 30 s, 120 s for uploads and pictures | `api-client.mjs` `REQUEST_TIMEOUT_MS`, `TRANSFER_TIMEOUT_MS` |
| First socket reconnect delay | 1 s, doubling to a cap of 30 s | `api-client.mjs` `_reconnectDelay`, `_scheduleReconnect` |
| Catch-up after a reconnect | 3 s | `sync-manager.mjs` `RECONNECT_RESYNC_DEBOUNCE_MS` |
| Failed catch-up tried again after | 30 s, 60 s, 120 s | `sync-manager.mjs` `SYNC_RETRY_DELAYS_MS` |
| Kept change tried again after | 30 s, doubling to 5 min | `sync-manager.mjs` `KEPT_RETRY_MIN_MS`, `KEPT_RETRY_MAX_MS` |
| Wait after a 429 | `Retry-After`, held to 1 to 60 s; 10 s when missing | `_rate-limit-gate.mjs` |
| Change feed read | 2.5 s after the socket opens; Chronicle holds back rows younger than 2 s | `_change-feed.mjs` `FEED_SETTLE_MS` |
| Journal and actor push debounce | 2 s | `_journal-push-debounce.mjs` `JOURNAL_PUSH_DEBOUNCE_MS` |
| Map viewer redraw debounce | 200 ms | `map-sync.mjs` `NOTIFY_DEBOUNCE_MS` |
| Sync history sent | Every 15 s | `sync-manager.mjs` `HISTORY_FLUSH_MS` |
| Player report | Every 5 min, and 2 s after a player event | `_player-report.mjs` `REPORT_INTERVAL_MS`, `EVENT_DEBOUNCE_MS` |
| Monster list report debounce | 10 s | `sync-manager.mjs` `MONSTER_DEBOUNCE_MS` |
| Level-up hold renewal | 30 s; Chronicle drops a hold 2 min after the last one | `_level-up-hold.mjs` `HEARTBEAT_MS` |
| Hero sheet minus and plus | Saved once, 450 ms after the last press | `_vital-steps.mjs` `STEP_PAUSE_MS` |
| NPC talking state ends | 2 min without a line | `_npc-presence.mjs` `TALK_TIMEOUT_MS` |

## Limits

| What | Value | Where |
|------|-------|-------|
| Socket messages queued while offline | 100; the oldest is dropped | `api-client.mjs` `send` |
| Failed writes kept for retry | 50; when full, the new one is dropped and logged | `api-client.mjs` `queueForRetry` |
| Tries per queued write | 3; a 409 is never tried again | `api-client.mjs` `queueForRetry`, `processRetryQueue` |
| Resends after a 429 | 2 | `_rate-limit-gate.mjs` `MAX_RATE_LIMIT_RETRIES` |
| 403 answers before a kept change is given up | 5 in a row | `sync-manager.mjs` `KEPT_DENIED_MAX` |
| Activity log | 100 entries | `sync-manager.mjs` `_maxLogEntries` |
| Error log | 50 entries, each message cut at 200 characters | `api-client.mjs` `_maxErrorLogEntries`, `_logError` |
| `GET /sync/pull` walk | 1,000 rows a page, 500 pages | `_sync-pull-walk.mjs` `PULL_PAGE_SIZE`, `MAX_PULL_PAGES` |
| `GET /sync/changes` walk | 1,000 rows a page, 200 pages | `_change-feed.mjs` `FEED_PAGE_SIZE`, `MAX_FEED_PAGES` |
| Entity list walk | 100 rows a page, 200 pages (20,000 entities). A walk that hits it sets `truncated`, which the caller must show | `_entity-page-walk.mjs` `ENTITY_PAGE_SIZE`, `MAX_ENTITY_PAGES` |

## Map coordinates

Markers, drawings, tokens and fog use percentages (0 to 100) of the map image on both sides. `MapViewerSheet` places pins and tokens by percentage; `_map-drawings.mjs` scales drawings to the image's size when it draws them. Nothing in pixels is stored or sent.

## Ownership

From `journal-sync.mjs` `_buildOwnership` and `_ownership.mjs`, while **Follow Chronicle's visibility** (`syncPermissions`) is on.

| Chronicle page | Foundry default ownership |
|----------------|---------------------------|
| In a DM-only category, whatever its own visibility | As a private page |
| `visibility` `"default"`, `is_private` `true` | `NONE` (0), or the `defaultOwnership` level when `dmOnlyHidden` is off |
| `visibility` `"default"`, `is_private` `false` | The `defaultOwnership` setting (default `OBSERVER`, 2) |
| `visibility` `"custom"` | From its grants, starting at `NONE` |

A grant's `"view"` is `OBSERVER` (2) and `"edit"` is `OWNER` (3). Who it reaches:

| Grant | Effect |
|-------|--------|
| Role `"1"` (Player) | Sets the default level |
| Role `"2"` (Scribe and above; Co-DMs are Scribes) | Goes on each matched member whose Chronicle role is Scribe or Owner, never on the default. Members not yet read get nothing. Kept unchanged when Foundry's sharing is sent back |
| `public` | Raises the default to at least its level, never lowers it |
| `user` | Sets that user's level when they are matched to a Foundry user; otherwise it is dropped and logged |
| Tag grants | Not applied, only logged |

A failed permissions read, or an answer with no grants, leaves the page at `NONE`.

## Game system

- `sync-manager.mjs` `_detectSystem()` matches `game.system.id` against each `foundry_system_id` from `GET /systems` and takes only a system that is on for the campaign. There is no fallback table in the module; when the request fails, the last match is used.
- The hero actor type is the system manifest's `foundry_actor_type`, or `"character"` when it names none (`adapters/generic-adapter.mjs`). Draw Steel's manifest sets `"hero"` for characters and `"npc"` for creatures.
- Creature sync is off for a system whose creature fields name no `foundry_actor_type` or no `foundry_path`.

## Inventory

- A character's items are relations of type `"Has Item"`, reverse `"In Inventory Of"` (`_inventory-plan.mjs`).
- Relation metadata defaults: `quantity` 1, `equipped` false.
- A new Foundry item has the type the system's item fields name, with `equipped` kept in a module flag. Without one it is `"equipment"`, which some systems may not have.

## Sync direction

| Value | Chronicle to Foundry | Foundry to Chronicle |
|-------|----------------------|----------------------|
| `"both"` | Yes | Yes |
| `"pull"` | Yes | No |
| `"push"` | No | Yes |
| `"off"` | No | No |

Journals, maps and characters offer all of them. The calendar cannot be `"push"`. Shops only come from Chronicle and have no direction to pick (`_settings-form.mjs` `PART_DIRECTIONS`).
