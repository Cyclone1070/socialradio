"""Render the calibrated structural gate report."""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path("tts/quality/gate")
OUT = Path("tts/quality/gate/report.html")


def main() -> None:
    cfg = json.loads((ROOT / "config.json").read_text())
    val = json.loads((ROOT / "validation.json").read_text())
    comp = json.loads((ROOT / "comparison.json").read_text())
    rows = val["rows"]
    controls = []
    for r in rows:
        controls.append(f"<tr><td>{r['split']}</td><td>{r['id']}</td><td>{r['variant']}</td><td>{r['expected']}</td><td><b class='{r['gate']['status']}'>{r['gate']['status']}</b></td><td>{'; '.join(r['gate']['hard'] + r['gate']['warn']) or '—'}</td></tr>")
    comp_rows = []
    for r in comp["rows"]:
        m = r["mos"]
        comp_rows.append(f"<tr><td>{r['id']}</td><td><b class='{r['gate']['status']}'>{r['gate']['status']}</b></td><td>{r['wer']:.0%}</td><td>{m['utmos']:.2f}</td><td>{m['nisqa.mos']:.2f}</td><td>{m['dnsmos.ovrl']:.2f}</td><td>{m['stoi']:.3f}</td><td>{r['structural']['clip_frac']:.4f}</td></tr>")
    html = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Calibrated structural gate</title>
