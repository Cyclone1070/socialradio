# Running more than one app instance

Last verified: **2026-12-21** (first audited 2026-10-01). Verdict: several app,
scrape-worker and pipeline-worker processes can run against the same database
without corrupting channel, queue, source or story state. Paid work is serialized
per channel (buffer fill, story preparation) and per RSS feed by database claims.
The deployment rule that remains is one fetcher per egress IP. A few behaviours are
process-local and are spelled out below.

## Shared state that stays correct

- **Playhead.** `channel.playhead_started_at`, `current_segment_id`,
  `current_play_order`, and `last_active_at` live on the channel row, so every
  instance computes from the same clock and the idle freeze is derived from stored
  timestamps. The playhead advance runs under `LockMode.PESSIMISTIC_WRITE`
  (`PlaybackService.getLiveManifest`).
- **Story state and one-air.** `story` and `story_item` live in Postgres with the
  per-channel used/aired record. `StoryPickerService.pickForSlot` locks the
  channel row first, verifies that the caller still owns its buffer claim, then
  locks candidate stories and marks the picks `held` under that claim id
  (`held_by_claim_id`). `QueueService.appendBlock` re-validates the slot, loop
  cursor and held-story state under the channel lock and calls
  `StoryContract.commitAired` in the same transaction. The story-state check plus
  conditional writes is the one-air guard; the old cluster dedupe and
  `channel_post_progress` are gone.
- **Story holds.** A hold is scoped to the buffer claim that picked it
  (`held_by_claim_id` = the channel buffer claim token); there is no hold timer.
  The next `pickForSlot` releases holds from older claim tokens in that channel,
  `releaseHolds` updates only rows still held by the caller's token, and
  `commitAired` accepts only the active token. A missed or failed append releases
  its holds. `StoryCleanupService.sweep` repairs a held story whose slot was
  deleted (releasing it to `approved`, or parking it `stale` if its use-by has
  passed).
- **Story preparation claim.** `PipelineWorkerService` takes a per-channel
  conditional claim on `channel.story_claim_id`/`story_claimed_at` before
  preparing that channel (`acquireStoryClaim`). The claim is stale after
  `STORY_PREP_CLAIM_STALE_MS` (**5 minutes**) and is renewed every
  `STORY_PREP_CLAIM_RENEW_MS` (**60 seconds**). Preparation is only due when
  `story_retry_at` is null or past. A channel's trigger also requires a non-empty
  `loop_order`. The successful release clears the claim and the retry mark;
  failure releases the claim and sets the retry mark.
  **Lost claim:** failed renewal marks this run's `StoryClaimOwnershipGuard` lost.
  Preparation and gating call `assertHeld()` at checkpoints before writes and
  model calls; it throws `StoryClaimLostError`, and the worker stops without
  setting a retry mark. The writes remain token/version conditional, so a stale
  run cannot overwrite the new owner. A provider request already in flight cannot
  be cancelled, so duplicate paid calls are still possible if ownership is lost
  during that call.
- **Scrape concurrency.** The claim on `subreddit` is atomic in Postgres, renewed
  by a heartbeat, expires after a staleness window, and a run that loses it stops.
  Reddit collection still goes through the durable `scrape_job` queue.
- **Content pipeline collection.** `subreddit` and `rss_feed` carry their own
  claim/heartbeat/cooldown columns. The poll-only pipeline worker
  (`src/channel/pipeline-worker.service.ts`) selects attached sources that are
  due; `RssCollectorService.collectFeed` takes a per-feed `ClaimLease` (tick
  `RSS_CLAIM_TICK_MS` = 30s, default lease = three ticks = 90s, run cap
  `RSS_FETCH_RUN_CAP_MS` = 2 minutes) before fetching, so a second worker stands
  aside. Reddit goes through `ContentContract.ensureCollected` and the durable
  scrape queue.
- **Line-up writes.** `LineupService.replaceLineup` locks the channel row
  (`LockMode.PESSIMISTIC_WRITE`), validates every source, and rewrites slots and
  their source links in one transaction. `channel.loop_order` records the
  shuffled positions used by every instance; `next_slot_position` is the cursor.
  Deleting a source attached to a slot returns 409 instead of detaching it.
