import { buildFixtures } from './fixtures.js';
import { Harness, runCondition, buildRecord, verdict } from './bench.js';

const el = (id) => document.getElementById(id);
const logBox = el('log');
const out = el('out');

function log(msg) {
  const line = document.createElement('div');
  line.textContent = `${new Date().toLocaleTimeString()}  ${msg}`;
  logBox.appendChild(line);
  logBox.scrollTop = logBox.scrollHeight;
}

let harness;
let capabilities;
let lastRecord = null;

async function init() {
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  harness = new Harness(worker);
  harness.onProgress = ({ file, loaded, total }) => {
    if (total) {
      el('progress').textContent = `${file}  ${Math.round((loaded / total) * 100)}%`;
    }
  };

  capabilities = await harness.call('capabilities');

  el('caps').textContent = JSON.stringify(capabilities, null, 2);

  if (!capabilities.webgpu) {
    log('WebGPU NOT available in this browser.');
    log('That is itself a Phase 0 result. Record it, then run the WASM condition.');
  } else {
    log(`WebGPU available. Adapter: ${capabilities.adapter?.description || capabilities.adapter?.vendor || 'unknown'}`);
  }
  if (!capabilities.crossOriginIsolated) {
    log('Not cross-origin isolated: the WASM backend will be single-threaded.');
    log('Run through `npm run dev` so the COOP/COEP headers are set.');
  }
}

async function run() {
  el('run').disabled = true;
  out.textContent = '';
  lastRecord = null;

  const task = el('task').value;
  const repeats = Number(el('repeats').value);
  const maxNewTokens = Number(el('tokens').value);
  const cold = el('cold').checked;

  const selected = [...document.querySelectorAll('input[name="cond"]:checked')].map((c) =>
    c.value.split('/'),
  );

  if (!selected.length) {
    log('Select at least one condition.');
    el('run').disabled = false;
    return;
  }

  log(`Building fixtures`);
  const fixtures = await buildFixtures();

  const conditions = [];
  for (const [device, dtypeKey] of selected) {
    if (device === 'webgpu' && !capabilities.webgpu) {
      log(`Skipping ${device}/${dtypeKey}: no WebGPU`);
      continue;
    }
    try {
      conditions.push(
        await runCondition(harness, {
          device,
          dtypeKey,
          fixtures,
          task,
          repeats,
          maxNewTokens,
          cold,
          log,
        }),
      );
    } catch (err) {
      log(`FAILED ${device}/${dtypeKey}: ${err.message}`);
      conditions.push({ device, dtype: dtypeKey, cold, error: err.message });
    }
  }

  lastRecord = buildRecord({ capabilities, conditions, task, repeats, maxNewTokens });

  const rows = verdict(lastRecord);
  out.textContent =
    rows.map((r) =>
      `${r.condition.padEnd(22)} crop ${String(r.cropMedianMs ?? '-').padStart(7)} ms   ` +
      `load ${String(r.loadMs ?? '-').padStart(8)} ms   ` +
      `heap ${String(r.heapAfterGb ?? '-').padStart(5)} GB   ${r.verdict}`,
    ).join('\n') +
    '\n\n' +
    JSON.stringify(lastRecord, null, 2);

  log('Done. Save the JSON and paste the verdict rows into the paper draft.');
  el('save').disabled = false;
  el('run').disabled = false;
}

function save() {
  if (!lastRecord) return;
  const blob = new Blob([JSON.stringify(lastRecord, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `odvpa-phase0-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

el('run').addEventListener('click', run);
el('save').addEventListener('click', save);

init().catch((e) => log(`init failed: ${e.message}`));
