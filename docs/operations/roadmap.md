# Roadmap and known gaps

What SocialRadio needs and does not have yet. Last verified against the code:
**2026-12-09**; TTS section updated **2026-12-15**; Reddit scrape guards updated **2026-12-16**.

This is the one place a "not built yet" belongs. Completed implementation logs
live in [../archive/](../archive/); current architecture is
[../architecture.md](../architecture.md); scaling is [scaling.md](scaling.md).

Every entry says what it blocks, because that decides the order.

## 1. Built, but not wired

### 1.1 No sign-up route

`UserService.create(dto, passwordHash)` exists and is unit-tested; no controller
exposes it. The only account that can exist is the admin seeded at boot from
`ADMIN_EMAIL` / `ADMIN_PASSWORD`.

- **Blocks:** multi-tenancy. Channels belong to a user, so with a single account the
  ownership model is never exercised.
- **Done means:** `POST /auth/register` behind the same validation as login, with
  duplicate-email 409 and weak-password 400 pinned by tests.

### 1.2 No media library content or write API

`src/media/` has a service and three tables (`music_track`, `break_liner`,
`jingle`), and no controller. The `media-tools` CLI can speak, add, publish,
promote, seed, and remove; the missing piece is real content and an operator
workflow, not the machinery.

- **Blocks:** a station that sounds like a station. With an empty library the queue
  still fills, but breaks and filler come out shorter than intended.
- **Done means:** break-liner pool spoken against a real engine, songs and jingles
  chosen and recorded, and reconcile-plus-prune run once against a real library
  with a deletion. Uploading arbitrary user audio is a separate security decision.

### 1.3 No CORS

`src/main.ts` never calls `enableCors`.

- **Blocks:** any browser player on another origin. Same-origin works only behind a
  proxy not in this repository.
- **Done means:** an origin allowlist from configuration, not `*`. Audio URLs are
  public; the API is not.

### 1.4 The conversation hands off to something it cannot know

The dialogue prompt asks for a quick final reaction/joke before a natural
transition. What follows is a break liner and a song chosen after the conversation
is written, and the next conversation is a different thread. The model invents a
hand-off, then the station announces the break again.

- **Blocks:** a clean seam. Every break announces itself twice, and the first one is
  a guess.
- **Done means:** the conversation ends on its own story; the prompt says so; the
  station owns the break.

### 1.5 The break liner has no music under it

Segments are separate files in the manifest; nothing mixes, fades, or crossfades.
The liner starts on the last syllable of the goodbye, in a new voice, with no sting.

- **Blocks:** the break sounding like a station rather than a playlist with
  interruptions.
- **Done means:** a bed or sting under each liner, mixed when the clip is spoken,
  so playback needs no new step. The repo has `fluent-ffmpeg` in `package.json`, but
  there is no current mix step in `media-tools` or the voice service.

## 2. Never built

### 2.1 A listener client

Nothing in this repository plays the stream. The in-repo consumers of
`GET /channels/:id/live.m3u8` are curl assertions in the Docker suites; no real
player is exercised.

- **Blocks:** knowing a real player accepts the manifest headers, chunk URLs, and
  storage public URL. They have only been checked by a test client.
- **Done means:** a browser or phone playing a public station end to end from a host
  that is not localhost. Probably a separate artifact, not a backend slice.

### 2.2 Content safety

No NSFW, profanity, or topic filter exists between a scraped thread and a
synthesized broadcast voice. Scraping stops at a 3,000-word comment target, with a
comment-count safety ceiling and time budgets. Per-source comment order can be set
to Top (default) or Controversial; neither order is a quality filter, and
Controversial surfaces disagreement, including heated comments.

- **Blocks:** running a station whose output you are willing to publish.
- **Done means:** a decision first — filter at ingest, filter at generation, or
  accept the source — then code that enforces it.

### 2.3 Analytics and observability

No listener counts, play history, or per-station health. Logging is structured JSON
and nothing aggregates it.

- **Blocks:** operating the thing. There is no way to answer "is anyone listening",
  "what aired last night", or "has generation been failing for an hour".
- **Done means:** at minimum a health signal when generation fails repeatedly.

### 2.4 Advertising as a business

There is no advertising anywhere: the advert type, table, and picker were removed.
The station says "we'll be right back" in its own voice over music it owns.

- **Blocks:** selling anything. No campaigns, targeting, scheduling, reporting, or
  proof a slot aired.
- **Done means:** a product decision about whether ads are a feature at all; the
  break liner is the seam.

### 2.5 Production shape

Deployment is one development compose file. The CDN design — 2-second manifest
caching, request collapsing, 0.5 req/s origin cap per station — exists as prose in
[../archive/hls-migration-plan-2026-09.md](../archive/hls-migration-plan-2026-09.md)
and as configuration nowhere.

