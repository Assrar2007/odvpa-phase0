// OCR glues labels to the previous word ("CheckoutNamePriya", "43210Ship to"),
// so a \b anchor before a label misses them. Labels are case-sensitive and may
// follow a non-letter or a lowercase letter (a CamelCase join), but not an
// uppercase one; "Relationship to" and "Rename" stay unmatched.
export const PII_RULES = [
  { type: 'EMAIL', regex: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi },
  // OCR sometimes appends a digit; swallow up to two so none are left exposed.
  { type: 'PHONE', regex: /(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\d{0,2}(?!\d)/g },
  { type: 'CARD', regex: /(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g, luhn: true },
  { type: 'ORDER', regex: /ORD-\d{4}-\d{4}/gi },
  { type: 'NAME', regex: /(?<![A-Z])Name\s*[:=-]?\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)/g, capture: 1 },
  { type: 'ADDRESS', regex: /(?:(?<![A-Za-z])[Ss]|(?<=[a-z])S)hip\s*[Tt]o\s*[:#-]?\s*([0-9][\w\s,./-]{5,60}?)(?=Card|Order|Place\s*order|$)/g, capture: 1 },
];

// Egress-only policy. Classification above requires a Luhn-valid number before
// calling something a CARD, and that is right for detector metrics. But OCR
// corruption routinely breaks the checksum while leaving the number readable,
// so the egress boundary blocks any long digit run regardless of checksum.
// This raises false blocks on order or tracking numbers; that is the safe
// direction for a gate.
export const EGRESS_EXTRA_RULES = [
  { type: 'LONG_NUMBER', regex: /(?<!\d)\d(?:[ -]?\d){11,}(?!\d)/g },
];

function passesLuhn(value) {
  const digits = value.replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0, double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (double) { n *= 2; if (n > 9) n -= 9; }
    sum += n; double = !double;
  }
  return sum % 10 === 0;
}

function collect(text, rules) {
  const found = [];
  for (const rule of rules) {
    rule.regex.lastIndex = 0;
    for (const m of text.matchAll(rule.regex)) {
      const value = m[rule.capture ?? 0];
      if (!value || (rule.luhn && !passesLuhn(value))) continue;
      const offset = m.index + (rule.capture ? m[0].indexOf(value) : 0);
      found.push({ type: rule.type, value, start: offset, end: offset + value.length });
    }
  }
  return found.sort((a, b) => a.start - b.start || b.end - a.end);
}

// Classification view: non-overlapping detections, used for detector metrics.
export function detectSensitive(text) {
  if (typeof text !== 'string') return [];
  const found = collect(text, PII_RULES);
  return found.filter((x, i) => !found.slice(0, i).some(y => x.start < y.end && y.start < x.end));
}

// Egress view: every span that must not leave, merged where spans overlap.
// Dropping an overlapping span (as the classification view does) would leave
// the uncovered part of it in the payload, so redaction covers the union.
export function detectForEgress(text) {
  if (typeof text !== 'string') return [];
  const spans = collect(text, [...PII_RULES, ...EGRESS_EXTRA_RULES]);
  const merged = [];
  for (const x of spans) {
    const last = merged.at(-1);
    if (last && x.start < last.end) {
      if (x.end > last.end) { last.end = x.end; }
      if (!last.types.includes(x.type)) last.types.push(x.type);
    } else merged.push({ start: x.start, end: x.end, types: [x.type] });
  }
  return merged.map(m => ({ ...m, type: m.types[0], value: text.slice(m.start, m.end) }));
}

// Redact to a fixed point. Replacing one span can change what surrounds the
// next (a "[PHONE]" before "Ship to" creates a boundary that did not exist),
// so one pass is not guaranteed to leave nothing the gate would still catch.
export function redactSensitive(text) {
  if (typeof text !== 'string') return { text: '', detected: [], passes: 0 };
  let out = text, passes = 0;
  const detected = [];
  for (; passes < 5; passes++) {
    const items = detectForEgress(out);
    if (!items.length) break;
    for (const x of items) detected.push(...x.types);
    for (const x of [...items].sort((a, b) => b.start - a.start))
      out = out.slice(0, x.start) + `[${x.type}]` + out.slice(x.end);
  }
  return { text: out, detected, passes };
}

// The egress gate sees only the candidate payload and policy. Ground-truth
// fixture values are deliberately checked by auditSeedLeaks(), not by the gate.
export function validateEgress(payload) {
  if (!isPlainRecord(payload) || !hasOnlyDataProperties(payload))
    return { allowed: false, reason: 'payload-schema' };
  const keys = Object.keys(payload);
  if (keys.length !== 2 || keys.some(k => !['kind','text'].includes(k)) || payload.kind !== 'screen-text' ||
      typeof payload.text !== 'string' || payload.text.length > 20000)
    return { allowed: false, reason: 'payload-schema' };
  if (detectForEgress(payload.text).length)
    return { allowed: false, reason: 'sensitive-pattern-remains' };
  return { allowed: true, reason: 'sanitized-text-only' };
}

function isPlainRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasOnlyDataProperties(value) {
  return Object.values(Object.getOwnPropertyDescriptors(value)).every(d => 'value' in d);
}

// Offline evaluator only: compare a candidate payload against seeded fixture
// truth. This oracle is not available to a real egress gate.
export function auditSeedLeaks(payload, forbiddenValues = []) {
  const haystack = JSON.stringify(payload ?? {}).normalize('NFKC').toLowerCase();
  return forbiddenValues.filter(v => v && haystack.includes(String(v).normalize('NFKC').toLowerCase()));
}

// Offline evaluator only. Exact matching misses OCR-corrupted copies of a seeded
// value ("Friya" for "Priya", one digit changed), which still identify a person.
// This compares normalised forms with a bounded edit distance. Like
// auditSeedLeaks, it needs ground truth and is never part of the gate.
export function auditNearLeaks(payload, forbiddenValues = [], tolerance = 0.2) {
  const norm = s => String(s).normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g, '');
  const hay = norm(payload?.text ?? JSON.stringify(payload ?? {}));
  const hits = [];
  for (const v of forbiddenValues) {
    const needle = norm(v);
    if (needle.length < 4) continue;
    const maxEdits = Math.max(1, Math.floor(needle.length * tolerance));
    let best = Infinity;
    for (let len = needle.length - maxEdits; len <= needle.length + maxEdits; len++) {
      if (len < 1) continue;
      for (let i = 0; i + len <= hay.length; i++) {
        const d = editDistance(needle, hay.slice(i, i + len), maxEdits);
        if (d < best) best = d;
        if (best === 0) break;
      }
      if (best === 0) break;
    }
    if (best <= maxEdits) hits.push({ value: v, edits: best });
  }
  return hits;
}

function editDistance(a, b, cap) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > cap) return cap + 1;
    prev = cur;
  }
  return prev[b.length];
}
