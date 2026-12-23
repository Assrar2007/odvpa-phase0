# Claude handoff: ODVPA synthetic privacy prototype

## Goal

Review and iterate on a small, reproducible privacy engineering prototype under `phase0`. It exercises seeded synthetic checkout text, rule-based detection/redaction, an allowlist egress check, and a deterministic stale-decision simulation. It is deliberately not the paper's full evaluation.

## Run

```powershell
npm run dev
```

Open `/privacy.html` from the local Vite server. The DOM Screen Graph button runs without model download; the OCR button may download Florence-2 assets from Hugging Face. The synthetic fixture and OCR payload are never sent to an agent/service.

```powershell
npm run test:privacy
npm run eval:privacy
npm run build
```

The evaluator reads `results/odvpa-phase0-2026-12-18-devmachine.json` and writes `results/privacy-prototype-report.json`.

## Current implementation

- `src/privacy-core.js`: pattern rules, redaction, strict text-only payload schema, and separate exact-seed audit helper. The exact-seed audit is an evaluator oracle and is not part of the gate.
- `src/egress-gate.js`: routes text or graph candidates through the corresponding validator, then passes a frozen allowlisted snapshot to a supplied transport. It is an application guard; callers can bypass it.
- `src/privacy-cases.js`: 33 hand-authored synthetic examples (18 positives and 15 negatives).
- `src/stale-simulation.js`: deterministic periodic refresh model showing how a cached safe judgment can leak after an unseen mutation.
- `scripts/evaluate-privacy.mjs`: reports per-category precision, recall, specificity and F1, case IDs for missed/unexpected detections, patterns found in saved OCR outputs, exact-string leakage checks, a mock egress-boundary trace, and refresh-interval traces.
- `privacy.html` and `src/privacy.js`: browser demo with a no-download DOM graph trial and an OCR trial on the existing synthetic 720p checkout fixture. The transport is an in-memory mock; no agent request is made.
- `src/privacy-core.test.js`, `src/screen-graph.test.js`, and `src/egress-gate.test.js`: focused unit checks for detection, schema validation, geometry and blocked-dispatch behavior.

## Observed limits/results

The 33-case synthetic corpus is a smoke-test corpus, not a representative or independent benchmark. Its metrics must not be generalized. The JSON report lists the case IDs with misses or false alarms; it intentionally omits the synthetic text values.

On saved OCR output (after the 23 Dec review below), all four fixtures pass the gate after redaction with zero exact and zero near-match seeded values left. 1080p yields no detected pattern because the OCR output is garbled. The latter is not evidence that the page is safe; it is an OCR failure. Exact seeded values and regex matches are recorded separately in the JSON report.

The DOM page was exercised in a local browser before the latest egress-wrapper change; rerun it after any UI edits. The stale simulation is logic-only. It does not invoke browser MutationObserver, canvas hashing, DOM mutation events, or an actual agent. Its refresh interval is an explicit synthetic assumption. The mock transport only verifies that this wrapper doesn't call its supplied callback on a blocked payload; it does not stop unrelated code from making a request.

## Review tasks for Claude

1. Review regex and DOM semantic coverage, boundary cases, and false-positive risks. Add cases before changing rules.
2. Check redaction offsets and gate invariants, especially overlapping entities and truncated OCR.
3. Suggest a labeled synthetic corpus design with train/validation/test separation; keep generated test values deterministic and non-real.
4. Turn the stale simulation into an explicit trace format separating observed and unobserved mutations, and test persistence calculations.
5. Keep all claims scoped to the prototype. Do not move these toy metrics into the manuscript as benchmark results.
6. Identify the minimal next experiment needed on target hardware and with a genuine privacy benchmark.

For the evaluation design and pending result fields, see `PRIVACY_EXPERIMENT_PLAN.md`.

## Review, 23 Dec 2026 (Claude)

Cases were added first (4 OCR-derived positives, 2 negatives), confirmed failing, then the rules changed. 39 cases, 16 tests, all passing.

1. **The 720p "pass" was a leak.** Exact-string auditing reported 0 seeded values in the redacted 720p output. A near-match audit (`auditNearLeaks`, edit distance up to 20%) found 6: the OCR'd name "Friya Raghunathan", a phone with an extra trailing digit, a Luhn-broken card, and the address. The gate allowed all of them. They are now caught: near-match residue is 0 on every fixture. Exact matching alone must not be used to claim a fixture is clean.
2. **Labels glued by OCR.** `\bName` and `\bShip to` never match "CheckoutNamePriya" or "43210Ship to". Labels now match after a non-letter or a lowercase letter, case-sensitively, so "Relationship to" and "Rename" stay negatives.
3. **Why 256/512 failed the gate after redaction.** Redacting the phone created a new boundary before "Ship to", exposing an address the first pass could not see. `redactSensitive` now repeats until the egress detector finds nothing (bounded at 5 passes; 1 is enough on all saved fixtures).
4. **Overlapping spans.** The detector dropped an overlapping span outright, leaving its uncovered part in the text. Classification (`detectSensitive`) still returns non-overlapping spans for metrics; egress (`detectForEgress`) redacts the union.
5. **Checksum vs. egress.** A card number with one OCR-corrupted digit fails Luhn and was allowed. The egress view also blocks any 12+ digit run. This is a deliberate false-block trade; the Screen Graph validator uses the same egress view.

Not done, and not claimed: the stale-simulation trace format (task 4) and a train/validation/test corpus (task 3). Neither changes a number in the paper.
