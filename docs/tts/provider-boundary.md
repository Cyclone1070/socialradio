# TTS provider and worker boundary

Last designed: **2026-12-21**. Status: **proposed; no code has changed.**

This is the design for putting the locked TTS pipeline behind a replaceable
computation provider. It does not change the locked voice pipeline or quality
gates; see [pipeline.md](pipeline.md), [cast.md](cast.md) and
[quality-gates.md](quality-gates.md).

## Decision

Keep the app-facing boundary where it is. `src/voice` continues to call
`voice-service` over HTTP with an accepted `Script`, and receives audio, its
measured length and the caller voice ids. The app, the script and the database
never see a provider, a model, a seed, a sample rate or a GPU URL.

Put the new seam inside `voice-service`:

- `voice-service` owns **voice direction**: casting, caller rotation, seed
  choice, the voice catalogue, and turning an accepted script into a planned
  batch.
- A new **render worker** owns **computation**: model loading, Libra synthesis,
  terminal-frame repair, OpenVoice conversion, guest/caller FX and output
  normalization. It does not know about channels, stories, speakers, rotation,
  the app database or the script slice.
- A `SpeechRenderer` port separates them. `voice-service` calls only that
  interface. The Modal deployment, a later AWS or Google Cloud deployment of the
  same worker, and the development `msedge` placeholder are adapters behind it.

No new app slice and no shared domain package.

## Ownership

| Context | Owns | Must not know |
|---|---|---|
| `src/script` | spoken text, speaker identities, the allowed and required cast, and `delivery` | voice ids, voice assignments, models, providers |
| `src/voice` (`VoiceContract`, `AudioService`) | `synthesizeScript`, HTTP to `voice-service`, audio storage and measured length | casting, provider details |
| `voice-service` | bind each script speaker to a voice assignment; rotate caller voices; choose seeds; build the plan; call the renderer; order the returned clips; assemble and measure the final track | cloud/vendor SDKs and raw model shapes |
| render worker | produce exactly the clips for one plan: Libra render, terminal repair, derived conversion, FX and resampling | channel, story, script, DB, casting, rotation |
| `tts/quality` | offline gates and listening evidence | the online request flow |

`SpeechRenderer` is an **outbound** port. The app cannot call it and no public
`voice-service` route names a provider.

```text
channel -> VoiceContract (src/voice) -> POST /synthesize -> voice-service
                                                              |
                                                cast + plan + order turns
                                                              |
                                                      SpeechRenderer (port)
                                                        /             \
                                           msedge (dev/test)     render worker
                                                                  |
                                                            Libra -> terminal repair
                                                            -> OpenVoice -> FX
                                                            -> canonical WAV
```

The worker will be deployed on Modal first and can later run on AWS or Google
Cloud. `voice-service` sees only a configured endpoint and the port contract.

## The contracts

These types are owned by the party that enforces them. They import no vendor SDK,
no app script type and no Modal type.

### App -> voice-service: unchanged

`POST /synthesize` still takes an accepted `Script` (v2): each turn has
`speaker`, `text` and `delivery` (`style`, optional `pace`).
`VoiceContract.synthesizeScript` still returns stored audio, `durationSeconds`,
`storyIds` and optional `callerVoiceIds`. No field is added. `voice-service`
directly serves only this endpoint plus health.

### voice-service -> renderer: the new port

```ts
type VoiceId = string;                  // app-visible stable voice identity
type BaseVoiceId =
  | "nina" | "sam" | "bob" | "sofia" | "aliya" | "maya" | "omar" | "jon";

interface VoiceReference {
  id: string;                           // catalog entry for an acted reference clip
  sha256: string;                       // exact reference bytes used
}

type RenderVoice =
  | { kind: "direct"; performer: BaseVoiceId }
  | {
      kind: "derived";
      performer: BaseVoiceId;           // source host, different from target
      target: BaseVoiceId;
      reference: VoiceReference;
      fxChain: string;                  // locked stable FX profile id
      tau: 0.3;
    };

interface SpeechTurnPlan {
  turnId: string;                       // unique in the job; from the original turn index
  text: string;                         // tags preserved for the engine
  language: "en";
  delivery: TurnDelivery;               // style and optional pace
  seed: number;                         // the existing deterministic seedForTurn value
  voice: RenderVoice;                   // fully resolved recipe, no lookup needed by the worker
}

interface SpeechRenderJob {
  protocolVersion: 1;
  jobId: string;                        // deterministic for this plan; a retry reuses it
  voiceCatalogVersion: string;
  turns: readonly SpeechTurnPlan[];
  output: {
    encoding: "wav";
    sampleRate: 24000;
    channels: 1;
    sampleFormat: "pcm_s16le";
  };
}

interface RenderedClip {
  turnId: string;
  audio: Uint8Array;                    // the canonical WAV declared by job.output
  sampleRate: 24000;
  channels: 1;
}

interface SpeechRenderResult {
  jobId: string;
  rendererId: string;                   // logged, never a branch in voice-service
  clips: readonly RenderedClip[];
}

interface SpeechRenderer {
  readonly id: string;                  // selected by VOICE_RENDERER
  render(job: SpeechRenderJob): Promise<SpeechRenderResult>;
}
```

