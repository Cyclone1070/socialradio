# Browserless dev parity + durable scrape queue (2026-11)

**Status: historical, completed. Current docs: [../reddit.md](../reddit.md) and
[../operations/scaling.md](../operations/scaling.md).**

This was the working implementation log for two locked changes. It is kept for
the acceptance criteria and audit trail, not as current guidance.

Both changes were implemented and both independent audits passed.

## 1. Dev/deploy parity for browserless

### What changes

- `deployment/docker/docker-compose.yml`: browserless runs `ghcr.io/browserless/chromium:latest`
  (Chrome 159) instead of the deprecated `browserless/chrome:latest` (Chrome 121), with
  `shm_size: 1g`, `CONCURRENT=10`, and `CONNECTION_TIMEOUT=600000`.
- Dev runs the same compose stack inside the podman machine, so `app → fetcher → browserless`
  uses compose service names, not a macOS-host-to-VM forward.
- README documents the podman invocation.

### Acceptance criteria

| ID | Criterion | Verification |
|---|---|---|
| A1 | Compose browserless uses the current chromium image, 1 GB shm, `CONCURRENT=10`, `CONNECTION_TIMEOUT=600000` | `docker compose -f deployment/docker/docker-compose.yml config` shows the image/env/shm; grep `browserless/chrome` returns no match in the compose file |
| A2 | Compose config is valid (all services resolve, no schema errors) | `docker compose ... config --services` exits 0 and lists `fetcher` and `browserless` |
| A3 | The fetcher reaches browserless by compose service name, and the connection works at runtime | compose `fetcher.environment.BROWSERLESS_WS_URL` is `ws://browserless:3000/playwright/chromium`; `app.environment.REDDIT_FETCHER_URL` is `http://fetcher:3001`; a live connect from `reddit-fetcher` (playwright-core 1.65.1) to the current image opens a page and reads a title |
| A4 | README tells a macOS developer to run the full compose stack (podman), not a host-side fetcher | `grep -n "podman compose" README.md` and surrounding text mention the podman machine and service-name topology |
| A5 | The new image reports Chrome 159 when run | pull and start the image, `curl /json/version` returns `Chrome/159.*`; if the image is not available in the verification environment, this check is explicitly marked NOT RUN with the pull command and reason — it may not be claimed as passed |

## 2. Durable scrape queue

### Scope

This change replaces the fire-and-forget scrape call with a durable Postgres job queue:

- jobs are rows in `scrape_job` (dedupe key = subreddit), created by the app and claimed by a
  separate worker process;
- the app no longer runs the scrape walk inline or as a floating promise;
- the worker executes the existing `ScraperService.scrapeSubreddit` walk and owns retries;
- moving the walk itself into `reddit-fetcher/` is **out of scope**: that changes database
  ownership and domain storage, and is a separate change. The worker is a separate Nest process
  that still delegates browser work to the fetcher over HTTP.

### Schema

`scrape_job`:

| column | type | notes |
|---|---|---|
| `id` | uuid | pk, `gen_random_uuid()` |
| `dedupe_key` | varchar(255) | not null; `subreddit:<name>` |
| `subreddit` | varchar(255) | not null |
| `state` | varchar(20) | `queued`, `running`, `done`, `failed`; check constraint |
| `attempts` | int | not null default 0 |
| `requested_at` | timestamptz | not null default now() |
| `run_at` | timestamptz | not null default now() |
| `leased_until` | timestamptz | null |
| `lease_owner` | varchar(255) | null |
| `started_at` | timestamptz | null |
| `finished_at` | timestamptz | null |
| `last_error` | text | null |
| `created_at` | timestamptz | not null default now() |

Indexes:

- unique partial index on `dedupe_key` where `state in ('queued','running')`;
- index on `(state, run_at)`;
- index on `leased_until`.

### Semantics (the locked design)

1. **Enqueue is an upsert that always returns an id and always notifies.**
   - `INSERT ... ON CONFLICT (dedupe_key) WHERE state IN ('queued','running') DO UPDATE SET requested_at = now() RETURNING id`.
   - After the statement, `select pg_notify('scrape_jobs', id)` runs whether the row was inserted
     or already existed. A duplicate request for a stale `running` job is therefore the recovery
     signal; it never suppresses the notification.
