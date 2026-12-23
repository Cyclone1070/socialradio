# SocialRadio

An AI radio backend. It collects Reddit posts and RSS articles, groups them into stories with a
deterministic matching pipeline, gates each story with a typed decision model, and has a
writer/reviewer loop turn the picked stories into a call-in or news-roundup script. The script is
voiced and streamed as a live HLS playlist, with conversations interleaved with music and
pre-recorded "we'll be right back" announcements. There are no adverts: the advert type, its
table and its picker were removed.

A channel's line-up drives generation. It holds `call_in` slots (Reddit sources only) and
`news_roundup` slots (RSS feeds only) in a loop that is shuffled once per loop. Stories move
through `open` → `approved` → `held` → `aired` (or `parked`), are gated once per material
version and are aired once; a story-airing cooldown and a story pool are per channel.

```
Reddit + RSS → collect → group into stories → gate → pick for slot → write/review → voice → queue → live HLS
```

A station with no listeners costs nothing: the playhead is a lazy virtual clock advanced by manifest
requests, and the audio is static files served from object storage.

## Layout

| Path | What it is |
|---|---|
| `src/content` | Reddit and RSS acquisition: scrape jobs, the fetcher client, RSS collection, sources, media capture and link snapshots |
| `src/story` | Grouping and match evidence, the typed quality gate, story lifecycle/pool, picker and cleanup |
| `src/channel` | Stations, line-up and loop order, slot filling, the queue, the playhead, the HLS manifest, the pipeline worker |
| `src/script` | Writer/reviewer loop, prompts, validation and script documents |
| `src/voice` | HTTP client for the speech service |
| `src/media` | Music, break liner and jingle pools the queue draws filler from |
| `src/user` | Login, identity, roles, the boot-time admin seed |
| `src/infrastructure` | Database, storage, logging, auth guards, healthcheck, claim leases, and the LLM, gate-decision and script-model adapters |
| `reddit-fetcher/` | Sidecar: browserless, reddit browsing, the pacing queue |
| `voice-service/` | Sidecar: TTS engine, voice casting, concatenation, measured duration |
| `tts/` | Locked TTS assets: base voices, runners, quality gates, approved audition |
| `deployment/` | Docker compose, the Tier 1 mocks, the test suites |
| `docs/` | Main docs at `docs/index.html`; `docs/README.md` is the reference map: architecture, content pipeline, script format, Reddit, TTS, operations |

## Running it

```sh
cp .env.example .env
# Fill in the provider API key variables named by config/config.json.
# Edit config/config.json to add, remove or reorder model routes.
docker compose -f deployment/docker/docker-compose.yml up --build
```

On macOS with podman, use `podman compose -f deployment/docker/docker-compose.yml up --build`.
Every service then runs inside the podman machine, so the topology matches deployment:
the app reaches the fetcher by service name, and the fetcher reaches browserless over the
compose network rather than a host-to-VM forward.

Migrations run as their own compose service, never on app boot. The schema is rebuilt from the
single generated baseline migration. Ports: app `:3000`, SeaweedFS `:9000` (console `:9001`),
browserless `:4000`, speech service `:3002`; the fetcher, scrape worker and pipeline worker are
reachable only inside the compose network. The app has no browser UI: line-ups, sources and
stories are managed through the HTTP API below.

A station needs rows in the music, break liner and jingle tables before it sounds like anything
— with an empty library the queue still fills, but every filler points at the placeholder key
`jingles/station-id.mp3`, which nothing uploads. `voice-service` loads the immutable voice
catalogue and calls the locked Libra-TTS + OpenVoice V2 worker at
`VOICE_RENDERER=libra-openvoice-v2` (an authenticated Modal L4 endpoint). There is no
fallback to the dev/test `msedge-placeholder` adapter. The reporter voice is removed from
the MVP code (v2 only). See [docs/tts/provider-boundary.md](docs/tts/provider-boundary.md).

## HTTP surface

