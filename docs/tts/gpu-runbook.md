# GPU runbook and cost model

The workload is **719.1041 audio-hours/month**. The headline table is raw GPU
compute; storage, egress, and engineering are separate, and the 10–15% overhead for
model load/retries is called out below.

Last verified: **2026-12-09**. Prices are a snapshot and move; re-check before
committing.

## Locked operating plan

| Need | Choice | Why |
|---|---|---|
| Free demos | **Modal Starter credit** | USD 30/month covers low-volume L4 runs; no idle billing |
| Non-critical batch | **RunPod Community 4090** | Cheapest adequate card; retryable work |
| Paying customers | **RunPod Secure 4090** | Better hosts, same speed; not a full SLA |
| Fallback | **GCP L4** | 24GB, widely available; 2–3x slower |
| Enterprise/SLA | GCP/AWS/Azure | Contractual uptime/compliance |
| Preemptible batch | GCP A100 spot | Only if retries/checkpoints are real |

Do **not** use RunPod Community for paying customers. Do **not** call RunPod
Secure a contractual SLA. Do **not** migrate preemptively to L4; test it first.

## 4090 throughput baseline

IndexTTS is measured at **4.843x** realtime: 719.1 / 4.843 = **148.5
GPU-hours/month**. Vox rows are official model-author figures; CosyVoice optimized
is an estimate, not a local measurement.

| Model | 4090 throughput | Runtime for 719h | Community | Secure |
|---|---:|---:|---:|---:|
| CosyVoice2 optimized | ~8x | 90h | USD 31 | USD 80 |
| VoxCPM2 Nano | 7.69x | 93.5h | USD 32 | USD 83 |
| IndexTTS-2.5 | 4.843x | 148.5h | USD 50 | USD 132 |
| Qwen3-TTS 1.7B | 4.22x | 170.4h | USD 58 | USD 152 |
| CosyVoice2 stock | ~3.6x | 199.8h | USD 68 | USD 178 |
| VoxCPM2 standard | 3.33x | 215.9h | USD 73 | USD 192 |

## Provider comparison for the same output

Non-4090 throughput is estimated relative to the 4090. Treat these as planning
numbers, not invoices.

### 24 GB class

| GPU and provider | USD/h | Runtime | Monthly cost |
|---|---:|---:|---:|
| 4090 RunPod Community | 0.34 | 148.5h | **USD 50** |
| 4090 RunPod Secure | 0.89 | 148.5h | **USD 132** |
| L4 GCP | 0.56 | 297–495h | **USD 166–277** |
| L4 RunPod | 0.69 | 297–495h | **USD 205–342** |
| L4 Modal | 0.74 | 297–495h | **USD 220–366** |
| L4 AWS g6.xlarge | 0.8048 | 297–495h | **USD 239–399** |
| A10 Modal | 0.99 | 248–330h | **USD 245–327** |
| A10 AWS g5.xlarge | 1.006 | 248–330h | **USD 249–332** |
| A10 Lambda | 1.29 | 248–330h | **USD 319–426** |
| A10 Azure NV36ads | 3.20 | 248–330h | **USD 794–1056** |

### A100 80GB and H100

| GPU and provider | USD/h | Runtime | Monthly cost |
|---|---:|---:|---:|
| A100 80 RunPod | 2.15 | 114–149h | **USD 246–319** |
| A100 80 Modal | 2.69 | 114–149h | **USD 307–399** |
| A100 80 Lambda | 3.19 | 114–149h | **USD 364–475** |
| A100 80 AWS p4de | 3.43 | 114–149h | **USD 391–511** |
| A100 80 Azure NC48ads | 3.67 | 114–149h | **USD 418–547** |
| A100 80 GCP | 3.93 | 114–149h | **USD 448–584** |
| H100 Modal | 4.29 | 83–114h | **USD 354–490** |
| H100 Lambda | 4.59 | 83–114h | **USD 379–524** |
| H100 RunPod | 4.79 | 83–114h | **USD 395–547** |
| H100 AWS p5 | 6.88 | 83–114h | **USD 568–786** |
| H100 CoreWeave | 8.07 | 83–114h | **USD 666–922** |
| H100 GCP | 9.80 | 83–114h | **USD 809–1119** |
| H100 Azure ND96is | 11.06 | 83–114h | **USD 913–1263** |

