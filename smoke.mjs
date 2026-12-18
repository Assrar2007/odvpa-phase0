// Node-side smoke test for the Transformers.js API path used in src/worker.js.
//
// This cannot test WebGPU — Node runs onnxruntime-node on CPU. What it DOES test
// is every API call the worker makes, which is the part most likely to be wrong:
// from_pretrained signatures, processor/tokenizer composition, the generate()
// argument shape, and post-processing. If this passes, a browser failure is a
// WebGPU or bundling problem, not an API misuse problem.

import {
  Florence2ForConditionalGeneration,
  AutoProcessor,
  AutoTokenizer,
  RawImage,
} from '@huggingface/transformers';

const MODEL_ID = 'onnx-community/Florence-2-base-ft';
const t0 = performance.now();
const mark = (label, since) =>
  console.log(`[${((performance.now() - since) / 1000).toFixed(1)}s] ${label}`);

console.log('reachability check...');
try {
  const r = await fetch(`https://huggingface.co/${MODEL_ID}/resolve/main/config.json`, {
    method: 'HEAD',
  });
  console.log('  huggingface.co reachable, status', r.status);
} catch (e) {
  console.error('  NO NETWORK:', e.message);
  console.error('  Cannot run the smoke test here. This is an environment limit, not a code fault.');
  process.exit(2);
}

let tl = performance.now();
console.log('loading model (first run downloads ~340 MB)...');
const model = await Florence2ForConditionalGeneration.from_pretrained(MODEL_ID, {
  dtype: {
    embed_tokens: 'fp32',
    vision_encoder: 'fp32',
    encoder_model: 'q8',
    decoder_model_merged: 'q8',
  },
  // Node has no WebGPU. The browser path uses device:'webgpu'; this exercises
  // the same API with the CPU provider.
  device: 'cpu',
});
mark('model loaded', tl);

tl = performance.now();
const processor = await AutoProcessor.from_pretrained(MODEL_ID);
const tokenizer = await AutoTokenizer.from_pretrained(MODEL_ID);
mark('processor + tokenizer loaded', tl);

// Synthetic image built from raw pixels, so no canvas dependency.
const W = 256, H = 256;
const data = new Uint8Array(W * H * 3);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 3;
    const block = x > 48 && x < 208 && y > 96 && y < 160;
    data[i] = block ? 30 : 245;
    data[i + 1] = block ? 90 : 245;
    data[i + 2] = block ? 200 : 245;
  }
}
const image = new RawImage(data, W, H, 3);
console.log(`image: ${image.width}x${image.height}, ${image.channels} channels`);

const task = '<CAPTION>';
tl = performance.now();
const visionInputs = await processor(image);
const prompts = processor.construct_prompts(task);
const textInputs = tokenizer(prompts);
mark('inputs prepared', tl);

tl = performance.now();
const generatedIds = await model.generate({
  ...textInputs,
  ...visionInputs,
  max_new_tokens: 40,
});
mark('generate() returned', tl);

const generatedText = tokenizer.batch_decode(generatedIds, {
  skip_special_tokens: false,
})[0];
const result = processor.post_process_generation(generatedText, task, image.size);

console.log('\n--- RESULT ---');
console.log(JSON.stringify(result, null, 2));
console.log(`\nTOTAL ${((performance.now() - t0) / 1000).toFixed(1)}s`);
console.log('API path OK: load, processor, tokenizer, generate, decode, post-process.');
