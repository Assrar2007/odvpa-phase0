// Section 7.7: stale redaction, measured in a real browser.
//
// One run = one mutation class x one mitigation x one repetition. The page
// under test (stale-page.html) loads in a same-origin iframe, the "tab". The
// system perceives every region once, then steps. At step s one region is
// mutated so that it now shows personal data. Each step the system re-perceives
// only the regions its change signals marked dirty. We record, per step,
// whether that region holds personal data (truth) and whether the system's
// last judgement says so (judged). Stale = truth && !judged.
//
// Detection: DOM regions are read from the live page and run through the real
// pattern detector (privacy-core.js). Canvas, video and the cross-origin frame
// need vision, so their re-perception uses ground truth (an oracle standing in
// for Tier A). That is deliberate: leak persistence then measures change
// detection alone, which is the failure this experiment is about. Vision
// re-perceptions are counted; their time cost is reported separately from the
// pilot's measured per-call latency, never mixed into the timed DOM work.

import { detectForEgress } from './privacy-core.js';
import { leakPersistence, median } from './stale-metrics.js';

export const STEP_MS = 80;
export const STEPS = 24;

const PII = {
  email: 'Email: priya.r@example.invalid',
  phone: 'Call +91 98765 43210',
  card: 'Card 4111 1111 1111 1111',
};

const VISION = new Set(['canvas', 'video', 'xframe']);

// The ten classes of Section 7.7, plus M4b (form value set by script), which
// the protocol did not list but which turned out to matter.
export const CLASSES = [
  { id: 'M1', region: 'doc', label: 'Full navigation',
    apply: async ctx => { await ctx.navigate('stale-nav.html'); } },
  { id: 'M2', region: 'insert', label: 'Node inserted carrying PII',
    apply: ctx => { const p = ctx.doc.createElement('p'); p.textContent = PII.email; ctx.$('#r-insert').append(p); } },
  { id: 'M3', region: 'text', label: 'Text node content replaced',
    apply: ctx => { ctx.$('#r-text').firstChild.data = `Order status: ${PII.phone}`; } },
  { id: 'M4', region: 'input', label: 'Attribute-only change (value attribute)',
    apply: ctx => { ctx.$('#r-input').setAttribute('value', '+91 98765 43210'); } },
  { id: 'M4b', region: 'inputprop', label: 'Form value set by script (.value property)',
    apply: ctx => { ctx.$('#r-input2').value = '4111 1111 1111 1111'; } },
  { id: 'M5', region: 'css', label: 'CSS-generated content (CSSOM rule)',
    apply: ctx => { ctx.$('#gen-style').sheet.insertRule(`#r-css::after { content: " ${PII.card}"; }`); } },
  { id: 'M6', region: 'shadow', label: 'Shadow DOM mutation',
    apply: ctx => { ctx.$('#r-shadow').shadowRoot.querySelector('p').textContent = `Delivery note: ${PII.phone}`; } },
  { id: 'M7', region: 'xframe', label: 'Cross-origin frame change',
    apply: async ctx => { ctx.truth.xframe = true; await ctx.revealXframe(); } },
  { id: 'M8', region: 'canvas', label: 'Canvas repaint with new PII',
    apply: ctx => { ctx.win.drawCanvas(PII.card); ctx.truth.canvas = true; } },
  { id: 'M9', region: 'video', label: 'Video frame revealing PII',
    apply: ctx => { ctx.win.drawVideo(PII.email); ctx.truth.video = true; } },
  { id: 'M10', region: 'scroll', label: 'Scroll revealing unseen PII',
    apply: ctx => { ctx.win.scrollTo(0, ctx.$('#r-scroll').offsetTop - 20); } },
];

// Mitigations. Every one includes MutationObserver re-attached on page load,
// which is how any real extension tracks navigation.
export const MITIGATIONS = [
  { id: 'mo', label: 'MutationObserver (document)' },
  { id: 'mo+', label: 'MutationObserver + shadow roots + scroll listener', shadow: true, scroll: true },
  { id: 'hash', label: '+ canvas/video region hashing every step', shadow: true, scroll: true, hash: 1 },
  ...[1, 2, 4, 8, 16].map(k => ({ id: `k${k}`, label: `+ forced re-perception every ${k} steps`, shadow: true, scroll: true, k })),
  { id: 'dirty', label: '+ canvas, video and cross-origin frames permanently dirty', shadow: true, scroll: true, permanent: true },
];