- **Queue order.** `segment` is unique on `(channel_id, play_order)`; concurrent
  appends serialize on the channel row lock and assign play orders from the tail
  read under that lock. `QueueService.ensureFiller` appends its watchdog block in
  one transaction (`appendBlockIn`) under the same lock.
- **No sticky sessions.** Auth is a stateless JWT; audio is plain HTTP from object
  storage; there is no SSE or WebSocket.
- **Sidecars.** The app reaches speech and storage by URL. The fetcher is the
  exception: its pacer is per process, so there is one fetcher per egress IP.
- **Migrations.** A separate compose service runs the single generated baseline,
  never the app on boot.

## In-memory state that affects behaviour

- **RSS failure streaks.** `RssCollectorService.failureStreaks` is a per-process
  `Map`: how many consecutive failures a feed has seen drives the exponential
  backoff (five minutes doubling to a six-hour cap). The resulting cooldown is
  persisted in `rss_feed.fetch_cooldown_until` and gates every attempt, so a
  restart or another worker can shorten the next backoff but cannot bypass an
  active cooldown. Run a single pipeline worker if you want one monotonic streak
  per feed; more workers remain safe for data correctness.
- **Link snapshot cache.** `LinkSnapshotService` keeps successful snapshots in
  two bounded LRU maps (`LINK_SNAPSHOT_CACHE_LIMIT` = 100 entries each), keyed by
  canonical URL and content hash. Failure snapshots are not cached. Every worker
  can rebuild a snapshot from the same safe fetch; no correctness or delivery
  decision depends on the cache being shared.
- **Pipeline sweep overlap.** The worker's `sweeping` flag prevents overlapping
  sweeps within one process only. Across processes, source claims and the
  per-channel story claim serialize the paid parts.
- **Writer/reviewer calls.** Each writer and reviewer prompt is an independent
  stateless structured call through the AI SDK adapter. No model session or
  transcript survives between prompts; after a process or attempt failure the
  database story state remains the source of truth.

## Coordination guards

1. **Buffer batches are deduped per station, not per process.** The channel row
   carries `buffer_claim_id` and `buffer_claimed_at`; `QueueService.bufferAhead`
   takes the claim through `ClaimLease` (`src/infrastructure/lease/claim-lease.ts`)
   with a 30-second tick, a 90-second lease (three ticks) and a 10-minute run cap
   (`BUFFER_CLAIM_TICK_MS`, `BUFFER_CLAIM_LEASE_MS`, `BUFFER_CAP_MS`). It renews
   while running, stops before the next paid step if the claim moves on, and the
   append rejects a block whose token no longer matches.
2. **A story is aired once, at append.** `SlotFillerService` holds picked stories
   under the buffer claim token. `QueueService.validateTalkBlock` and
   `StoryContract.commitAired` reject a story that is not `held` for the
   expected slot, channel and claim token. The old cluster-id dedupe in
   `appendBlockIn` was removed; there is no `claimNextTopicCluster` method.
3. **The playhead is not a read-modify-write race.** It is read and mutated inside
   `em.transactional` with `LockMode.PESSIMISTIC_WRITE`
   (`playback.service.ts`).
4. **The admin seed race is handled.** A unique violation means another instance
   seeded; any other error still fails loudly.
5. **Filler top-up is appended under the station lock.** The watchdog decides on a
   runway and writes the rows in one transaction (`appendBlockIn`), so a second
   instance taking the lock afterwards finds no hole left to fill. There is no
   separate `ensureInstantFiller` method.
6. **Story preparation is claimed per channel.** The per-channel claim described
   above prevents two workers preparing/gating the same channel at once in normal
   operation; the known lost-claim edge is noted under "Shared state".

## The one-fetcher rule

The fetcher's pacer is 500–1000 ms per request with same-subreddit serialization.
Running more than one fetcher container breaks the pacing that keeps Reddit
traffic acceptable. The fetcher is one container by design because it *is* the
pacing point.

