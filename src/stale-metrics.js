// Pure measurement logic for the Section 7.7 stale-redaction experiment.
// No DOM access here, so it can be unit-tested in Node.
//
// A trace is one row per agent step for the region the mutation targeted:
//   { step, truth, judged }
//   truth  - the region holds personal data right now (ground truth)
//   judged - the system's current safety judgement says it holds personal data
// A step is STALE when truth && !judged: the page shows personal data that the
// system's last judgement still calls safe.

export function staleSteps(trace) {
  return trace.filter(r => r.truth && !r.judged).map(r => r.step);
}

// Leak persistence (paper, Section 7.7): the number of steps a stale safety
// judgement survives for after the mutation. Zero if the change is caught at
// the first perception tick after it happens. If the judgement is still stale
// when the trace ends, the value is right-censored: report it as ">= n".
export function leakPersistence(trace, mutationStep) {
  const after = trace.filter(r => r.step >= mutationStep);
  let n = 0;
  for (const r of after) {
    if (r.truth && !r.judged) n++;
    else if (r.truth && r.judged) return { steps: n, censored: false };
    else if (!r.truth && n > 0) return { steps: n, censored: false };
  }
  // Ran off the end. If the region never held personal data the run is void.
  if (!after.some(r => r.truth)) return { steps: 0, censored: false, noTruth: true };
  return { steps: n, censored: n > 0 };
}

export function median(xs) {
  const v = xs.filter(x => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

// Summarise repeated runs of one (class, mitigation) cell.
export function summarise(runs) {
  const pers = runs.map(r => r.persistence);
  const censored = pers.filter(p => p.censored).length;
  const lat = runs.map(r => r.detectionMs).filter(x => x != null);
  const latSteps = runs.map(r => r.detectionSteps).filter(x => x != null);
  return {
    runs: runs.length,
    observerFired: runs.some(r => r.observerFired),
    detected: runs.filter(r => r.detectionSteps != null).length,
    persistenceMedian: median(pers.map(p => p.steps)),
    persistenceMax: pers.length ? Math.max(...pers.map(p => p.steps)) : null,
    censoredRuns: censored,
    detectionMsMedian: median(lat),
    detectionStepsMedian: median(latSteps),
    tickMsMedian: median(runs.map(r => r.tickMsMedian)),
    visionCallsPerStep: median(runs.map(r => r.visionCallsPerStep)),
  };
}

// Persistence rendered for a table cell: "0", "3", ">= 19 (never caught)".
export function formatPersistence(s) {
  if (s.persistenceMedian == null) return 'n/a';
  if (s.censoredRuns === s.runs) return `>= ${s.persistenceMedian} (never caught)`;
  if (s.censoredRuns) return `${s.persistenceMedian} (${s.censoredRuns}/${s.runs} never caught)`;
  return String(s.persistenceMedian);
}