`voiceCatalogVersion` names the immutable voice-manifest snapshot in use. Its
shape is:

```ts
interface VoiceProfile {
  id: VoiceId;
  recipe: RenderVoice;
  defaultDelivery: TurnDelivery;        // pinned baseline from cast.md
}

// SpeakerId is defined by the script slice, not by voice-service.
// e.g. "Nina" | "Sam" | "Bob" | "Caller"

type VoiceAssignment =
  | { kind: "fixed"; voiceId: VoiceId }
  | { kind: "rotating"; pool: readonly VoiceId[] };

interface VoiceCatalogSnapshot {
  version: string;                      // hash of this snapshot
  assignments: Readonly<Record<SpeakerId, VoiceAssignment>>;
  voices: readonly VoiceProfile[];
}
```

The snapshot contains one voice assignment per script speaker — a fixed voice
for a host, or a rotating pool for a caller — and the approved render recipes
behind the voice IDs. `VoiceId` is the stable, app-visible identity (for example
a derived caller ID); it is not the model speaker ID. The worker receives the
resolved `RenderVoice`, not the catalogue, and never chooses a voice.

The plan carries only what the worker needs: text, delivery, seed and the voice
recipe. No speaker name, story id, channel id or script document crosses this
boundary. `voice-service` does the casting and keeps the existing `VoiceCaster`
behaviour; only the chosen voice and its recipe travel onward.

## Where the cast mapping is decided

The speaker vocabulary itself is owned by the **script slice**. The authority for
who may speak is `CALL_IN_CAST`, `NEWS_BASE_CAST` and `NEWS_CAST`, checked through
`allowedSpeakersForRequest` and `requiredSpeakersForRequest` in
`src/script/script-validator.ts`. The accepted `Script` carries `speaker`; the
voice service does not get a second speaker enum and does not decide which
speakers are allowed. That belongs here because these names are the dialogue
roles and they vary by `slot.kind`.

The **voice assignment** for an allowed speaker is data owned by `voice-service`,
not by a provider adapter or the app. [cast.md](cast.md) sets the policy: fixed
host voices, host lines directly from Libra, derived voices from a source
performance plus another base voice as the target reference, and the rotating
caller pool.

This boundary is enforced, not left to memory. The script slice is the one
source for speaker IDs and cast rules. The proposed contract arrangement is:

1. Put the speaker vocabulary and its slot-kind cast membership behind one
   script-owned contract export, and have the validator and prompts read it.
2. Generate a small voice-service contract file from that export in
   `npm run gate`. The catalogue's `assignments` are typed
   `Record<SpeakerId, VoiceAssignment>`; the generator check and the catalogue
   loader require exact equality — every speaker has exactly one assignment,
   no unknown assignment. Missing is a startup/compile error, not a fallback.
3. Extend `src/voice/voice.contract.spec.ts` (which already compares the delivery
   and tag vocabularies) to post every allowed cast shape and an unknown speaker.
   The mapping must be total and an unknown speaker must be refused; there is no
   `DEFAULT_VOICE` fallback.

A new or renamed speaker therefore changes the script-owned contract first, and
`npm run gate` fails until the voice mapping catches up. If the check is absent,
current `voice-service/src/voices.ts` shows the risk: it contains `Station`,
special-cases `Caller`, and sends an unknown speaker to Sam. The contract is a
binding, not a second list of allowed speakers, and drift is not accepted as a
limitation.

