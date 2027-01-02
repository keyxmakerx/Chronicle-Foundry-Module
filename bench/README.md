# Sync bench

Runs the module's real sync code against a real Chronicle and checks that both sides end up agreeing. It covers what the one-function tests in `tools/` can't: a field Chronicle refuses, a delete that comes back, an edit that never leaves Foundry.

## Files

- `fake-foundry.mjs`: an in-memory Foundry world with journals, pages, actors and their items, folders, settings and hooks. It keeps Foundry's behaviour where sync bugs hide: every write fires its hook with the diff, options and user id, handlers are not awaited, and page edits fire page hooks.
- `chronicle.mjs`: makes a campaign through Chronicle's own sign-up and campaign forms, with two API keys, one for the module and one for "someone editing in Chronicle". It makes maps (`seed.createMap`) through the owner's web route with the maps add-on on, since the sync API only reads maps.
- `world.mjs`: opens and closes the world (a new `SyncManager` with the real sync modules), records the module's requests and waits until it is quiet.
- `scenario.mjs`: the wrapper every scenario uses and the checks each one ends with: no duplicate pages, journals or actors, no character turned into a journal, both sides agree on names, no failed requests, no hook errors, no error pop-ups.
- `talk-system.mjs`: a small game system with negotiation rules, uploaded to a campaign as its own, because a talk needs one.
- `*.bench.mjs`: the scenarios, one file per area: `actors`, `builders`, `creatures`, `cutscenes`, `items`, `journals`, `kept-parts`, `maps`, `notes`, `player-asks`, `recovery`, `rolls`, `sayings`, `sharing`, `talks`.

A fresh Chronicle has no game system installed, so `world.mjs` stands in for one:

- `benchAdapter`: a hero's fields, mapped as the Draw Steel package maps them. `benchHeroConfig` is the part of Foundry's `CONFIG` they read.
- `benchCreatureFields`: the campaign's own Creature type, `challenge_rating` as `system.cr`, and `hp`, which Foundry owns.
- `benchItemFields`: the campaign's Items once they use a system's item fields (Draw Steel's treasures). Pass it as `openWorld(world, { itemFields })`.

## Running it

```bash
CHRONICLE_DIR=../Chronicle bench/run.sh            # every area
CHRONICLE_DIR=../Chronicle bench/run.sh journals   # one area
```

`run.sh` builds Chronicle from `CHRONICLE_DIR`, starts it on a fresh database, runs the scenarios and stops it. In a fresh Chronicle checkout run `make templ` first: its generated templates are not in git.

It needs Go, Node 22 (built-in `WebSocket`), `curl`, and the `mysql` and Redis command-line tools.

| Variable | What it does |
|----------|--------------|
| `DATABASE_URL` | A MariaDB you already run, as `user@tcp(host:port)/`, whose user needs no password. Without it, Chronicle's no-Docker test MariaDB (`tools/start-test-db.sh` in that checkout) |
| `REDIS_URL` | A Redis you already run. Without it, a local `redis-server` on port 16379 |
| `BENCH_PORT` | Chronicle's port (18080) |
| `BENCH_CONCURRENCY` | Area files run at once (4). Each has its own owner, campaigns and keys |
| `BENCH_VERBOSE=1` | Shows the module's own console output |
| `BENCH_KEEP_LOG=1` | Keeps the server log |

CI (`.github/workflows/sync-bench.yml`) runs it on every pull request and push to `main`, against the Chronicle branch with the same name as this branch, or `main` when there is none. So a change made in both repos is tested together. The same job checks that the files copied from Chronicle still match it.

## Adding a scenario

Write it with `scenario(label, async ({ seed, world }) => { ... })`, so it gets its own campaign and the shared checks. Do things the way a GM would (`JournalEntry.create`, `journal.update`, `seed.chronicle.put(...)`), then `settle()` before asserting. A known gap goes in as a `{ todo: '...' }` test that names the issue, so it shows up without failing the run.
