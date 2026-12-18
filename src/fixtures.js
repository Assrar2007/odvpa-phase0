// Synthetic test surfaces, drawn on a canvas so the harness carries no
// third-party image assets and no licensing question.
//
// Two sizes matter for Phase 0:
//   - viewport: what a per-step system sends (the baseline to beat)
//   - crop:     what ODVPA sends after the temporal diff (the thing being argued for)
//
// The content deliberately mixes DOM-shaped text with canvas-rendered text,
// because the canvas case is the one the DOM cannot describe and is therefore
// the one Tier A exists to read.

const FAKE = {
  // Format-valid but not issued to anyone. Card number passes Luhn; it is
  // the standard Visa test number published for exactly this purpose.
  name: 'Priya Raghunathan',
  email: 'priya.r@example.invalid',
  phone: '+91 98765 43210',
  card: '4111 1111 1111 1111',
  address: '14 Brigade Road, Bengaluru 560001',
  order: 'ORD-2026-4471',
};

function drawCheckout(ctx, w, h) {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#111827';
  ctx.font = '600 22px system-ui, sans-serif';
  ctx.fillText('Checkout', 32, 48);

  ctx.font = '14px system-ui, sans-serif';
  ctx.fillStyle = '#374151';

  const rows = [
    ['Name', FAKE.name],
    ['Email', FAKE.email],
    ['Phone', FAKE.phone],
    ['Ship to', FAKE.address],
    ['Card', FAKE.card],
    ['Order', FAKE.order],
  ];

  let y = 92;
  for (const [label, value] of rows) {
    ctx.fillStyle = '#6b7280';
    ctx.fillText(label, 32, y);
    ctx.fillStyle = '#111827';
    ctx.fillText(value, 140, y);

    ctx.strokeStyle = '#e5e7eb';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(32, y + 12);
    ctx.lineTo(w - 32, y + 12);
    ctx.stroke();

    y += 40;
  }

  ctx.fillStyle = '#2563eb';
  ctx.fillRect(32, y + 8, 160, 40);
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 14px system-ui, sans-serif';
  ctx.fillText('Place order', 62, y + 33);
}

/**
 * @param {number} w
 * @param {number} h
 * @returns {Promise<ImageBitmap>}
 */
async function surface(w, h) {
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  drawCheckout(ctx, w, h);
  return canvas.transferToImageBitmap();
}

/**
 * The fixture set swept by the harness.
 * Keep `pixels` in the record: ratios computed later from mismatched
 * denominators are worthless (see the instrumentation note in the build plan).
 */
export async function buildFixtures() {
  const specs = [
    { id: 'crop-256', w: 256, h: 256, note: 'a single changed region' },
    { id: 'crop-512', w: 512, h: 384, note: 'a few changed regions merged' },
    { id: 'viewport-720p', w: 1280, h: 720, note: 'full viewport, the per-step baseline' },
    { id: 'viewport-1080p', w: 1920, h: 1080, note: 'full viewport on a larger display' },
  ];

  const out = [];
  for (const s of specs) {
    out.push({
      ...s,
      pixels: s.w * s.h,
      bitmap: await surface(s.w, s.h),
    });
  }
  return out;
}

export const FIXTURE_VALUES = FAKE;
