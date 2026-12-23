# ODVPA privacy evaluation plan

## Status

This is a protocol draft for the next research experiment. The current Phase 0 files contain a small synthetic prototype and saved OCR observations; they do not contain the independent test set or evidence needed to claim privacy protection.

## Claim to test

When a screen-derived candidate is routed through the ODVPA application egress boundary, sensitive content identified by the selected policy is blocked or transformed before the configured recipient sees it.

Keep this claim narrow. It does not imply protection from malicious same-origin code, an uninstrumented network path, compromised browser extensions, data already sent before inspection, or sensitive content the detector fails to recognize.

## Freeze before evaluation

Before running the held-out set, record and freeze:

- Detector/model names, versions, prompts, thresholds, normalization rules and redaction policy.
- Browser, OS, device model, GPU/driver, memory and network state.
- Dataset provenance, permission/license, annotation instructions and split assignment.
- Primary metrics and acceptance thresholds. Do not infer thresholds from the held-out results.
- Run count, warm-up policy, timeout policy and treatment of OCR failures.

Use synthetic or appropriately licensed/de-identified material. Never add real student, customer, employee, or personal credentials to this repository.

## Evaluation set design

Create separate development, validation and locked test partitions. Split by page/template or source document, not by near-duplicate string, so the same layout and values cannot appear on both sides of the split. Keep a manifest with opaque sample IDs, labels, source, split, and license/provenance. Keep raw sample text or images out of generated metric reports.

Include positive and negative examples across:

- Names, email, phone, postal address, payment-card-like values, account/order identifiers and passwords.
- DOM values, labels, accessible names, OCR text, and values rendered only in a canvas or image.
- OCR corruption, partial visibility, overlap, small text, scrolling, zoom, and multiple languages if those are in scope.
- Ordinary numbers, dates, product text, support text, and labels without actual sensitive values.
- Dynamic screens where sensitive content appears after an initial safe snapshot, changes value, moves, or disappears.

Annotate both the sensitive span/category and the screen-level decision. Have a second reviewer check a sample of annotations and report disagreement; do not call generated fixtures ground truth without verifying them.

## Systems and baselines

Compare the same held-out examples under a predeclared set of conditions:

1. No filtering (negative control; never route its payload to a real external service).
2. Pattern-only detector/redactor.
3. DOM-semantic filtering only.
4. OCR-only filtering for image/canvas content.
5. The complete proposed pipeline.

For dynamic content, compare the current snapshot strategy with the paper's proposed refresh or mutation-trigger policy. Include the configured mock recipient to check that blocked cases do not invoke its callback. This callback test is an integration check, not proof that the browser or operating system prevents every other network path.

## Outcomes to report

Report counts as well as rates, with confidence intervals when the sample size supports them:

- Sensitive-span recall and precision by category and input source.
- Screen-level unsafe-allow rate: screens with annotated sensitive content that pass the egress policy.
- False-block rate on negative screens.
- Residual sensitive spans after redaction and whether the gate blocks them.
- Blocked, transformed, allowed, and failed-closed decision counts.
- End-to-end decision latency, OCR latency, and memory/runtime conditions.
- Dynamic-content leak window in frames or milliseconds, separately for each trigger strategy.
- OCR/model failures, timeout rate, and invalid outputs. A no-detection OCR result is a failure/unknown, not a privacy pass.

Do not treat exact-string matching as a detector metric. Use it only as a separate synthetic-fixture leakage audit. Report the number of samples and denominators beside every rate; a small test set should be described as exploratory.

## Result table template

| Condition | Test samples | Unsafe allows | Sensitive-span recall | False-block rate | Residual leaks | Median / p95 latency | Failures |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| No filter | pending | pending | pending | pending | pending | pending | pending |
| Pattern only | pending | pending | pending | pending | pending | pending | pending |
| DOM semantics only | pending | pending | pending | pending | pending | pending | pending |
| OCR only | pending | pending | pending | pending | pending | pending | pending |
| Full pipeline | pending | pending | pending | pending | pending | pending | pending |

## Current prototype boundary

The present 33-case corpus is hand-authored and synthetic. The egress wrapper demonstrates callback suppression for invalid candidates, and its demo transport remains in memory. The saved OCR observations come from one synthetic checkout surface and one developer machine. Those are useful engineering checks, not publishable effectiveness estimates. Complete the protocol, annotate and lock an independent test set, and run on the target hardware before making broader claims.
