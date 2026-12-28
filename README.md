# ODVPA Phase 0 — the kill experiment

Answers one question before any ODVPA code is written: **does Florence-2-base
run acceptably inside the browser on WebGPU?**

Everything in the paper's systems contribution depends on the answer, and
finding out late would be inexcusable when finding out costs two days.

## Run it

```
npm install
npm run dev
```

Open the printed URL, pick conditions, press **Run**, then **Save JSON**.

Run it on the **lowest-spec machine the team owns**. Rawat et al. name an
i3-1215U with 8 GB and integrated graphics as their target; match or beat that
or the comparison does not hold.

First run downloads roughly 340 MB of model weights. After that they are
cached, so tick **Clear cache first** only when you specifically want a cold-load
number.

## What it measures

| Measure | Where it appears |
| --- | --- |
| Cold and warm model load | `conditions[].load.ms` |
| First inference (includes shader compilation) | `fixtures[].firstInferenceMs` |
| Steady-state inference, per fixture size | `fixtures[].steadyState` |
| Cost normalised by area | `fixtures[].msPerMegapixel` |
| Preprocess / generate / postprocess split | `fixtures[].breakdown` |
| Peak JS heap | `load.heapAfterBytes` |
| GUI render impact | `baselineFrames` vs `fixtures[].framesDuringInference` |
| WebGPU availability and adapter | `env` |

`msPerMegapixel` is the one that decides Phase 2. The whole dirty-region
argument assumes a 256×256 crop is much cheaper than a 1280×720 viewport. If
cost turns out to be dominated by fixed overhead rather than by area, the
saving largely evaporates and the architecture needs rethinking before it is
built, not after.

### Render impact

`FrameSampler` records `requestAnimationFrame` intervals on the main thread
across a quiet baseline window and again during inference, while a small
busy-loop keeps the thread rendering. The TOSEM study reports in-browser
inference raising GUI render time by 67.2%; that measurement predates WebGPU
support, which is the gap this harness exists to fill. Compare `medianMs` and
`stalls` between the two windows.

## Kill criteria

Applied automatically to the saved record. These were fixed **before** any
result was seen and should not be revised after.

| Observation | Verdict |
| --- | --- |
| 256×256 crop, steady median < 300 ms | Proceed as planned |
| 300 ms – 1 s | Proceed, but the dirty-region argument becomes load-bearing — say so in the paper |
| > 1 s, or heap > 2 GB | Swap Tier A for a WebRedact-class detector |
| Will not run on integrated graphics | Report as a finding; reconsider the architecture before writing, not after |

The third row is survivable. A detector-only Tier A leaves contributions 1, 2
and 4 intact, and "we tried a VLM in the browser and here is why it does not
fit" is a publishable negative result nobody has reported.

## What it cannot measure

**GPU memory.** WebGPU exposes no memory query. Read peak GPU memory from Task
Manager or `chrome://gpu` during the run and add it to the record by hand. The
harness records `null` rather than an estimate, and says so in `notes`.

**JS heap off Chrome.** `performance.memory` is Chrome-only. On Firefox the
heap fields are `null`, deliberately, rather than guessed.

## Quantisation

`DTYPE_CONFIGS` in `src/worker.js` holds three configurations. `baseline` is
the published working one and keeps the **vision encoder at fp16**, because
Florence-2 is documented as highly sensitive to encoder quantisation.

`q4-encoder` exists to measure the damage. It is ablation A6 in the paper:
a condition to report, never a default to adopt quietly. Run it once, look at
`sampleOutput` as well as the latency, and record both. A model that is fast
because it has been quantised into uselessness shows up as garbled OCR, not as
a bad number.

## Fixtures

`src/fixtures.js` draws synthetic checkout surfaces on a canvas, so the repo
carries no third-party image assets and no licensing question. The values are
format-valid and issued to nobody; the card number is the published Visa test
number. **Do not substitute real personal data at any point**, including your
own.

Canvas-rendered text is deliberate: it is the content the DOM cannot describe,
and therefore exactly what Tier A exists to read.

## Then what

Paste the verdict rows into Section 7.3 of the paper draft, and record the
hardware alongside them. Phase 0 is the first row of real data the project has,
and the only axis on which the concurrent work is currently behind.

## Synthetic privacy trial

Run `npm run dev`, then open `/privacy.html` from the local Vite server (not `file://`). The page has a no-download DOM Screen Graph button that builds a synthetic DOM fixture, extracts it, sanitizes it, and checks the typed graph payload. A separate button runs `<OCR>` on the 720p synthetic canvas and checks a text-only payload. The fixture and OCR output are not sent to an agent or service; the first run may download model assets from Hugging Face.

Both paths now pass through `dispatchIfAllowed()`: the raw OCR candidate is rejected and the sanitized candidate reaches only an in-memory mock transport as a frozen allowlisted snapshot. The page makes no external inference-agent call. This demonstrates the application boundary for callers that use the wrapper; it is not a browser sandbox and code can bypass it.

The evaluator covers 33 hand-authored synthetic examples (18 positive, 15 negative), reports per-category precision, recall, specificity and F1, and lists case IDs for misses and false alarms without writing the text values to the report. Treat this as a development smoke test, not an independent benchmark. The page and evaluator separate the pattern-based egress gate from an offline exact-string audit against synthetic fixture values; that audit is an evaluator oracle, not part of the gate. A deterministic stale-redaction simulation is included. None of these establish general detector recall or browser enforcement.

Run focused checks with `npm run test:privacy`. Regenerate the report from saved Phase 0 OCR samples with `npm run eval:privacy`; it writes `results/privacy-prototype-report.json`.

See `PRIVACY_EXPERIMENT_PLAN.md` for the next evaluation needed before making research claims.

## Stale redaction (paper Section 7.7)

`stale.html` measures how long an incremental perception layer keeps a wrong
safety judgement after the page changes. The page under test
(`stale-page.html`) has one region per mutation class: text, form fields, a
CSS-generated label, an open shadow root, a cross-origin frame
(`xframe.html`, served from the other loopback host name), a canvas, a video
fed by a canvas stream, and content below the fold. Eleven classes (M1 to M10
plus M4b, a form value set by script) run under nine change-detection policies,
three repetitions each, 297 runs.

Run it: `npx vite --host 127.0.0.1 --port 5199`, then open
`http://127.0.0.1:5199/stale.html?auto`. Each finished run is written to
`results/stale-redaction-progress.json` through a dev-only endpoint, so an
interrupted sweep resumes. Run it in a browser window that stays visible, or
headless with background throttling disabled; a hidden embedded browser
throttles timers and stalls the sweep.

Then:

```
node scripts/stale-finalize.mjs "<browser and version>" results/stale-redaction-<date>.json
node scripts/stale-tables.mjs results/stale-redaction-<date>.json
npm run test:stale
```

Canvas, video and the cross-origin frame use a ground-truth oracle instead of
Tier A, so leak persistence measures change detection alone. Vision cost is
counted in calls; the paper converts it to time with the pilot's measured
per-call latency and labels that as an estimate.