| Method | Path | Auth |
|---|---|---|
| `GET` | `/healthcheck` | none |
| `POST` | `/auth/login` | none |
| `GET` | `/users/me` | JWT |
| `GET` | `/channels` | JWT |
| `POST` | `/channels` | JWT |
| `GET` | `/channels/active` | `X-Internal-Token` |
| `GET` | `/channels/:id/lineup` | JWT + channel owner/admin |
| `PUT` | `/channels/:id/lineup` | JWT + channel owner/admin |
| `GET` | `/channels/:id/live.m3u8` | none for public stations, JWT for private |
| `GET` | `/admin/channels/:id/stories?status=&kind=` | admin |
| `POST` | `/admin/channels/:id/stories/prepare` | admin (202) |
| `GET` | `/admin/feeds/sources` | admin |
| `POST` | `/admin/feeds/rss` | admin |
| `PATCH` | `/admin/feeds/rss/:id` | admin |
| `DELETE` | `/admin/feeds/rss/:id` | admin |
| `POST` | `/admin/feeds/rss/:id/fetch` | admin |
| `POST` | `/admin/feeds/scrape` | admin |
| `GET` | `/admin/feeds/scrape/:jobId` | admin |
| `GET` | `/admin/feeds/subreddits` | admin |
| `POST` | `/admin/feeds/subreddits` | admin |
| `PATCH` | `/admin/feeds/subreddits/:subredditName` | admin |
| `DELETE` | `/admin/feeds/subreddits/:subredditName` | admin |
| `DELETE` | `/admin/feeds/cache` | admin |

The old subscription routes (`/channels/:id/subreddits`) and admin topic route
(`/admin/channels/:id/topics`) are gone. A channel's sources now live in its line-up slots;
`call_in` slots accept Reddit sources only and `news_roundup` slots accept RSS feeds only.
`PUT /channels/:id/lineup` replaces the whole ordered line-up atomically, generates a fresh
shuffled loop order and starts collecting newly attached sources. Deleting a source that is still
attached to a slot returns 409; remove it from the line-up first. The stories route filters by
`status` and `kind`; `POST .../stories/prepare` sets the channel's retry mark and returns 202
without waiting for the pipeline worker. `GET /admin/feeds/sources` lists both source kinds;
RSS feed URLs are validated for public HTTP(S) safety before saving.

Reddit sources default to Reddit's Top comment order. `PATCH /admin/feeds/subreddits/:subredditName`
accepts `{ "commentSort": "controversial" }` (or `"top"`) to set the order used for future scrapes;
`GET /admin/feeds/subreddits` includes each source's current `commentSort`. See
[docs/reddit.md](docs/reddit.md).

There is no sign-up route: the admin account is seeded at boot from `ADMIN_EMAIL` / `ADMIN_PASSWORD`,
and that is the only account that can exist today.

## Tests

Two tiers, and they never run together.

```sh
npm run gate                                 # format + lint + tsc + unit tests
sh deployment/tests/run-docker-test.sh all   # Tier 1: the full stack against mocks
sh deployment/tests/run-contract-tests.sh    # Tier 2: live LLM, Reddit and voice probes
```

`npm run gate` is green today: **129 suites / 1,240 tests** plus **CLI 7 suites / 43 tests**.
It covers the content pipeline, story lifecycle, grouping, typed gate, writer/reviewer loop,
line-up and slot filling, script validation, voice casting contract and architecture guardrails.

