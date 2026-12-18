// The measurement harness.
//
// Emits one structured record per run, in the schema the build plan fixes,
// so Phase 0 output is already in the shape every later phase will extend.
// Nothing here is retrofitted later.

const SCHEMA_VERSION = 1;

/** Promise-based RPC over the worker. */
export class Harness {
  constructor(worker) {
    this.worker = worker;
    this.seq = 0;
    this.pending = new Map();
    worker.addEventListener('message', (e) => {
      const { type, id } = e.data;
      if (type === 'progress') {
        this.onProgress?.(e.data);
        return;
      }
      const slot = this.pending.get(id);
      if (!slot) return;
      this.pending.delete(id);
      if (type === 'error') slot.reject(new Error(e.data.message));
      else slot.resolve(e.data.value);
    });
  }

  call(type, data = {}, transfer = []) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ type, id, ...data }, transfer);
    });
  }
}

/**
 * Frame-time sampler.
 *
 * This is the GUI render-impact measurement. Run it on the main thread
 * across a quiet baseline window, then across the inference window, and
 * compare. The TOSEM study reports a 67.2% increase; whether WebGPU
 * reproduces that is one of the questions Phase 0 exists to answer.
 */
export class FrameSampler {
  constructor() {
    this.frames = [];
    this.running = false;
  }

