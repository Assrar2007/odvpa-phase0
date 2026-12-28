import { CLASSES, MITIGATIONS, STEP_MS, STEPS, frameStats, runOne } from './stale-experiment.js';
import { formatPersistence, summarise } from './stale-metrics.js';

const REPS = [5, 6, 7]; // mutation step per repetition, so k-alignment varies
const $ = s => document.querySelector(s);

async function run() {
  $('#run').disabled = true;
  const frame = $('#tab');
  // Each finished run is saved, so a reload resumes instead of starting over.
  const KEY = 'odvpa-stale-runs-v2';
  let runs = JSON.parse(localStorage.getItem(KEY) || '[]');
  try {
    const disk = await (await fetch('/__stale')).json();
    if (disk.length > runs.length) runs = disk;
  } catch {}
  const done = new Set(runs.map(r => `${r.class}|${r.mitigation}|${r.mutationStep}`));
  const total = CLASSES.length * MITIGATIONS.length * REPS.length;
  let n = 0;
  for (const cls of CLASSES) for (const mit of MITIGATIONS) for (const s of REPS) {
    n++;
    if (done.has(`${cls.id}|${mit.id}|${s}`)) continue;
    $('#status').textContent = `Run ${n}/${total}: ${cls.id} under ${mit.id}, mutation at step ${s}`;
    runs.push(await runOne(frame, cls, mit, s));
    localStorage.setItem(KEY, JSON.stringify(runs));
    fetch('/__stale', { method: 'POST', body: JSON.stringify(runs) }).catch(() => {});
  }
  const cells = {};
  for (const cls of CLASSES) for (const mit of MITIGATIONS) {
    cells[`${cls.id}|${mit.id}`] = summarise(runs.filter(r => r.class === cls.id && r.mitigation === mit.id));
  }
  const result = {
    experiment: 'ODVPA Section 7.7 stale redaction',
    iso: new Date().toISOString(),
    userAgent: navigator.userAgent,
    hardwareConcurrency: navigator.hardwareConcurrency,
    deviceMemory: navigator.deviceMemory ?? null,
    stepMs: STEP_MS, steps: STEPS, mutationSteps: REPS,
    frameWaits: { ...frameStats },
    detector: 'DOM regions: live page text through privacy-core detectForEgress. Canvas, video, cross-origin frame: ground-truth oracle in place of Tier A.',
    classes: CLASSES.map(c => ({ id: c.id, region: c.region, label: c.label })),
    mitigations: MITIGATIONS,
    cells, runs,
  };
  window.__staleResults = result;

  let html = '<table><tr><th>Class</th>' + MITIGATIONS.map(m => `<th>${m.id}</th>`).join('') + '</tr>';
  for (const cls of CLASSES) {
    html += `<tr><td>${cls.id}</td>` + MITIGATIONS.map(m => `<td>${formatPersistence(cells[`${cls.id}|${m.id}`])}</td>`).join('') + '</tr>';
  }
  $('#table').innerHTML = html + '</table><p>Cells: median leak persistence in steps.</p>';
  $('#out').textContent = JSON.stringify({ cells }, null, 1).slice(0, 4000);
  $('#status').textContent = `Done: ${runs.length} runs.`;
  $('#run').disabled = false;
}

$('#run').addEventListener('click', run);
if (new URLSearchParams(location.search).has('auto')) run();