The 4090 Community is 3–5x cheaper than the cheapest L4, 5–6x cheaper than the
cheapest A100, and 7–10x cheaper than the cheapest H100 for the same output.

## Spot

Spot can undercut the table, but it is preemptible:

| Spot option | USD/h | Runtime | Monthly cost |
|---|---:|---:|---:|
| GCP A100 80 | 0.40 | 114–149h | **USD 46–60** |
| GCP L4 | 0.19–0.28 | 297–495h | **USD 56–139** |
| Azure A100 80 | 0.68 | 114–149h | **USD 78–101** |
| GCP H100 | 1.06 | 83–114h | **USD 88–121** |
| Azure A10 | 0.59 | 248–330h | **USD 146–195** |
| Azure H100 SXM | 2.04 | 83–114h | **USD 168–233** |
| AWS p5 H100 | 2.50 | 83–114h | **USD 206–286** |

Only GCP A100 spot at USD 0.40 clearly beats Community 4090, and only if you can
hold 114–149 hours of preemptible capacity. For a monthly batch, that means a
queue, retries, and checkpointed outputs.

## Modal deployment shape

```text
CI/laptop
  │ modal deploy app.py
  ▼
Modal App
  ├── CPU function: download_weights() → Volume /models
  ├── GPU class: IndexTTS  (L4)
  ├── GPU class: VoxNano   (L4)
  └── GPU class: QwenTTS   (L4)
        ├── mount /models
        ├── load into VRAM once
        ├── render a batch
        └── write /out
```

Rules:

- Image builds and weight downloads run on CPU, not GPU.
- Weights live in a Modal Volume (1 TiB free); never bake 13 GB into the image.
- The GPU function reads local files with `local_files_only=True`; never call
  `snapshot_download()` inside it.
- Use a class with `@modal.enter()` to load once, and batch a scene per call.
- `min_containers=0`; `scaledown_window` 120s for an active session. Do not keep a
  container warm overnight.
- There is no Terraform provider for Modal Apps. The community Terraform provider
  manages environments, secrets, volumes, dicts, and queues, but **not functions or
  apps**. Deploy with `modal deploy`.

## RunPod setup

1. Rent a **Secure** 4090 for paid work, or **Community** for retryable batch.
2. Attach a network volume for model weights; keep outputs/weights copied outside
   RunPod as well.
3. Use a CUDA/PyTorch image; install the model environments once.
4. Run one long batch per session; do not pay for a 24/7 pod for 149 hours of work.
5. Stop the pod when the batch is done. The volume persists; the GPU bill does not.

## L4 fallback

L4 fits all current models (24 GB), but it is 2–3x slower:

- GCP L4: USD 166–277/month for IndexTTS.
- Modal L4: USD 220–366; easiest operationally.
- AWS L4: USD 239–399; enterprise-safe but pricier.
- If L4 capacity is tight, A100 80 RunPod at USD 246–319 is a faster substitute.

Before relying on the fallback, run the same Index/Qwen/Vox batch on one GCP L4.
Test Vox Nano's FlashAttention/Triton build first; it is the most likely to differ.

## Cost exclusions

Add 10–15% for model load, retries, and idle between jobs. Add about USD 9/month
for 124 GB of output on RunPod network storage; Modal volumes are free up to 1 TiB.
Egress is extra. A100/H100 batching can improve their throughput 1.5–2x, but not
enough to beat Community 4090 for these 0.5–2B models.

## Sources

- [Modal pricing](https://modal.com/pricing)
- [RunPod RTX 4090](https://www.runpod.io/gpu-models/rtx-4090)
- [AWS g6.xlarge](https://instances.usage.ai/aws/ec2/g6.xlarge)
- [AWS p5](https://instances.usage.ai/aws/ec2/p5.48xlarge)
- [GCP vs Modal](https://gpueconomy.com/compare/gcp-vs-modal)
- [Azure A10](https://gpueconomy.com/providers/azure/a10)
- [Azure A100 80](https://gpueconomy.com/providers/azure/a100-80)
- [Azure H100 SXM](https://gpueconomy.com/providers/azure/h100-sxm)
- [Lambda pricing](https://lambda.com/pricing)
- [IndexTTS acceleration](https://arxiv.org/html/2607.21042v1)