If it must scale, the unit is a **(browserless + fetcher) pair with its own egress
IP**. Reddit's limits are per IP; a second fetcher behind the same egress IP only
doubles the rate the pacer exists to hold down.

## Verification

- `npm run gate` is green (2026-12-21): 128 suites / 1,244 tests plus CLI 7 suites
  / 43 tests. Unit tests cover the buffer lease, append rollback/hold checks,
  story preparation claims and lost-claim checkpoints, story evidence-cache
  reuse and negative persistence, stored image extraction/loading and writer/reviewer image-message
  transport through the configured `LlmProvider` adapter,
  story picker holds, RSS fetch claims, watchdog
  filler, pipeline sweeps and the seed race.
- **Tier 1 Docker is migrated to the current contracts (re-verified 2026-12-20).** The nine black-box
  suites and `deployment/mocks/` exercise the current line-up/story/writer/RSS
  contracts against the real app, workers, database and storage. The two-instance
  harness in the test compose file (two app containers on one database) is part
  of that stack. `StoryPrepService` prefetches `StoryMatchService` rows for the
  current grouping version, reuses positive winners or complete four-method
  negatives, and writes fresh positive/negative outcomes; old or partial rows
  recompute, so bump `GROUPING_CONSTANTS.version` when matchers change. Tier 1
  seeds a stored PNG and asserts writer/reviewer requests carry image parts; the
  gate is text-only. The writer and reviewer each require an explicit role vision
  model (`WRITER_LLM_VISION_MODEL` / `REVIEWER_LLM_VISION_MODEL`). Acceptance is against deterministic mocks only:
  voice replays a fixed test recording, not the live engine. Exact,
  perceptual-hash, local OCR text and local-feature
  (OpenCV.js ORB WASM, nullable `post_media.local_features`, 0.75 both-direction
  ratio test, deterministic similarity verification, 12-inlier floor) matching
  are implemented and unit-tested; null/malformed/legacy feature payloads safely
  give no match, and extraction failures never fail capture. The runner image
  keeps `tesseract-ocr` and `tesseract-ocr-data-eng`; the local-feature slice
  regenerated the baseline migration with MikroORM and updated the Tier 1
  grouping-version assertion to `v4`; the full Tier 1 stack is green with that
  baseline and the OpenCV.js WASM package. A green run is not evidence for TTS
  quality or real-provider behaviour.

## Deadlines and configuration

- **Fetcher call:** `REDDIT_FETCHER_TIMEOUT_MS` defaults to **180000 ms (3 min)**.
  Measured real calls were 4.4–9.4 s, median ~6.5 s, including the pacer delay.
  A 60 s ceiling used to abort successful comment collections, so do not lower it
  without re-measuring. The walk keeps its own 30-minute cap.
- **RSS fetch:** `RSS_FETCH_TIMEOUT_MS` defaults to **15000 ms** and
  `RSS_MAX_BYTES` to **2,000,000** decompressed bytes. `RSS_REFRESH_MINUTES`
  (default **15**) is how long a successfully fetched feed stays out of the due
  list. A feed stores at most `RSS_ITEMS_PER_FETCH` = **50** new articles per
  fetch, ignores articles older than the **7-day** raw window, stores summary/
  content up to 20,000 characters, and records failure cooldown starting at five
  minutes and doubling to a six-hour cap (`RSS_FAILURE_COOLDOWN_BASE_MS`,
  `RSS_FAILURE_COOLDOWN_MAX_MS`). It honours `ETag`/`If-Modified-Since`. The
  per-feed claim has a 30-second tick, a 90-second default lease and a 2-minute
  run cap.
