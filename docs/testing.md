# Testing and handover QA report

Last verified: **2026-12-23**.

This is the current map for verification. The code is the authority for behaviour;
[README.md](README.md) is the documentation map and [operations/roadmap.md](operations/roadmap.md)
is the one place for unfinished product work.

## Three verification layers

| Layer | Command | What it actually proves |
|---|---|---|
| Unit / static gate | `npm run gate` | format, ESLint, `tsc --noEmit`, architecture guardrails, unit tests and CLI tests. No database, network or container. |
| Tier 1 black box | `COMPOSE_BIN='podman compose' sh deployment/tests/run-docker-test.sh all` (omit the prefix for Docker) | the real app and workers, two app instances, PostgreSQL, SeaweedFS and the real HLS/queue/story/voice-client paths against deterministic mocks. |
| Tier 2 live contracts | `sh deployment/tests/run-contract-tests.sh` | the configured live model routes, plus the real Reddit fetcher and speech service where reachable. It does not prove provider response quality or TTS listening quality. |

Do not treat the layers as interchangeable. A green unit run does not prove routes, storage, claims or two-instance correctness; a green Tier 1 run does not prove provider fidelity, Reddit reachability or real TTS quality.

## Fast gate — `npm run gate`

It runs Prettier, ESLint plus `tsc --noEmit`, the CLI lint/typecheck, Jest, and the CLI Jest suite in that order.

Verified 2026-12-23: **129 suites / 1,240 tests** and **CLI 7 suites / 43 tests** pass.
`npx tsc --noEmit` also passes. `npx jest --runInBand` passes the same 129/1,240 tests.

Operational note: the heavy image/local-feature suites use Jest's 5 s hook/test
timeout. While Podman was building or while the host was heavily loaded, a parallel
`npm run gate` hit timeouts in those suites; the same tests pass when run serially.
Run the gate on an idle host, and do not weaken the timeout to hide a real regression.

## Tier 1 — mock-backed full stack

`deployment/tests/run-docker-test.sh` starts the production Compose topology in a
test override. It passes no real provider credentials: `deployment/tests/tier1.env`
and `deployment/tests/model-config/config.json` point the app at the deterministic
mocks in `deployment/mocks/`. The single command builds the app, migration and workers,
starts `app` plus `app2` against the same database, and runs the suites in
`deployment/tests/suites/`:

- `01-healthcheck.sh` — both app instances are alive;
- `02-auth.sh` — login, identity and token handling;
- `03-channels.sh` — channels, line-ups, source ownership and DB invariants;
- `04-security.sh` — route guards and role boundaries;
- `05-playback.sh` — virtual clock, HLS sequence, queue safety, concurrency and self-healing;
- `06-scraping.sh` — Reddit/RSS collection, story preparation and gating through mocks;
- `07-ai-storage.sh` — writer/reviewer loop, images, gate text-only checks, voice-storage paths and aired stories;
- `08-broadcast.sh` — live HLS handshake, chunks, energy, idle wake-up and failure recovery;
- `09-continuity-refusal.sh` — script refusal, parking and recovery.

The runner requires each suite to exercise both app instances when `INSTANCE_ONE_URL` and
`INSTANCE_TWO_URL` differ. It wipes its Compose project volumes at the start and end.
Use a unique host for a concurrent run: project name and many host ports are fixed.

### What the 2026-12-23 audit hardened

- HLS `#EXTINF` counts no longer use a `grep -c … || echo 0` two-line fallback that made
  comparison errors look like success; the recovered-chunk threshold is also the intended `>= 2`.
- The missing-audio `MEDIA-SEQUENCE` test now adds a valid next playable segment. The old
  query could return no first playable chunk, after which an arithmetic error silently counted as pass.
- DB-negative tests use `expect_sql_error <SQLSTATE>` and require the expected SQLSTATE
  (23514 check, 23502 not-null, 23503 foreign key, 23505 unique) instead of accepting any psql error.
- The `current_segment_id` self-heal fixture fails when its precondition is missing instead of skipping itself.
- Token-helper calls are no longer in command substitution subshells; login requests now advance
  the instance-rotation counter, tokens are not echoed to stdout, and a suite that hits only one
  instance fails.
- The model mock parses the real `Target N spoken words for D seconds (allowed a-b; scale by duration).` line
  and returns 500 for a dialogue prompt without it instead of using silently different defaults. It also
  enforces the writer/reviewer/gate model IDs and the configured mock Bearer key.