<meta name="description" content="A frozen structural gate calibrated on VCC2018 and fresh Libra lines, then applied once to the Praat vs phase comparison.">
<style>
  :root {{ color-scheme:dark; --paper:#0f0e0c; --ink:#f3eadc; --muted:#b9ab99; --rule:#3e342a; --accent:#ffb38f; --card:#191613; --soft:#221d18; --pass:#8ee0b0; --warn:#ffd37a; --fail:#ff8f87; }}
  * {{ box-sizing:border-box; }}
  body {{ margin:0; background:var(--paper); color:var(--ink); font:1rem/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif; }}
  .wrap {{ width:min(100% - 2rem, 66rem); margin-inline:auto; }}
  a {{ color:var(--accent); text-underline-offset:3px; }}
  header {{ padding:2.6rem 0 1.3rem; border-bottom:1px solid var(--rule); }}
  .kicker {{ margin:0 0 .6rem; color:var(--accent); font-size:.72rem; font-weight:750; letter-spacing:.12em; text-transform:uppercase; }}
  h1 {{ margin:0; font:400 clamp(2.05rem,6.2vw,3.9rem)/1 Georgia,"Times New Roman",serif; letter-spacing:-.035em; }}
  .lede {{ max-width:52rem; margin:.9rem 0 0; color:#d8cbb9; }}
  main {{ padding:1.5rem 0 4rem; }}
  .grid {{ display:grid; gap:.8rem; }}
  .card {{ background:var(--card); border:1px solid var(--rule); border-radius:.8rem; padding:.9rem 1rem; }}
  .card.ok {{ border-left:4px solid var(--pass); }} .card.bad {{ border-left:4px solid var(--fail); }} .card.mid {{ border-left:4px solid var(--warn); }}
  h2 {{ margin:1.4rem 0 .5rem; font:400 1.5rem/1.2 Georgia,"Times New Roman",serif; }}
  h2:first-child {{ margin-top:0; }}
  .big {{ font:400 1.7rem/1.1 Georgia,"Times New Roman",serif; margin:.1rem 0 .2rem; }}
  .muted {{ color:var(--muted); font-size:.8rem; }}
  .table-wrap {{ overflow-x:auto; border:1px solid var(--rule); border-radius:.7rem; }}
  table {{ width:100%; border-collapse:collapse; font-size:.78rem; }}
  th, td {{ padding:.58rem .7rem; border-bottom:1px solid var(--rule); text-align:left; vertical-align:top; }}
  th {{ color:var(--muted); font-size:.68rem; letter-spacing:.06em; text-transform:uppercase; }}
  tr:last-child td {{ border-bottom:0; }}
  .pass {{ color:var(--pass); }} .warn {{ color:var(--warn); }} .fail {{ color:var(--fail); }}
  code {{ color:#e7c9a8; }}
  .key {{ background:var(--soft); border-left:3px solid var(--accent); border-radius:0 .6rem .6rem 0; padding:.9rem 1rem; margin:1rem 0; color:#d8cbb9; font-size:.82rem; }}
  .key p {{ margin:.2rem 0; }}
  footer {{ margin-top:2rem; padding-top:1rem; border-top:1px solid var(--rule); color:var(--muted); font-size:.78rem; }}
</style>
</head>
<body>
<header class="wrap">
  <p class="kicker">Frozen structural gate · v1</p>
  <h1>Calibrated, then applied once</h1>
  <p class="lede">Calibration used two VCC2018 natural clips and two fresh Libra lines. It never read the comparison clip. Thresholds were written to <code>config.json</code> and hashed before the comparison run.</p>
</header>
<main class="wrap">
  <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(13rem,1fr))">
    <div class="card ok"><div class="muted">Clean controls</div><div class="big">0 false fails</div><div class="muted">4/4 clean clips pass</div></div>
    <div class="card ok"><div class="muted">Covered severe defects</div><div class="big">12/12 caught</div><div class="muted">noise 10 dB, clipping, phase randomisation</div></div>
    <div class="card mid"><div class="muted">Validation clean</div><div class="big">2/2 pass</div><div class="muted">held-out speakers and lines</div></div>
    <div class="card bad"><div class="muted">Coverage gap</div><div class="big">0/4 dropouts</div><div class="muted">30 ms gaps are not detected</div></div>
  </div>

  <h2>Frozen rules</h2>
  <div class="table-wrap"><table>
    <thead><tr><th>Hard fail</th><th>Warning</th></tr></thead>
    <tbody><tr><td><code>clip_frac &gt; 0.001</code></td><td><code>clip_frac &gt; 0.0001</code></td></tr>
    <tr><td>2/3 quality predictors &lt; 2.4</td><td>1/3 quality predictors &lt; 2.4</td></tr>
    <tr><td><code>STOI &lt; 0.80</code></td><td><code>STOI &lt; 0.85</code></td></tr>
    <tr><td>WER &gt; 15% and +10 points over source</td><td>WER +5 points over source or &gt; 10%</td></tr></tbody>
  </table></div>
  <div class="key">
    <p><b>What this gate is:</b> a structural and gross-failure detector. It catches clipping, catastrophic ASR/STOI damage, and consensus quality collapse.</p>
    <p><b>What it is not:</b> a perceptual judge. One MOS predictor cannot fail a clip; isolated dropouts and subtle artifacts are not detected; no human ABX has been run.</p>
  </div>

  <h2>Calibration and held-out results</h2>
  <div class="table-wrap"><table>
    <thead><tr><th>Split</th><th>Clip</th><th>Variant</th><th>Expected</th><th>Gate</th><th>Reason</th></tr></thead>
    <tbody>{''.join(controls)}</tbody>
  </table></div>
  <p class="muted">VCC2018 audio: CC BY 4.0. Fresh Libra lines were generated for calibration and are not the comparison line.</p>

  <h2>Comparison run — both pass</h2>
  <div class="table-wrap"><table>
    <thead><tr><th>Clip</th><th>Gate</th><th>WER</th><th>UTMOS</th><th>NISQA</th><th>DNSMOS</th><th>STOI</th><th>Clip frac</th></tr></thead>
    <tbody>{''.join(comp_rows)}</tbody>
  </table></div>
  <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(15rem,1fr));margin-top:.8rem">
    <div class="card ok"><div class="muted">Praat +10%</div><div class="big pass">PASS</div><div class="muted">no hard failure, no warning. WER 0%, STOI 0.887.</div></div>
    <div class="card ok"><div class="muted">Phase 1.12×</div><div class="big pass">PASS</div><div class="muted">no hard failure, no warning. WER 0%, STOI 0.939.</div></div>
  </div>
  <p class="muted">Config hash before and after the comparison: <code>{comp['config_file_sha256_before'][:16]}…</code> → <code>{comp['config_file_sha256_after'][:16]}…</code>; unchanged <b>{str(comp['unchanged']).lower()}</b>.</p>

  <h2>What this settles</h2>
  <p>The gate no longer separates these two clips: both are structurally clean. That is consistent with what you heard. It does <b>not</b> prove they are perceptually indistinguishable or that either is good — only that neither has the defects this instrument covers.</p>
  <p>The dropout miss is a real limitation, not a hidden pass. If that artifact class matters, the next control should be a proper dropout detector, not a lower MOS threshold.</p>
  <footer><p>Raw data: <a href="config.json">config.json</a>, <a href="validation.json">validation.json</a>, <a href="comparison.json">comparison.json</a>, and <a href="calib/measurements.json">calib/measurements.json</a>.</p></footer>
</main>
</body>
</html>"""
    OUT.write_text(html, encoding="utf-8")
    print("wrote", OUT)


if __name__ == "__main__":
    main()