2. **Claim reclaims queued and stale running jobs in one statement**, with
   `FOR UPDATE SKIP LOCKED`. A live `running` job is not claimable.
3. **Leases are renewed while the worker runs.** Renewal failing means the worker no longer owns
   the job; its completion update is a no-op.
4. **Failure retries with backoff**, up to `SCRAPE_MAX_ATTEMPTS`; after that `state='failed'`.
5. **Wake-ups are event-driven**: `LISTEN scrape_jobs`, plus a claim on worker startup/reconnect.
   An idle sweep runs every `SCRAPE_SWEEP_MS` (default 300000) and on drain; there is **no
   per-second polling**.
6. **The app never waits on a scrape.** The admin endpoint returns the queued job id; the
   background pool-deficit path enqueues and returns; the worker is a separate process.

### Implementation files

- `src/infrastructure/database/migrations/Migration20261124000000.ts` — create table/indexes.
- `src/content/scrape-queue.service.ts` — enqueue/claim/renew/complete/fail.
- `src/content/scrape-worker.service.ts` — LISTEN, drain, heartbeat, sweep, retry.
- `src/content/scrape-worker.module.ts`, `src/scrape-worker.ts` — worker process.
- `deployment/docker/docker-compose.yml` — `scrape-worker` service.
- `src/content/content.service.ts`, `content.controller.ts`, `content.module.ts`,
  `src/channel/queue.service.ts` — producer integration.
- Tests: queue service, worker service, content service/controller, channel background path,
  migration snapshot count.

### Acceptance criteria

| ID | Criterion | Verification |
|---|---|---|
| B1 | Migration creates `scrape_job` with the columns, check constraint, unique partial index, and lookup indexes above | inspect migration SQL; `npm test -- schema-snapshot` passes; live DB `\d scrape_job` shows the table/indexes |
| B2 | Enqueue returns the same id for an existing active row and inserts no duplicate | live SQL script: enqueue twice, count rows = 1, ids equal |
| B3 | Enqueue always emits `pg_notify`, including on conflict | live script: on a second enqueue with `LISTEN` active, a notification is received; unit test asserts the notify call is unconditional |
| B4 | Claim takes queued and stale `running` rows, skips live `running` rows, uses `FOR UPDATE SKIP LOCKED`, increments attempts, sets lease | live script: stale row claimed; live row not claimed; two concurrent claims return the same row to only one claimer |
| B5 | Renew extends only the owner's lease; a stolen or expired lease cannot be renewed or completed by the old owner | live script: wrong owner and expired same-owner renew/complete return 0 |
| B6 | Failure retries with backoff and reaches `failed` after max attempts; real fetcher/network failures reach `fail()` instead of being marked done | live script: fail a job N times; state transitions `queued → running → queued … → failed`; `run_at` increases; run the worker with `REDDIT_FETCHER_URL` pointing at a dead port and observe `attempts=1`, `last_error`, `run_at > now()` |
| B7 | The worker LISTENs, drains on startup and notification, and sweeps only at the configured interval (no 1 s polling) | code inspection + worker unit test: claim loop, startup drain, 300000 ms sweep, no `setInterval` below that; `grep` shows no polling timer |
| B8 | The producer no longer runs a scrape inline: admin endpoint returns a job id, background deficit path enqueues, playback request does not await a scrape, and subscribing to a new subreddit still works after enqueue | controller/service tests; channel subscribe test with a first-time subreddit; `grep` shows no `void runSequentialScrapes`; no `fetchPostComments` call on the request path |
| B9 | Worker is a separate compose service built from the same image and depends on db/migration/fetcher | compose config shows `scrape-worker` with `node dist/scrape-worker.js`, `DATABASE_URL`, `REDDIT_FETCHER_URL`, and the same dependencies as the app |
| B10 | Existing suites and type checks pass | `npm test`, `npx tsc --noEmit`, `npm run lint` all exit 0 |

