import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    // Cross-origin isolation. Required for SharedArrayBuffer, which the
    // WASM backend uses for multi-threading. Without these headers the
    // WASM fallback silently drops to single-threaded and the WASM-vs-WebGPU
    // comparison in this harness is unfair to WASM.
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  optimizeDeps: {
    // Transformers.js ships its own ONNX Runtime Web bundle; pre-bundling it
    // breaks the worker's wasm path resolution.
    exclude: ['@huggingface/transformers'],
  },
  worker: {
    format: 'es',
  },
});