  start() {
    this.frames = [];
    this.running = true;
    let last = performance.now();
    const tick = (now) => {
      if (!this.running) return;
      this.frames.push(now - last);
      last = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  stop() {
    this.running = false;
    // Drop the first frame: it carries scheduling noise from the start call.
    const f = this.frames.slice(1).sort((a, b) => a - b);
    if (!f.length) return null;
    return {
      frames: f.length,
      medianMs: pct(f, 50),
      p95Ms: pct(f, 95),
      worstMs: f.at(-1),
      // A frame over 50 ms is a visible stall at 60 Hz, not a rounding error.
      stalls: f.filter((x) => x > 50).length,
    };
  }
}

function pct(sorted, p) {
  if (!sorted.length) return null;
  const i = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return round(sorted[i]);
}

function round(x) {
  return x == null ? null : Math.round(x * 100) / 100;
}

function stats(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  return {
    n: s.length,
    meanMs: round(mean),
    medianMs: pct(s, 50),
    p95Ms: pct(s, 95),
    minMs: round(s[0]),
    maxMs: round(s.at(-1)),
  };
}

/** Busy work to keep the main thread rendering, so stalls are observable. */
function spin(ms) {
  const end = performance.now() + ms;
  let x = 0;
  while (performance.now() < end) x += Math.random();
  return x;
}

/**
 * One full condition: load the model, warm it, then time N inferences
 * per fixture. Returns the record for that condition.
 */
export async function runCondition(harness, {
  device,
  dtypeKey,
  fixtures,
  task,
  repeats,
  maxNewTokens,
  cold,
  log,
}) {
  log(`[${device}/${dtypeKey}] ${cold ? 'cold' : 'warm'} load starting`);

  if (cold) await harness.call('clearCache');

  // Baseline frame times with nothing running, for the render-impact delta.
  const baseSampler = new FrameSampler();
  baseSampler.start();
  await idle(1500);
  const baselineFrames = baseSampler.stop();

  const loadSampler = new FrameSampler();
  loadSampler.start();
  const loadInfo = await harness.call('load', { device, dtypeKey });
  const loadFrames = loadSampler.stop();

  log(`[${device}/${dtypeKey}] loaded in ${Math.round(loadInfo.loadMs)} ms`);

  const perFixture = [];

  for (const fx of fixtures) {
    const times = [];
    let first = null;
    let sample = null;
    let frames = null;

    for (let i = 0; i < repeats + 1; i++) {
      // Clone per call: an ImageBitmap is consumed when transferred.
      const bmp = await createImageBitmap(fx.bitmap);

      const sampler = new FrameSampler();
      sampler.start();
      const spinner = setInterval(() => spin(4), 16);

      const r = await harness.call(
        'infer',
        { bitmap: bmp, task, maxNewTokens },
        [bmp],
      );

      clearInterval(spinner);
      const f = sampler.stop();

      if (i === 0) {
        // First inference includes shader compilation and graph warm-up.
        // Reported separately; never folded into steady state.
        first = r;
        frames = f;
      } else {
        times.push(r.totalMs);
        sample = r.result;
      }
    }

    perFixture.push({
      fixture: fx.id,
      pixels: fx.pixels,
      width: fx.w,
      height: fx.h,
      firstInferenceMs: round(first?.totalMs),
      steadyState: stats(times),
      msPerMegapixel: times.length
        ? round((stats(times).medianMs / fx.pixels) * 1e6)
        : null,
      breakdown: {
        preprocessMs: round(first?.preprocessMs),
        generateMs: round(first?.generateMs),
        postprocessMs: round(first?.postprocessMs),
      },
      framesDuringInference: frames,
      heapAfterBytes: first?.heapAfter ?? null,
      sampleOutput: sample,
    });

    log(
      `[${device}/${dtypeKey}] ${fx.id}: first ${Math.round(first.totalMs)} ms, ` +
        `steady median ${stats(times)?.medianMs ?? '-'} ms`,
    );
  }

  await harness.call('unload');

  return {
    device,
    dtype: dtypeKey,
    cold,
    load: {
      ms: round(loadInfo.loadMs),
      heapBeforeBytes: loadInfo.heapBefore,
      heapAfterBytes: loadInfo.heapAfter,
      heapDeltaBytes:
        loadInfo.heapAfter != null && loadInfo.heapBefore != null
          ? loadInfo.heapAfter - loadInfo.heapBefore
          : null,
      framesDuringLoad: loadFrames,
    },
    baselineFrames,
    fixtures: perFixture,
  };
}

function idle(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Assemble the final record. This is what gets saved and quoted. */
export function buildRecord({ capabilities, conditions, task, repeats, maxNewTokens }) {
  return {
    schemaVersion: SCHEMA_VERSION,
    phase: 0,
    ts: Date.now(),
    iso: new Date().toISOString(),
    model: 'onnx-community/Florence-2-base-ft',
    task,
    repeats,
    maxNewTokens,
    env: {
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      hardwareConcurrency: capabilities.hardwareConcurrency,
      deviceMemoryGb: navigator.deviceMemory ?? null,
      webgpu: capabilities.webgpu,
      adapter: capabilities.adapter,
      crossOriginIsolated: capabilities.crossOriginIsolated,
      heapApiAvailable: capabilities.heapApi,
    },
    notes: {
      gpuMemory:
        'Not recorded: WebGPU exposes no memory query. Read peak GPU memory ' +
        'from Task Manager or chrome://gpu during the run and add it by hand.',
      heap:
        'performance.memory is Chrome-only and reports the JS heap, not GPU ' +
        'memory. Null on other browsers rather than estimated.',
    },
    conditions,
  };
}

/** The kill criteria from the build plan, applied to a finished record. */
export function verdict(record) {
  const rows = [];
  for (const c of record.conditions) {
    const crop = c.fixtures.find((f) => f.fixture === 'crop-256');
    const median = crop?.steadyState?.medianMs;
    let call;
    if (median == null) call = 'no data';
    else if (median < 300) call = 'PROCEED as planned';
    else if (median < 1000) call = 'PROCEED, but the dirty-region argument is load-bearing';
    else call = 'SWAP Tier A for a detector-class model';

    const heapGb = c.load.heapAfterBytes ? c.load.heapAfterBytes / 1e9 : null;
    if (heapGb != null && heapGb > 2) {
      call = 'SWAP Tier A: heap over 2 GB';
    }

    rows.push({
      condition: `${c.device}/${c.dtype}`,
      cropMedianMs: median ?? null,
      loadMs: c.load.ms,
      heapAfterGb: heapGb ? Math.round(heapGb * 100) / 100 : null,
      verdict: call,
    });
  }
  return rows;
}