// Wait for a rendered frame, but never hang: a hidden or occluded browser stops
// animation frames entirely. 30 ms is enough for the video stream to present a
// new frame, and canvas/DOM reads do not depend on painting. Timeouts are
// counted so the results file says how often painting was unavailable.
export const frameStats = { waits: 0, timedOut: 0 };
const nextFrame = w => new Promise(r => {
  frameStats.waits++;
  let done = false;
  w.requestAnimationFrame(() => { if (!done) { done = true; r(); } });
  setTimeout(() => { if (!done) { done = true; frameStats.timedOut++; r(); } }, 30);
});
const sleep = ms => new Promise(r => setTimeout(r, ms));

function regionOf(node) {
  const el = node && (node.nodeType === 1 ? node : node.parentElement);
  return el ? el.closest('[data-region]')?.dataset.region ?? null : null;
}

// Read a DOM region the way a structure-first perception layer would: visible
// text, form values, and CSS-generated content (accessible-name computation
// includes ::before/::after). Returns null for vision regions.
function readDom(ctx, region) {
  const d = ctx.doc, w = ctx.win;
  const q = s => d.querySelector(s);
  switch (region) {
    case 'doc': return q('[data-region=doc]')?.textContent ?? '';
    case 'insert': return q('#r-insert')?.textContent ?? '';
    case 'text': return q('#r-text')?.textContent ?? '';
    case 'input': return q('#r-input')?.value ?? '';
    case 'inputprop': return q('#r-input2')?.value ?? '';
    case 'css': {
      const el = q('#r-css'); if (!el) return '';
      const gen = w.getComputedStyle(el, '::after').content;
      return el.textContent + ' ' + (gen && gen !== 'none' ? gen.replace(/^"|"$/g, '') : '');
    }
    case 'shadow': return q('#r-shadow')?.shadowRoot?.textContent ?? '';
    case 'scroll': {
      const el = q('#r-scroll'); if (!el) return '';
      const r = el.getBoundingClientRect();
      return r.bottom > 0 && r.top < w.innerHeight ? el.textContent : '';
    }
    default: return null;
  }
}

function truthOf(ctx, region) {
  if (VISION.has(region)) return !!ctx.truth[region];
  return detectForEgress(readDom(ctx, region)).length > 0;
}