- **Story lifecycle:** constants live in `src/story/story.constants.ts`:
  `STORY_USE_BY_HOURS` (news 48h, call-in 168h), `STORY_COOLDOWN_HOURS` (72h),
  `STORY_LOOKBACK_HOURS` (72h), `STORY_RETENTION_DAYS` (14 days after airing)
  and `STORY_RAW_WINDOW_DAYS` (7). `StoryCleanupService.sweep` parks stale
  open/approved stories, repairs held stories whose slot was deleted, purges aired
  stories past retention with their item snapshots, and deletes RSS articles older
  than the 7-day raw window. Reddit raw posts are purged by
  `ScraperService.cleanupOldData` (7-day `SCRAPE_WINDOW_MS`) on scrape and via
  `DELETE /admin/feeds/cache`.
- **Pipeline sweep:** `PIPELINE_SWEEP_MS` defaults to **15000 ms**. The worker is
  poll-only (no `LISTEN` connection); each sweep collects due attached sources,
  runs `StoryContract.sweep`, then prepares due line-up channels under the story
  claim. Story retry backoff after a gate outage is
  `storyGateRetryDelaySeconds(attempts)` (60s doubling to a 15-minute cap); other
  preparation failures set a 60s retry (`STORY_PREP_RETRY_BASE_SECONDS`). A
  successful preparation clears the mark.
- **Model configuration:** the story gate is TypeSafe Jev. It needs `TYPESAFE_API_KEY`; optional `GATE_JEV_MODEL` (default `jev-1.16.0`) and `GATE_JEV_BASE_URL` (default `https://api.typesafe.ai`) select the pinned model and endpoint. `JevGateDecisionClient` posts one state and one Noul question to `/v1/systemone`; missing values fail the call. The Noul is thresholded at 0.7 and its result is only a good/bad verdict. The request times out after 30 seconds. A provider or malformed-answer failure increments `gate_attempts`, leaves the story open and sets the channel retry mark.
  `LLM_PROVIDER` selects a registered `LlmProvider` for the writer and reviewer (default `deepseek`); `WRITER_LLM_PROVIDER` and `REVIEWER_LLM_PROVIDER` can override it per role. Their `*_API_KEY`, `*_BASE_URL` and `*_MODEL` settings fall back per setting to `LLM_*`; a missing role model fails the call. The adapter contract is in [docs/architecture.md](../architecture.md#model-provider-boundary). The model call timeout is 30s to first chunk, 15s between chunks and 5 minutes total (`LlmService.generateStructured`). Image input for a writer or reviewer requires an explicit role vision model on that adapter's allowlist. Each slot script attempt is capped at 3 review rounds, 250,000 tokens and 10 minutes, with 2 hard-validation attempts (see [docs/script-format.md](../script-format.md)).
- **Media and link fetch:** image downloads and link snapshots use the same
  safe-fetch envelope. Defaults are **15000 ms**, **2,000,000** decompressed bytes
  and **3** manual redirects, settable through `MEDIA_FETCH_TIMEOUT_MS`,
  `MEDIA_MAX_BYTES`, `MEDIA_REDIRECT_LIMIT`, `LINK_FETCH_TIMEOUT_MS`,
  `LINK_MAX_BYTES` and `LINK_MAX_REDIRECTS`. Image bytes are stored once per
  SHA-256 under `reddit/images/`; video-kind posts store metadata only. The link
  snapshot cache is in-process and bounded (above).
- **Speech client:** still has **no explicit timeout** in
  `src/voice/audio.service.ts`. The voice-service render job now has a
  `VOICE_RENDERER_TIMEOUT_MS` per HTTP attempt (default 180000 ms) plus one
  retry, but the app's fetch is not bounded by that. Add a deadline for the
  slower GPU service.
- **Not done:** cancelling an in-flight model call the moment a claim is lost. For
  the buffer lease the cap stops renewals and the next checkpoint stops the next
  paid step, but one call can still finish. The story-preparation claim has the
  lost-claim edge described above.
- **Known edge:** `RedditScraperService.exists()` still returns `false` when the
  fetcher call fails (malformed payloads throw), so a transient outage can read
  as "source not found" during source validation.

## Related

- [../architecture.md](../architecture.md) — placement and guardrails.
- [../reddit.md](../reddit.md) — fetcher contract.
- [../operations/roadmap.md](roadmap.md) — remaining production gaps.