### Verification procedure

1. Static: `docker compose config`, grep checks, `npm test`, `npx tsc --noEmit`, `npm run lint`.
2. Live Postgres: start `postgres:17-alpine` (podman or docker), run migrations, then execute
   `scripts/verify-scrape-queue.mjs` (temporary verification script, not committed) which:
   - inserts a job, listens, enqueues the same subreddit again, asserts one row and a notification;
   - claims the queued job, expires its lease, claims again from a second connection, asserts the
     stale row is reclaimed and attempts increments;
   - attempts renew/complete with the wrong owner, asserts 0 rows;
   - fails jobs to max attempts, asserts `failed`.
3. Browserless: `docker compose config` for A1–A4; run the image and check `/json/version` for A5
   if the image is available.
4. Neutral subagent audits:
   - Auditor A verifies change 1 only (A1–A5) and must return PASS.
   - Auditor B verifies change 2 only (B1–B10) and must return PASS.
   - Any FAIL is fixed and the auditor is re-run until PASS.

### Out of scope

- Moving the scrape walk or domain storage into `reddit-fetcher/`.
- Per-second polling, advisory-lock watchdogs, heartbeat broadcast.
- A web UI for job status.
- Pinning the browserless image to a digest or version beyond `latest`.


## Verification log (implementer)

| Check | Result |
|---|---|
| `docker compose config --services` | 10 services, includes `fetcher`, `browserless`, `scrape-worker` |
| Compose browserless image/env/shm | `ghcr.io/browserless/chromium:latest`, `CONCURRENT=10`, `CONNECTION_TIMEOUT=600000`, `shm_size=1073741824` |
| Browserless runtime | `Chrome/159.0.8154.6` from `curl /json/version?token=verify` |
| Migration | `Migration20261019034806` + `Migration20261124000000` applied to `postgres:17-alpine`; `\d scrape_job` shows the columns, check constraint and three indexes |
| Live queue script | 20 assertions passed: duplicate ids, no duplicate row, notify on insert and conflict, stale reclaim, live lease exclusion, concurrent claim single-winner, wrong-owner renew/complete, backoff, failed after attempts |
| Real worker on live DB | LISTEN connected, claimed, ran the scrape walk inside a MikroORM RequestContext, completed the job (`done`); a dead fetcher URL produced `queued`, `attempts=1`, `last_error`, future `run_at` (retry path) |
| `npm test` | 49 suites / 335 tests passed |
| `npx tsc --noEmit`, `npm run lint` | clean |
| `reddit-fetcher` suite | 10 suites / 100 tests passed (playwright-core 1.65.1) |

### Change 1 audit follow-up (2026-11-24)

The first audit found a real runtime break, now fixed:
- The new image serves Playwright at `/playwright/chromium` (not `/playwright`).
- The image bundles Playwright 1.65.1; the fetcher was on 1.41.0 and failed with a protocol error.
- Fixed: `reddit-fetcher` now depends on `playwright-core@1.65.1` and the compose URL is
  `ws://browserless:3000/playwright/chromium`.
- Live smoke test passed: connect, open a page, read its title; `fetchTopPosts('aiwars', 5)`
  returned posts through the new endpoint.

## Audit results

| Auditor | Scope | Result |
|---|---|---|
| neutral subagent f642db64 | Change 1, A1-A5 | PASS (after the Playwright path/version fix) |
| neutral subagent 202ae395 | Change 2, B1-B10 | PASS (after the retry, fencing and subscribe fixes) |

Residual risks recorded by the auditors, addressed in the follow-up:
- Per-post comment-fetch failures now mark the job `failed`, so the durable retry runs the walk again.
- On any fetch failure `lastScrapedAt` is left stale; only a complete walk refreshes it.
- A held internal subreddit claim now returns `claimHeld`, and the worker retries the job instead of
  marking it done.
- `fail()` is lease-time fenced, like renew and complete.
- Retry wakes are kept per job; the 300 s sweep is still the fallback.
- `GET /admin/feeds/scrape/:jobId` exposes queue state for operations.