The concrete mapping is an immutable voice catalogue, proposed at
`voice-service/catalog/voice-catalog.json` and loaded by
`voice-service/src/voice-catalog.ts`. The offline derived-manifest build will
generate and commit it. It has two different things:

- `assignments` binds each script speaker to either a fixed `VoiceId` or an
  ordered `VoiceId[]` that rotates;
- `voices[].recipe` says **how that voice sounds**: the `RenderVoice` above.
  For a derived voice that is the full combination — `performer` (the base
  voice acting the line), `target` and the hashed `reference` clip OpenVoice
  copies, `fxChain`, and `tau`. For a host it is just `{ kind: "direct",
  performer }`.

Each approved combination gets its own `VoiceId` (for example a caller voice
id), and only that id is returned to the app. It is an opaque name there. Change
a combination by changing the catalogue entry for that id, re-running the
gates and listening; do not change a renderer. A model/provider switch reads the
same catalogue, but a new engine needs its own approved recipes for those ids.

This catalogue does not exist yet. Today `voice-service/src/voices.ts` hard-codes
the placeholder `SPEAKER_VOICE_MAP` and four-entry `CALLER_VOICE_POOL`, special-
cases `Caller`, and falls back to Sam for unknown speakers; all of that goes.
The locked 24-id derived manifest is the next build; it is not the placeholder
pool. `Station` is not a script speaker and stays out of this vocabulary.

## One batch, one job

One script is one `SpeechRenderJob`, not one job per turn. That keeps model load
and repeated source work inside one worker invocation; OpenVoice source-embedding
work is the measured cost driver. The port must return exactly one clip for every
`turnId`, with no missing or extra turns. Order in the result does not matter:
`voice-service` reorders by `turnId`, rejects an invalid result, and concatenates
only after every clip is present.

Over HTTP the adapter sends the JSON job to a versioned worker endpoint:

```text
POST <VOICE_RENDERER_URL>/v1/render
Authorization: Bearer <VOICE_RENDERER_TOKEN>
Content-Type: application/json
```

The response is a multipart body with one JSON result manifest and one WAV part
per clip. The adapter owns that encoding; the `SpeechRenderer` port exposes only
typed data. A new transport does not change the port.

The worker returns per-turn WAV at the single canonical format in the job:
24 kHz, mono, PCM16. It owns every model-specific format change, including
OpenVoice 22.05 kHz to the canonical format, and applies the locked guest/caller
FX after conversion. Hosts come back direct. `voice-service` does not know these
steps; it validates the format, concatenates in turn order, then produces the
app-facing MP3 and the measured duration it already returns.

## Switching providers

`VOICE_RENDERER` (proposed setting) selects exactly one registered
`SpeechRenderer` for the whole process. It is chosen at boot. Unknown or missing
means a clear startup error while the real path is being wired, not a silent
fallback to the placeholder; `msedge` is an explicit development/test adapter.
There is one active provider for all voices. There is no per-request provider
field, automatic fallback, load balancing or cost router.

Provider-specific settings belong only to its adapter. The shared settings are:

- `VOICE_RENDERER` — the selected adapter id;
- `VOICE_RENDERER_URL` — its worker endpoint;
- `VOICE_RENDERER_TOKEN` — an internal secret;
- `VOICE_RENDERER_TIMEOUT_MS` — the per-job deadline.

**Change cloud without touching the domain.** The locked engine can run in the
same worker contract on another host. Deploy the same worker behind HTTP on AWS
or Google Cloud, change `VOICE_RENDERER_URL` and its token, and call it done. If
a host has an incompatible invocation API, add a small transport adapter behind
the same `SpeechRenderer` interface.

**Change the model or pipeline.** Add a new `SpeechRenderer` implementation with
a new id, register it at the composition root, and point the voice catalog at the
new approved voices. `VoiceContract`, script prompts and schema, app types,
storage and story rules do not change. The old adapter can be deleted after the
switch; nothing in the domain branches on its name.

**What is not automatic.** A new engine still has to accept the semantics the
writer chooses (`style`, the optional `pace` and a seed) or its adapter must
faithfully map them. A voice identity and its reference clips must be approved
for that engine through the existing gates and listening. "Swappable" does not
mean a different model will sound the same. Provider SDKs and cloud SDKs are
compiled and registered in code, not loaded by name at runtime.

## State and failure

