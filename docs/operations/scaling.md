# Running more than one app instance

Last verified: **2026-12-17** (first audited 2026-10-01). Verdict: several instances
can run without corrupting anything; the two places that did the same paid work
twice are fixed. The only remaining deployment rule is the one-fetcher rule below.

## Shared state that stays correct

- **Playhead.** `channel.playhead_started_at`, `current_segment_id`,
  `current_play_order`, and `last_active_at` live on the channel row, so every
  instance computes from the same clock and the idle freeze is derived from stored
  timestamps.
- **Per-post consumption.** `channel_post_progress` records what a channel has
  already aired. It is written after the work; the buffer claim closes the race.
- **Scrape concurrency.** The claim on `subreddit` is atomic in Postgres, renewed by
  a heartbeat, expires after a staleness window, and a run that loses it stops.
- **Content pipeline collection.** `subreddit` and `rss_feed` carry their own
  claim, heartbeat and cooldown columns. The poll-only pipeline worker
  (`src/channel/pipeline-worker.service.ts`) decides which attached sources are
  due; `RssCollectorService` takes a per-feed claim before fetching, so a second
  worker stands aside rather than duplicating the fetch. Reddit goes through the
  existing durable `scrape_job` queue.
- **Line-up writes.** `LineupService.replaceLineup` locks the channel row
  (`LockMode.PESSIMISTIC_WRITE`), validates every source, and rewrites slots and
  their source links in one transaction. `channel.loop_order` records the
  shuffled positions used by every instance.
- **Queue order.** `segment` is unique on `(channel_id, play_order)`; concurrent
  inserts retry by re-reading the latest order.
- **No sticky sessions.** Auth is a stateless JWT; audio is plain HTTP from object
  storage; there is no SSE or WebSocket.
- **Sidecars.** The app reaches speech and storage by URL. The fetcher is the
  exception: its pacer is per process, so there is one fetcher per egress IP.
- **Migrations.** A separate compose service runs them, never the app on boot.

## In-memory state that affects behaviour

There is no per-process buffer map in the current code. `bufferAhead` takes a
`ClaimLease` on the channel row before it reads the runway, and every paid step
checks that lease. The database claim is the only coordination point.

RSS retry streaks are the one per-process exception:
`RssCollectorService.failureStreaks` remembers how many consecutive failures a
feed has seen so the next cooldown doubles. The cooldown itself is persisted in
`rss_feed.fetch_cooldown_until` and gates every attempt, so a restart can shorten
the next backoff but cannot bypass an active cooldown. Failure streaks are best
run with one pipeline-worker process, matching the one-fetcher rule below; more
workers are safe for data correctness but may retry a feed sooner after a
restart.

Link snapshot reuse is also process-local (`LinkSnapshotService`, bounded LRU
keyed by canonical URL and content hash). It saves repeat extraction, but every
worker can rebuild a snapshot from the same safe fetch; no correctness or
delivery decision depends on the cache being shared.

## Fixed findings

1. **Buffer batches are deduped per station, not per process.** The channel row
   carries `buffer_claim_id` and `buffer_claimed_at`; a batch takes the claim with
   one conditional write, stands aside if another instance holds it, renews every
   30 seconds, and stops before the next paid step if the claim moves on. A claim
   untouched for three beats is up for grabs. The shared lease lives in
   `src/infrastructure/lease/claim-lease.ts`.
2. **Duplicate conversations are rejected at append time.** Topic selection is a
   read; the station claim is what stops two instances buffering the same station.
   When a block is appended, the station row is locked and the segment table is
   checked for an existing `TalkSegment` with the same `clusterId`; a duplicate is
   dropped rather than aired twice. There is no separate `claimNextTopicCluster`
   method in the current code.
3. **The playhead is not a read-modify-write race.** It is read inside
   `em.transactional` with `LockMode.PESSIMISTIC_WRITE`
   (`playback.service.ts`). The original audit read the mutation without the
   transaction wrapper; withdrawn.
4. **The admin seed race is handled.** A unique violation means another instance
   seeded; any other error still fails loudly.
5. **Filler top-up is appended under the station lock.** The watchdog decides on
   a runway and writes the rows in one transaction (`appendBlockIn`), so a second
   instance taking the lock afterwards finds no hole left to fill. There is no
   separate `ensureInstantFiller` method in the current code.

## The one-fetcher rule

The fetcher's pacer is 500–1000 ms per request with same-subreddit serialization.
Running more than one fetcher container breaks the pacing that keeps Reddit
traffic acceptable. The fetcher is one container by design because it *is* the
pacing point.

If it must scale, the unit is a **(browserless + fetcher) pair with its own egress
IP**. Reddit's limits are per IP; a second fetcher behind the same egress IP only
doubles the rate the pacer exists to hold down.

## Verification

- Unit tests own the buffer claim, append-time conversation dedupe, seed race, and
  watchdog top-up.
- The Docker suite drives the pipeline end to end (playback and talk generation).
- The two-instance checks are a committed harness: the test stack runs two app
  containers on one database, addressed by name. Suites 01, 05, 07, and 08 exercise
  health, playback, claims, and broadcast across the pair.

## Deadlines

- **Fetcher call:** `REDDIT_FETCHER_TIMEOUT_MS` defaults to **180000 ms (3 min)**.
  Measured real calls were 4.4–9.4 s, median ~6.5 s, including the pacer delay.
  A 60 s ceiling used to abort successful comment collections, so do not lower it
  without re-measuring. The walk keeps its own 30-minute cap.
- **RSS fetch:** `RSS_FETCH_TIMEOUT_MS` defaults to **15000 ms** and
  `RSS_MAX_BYTES` to **2,000,000** decompressed bytes. A feed's retry cooldown
  starts at five minutes and doubles to a six-hour cap. `RSS_REFRESH_MINUTES`
  (default **15**) is how long a successful fetch keeps the feed out of the due
  list. Reddit sources are kept for up to the 7-day raw window before a
  successful scrape is due again.
- **Media and link fetch:** image downloads and link snapshots use the same
  safe-fetch envelope. Defaults are **15000 ms**, **2,000,000** decompressed
  bytes and **3** manual redirects, settable through `MEDIA_FETCH_TIMEOUT_MS`,
  `MEDIA_MAX_BYTES`, `MEDIA_REDIRECT_LIMIT`, `LINK_FETCH_TIMEOUT_MS`,
  `LINK_MAX_BYTES` and `LINK_MAX_REDIRECTS`. Image bytes are stored once per
  SHA-256 under `reddit/images/`; video-kind posts store metadata only.
- **Pipeline sweep:** `PIPELINE_SWEEP_MS` defaults to **15000 ms**. The worker
  is poll-only (no `LISTEN` connection); an empty or slow sweep does not overlap
  itself within one process.
- **Model call:** 30 s to first chunk, 15 s between chunks, 5 minutes total.
- **Speech client:** still has **no explicit timeout**. `voice-service` now returns
  real Edge TTS audio, but `src/voice/audio.service.ts` does not set a deadline on
  its fetch. This is a known gap; add one when the engine is replaced with a slower
  GPU service.
- **Not done:** cancelling an in-flight call the moment the claim is lost. The cap
  stops renewals and the next checkpoint stops the next paid step; one call can
  still finish.
- **Known edge:** `exists()` swallows any fetch failure as "no". The shape predates
  the deadline, but the caller can act on a false answer.

## Related

- [../architecture.md](../architecture.md) — placement and guardrails.
- [../reddit.md](../reddit.md) — fetcher contract.
- [../operations/roadmap.md](roadmap.md) — remaining production gaps.