**Tier 1 is migrated to the content-pipeline contracts.** The nine black-box Docker suites drive
the real app, workers, database and object storage against deterministic mock providers:
`deployment/mocks/model-server.mts` serves the typed gate and writer/reviewer structured calls,
`deployment/mocks/content-server.mts` serves RSS articles and images, `fetcher-server.mts` serves
Reddit fixtures, and `voice-server.mts` replays a fixed test recording. Compose and
`deployment/tests/tier1.env` points at `deployment/tests/model-config/config.json`, which maps writer, reviewer and gate to the mock provider routes; they also carry RSS/article URLs and
storage settings. The suites cover auth, line-ups, security, playback, scraping/RSS/media/link
capture, story prep/gate/claims, writing/reviewing, audio storage, broadcasting and continuity
refusal. Image bytes are passed to models that declare image input: writer and reviewer
role routes opt in to images with `capabilities.vision: true`; the Jev gate is text-only. The committed voice fixture is
**not** output from the locked TTS engine; a live smoke has separately exercised that
boundary, but Tier 1 remains deterministic. Exact, perceptual-hash, local OCR-text and local-feature (ORB via the npm
`@techstark/opencv-js` WASM build) image matching are implemented in grouping and covered by the
unit gate (OCR runs local `tesseract` during capture; the runner image installs `tesseract-ocr` and
`tesseract-ocr-data-eng`, and tests bundle English language data and rendered fixtures for offline
use). Local features use real stored PNG/JPEG bytes with pixel/input-byte/feature/payload caps,
a nullable `post_media.local_features` field, both-direction 0.75 ratio testing, deterministic
similarity verification (rotation, uniform scale, translation) at a 3 px tolerance and a 12-inlier
floor; GIF/WebP, blank/low-texture, corrupt, missing-module and timeout cases safely yield no
evidence. Limitations: no reflection or perspective model, very small or texture-poor crops can
fall below the floor, and invalid/legacy rows are not backfilled. The TTS boundary is implemented;
listening sign-off for its derived pool remains pending. The
baseline migration was regenerated and the Tier 1 grouping-version assertion updated to `v4`;
the full Tier 1 stack passed with that migration and assertion. Grouping's
`story_match` evidence cache is implemented: preparation reuses current-version positive and
complete negative pair outcomes, records fresh positive and negative outcomes, and falls back to
recompute for missing, partial or other-version rows; the Tier 1 assertion checks fresh negative
evidence in PostgreSQL under the current version. See [docs/README.md](docs/README.md) for the
exact verification status and known gaps.

**Tier 2 runs live LLM, Reddit and voice contracts.** `llm-contract.ts` drives the
app-owned config loader, structured script model and gate decision client against the
configured model routes; `reddit-contract.ts` and `voice-contract.ts` cover their live
services. The runner exits 1 on a failed probe and 2 when any probe reports SKIP — an
unavailable check is not a pass. These probes do not certify model response quality, real
TTS listening or production deployment readiness. See [docs/testing.md](docs/testing.md) for the
current QA map, verified state and remaining gaps.

## Docs

Start at [docs/README.md](docs/README.md). It has the current decisions, verification status and
known gaps, and a task → doc map.

- [docs/testing.md](docs/testing.md) — QA tiers, commands, exit codes, audit evidence and release-confidence limits
- [docs/architecture.md](docs/architecture.md) — placement rules, runtime shape and the guardrails `src/architecture.spec.ts` enforces
- [docs/content-pipeline-decisions.md](docs/content-pipeline-decisions.md) — the locked content-pipeline decisions
- [docs/content-pipeline-low-level-design.md](docs/content-pipeline-low-level-design.md) — the low-level design and current implementation status
- [docs/script-format.md](docs/script-format.md) — cast, writer/reviewer loop and validation
- [docs/reddit.md](docs/reddit.md) — the fetcher contract, per-source comment order, embed flag, and one-fetcher rule
- [docs/tts/README.md](docs/tts/README.md) — locked Libra-TTS + OpenVoice V2 pipeline; current state
- [docs/tts/cast.md](docs/tts/cast.md) — Nina + Sam (talk show), Bob (news), caller pool; reporter voices are v2 only (removed from the MVP code)
- [docs/tts/pipeline.md](docs/tts/pipeline.md) — render, conversion, costs, and gaps
- [docs/tts/quality-gates.md](docs/tts/quality-gates.md) — approved gates and how to run them
- [docs/operations/scaling.md](docs/operations/scaling.md) — multi-instance safety, claims and deadlines
- [docs/operations/roadmap.md](docs/operations/roadmap.md) — what is still missing and what each gap blocks
- [media-tools/library/README.md](media-tools/library/README.md) — authoring the music, break-liner and jingle library; manifest, speak/upload/seed/promote workflow
- [docs/archive/](docs/archive/README.md) — completed plans and superseded research