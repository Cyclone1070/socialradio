# Cast and derived voices

Last verified: **2026-12-21**. Status: **locked and wired** to the locked
Libra-TTS 0.1.1 + OpenVoice V2 renderer. The derived reference clips and
runtime smoke have checks; human listening is still pending.

**MVP scope — 2026-12-20: the field reporter was removed from the MVP code in the script contract v2 rework.** There is no reporter speaker, voice map, pool or voice-continuity path in the current code; the derived pool is guest/caller only.

## Base voices

Libra-TTS exposes eight fixed speaker IDs. All are English-capable; accent
mapping is not documented by the model, so verify each voice before release.

| Voice | Gender | Role |
|---|---|---|
| `nina` | female | **Call-in talk host** |
| `sam` | male | **Call-in co-host** |
| `bob` | male | **News** |
| `sofia` | female | Derived-pool target |
| `aliya` | female | Derived-pool target |
| `maya` | female | Derived-pool target |
| `omar` | male | Derived-pool target |
| `jon` | male | Derived-pool target |

Samples and metadata: `tts/base-voices/`. The base ids are also the
`BASE_VOICE_IDS` tuple in `voice-service/src/speech-renderer.ts`.

## Hosts

The host pair is fixed: **Nina + Sam** on the call-in talk show, **Bob** on
news. Host lines are rendered directly by Libra and are never converted. The
catalogue assigns `Nina -> nina`, `Sam -> sam` and `Bob -> bob` as fixed
voices. Keeping the hosts recognisable is the point; the derived pool absorbs
guest and caller variety. The field-reporter voice is deferred to v2.

## Derived guest/caller pool

A derived voice is an **OpenVoice V2 conversion** of a Libra base performance to a target reference rendered from one of the eight base voices.

Rules:

- **Base-8 only.** Target references are acted Libra renders of the eight base voices. No LibriVox, msedge, other TTS, or web clips in production.
- **Acted targets.** Render 10–20 s reference clips with a Libra style and pace; do not use neutral, flat reads. The approved range test showed that wider reference F0 spread produces wider clones.
- **Pinned identity.** Each derived ID stores: target base voice, reference clip hash, source host for the performance, FX chain and tau. The script's per-turn delivery is always authoritative; reference-generation style/pace remains provenance in `tts/derived/manifest.json` and is not a runtime fallback field.
- **Cross the bases.** Use a source host different from the target base; otherwise conversion is redundant. A caller line can be performed by Nina or Sam and rendered with a different target timbre.
- **Prefer non-host targets for regular guests.** Sofia, Aliya, Maya, Omar, and Jon are the safe default; using a host base as a guest target risks blurring the fixed Nina/Sam/Bob identities.
- **Stable FX.** Mic/FX is part of the character, not a per-line random choice. The implemented chains are `telephone-band` and `guest-room` (`SPEECH_FX_CHAINS` in `voice-service/src/speech-renderer.ts`). Hosts are never processed.
- **Rotation.** The pool has 24 distinct caller IDs before the first repeat (8 targets × 3 source/FX families). Rotation is per channel and durable: `ChannelVoiceRotation` stores the last voice id and catalogue version, while `SegmentVoiceCast` records the speaker-keyed cast of each talk segment. `QueueService.appendBlock` validates the whole block's optimistic cast chain and writes segments, cast evidence and rotation in one transaction. A failed render or stale block writes nothing and consumes no caller voice.
- **Field reporter — removed from the MVP code on 2026-12-20.** No reporter voice ID, pool, channel column or continuity path exists. Caller voices rotate per request and the used caller voice ids are returned to the app.
- **Host-adjacent roles** (newsreader stand-in, announcer) can also come from the pool, but never replace Nina, Sam, or Bob on their fixed roles.

## Current cast implementation

The immutable catalogue is `voice-service/catalog/voice-catalog.json`, loaded
by `voice-service/src/voice-catalog.ts`. Its `version` is a hash of its
assignments and profiles. It has the three fixed host profiles above and a
`Caller` rotating pool of the 24 derived IDs. The pool rows are, in order:

- 15 **non-host-target** combinations first (Sofia, Aliya, Maya, Omar, Jon);
- 9 host-target combinations last (Bob, Nina, Sam).

Every target gets three families, yielding IDs of the form
`caller-<target>-<family>`:

| Family | Performer rule | FX |
|---|---|---|
| `phone-a` | Nina, except target Nina uses Bob | `telephone-band` |
| `phone-b` | Sam, except target Sam uses Bob | `telephone-band` |
| `room` | Nina, except target Nina uses Sam | `guest-room` |

The exact source, target, reference id/hash, FX and `tau: 0.3` are stored per
profile in the catalogue; the generator input is `tts/derived/manifest.json`.
`voice-service/src/speech-plan.ts` resolves the profile to the job recipe.
The typed `voiceCast` returned by `synthesizeTrack` contains these opaque voice
ids per script speaker (with a `rotating` flag and catalogue version), not
performer or target ids.

The eight target references are in `tts/derived/references/`. They were
generated through the live worker from all eight base voices with the same
text, style `dramatic`, pace `slow` and seed; durations are 10.00–16.64 s.
`tts/derived/reference-generation.json` records the generation inputs and
hashes, and `tts/derived/reference-terminal-gate.json` records the passing
approved terminal-frame check. The structural-v1 / echo-comb gates and the
listening gate have not yet been run on the new derived pool.

`src/script/script-validator.ts` exports `SCRIPT_SPEAKERS`. The app-side
contract test in `src/voice/voice.contract.spec.ts` asserts that the catalog's
assignment keys equal that list, that every allowed speaker casts, and that
unknown/retired speakers throw. There is no default voice or silent fallback.
`voice-service/src/voices.ts` owns stateless casting and text cleaning (`VoiceCaster`,
`createVoiceCaster`, `cleanSpokenText`, `stripVocalTags`); the channel domain owns
the rotation state. The old
`SPEAKER_VOICE_MAP`, `CALLER_VOICE_POOL` and
`voiceForSpeaker` are gone.

## Development placeholder

`voice-service/src/providers/msedge-placeholder.renderer.ts` is an explicit
`msedge-placeholder` adapter for development and tests only. It is selected
only by setting `VOICE_RENDERER=msedge-placeholder`; there is no production
fallback to it. Its eight voice-name mappings live in that provider file, not
in cast data. The locked production setting is
`VOICE_RENDERER=libra-openvoice-v2`; see
[provider-boundary.md](provider-boundary.md).

## Retired

The old Edge target cast (Ava, Andrew, Sonia, Ryan, Thomas, William) is gone. The external wide-range audition (Jett, Neufeld, Greenman) proved the reference-range effect but is not cast material.
The old four-entry caller pool (Sofia, Aliya, Omar, Jon), `Station` and the old
per-turn `LibraSpeechRequest` path are gone.