- The Tier 1 app no longer inherits/builds the unused real `fetcher` dependency; only the four mocks
  and the required DB/migration/storage dependencies are started.
- Suite 07's four call-in fixtures now exceed the 600-character gate material minimum (all four are
  661–715 chars of title plus body); three were previously below it.

Evidence at handover: after the hardening a full Tier 1 run passed **8 of 9** suites; only
07 failed because three fixtures were below the gate precheck minimum. After extending the
fixtures, isolated `07` passed (with `01` and `02`, and both instances exercised). A final
single all-nine run after that last fixture edit was **not** repeated. Re-run it before a
release and retain the full log.

## Tier 2 — live contracts

`deployment/tests/run-contract-tests.sh` sources the repo-root `.env`, switches to the repo root and runs:

- `deployment/tests/contracts/llm-contract.ts` — loads the real `config/config.json` through
  `ModelConfigStore`/`ModelProviderLoader`, checks writer, reviewer and story-gate candidates,
  makes schema-valid writer and reviewer calls through `AiSdkScriptModel`, and calls
  `AiSdkGateDecisionClient` for a probability in [0,1];
- `deployment/tests/contracts/reddit-contract.ts` — drives the live fetcher's exists/top-posts/comments
  endpoints and validates them with the backend's own fetcher DTO schemas;
- `deployment/tests/contracts/voice-contract.ts` — sends a real speech request and checks MP3, headers,
  duration and error responses.

Exit semantics: **0** means every probe ran and said OK; **1** means a probe failed; **2** means
at least one probe printed SKIP, so a check did not happen and the run is INCOMPLETE, not a pass.
Each probe has to actually run; do not change this to hide missing credentials or an unavailable
third-party service.

Required env for a complete run:

- `SOCIALRADIO_AI_GATEWAY_API_KEY` — the standard Social Radio Gateway credential, with model
  routes in `config/config.json`;
- `VOICE_SERVICE_URL` and `VOICE_SERVICE_TOKEN` — a reachable real `voice-service`;
- `REDDIT_FETCHER_URL` — a reachable real Reddit fetcher.

Available credentials and setup on 2026-12-23: the Vercel Gateway credit balance was $10 and
the LLM contract passed all 8 checks; the voice renderer health/auth path was reachable. The local
`localhost:3001` fetcher and `localhost:3002` voice-service were not running, so the Reddit and
voice probes reported SKIP and the runner exited **2**. No complete Tier 2 pass is recorded yet.
The CI `contracts` job is pull-request-only and references repository secrets for the same
variables (plus the provided `VOICE_SERVICE_TOKEN`); fork PRs have no secrets and will fail
the strict job. Confirm the repository secrets exist before relying on it.

Tier 2 does **not** cover live RSS/media/link capture, TTS listening/quality, model answer
quality against a labelled Social Radio corpus, the full Feeds-to-HLS journey, load, security
or chaos. It also currently has no per-request timeout budget.

## What a green run still does not prove

- TTS listening and the approved quality gates for the derived voice pool remain pending.
- Tier 1 uses mocks: model outputs, RSS/media/link fetches, Reddit and voice are deterministic
  fixtures. Some mock negative modes (gate bad/invalid/error, writer/reviewer invalid/error)
  are available but not exercised by a suite.
- There is no deployment/rollback runbook tried against a production-like environment; see
  `operations/roadmap.md` §2.7.
- There is no load, soak, chaos, browser/player or full external-provider drift testing.
- Tier 1 currently has fixed host ports/project name and does not support concurrent runs on
  one host.

Therefore a green gate is necessary but not sufficient for a no-manual-QA worldwide rollout.
Use the stage checks, live contracts, listening sign-off and a canary for that decision.

## Handover checklist

1. Read [README.md](README.md) and [architecture.md](architecture.md) for the map and placement rules.
2. Run `npm run gate` and `COMPOSE_BIN='podman compose' sh deployment/tests/run-docker-test.sh all`;
   keep the logs with their date and host.
3. Start real `reddit-fetcher` and `voice-service` (and `voice-service` needs the configured Modal
   renderer), then run `sh deployment/tests/run-contract-tests.sh`; do not accept exit 2 as a pass.
4. Read [operations/roadmap.md](operations/roadmap.md) for unfinished product work and
   [tts/quality-gates.md](tts/quality-gates.md) for the outstanding listening gates.
5. Keep `current task.md` at the repo root as the active human-maintained task list; dated plans live
   under [archive/](archive/README.md) and are historical only.
