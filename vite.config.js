import fs from 'node:fs';
import { defineConfig } from 'vite';

// Dev-only endpoint for the Section 7.7 experiment: each finished run is
// written to disk, so an interrupted sweep resumes from the file.
const STALE_FILE = 'results/stale-redaction-progress.json';
const staleProgress = {
  name: 'stale-progress',
  configureServer(server) {
    server.middlewares.use('/__stale', (req, res) => {
      if (req.method === 'POST') {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => { fs.writeFileSync(STALE_FILE, body); res.end('ok'); });
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(fs.existsSync(STALE_FILE) ? fs.readFileSync(STALE_FILE) : '[]');
    });
  },
};

export default defineConfig({
  plugins: [staleProgress],
  server: {
    // Cross-origin isolation, required for SharedArrayBuffer (multi-threaded
    // WASM). Cross-Origin-Resource-Policy lets the stale-redaction page embed
    // xframe.html from the other loopback host name as a cross-origin frame.
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    },
  },
  // Transformers.js ships its own ONNX Runtime Web bundle; pre-bundling it
  // breaks the worker's wasm path resolution.
  optimizeDeps: { exclude: ['@huggingface/transformers'] },
  worker: { format: 'es' },
  build: {
    rollupOptions: {
      input: ['index.html', 'privacy.html', 'stale.html', 'stale-page.html', 'stale-nav.html', 'xframe.html'],
    },
  },
});
