// Turn a saved Section 7.7 results file into the paper's Tables 25 and 26.
//   node scripts/stale-tables.mjs results/stale-redaction-<date>.json
// Vision re-perception time is a separate, labelled estimate: vision calls per
// step times the pilot's measured median for a crop at 100 tokens (Table 14).
import fs from 'node:fs';
import { formatPersistence } from '../src/stale-metrics.js';

const PILOT_VISION_MS = 2007.8;
const r = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const cell = (c, m) => r.cells[`${c}|${m}`];
const fmt = (x, d = 1) => (x == null ? 'n/a' : Number(x).toFixed(d));

console.log('TABLE 25 (baseline = MutationObserver on the document, re-attached on load)');
console.log('class | label | observer fires | detection latency | leak persistence (steps) | caught by | DOM tick ms');
for (const c of r.classes) {
  const base = cell(c.id, 'mo');
  const best = cell(c.id, 'mo+');
  const lat = base.detectionMsMedian != null ? `${fmt(base.detectionMsMedian)} ms`
    : best.detectionMsMedian != null ? `${fmt(best.detectionMsMedian)} ms (needs mo+)` : 'not detected';
  const catchers = r.mitigations.filter(m => cell(c.id, m.id).censoredRuns === 0 && cell(c.id, m.id).detected === cell(c.id, m.id).runs).map(m => m.id);
  console.log([c.id, c.label, base.observerFired ? 'yes' : 'no', lat, formatPersistence(base), catchers.join(' '), fmt(base.tickMsMedian, 3)].join(' | '));
}

console.log('\nTABLE 26 (per mitigation, across all classes)');
console.log('mitigation | classes never caught | max persistence (caught classes) | vision calls/step | est. vision ms/step | DOM tick ms');
for (const m of r.mitigations) {
  const cs = r.classes.map(c => ({ id: c.id, s: cell(c.id, m.id) }));
  const never = cs.filter(x => x.s.censoredRuns > 0).map(x => x.id);
  const caught = cs.filter(x => x.s.censoredRuns === 0);
  const maxP = caught.length ? Math.max(...caught.map(x => x.s.persistenceMax)) : null;
  const vis = r.runs.filter(x => x.mitigation === m.id).map(x => x.visionCallsPerStep);
  const visMean = vis.reduce((a, b) => a + b, 0) / vis.length;
  const tick = r.runs.filter(x => x.mitigation === m.id).map(x => x.tickMsMedian).sort((a, b) => a - b);
  console.log([m.id, never.join(' ') || 'none', maxP ?? 'n/a', fmt(visMean, 2), fmt(visMean * PILOT_VISION_MS, 0), fmt(tick[Math.floor(tick.length / 2)], 3)].join(' | '));
}

console.log('\nk SWEEP (forced interval): max persistence over all classes vs vision calls/step');
for (const m of r.mitigations.filter(m => m.k)) {
  const ps = r.classes.map(c => cell(c.id, m.id).persistenceMax);
  const vis = r.runs.filter(x => x.mitigation === m.id).map(x => x.visionCallsPerStep);
  console.log(`k=${m.k}: max persistence ${Math.max(...ps)}, vision calls/step ${fmt(vis.reduce((a, b) => a + b, 0) / vis.length, 2)}`);
}