- **Blocks:** the economics the architecture was chosen for. Without edge caching,
  every listener is an origin request.
- **Done means:** an edge config checked in (or documented as a manual step), a
  production compose or manifest, and a backup/retention plan for Postgres and the
  media bucket.

### 2.6 No infrastructure as code

There is no Terraform in this repository. The app creates its own bucket at boot:
`storage.service.ts` issues `CreateBucketCommand` and a public-read policy. The two
buckets the media phase needs exist only in the test compose and in prose.

This is deliberate for the TTS lab: **Modal apps are Python, not Terraform**, and
RunPod is a pod. The community Terraform provider manages Modal environments,
secrets, volumes, dicts, and queues, but not functions or apps. Do not add Terraform
for the app without a concrete provisioning need.

- **Blocks:** provisioning a real environment and the credential split that goes
  with it. An app that creates buckets needs bucket-create credentials, which a
  running station should never hold.
- **Done means:** infrastructure declared outside this repository — both buckets,
  policies, and a runtime credential that can read/write objects but not create or
  re-policy — and a boot health check that fails loudly when the bucket is missing.

### 2.7 No deploy pipeline and no rollback

`ci.yml` runs the gate and the Docker suites. Nothing promotes a build: no migrate,
manifest promote, seed, or boot. The environment variables those steps need are not
written down anywhere.

- **Blocks:** shipping. The media path has only run inside the test stack, where the
  compose file supplies every value.
- **Done means:** a workflow that migrates, promotes the library, seeds it, starts
  the app against a real environment, and a rollback that is written down and tried
  once. The station is append-only, so pointing at an older manifest and re-running
  is the whole rollback.

## 3. External dependencies with lead time

### 3.1 The speech engine

`voice-service` synthesizes with `msedge-tts` — Microsoft's consumer Edge endpoint.

- **Blocks:** commercial use. It is unofficial, carries no licence and no SLA, and
  can change or disappear.
- **Done means:** the locked self-hosted engine behind the same
  `POST /synthesize` contract, with duration measured from the audio.
- **Current work:** pipeline locked to **Libra-TTS + OpenVoice V2**; see
  [../tts/README.md](../tts/README.md) and [../tts/pipeline.md](../tts/pipeline.md).
  Hosts are Nina + Sam (call-in talk show) and Bob (news); guests/callers use a
  derived pool built from the eight Libra base voices
  ([../tts/cast.md](../tts/cast.md)). Base samples and approved quality gates
  exist; the derived manifest, batch runner, and `voice-service` wiring are next.

### 3.2 Reddit access

Scraping is anonymous, through browserless, from whatever IP the host has. There are
no Reddit credentials anywhere.

- **Blocks:** reliability. Datacenter IPs are widely blocked/rate-limited; the Tier 2
  probe passes from a developer machine and SKIPs when Reddit is unreachable.
- **Done means:** a deliberate choice between a Reddit API application and proxies
  per fetcher pair, plus the pacer's one-fetcher-per-egress-IP rule in deployment.

### 3.3 The language model

Script generation is configured by `LLM_MODEL`; `.env.example` sets a free
OpenRouter model (`inclusionai/ling-3.0-flash-sante:free`).

- **Blocks:** predictable cost and availability. The shared free pool returns 429s,
  which the contract probe classifies as provider-unavailable rather than a broken
  contract.
- **Done means:** a paid first-party provider, which is also when the deferred
  second-provider fallback becomes worth building.

## Deliberately not on this list

- **The black-box Docker suites stay black box**; they are not ported to in-process
  spec style.
- **The paid tier runs on pull requests only** — no nightly, no pre-release schedule.
- **One fetcher container**, because it is the pacing point. Scaling means another
  pair with its own egress IP.
- **No `LLM_MODEL` startup check.** It detects at deploy time and does nothing about
  a model retired while the app runs.
- **No invented fallback script** when generation fails: the queue plays filler.
- **Per-slice READMEs stay deleted.** Behaviour duplicated in prose drifts; code and
  `docs/` are where it belongs.

## Next step

Put a real listener on a real station: the section 1 items, an edge config from 2.5,
and a browser or phone pointed at a public channel. That is the only check that
exercises the product the way a listener does, and it forces the two decisions with
real lead time — Reddit access (3.2) and the locked voice pipeline (3.1).

## Related

- [../tts/pipeline.md](../tts/pipeline.md) — locked pipeline, runner, and GPU cost.
- [../tts/quality-gates.md](../tts/quality-gates.md) — approved TTS gates.
- [../archive/plan-browserless-scrape-queue-2026-11.md](../archive/plan-browserless-scrape-queue-2026-11.md)
  — completed browserless/durable-queue implementation.
