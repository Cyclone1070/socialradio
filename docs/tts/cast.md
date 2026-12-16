# Cast and derived voices

Last verified: **2026-12-15**. Status: **locked**.

## Base voices

Libra-TTS exposes eight fixed speaker IDs. All are English-capable; accent mapping is not documented by the model, so verify each voice before release.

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

Samples and metadata: `tts/base-voices/`.

## Hosts

The host pair is fixed: **Nina + Sam** on the call-in talk show, **Bob** on news. Host lines are rendered directly by Libra and are never converted. Keeping the hosts recognisable is the point; the derived pool absorbs guest and caller variety.

## Derived guest/caller pool

A derived voice is an **OpenVoice V2 conversion** of a Libra base performance to a target reference rendered from one of the eight base voices.

Rules:

- **Base-8 only.** Target references are acted Libra renders of the eight base voices. No LibriVox, msedge, other TTS, or web clips in production.
- **Acted targets.** Render 10–20 s reference clips with a Libra style and pace; do not use neutral, flat reads. The approved range test showed that wider reference F0 spread produces wider clones.
- **Pinned identity.** Each derived ID stores: target base voice, reference clip hash, source host for the performance, default style/pace, and FX chain.
- **Cross the bases.** Use a source host different from the target base; otherwise conversion is redundant. A caller line can be performed by Nina or Sam and rendered with a different target timbre.
- **Prefer non-host targets for regular guests.** Sofia, Aliya, Maya, Omar, and Jon are the safe default; using a host base as a guest target risks blurring the fixed Nina/Sam/Bob identities.
- **Stable FX.** Mic/FX is part of the character, not a per-line random choice. Examples: telephone band for callers, slight room/EQ for guests, compression for a remote line. Do not process hosts.
- **Rotation.** Track `last_used_episode` per derived ID and rotate least-recently-used. Planning target: **24 distinct guest/caller IDs before the first repeat** (8 target voices × 3 source/FX families); expand if a repeat is audible inside the rotation window. Guests talk little, so pool width plus FX is sufficient.
- **Host-adjacent roles** (newsreader stand-in, announcer) can also come from the pool, but never replace Nina, Sam, or Bob on their fixed roles.

The derived manifest does not exist yet; building it is the next step in [pipeline.md](pipeline.md).

## Retired

The old Edge target cast (Ava, Andrew, Sonia, Ryan, Thomas, William) is gone. The external wide-range audition (Jett, Neufeld, Greenman) proved the reference-range effect but is not cast material.
