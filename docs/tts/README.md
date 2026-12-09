# TTS: current state and decisions

There are **two different TTS systems** in this repository. Do not confuse them.

| System | What it is | Status |
|---|---|---|
| `voice-service/` | The production speech sidecar used by the app | **Placeholder engine: `msedge-tts`** |
| `tts-runs/` | Offline model auditions and render scripts for Late Line | **Experimental; not wired into the app** |

Last verified: **2026-12-09**.

## Production engine (today)

`voice-service` exposes `POST /synthesize` and casts the three script speakers plus
the station voice in `voice-service/src/voices.ts`:

| Speaker | Voice |
|---|---|
| Dave | `en-US-GuyNeural` |
| Sarah | `en-US-JennyNeural` |
| Caller | `en-AU-NatashaNeural` |
| Station | `en-GB-SoniaNeural` |

This is a placeholder, not a licensed production voice model. The app-side client
is `src/voice/audio.service.ts`; it sends the script, stores the returned MP3, and
records the measured duration. The voice service strips bracketed stage
directions before speaking.

The production engine is deliberately isolated behind the voice-service HTTP
boundary. Replacing it should not change the app or its callers.

## Late Line experiments

The current experimental cast is English-only:

| Voice | Role | Evidence |
|---|---|---|
| **Aiden** | American English male; lighter/younger read | Built-in Qwen demo; approved by listening |
| **Jake** | Australian English male; co-host/caller | Qwen/Index reference and clone |
| **Jennifer** | American English female; warm radio host | Qwen VoiceDesign reference |
| **Alex** | Male; Index clone | 10.8s reference; 10.4s clone; approved by listening |

**English only.** Do not add Chinese-market voices (Ryan, Vivian, Serena, Dylan,
Eric, Uncle Fu), Japanese voices (Ono Anna), or Korean voices (Sohee) to an English
audition. Serena was removed from the English preview for this reason.

### Model roles

- **Qwen3-TTS 1.7B** is the quality bar and the voice-design path.
- **IndexTTS-2.5** is the zero-shot clone path. It has no built-in voice roster;
  it clones reference WAVs. Its license is non-commercial.
- **VoxCPM2** is the Apache-licensed candidate. Standard Vox is slow; Nano-VLLM is
  the fast path, but CUDA-only.
- **ZONOS3-Mini is rejected.** Its measured quality was far below Qwen on listening;
  do not resurrect it from the old research docs.
- **Fish Drama 3, MOSS-TTSD, Pocket TTS** were researched but are not the selected
  path. Pocket's flatness lesson is summarized in the archive because the
  screening principle still applies.

### What was actually rendered

| Artifact | Contents |
|---|---|
| `tts-runs/out/voice-preview/` | Three-card page for Aiden, Jake, Jennifer; raw directory also has excluded takes |
| `tts-runs/out/indextts-cpu/` | Eight-turn Alex/Jake Index scene, plus `scene.wav` |
| `tts-runs/refs/ming/` | Alex and Jake reference WAVs |
| `tts-runs/refs/voice-design/` | Alternate Alex references |

The Index page plays the **clone**, not the reference. `01_alex.wav` is 10.4s;
`refs/ming/alex.wav` is 10.8s. There is no EQ, compression, normalization, denoise,
reverb, or resampling in the render path: only edge-silence trim and PCM16 output.
If a file sounds different, compare the clone and the reference before suspecting
post-processing.

## Locked GPU plan

The cost basis is **719.1041 audio-hours/month** (653.731 hours of talk plus 10%
regeneration/overhead).

| Need | Choice | Monthly compute |
|---|---|---:|
| Free demos | Modal USD 30/month credit | USD 0 |
| Non-critical volume | RunPod Community 4090 | USD 50 |
| Paying customers | RunPod Secure 4090 | USD 132 |
| Fallback if no 4090 | GCP L4 | USD 166–277 |
| Enterprise/SLA | GCP, AWS, or Azure | USD 239+ |

Rules:

- **No Terraform for Modal.** Modal apps are Python; deploy with `modal deploy`.
- **Weights are downloaded once to a Volume on a CPU container**, never inside the
  GPU function. The GPU pays for model load and inference, not a 13 GB download.
- **Batch a scene in one GPU call** to amortize model load.
- **RunPod Community is not "free"**; it is cheap, non-critical capacity.
- **RunPod Secure is a reliability tier, not a contractual SLA.** Paying customers
  who need uptime/compliance belong on a hyperscaler.
- **Keep the container portable.** Weights and outputs must have a copy outside
  RunPod so a provider failure is a migration, not a loss.

See [gpu-runbook.md](gpu-runbook.md) for the deployment shape, provider costs, and
fallback procedure.

## Read next

- [models.md](models.md) — measured throughput, model caveats, voice details.
- [gpu-runbook.md](gpu-runbook.md) — Modal/RunPod/L4 setup and cost model.
- [../archive/tts-research-2026-12.md](../archive/tts-research-2026-12.md) — why the
  old shortlist (ZONOS, Fish, MOSS, Pocket) is not current.