- The voice catalogue is read-only data loaded at startup and checked against its
  version. Rotation and caller assignment stay in `voice-service`; the worker
  never sees them.
- A rotation slot is committed only after the complete render succeeds. A failed
  render releases its reservation, so a retry does not consume a voice and the
  same job can be retried without ambiguity.
- Retries use the same `jobId` and the same plan. Only transient transport or
  provider failures are retried. Invalid plans and invalid results are bugs or
  contract failures, not retryable.
- A failed render produces no partial track. `voice-service` accepts a result only
  after checking the turn set, the WAV format, the sample count and a positive
  measured duration.
- The worker gets no database, storage, app or script credentials. Its only
  inputs are the job and its deployed voice assets. Its endpoint is internal and
  bearer-authenticated; the app never has its URL.

## Where the pieces live

Inside `voice-service/src/` (names are a plan, not an implementation claim):

- `speech-renderer.ts` — `SpeechRenderer`, job and result types, the small
  registry selected by configuration;
- `speech-plan.ts` — pure turn planning: cast a speaker, strip only what this
  layer already strips, assign `turnId` and seed, attach `RenderVoice`;
- `voice-catalog.ts` — load and validate the immutable catalogue;
- `voices.ts` — casting and rotation only, with no `msedge` voice map;
- `synthesizer.ts` — the orchestrator: one job, validate returned clips, order,
  concatenate, encode the app MP3 and measure it;
- `providers/msedge-placeholder.renderer.ts` — the current placeholder as an
  explicit dev/test adapter;
- `providers/http-libra-openvoice.renderer.ts` — the first locked-engine adapter,
  including the HTTP envelope and response validation.

The Python worker is a separate deployable under `tts/renderer/`. It holds only
the HTTP boundary, the mirrored
job/result schema, model execution, the existing terminal repair and FX. It does
not import `voice-service`, the app or `tts/quality` at run time. The approved
quality tools stay offline; an approved catalogue entry records their evidence
before a voice enters rotation.

`src/voice`, `src/script`, the script prompts, the schema and the database do
not change. `src/architecture.spec.ts` keeps the slice graph; a small
`voice-service` import test ensures only `providers/` may import a cloud or model
SDK. The current HTTP surface and `VoiceContract` stay untouched.

## The test route

1. **Domain tests without a provider**: cast and rotation, stable `turnId` and
   seed, catalogue validation, no blind defaults.
2. **Port contract with a fake renderer**: one batch per script; reorder by
   `turnId`; reject missing, duplicate, extra or wrongly formatted clips; do not
   commit rotation or a partial track on failure.
3. **Every adapter runs the same contract**: a fake HTTP endpoint tests request
   encoding, response decoding, auth, timeout and error mapping. A test must fail
   if a vendor SDK appears outside `providers/` or a provider name reaches app
   types.
4. **Language-boundary fixture**: one golden request and result are parsed by both
   the TypeScript adapter and the Python worker schema; a change to either side
   that breaks the other fails without a GPU.
5. **Optional live probe**: the existing Tier 2 voice contract style, pointed at
   the Modal endpoint, checks a tiny batch and the returned WAV. It skips when not
   configured; the ordinary unit gate and Tier 1 stay deterministic and use the
   existing voice mock.

## Build order

1. Put the port around the current placeholder engine in `voice-service`. No app
   change, no model. Keep the current gate green. This proves the seam.
2. Build the immutable voice catalogue and derived manifest with acted base-8
   reference clips; validate hashes and approved gates.
3. Build the worker protocol plus Python worker with both models and the guest
   FX chain; contract-test it without a GPU first.
4. Deploy the worker to Modal L4 behind the authenticated endpoint and measure
   real latency and cost.
5. Switch `voice-service` to the locked adapter, retire the placeholder as a
   production path, and make a live Tier 2 probe. Record the result.

## Deliberate limits

- One active provider at a time; no failover, routing, AB mixing or per-voice
  provider mixing.
- No streaming speech and no per-turn HTTP job. The unit is a whole script so
  model loads and source embeddings are not paid per line.
- No cloud-provider abstraction beyond the `SpeechRenderer` port. The first
  implementation talks to one HTTP worker; an SDK-shaped host gets an adapter.
- Voice IDs, references, FX chains and the locked quality gates are data or
  approval rules, not provider settings.
- This document is a design, not an implementation record.
