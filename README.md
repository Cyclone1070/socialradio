# SocialRadio

An AI radio backend. It scrapes Reddit conversations, clusters them into topics, writes a call-in
talk-radio script, synthesizes it with a speech service, and streams each station as a live HLS
playlist — conversations interleaved with music it owns and pre-recorded "we'll be right back"
announcements. There are no adverts: the advert type, its table and its picker were removed.

```
Reddit → scrape → cluster → script → speech → queue → live HLS
```

A station with no listeners costs nothing: the playhead is a lazy virtual clock advanced by manifest
requests, and the audio is static files served from object storage.

## Layout

| Path | What it is |
|---|---|
| `src/content` | Reddit acquisition: scrape jobs, the fetcher client, dedup, the word-count guard, the scrape lease |
| `src/channel` | Stations, the queue, the playhead, the HLS manifest, topic clustering |
| `src/script` | Two-stage call-in script generation (LLM) |
| `src/voice` | HTTP client for the speech service |
| `src/media` | Music, break liner and jingle pools the queue draws filler from |
| `src/user` | Login, identity, roles, the boot-time admin seed |
| `src/infrastructure` | Database, storage, logging, auth guards, healthcheck, the shared claim lease |
| `reddit-fetcher/` | Sidecar: browserless, reddit browsing, the pacing queue |
| `voice-service/` | Sidecar: TTS engine, voice casting, concatenation, measured duration |
| `tts/` | Locked TTS assets: base voices, runners, quality gates, approved audition |
| `deployment/` | Docker compose, the Tier 1 mocks, the test suites |
| `docs/` | Main docs at `docs/index.html`; `docs/README.md` is the reference map: architecture, script format, Reddit, TTS, operations |

## Running it

```sh
cp .env.example .env      # fill in LLM_API_KEY; the rest works as-is against local docker
docker compose -f deployment/docker/docker-compose.yml up --build
```

On macOS with podman, use `podman compose -f deployment/docker/docker-compose.yml up --build`.
Every service then runs inside the podman machine, so the topology matches deployment:
the app reaches the fetcher by service name, and the fetcher reaches browserless over the
compose network rather than a host-to-VM forward.

Migrations run as their own compose service, never on app boot. Ports: app `:3000`, SeaweedFS `:9000`
(console `:9001`), browserless `:4000`, speech service `:3002`; the fetcher is reachable only inside the
compose network. A station needs rows in the music, break liner and jingle tables before it sounds like anything
— with an empty library the queue still fills, but every filler points at the placeholder key
`jingles/station-id.mp3`, which nothing uploads.

## HTTP surface

| Method | Path | Auth |
|---|---|---|
| `GET` | `/healthcheck` | none |
| `POST` | `/auth/login` | none |
| `GET` | `/users/me` | JWT |
| `GET` | `/channels` | JWT |
| `POST` | `/channels` | JWT |
| `GET` | `/channels/active` | `X-Internal-Token` |
| `POST` | `/channels/:id/subreddits` | JWT |
| `GET` | `/channels/:id/subreddits` | JWT |
| `DELETE` | `/channels/:id/subreddits/:subName` | JWT |
| `GET` | `/channels/:id/live.m3u8` | none for public stations, JWT for private |
| `GET` | `/admin/channels/:id/topics` | admin |
| `POST` | `/admin/feeds/scrape` | admin |
| `GET` | `/admin/feeds/scrape/:jobId` | admin |
| `GET` | `/admin/feeds/subreddits` | admin |
| `PATCH` | `/admin/feeds/subreddits/:subredditName` | admin |
| `DELETE` | `/admin/feeds/cache` | admin |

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
sh deployment/tests/run-contract-tests.sh    # Tier 2: one toy probe per real boundary
```

Tier 1 is black-box: the real app, database and storage, with the LLM, reddit and speech boundaries
served by the mocks in `deployment/mocks/`. Tier 2 fires a handful of small probes at the real
providers and skips loudly for whatever it cannot reach — a 429 or an unreachable reddit is
availability, not a broken contract.

## Docs

Start at [docs/README.md](docs/README.md). It has the current decisions and a task → doc map.

- [docs/architecture.md](docs/architecture.md) — placement rules and the guardrails `src/architecture.spec.ts` enforces
- [docs/script-format.md](docs/script-format.md) — the three-voice, four-stage call-in segment
- [docs/reddit.md](docs/reddit.md) — the fetcher contract, per-source comment order, embed flag, and one-fetcher rule
- [docs/tts/README.md](docs/tts/README.md) — locked Libra-TTS + OpenVoice V2 pipeline; current state
- [docs/tts/cast.md](docs/tts/cast.md) — Nina + Sam (talk show), Bob (news), and the derived guest pool
- [docs/tts/pipeline.md](docs/tts/pipeline.md) — render, conversion, costs, and gaps
- [docs/tts/quality-gates.md](docs/tts/quality-gates.md) — approved gates and how to run them
- [docs/operations/scaling.md](docs/operations/scaling.md) — multi-instance safety and deadlines
- [docs/operations/roadmap.md](docs/operations/roadmap.md) — what is still missing and what each gap blocks
- [docs/archive/](docs/archive/README.md) — completed plans and superseded research
