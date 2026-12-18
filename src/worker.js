// Inference worker.
//
// Everything model-related runs here, off the main thread, for one reason
// beyond tidiness: the TOSEM measurement study reports in-browser inference
// raising GUI render time by 67.2%. That number is only meaningful if the
// main thread is free to render while inference runs. Doing inference on the
// main thread would make the render-impact measurement meaningless.

import {
  Florence2ForConditionalGeneration,
  AutoProcessor,
  AutoTokenizer,
  RawImage,
} from '@huggingface/transformers';

const MODEL_ID = 'onnx-community/Florence-2-base-ft';

/**
 * Per-module precision.
 *
 * Florence-2 is documented as highly sensitive to quantisation of its
 * encoder. `baseline` is the published working configuration. `q4-encoder`
 * exists to measure the damage, and is ablation A6 in the paper: it is a
 * condition to report, never a default to adopt quietly.
 */
export const DTYPE_CONFIGS = {
  baseline: {
    embed_tokens: 'fp16',
    vision_encoder: 'fp16',
    encoder_model: 'q4',
    decoder_model_merged: 'q4',
  },
  'q4-encoder': {
    embed_tokens: 'fp16',
    vision_encoder: 'q4',
    encoder_model: 'q4',
    decoder_model_merged: 'q4',
  },
  'fp32-all': {
    embed_tokens: 'fp32',
    vision_encoder: 'fp32',
    encoder_model: 'fp32',
    decoder_model_merged: 'fp32',
  },
};

let state = null; // { model, processor, tokenizer, device, dtypeKey }

function post(type, data) {
  self.postMessage({ type, ...data });
}

function heap() {
  // Chrome only, and it reports the JS heap, not GPU memory. There is no
  // standard WebGPU memory query, so GPU figures must come from outside the
  // page (Task Manager, chrome://gpu). Recorded as null elsewhere rather than
  // guessed.
  return self.performance?.memory?.usedJSHeapSize ?? null;
}

async function adapterInfo() {
  if (!self.navigator?.gpu) return null;
  try {
    const adapter = await self.navigator.gpu.requestAdapter();
    if (!adapter) return null;
    // `info` is the current spec surface. `requestAdapterInfo()` was removed
    // from Chrome, which broke the official Florence-2 demo at one point, so
    // do not reintroduce it here.
    const info = adapter.info ?? {};
    return {
      vendor: info.vendor ?? null,
      architecture: info.architecture ?? null,
      device: info.device ?? null,
      description: info.description ?? null,
    };
  } catch {
    return null;
  }
}

/** Remove every cached model shard, so the next load is genuinely cold. */
async function clearModelCache() {
  if (!self.caches) return false;
  const keys = await self.caches.keys();
  await Promise.all(keys.map((k) => self.caches.delete(k)));
  return true;
}

async function load({ device, dtypeKey }) {
  const dtype = DTYPE_CONFIGS[dtypeKey];
  if (!dtype) throw new Error(`unknown dtype config: ${dtypeKey}`);

  const heapBefore = heap();
  const t0 = performance.now();

  const model = await Florence2ForConditionalGeneration.from_pretrained(MODEL_ID, {
    dtype,
    device,
    progress_callback: (p) => {
      if (p.status === 'progress' && p.file) {
        post('progress', { file: p.file, loaded: p.loaded, total: p.total });
      }
    },
  });
  const processor = await AutoProcessor.from_pretrained(MODEL_ID);
  const tokenizer = await AutoTokenizer.from_pretrained(MODEL_ID);

  const loadMs = performance.now() - t0;
  state = { model, processor, tokenizer, device, dtypeKey };

  return { loadMs, heapBefore, heapAfter: heap() };
}

/**
 * One inference. Returns wall time and the decoded result.
 * The result is returned so a run can be eyeballed for correctness: a model
 * that is fast because it is quantised into uselessness must be visible as
 * garbled OCR, not hidden behind a latency number.
 */
async function infer({ bitmap, task, maxNewTokens }) {
  if (!state) throw new Error('model not loaded');
  const { model, processor, tokenizer } = state;

  const t0 = performance.now();

  const image = await RawImage.fromBlob(await bitmapToBlob(bitmap));

  const visionInputs = await processor(image);
  const prompts = processor.construct_prompts(task);
  const textInputs = tokenizer(prompts);

  const tPre = performance.now();

  const generatedIds = await model.generate({
    ...textInputs,
    ...visionInputs,
    max_new_tokens: maxNewTokens,
  });

  const tGen = performance.now();

  const generatedText = tokenizer.batch_decode(generatedIds, {
    skip_special_tokens: false,
  })[0];
  const result = processor.post_process_generation(generatedText, task, image.size);

  const t1 = performance.now();

  return {
    totalMs: t1 - t0,
    preprocessMs: tPre - t0,
    generateMs: tGen - tPre,
    postprocessMs: t1 - tGen,
    heapAfter: heap(),
    result,
  };
}

async function bitmapToBlob(bitmap) {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}

self.addEventListener('message', async (e) => {
  const { type, id } = e.data;
  try {
    if (type === 'capabilities') {
      post('result', {
        id,
        value: {
          webgpu: !!self.navigator?.gpu,
          adapter: await adapterInfo(),
          heapApi: heap() !== null,
          hardwareConcurrency: self.navigator?.hardwareConcurrency ?? null,
          crossOriginIsolated: self.crossOriginIsolated ?? false,
        },
      });
    } else if (type === 'clearCache') {
      post('result', { id, value: { cleared: await clearModelCache() } });
    } else if (type === 'load') {
      post('result', { id, value: await load(e.data) });
    } else if (type === 'infer') {
      post('result', { id, value: await infer(e.data) });
    } else if (type === 'unload') {
      await state?.model?.dispose?.();
      state = null;
      post('result', { id, value: { ok: true } });
    } else {
      throw new Error(`unknown message: ${type}`);
    }
  } catch (err) {
    post('error', { id, message: err?.message ?? String(err), stack: err?.stack });
  }
});
