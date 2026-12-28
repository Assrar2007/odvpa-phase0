// Build the final Section 7.7 results file from the per-run progress file.
//   node scripts/stale-finalize.mjs "<browser and version>" results/stale-redaction-<date>.json
import fs from 'node:fs';
import os from 'node:os';
import { CLASSES as ALL, MITIGATIONS, STEP_MS, STEPS } from '../src/stale-experiment.js';
const CLASSES = ALL.map(({ id, region, label }) => ({ id, region, label }));
import { summarise } from '../src/stale-metrics.js';

const [browser, outPath] = process.argv.slice(2);
const runs = JSON.parse(fs.readFileSync('results/stale-redaction-progress.json', 'utf8'));
const expected = CLASSES.length * MITIGATIONS.length * 3;
if (runs.length !== expected) throw new Error(`expected ${expected} runs, found ${runs.length}`);

const cells = {};
for (const c of CLASSES) for (const m of MITIGATIONS) {
  const rs = runs.filter(r => r.class === c.id && r.mitigation === m.id);
  if (rs.length !== 3) throw new Error(`cell ${c.id}|${m.id} has ${rs.length} runs`);
  if (rs.some(r => !r.truthReached)) throw new Error(`cell ${c.id}|${m.id}: mutation never produced personal data`);
  cells[`${c.id}|${m.id}`] = summarise(rs);
}

fs.writeFileSync(outPath, JSON.stringify({
  experiment: 'ODVPA Section 7.7 stale redaction',
  finalisedIso: new Date().toISOString(),
  browser,
  host: { platform: `${os.type()} ${os.release()}`, cpus: os.cpus().length, cpuModel: os.cpus()[0]?.model, memoryGB: Math.round(os.totalmem() / 2 ** 30) },
  stepMs: STEP_MS, steps: STEPS, mutationSteps: [5, 6, 7],
  detector: 'DOM regions: live page text through privacy-core detectForEgress. Canvas, video, cross-origin frame: ground-truth oracle in place of Tier A.',
  classes: CLASSES, mitigations: MITIGATIONS, cells, runs,
}, null, 1));
console.log(`wrote ${outPath}: ${runs.length} runs, ${Object.keys(cells).length} cells`);