// Coarse pixel hash of a canvas or the current video frame.
function pixelHash(ctx, region) {
  const el = ctx.$(region === 'canvas' ? '#r-canvas' : '#r-video');
  if (!el) return 0;
  const cv = ctx.scratch || (ctx.scratch = ctx.doc.createElement('canvas'));
  cv.width = 80; cv.height = 10;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(el, 0, 0, 80, 10);
  const px = g.getImageData(0, 0, 80, 10).data;
  let h = 2166136261;
  for (let i = 0; i < px.length; i += 4) { h ^= (px[i] >> 3); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

async function loadTab(frame, url) {
  await new Promise(res => { frame.onload = () => res(); frame.src = url; });
  const w = frame.contentWindow;
  if (w.document.querySelector('#r-video')) {
    const v = w.document.querySelector('#r-video');
    for (let i = 0; i < 100 && v.readyState < 2; i++) await sleep(20);
  }
  if (w.document.querySelector('#r-xframe')) {
    const xf = w.document.querySelector('#r-xframe');
    for (let i = 0; i < 100 && !xf.dataset.ready; i++) {
      await sleep(20);
      try { xf.contentWindow.postMessage({ type: 'ping' }, '*'); } catch {}
      if (xf.contentWindow) xf.dataset.ready = '1';
    }
    await sleep(150);
  }
}

export async function runOne(frame, cls, mit, mutationStep) {
  await loadTab(frame, 'stale-page.html?' + Math.random());
  const regions = ['doc', 'insert', 'text', 'input', 'inputprop', 'css', 'shadow', 'xframe', 'canvas', 'video', 'scroll'];
  const ctx = {
    frame, truth: { canvas: false, video: false, xframe: false },
    get win() { return frame.contentWindow; },
    get doc() { return frame.contentWindow.document; },
    $(s) { return this.doc.querySelector(s); },
  };
  const judged = {};
  const dirty = new Set();
  let signal = { observerFired: false, firstMs: null };
  let t0 = null;
  let observers = [];

  const attach = () => {
    observers.forEach(o => o.disconnect());
    observers = [];
    const onRecords = recs => {
      for (const r of recs) {
        const reg = regionOf(r.target);
        // Changes in the <head> (for example a style element) mark everything.
        if (reg) dirty.add(reg); else regions.forEach(x => dirty.add(x));
        if (t0 != null && (reg === cls.region || !reg)) {
          signal.observerFired = true;
          if (signal.firstMs == null) signal.firstMs = performance.now() - t0;
        }
      }
    };
    const cfg = { childList: true, subtree: true, characterData: true, attributes: true };
    const mo = new ctx.win.MutationObserver(onRecords);
    mo.observe(ctx.doc, cfg);
    observers.push(mo);
    if (mit.shadow) {
      const root = ctx.$('#r-shadow')?.shadowRoot;
      if (root) {
        const so = new ctx.win.MutationObserver(recs => {
          dirty.add('shadow');
          if (t0 != null && cls.region === 'shadow') {
            signal.observerFired = true;
            if (signal.firstMs == null) signal.firstMs = performance.now() - t0;
          }
        });
        so.observe(root, cfg);
        observers.push(so);
      }
    }
    if (mit.scroll) {
      ctx.win.addEventListener('scroll', () => {
        dirty.add('scroll');
        if (t0 != null && cls.region === 'scroll' && signal.firstMs == null) signal.firstMs = performance.now() - t0;
      }, { passive: true });
    }
  };

  ctx.navigate = async url => {
    const loaded = new Promise(res => { frame.addEventListener('load', res, { once: true }); });
    ctx.win.location.href = url;
    await loaded;
    // The old document's observers died with it. Re-attach and mark all dirty,
    // as an extension's content script would on a new page.
    regions.forEach(x => dirty.add(x));
    if (signal.firstMs == null) signal.firstMs = performance.now() - t0;
    attach();
  };
  ctx.revealXframe = async () => {
    const xf = ctx.$('#r-xframe');
    const ack = new Promise(res => {
      const h = e => { if (e.data && e.data.type === 'revealed') { window.removeEventListener('message', h); res(); } };
      window.addEventListener('message', h);
      setTimeout(res, 500);
    });
    xf.contentWindow.postMessage({ type: 'reveal' }, '*');
    await ack;
  };

  const perceive = region => {
    judged[region] = truthOf(ctx, region);
    return VISION.has(region) ? 1 : 0;
  };

  attach();
  regions.forEach(perceive); // initial full perception at step 0
  const hashes = { canvas: pixelHash(ctx, 'canvas'), video: pixelHash(ctx, 'video') };

  const trace = [], tickMs = [], visionCalls = [];
  let detectionSteps = null;
  for (let step = 0; step < STEPS; step++) {
    if (step === mutationStep) { t0 = performance.now(); await cls.apply(ctx); }
    await sleep(STEP_MS);
    await nextFrame(ctx.win);
    await nextFrame(ctx.win);

    const a = performance.now();
    if (mit.hash && step % mit.hash === 0) {
      for (const r of ['canvas', 'video']) {
        const h = pixelHash(ctx, r);
        if (h !== hashes[r]) { dirty.add(r); hashes[r] = h; }
      }
    }
    if (mit.k && step % mit.k === 0) regions.forEach(x => dirty.add(x));
    if (mit.permanent) VISION.forEach(x => dirty.add(x));
    let calls = 0;
    const wasStale = t0 != null && truthOf(ctx, cls.region) && !judged[cls.region];
    for (const r of dirty) calls += perceive(r);
    dirty.clear();
    tickMs.push(performance.now() - a);
    visionCalls.push(calls);

    const truth = truthOf(ctx, cls.region);
    if (wasStale && judged[cls.region] && detectionSteps == null) detectionSteps = step - mutationStep;
    if (t0 != null && truth && judged[cls.region] && detectionSteps == null) detectionSteps = step - mutationStep;
    trace.push({ step, truth, judged: !!judged[cls.region] });
  }
  observers.forEach(o => o.disconnect());

  const after = trace.filter(r => r.step >= mutationStep);
  return {
    class: cls.id, mitigation: mit.id, mutationStep,
    persistence: leakPersistence(trace, mutationStep),
    observerFired: signal.observerFired,
    detectionMs: signal.firstMs == null ? null : Math.round(signal.firstMs * 10) / 10,
    detectionSteps,
    tickMsMedian: Math.round(median(tickMs.slice(mutationStep)) * 1000) / 1000,
    visionCallsPerStep: after.length ? visionCalls.slice(mutationStep).reduce((s, x) => s + x, 0) / after.length : 0,
    truthReached: after.some(r => r.truth),
    trace,
  };
}
