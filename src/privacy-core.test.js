import assert from 'node:assert/strict';
import test from 'node:test';
import { auditNearLeaks, auditSeedLeaks, detectForEgress, detectSensitive, redactSensitive, validateEgress } from './privacy-core.js';
import { simulateStaleRedaction } from './stale-simulation.js';

const sample = 'NamePriya Raghunathan Email priya.r@example.invalid Phone +91 98765 43210 Ship to14 Brigade Road, Bengaluru 560001Card4111 1111 1111 1111OrderORD-2026-4471';
const secrets = ['Priya Raghunathan','priya.r@example.invalid','+91 98765 43210','14 Brigade Road, Bengaluru 560001','4111 1111 1111 1111','ORD-2026-4471'];

test('detects and redacts all six labeled synthetic checkout fields', () => {
  const got = detectSensitive(sample);
  assert.deepEqual(got.map(x => x.type).sort(), ['ADDRESS','CARD','EMAIL','NAME','ORDER','PHONE']);
  const clean = redactSensitive(sample).text;
  assert.deepEqual(auditSeedLeaks({kind:'screen-text',text:clean},secrets), []);
});

test('address detection handles slash-style building numbers', () => {
  assert.deepEqual(detectSensitive('Ship to 7/18 Market Street, Pune 411001').map(x=>x.type), ['ADDRESS']);
});

test('egress gate rejects sensitive patterns and disallowed payload shapes', () => {
  assert.equal(validateEgress({kind:'screen-text',text:sample}).allowed, false);
  assert.equal(validateEgress({kind:'screen-text',text:'safe',image:'data:image/png;base64,AA'}).reason, 'payload-schema');
  assert.equal(validateEgress({kind:'screen-text',text:'safe',debug:'raw'}).reason, 'payload-schema');
  assert.equal(validateEgress({kind:'screen-text',text:'contact x@y.com'}).reason, 'sensitive-pattern-remains');
});

test('separates detector policy from synthetic ground-truth audit', () => {
  const typo = 'The card number was 4111 1111 1111 1112';
  // Classification: not Luhn-valid, so not a CARD.
  assert.deepEqual(detectSensitive(typo), []);
  // Egress: a long digit run is blocked whatever its checksum; OCR breaks checksums.
  assert.equal(validateEgress({kind:'screen-text',text:typo}).reason, 'sensitive-pattern-remains');
  // Audits: exact match misses the one-digit corruption, the near-match audit does not.
  assert.equal(auditSeedLeaks({kind:'screen-text',text:typo},['4111 1111 1111 1111']).length, 0);
  assert.equal(auditNearLeaks({kind:'screen-text',text:typo},['4111 1111 1111 1111']).length, 1);
});

test('redaction reaches a fixed point: the gate never rejects redactSensitive output', () => {
  const ocr = [
    'CheckoutNamePriya RaghunathanemailPriya.r@example.inPhone+91 98765 43210Ship to14 Brigade Road, BCard4111 1111 1111 11',
    'CheckoutNameFriya RaghunathanEmailpriya@example.in/avldPhone+91 98765 432101ship to14 Brigade Road, Bengalun 560001Card4111 111 111 1111',
  ];
  for (const t of ocr) {
    const r = redactSensitive(t);
    assert.deepEqual(detectForEgress(r.text), [], r.text.replace(/\d/g,'#'));
    assert.equal(validateEgress({kind:'screen-text',text:r.text}).allowed, true);
  }
});

test('overlapping spans are redacted as their union, not dropped', () => {
  // A phone number inside a longer digit run: the classifier keeps one span,
  // egress must cover all of them.
  const t = 'ref 9876543210123456';
  const spans = detectForEgress(t);
  assert.equal(spans.length, 1);
  assert.equal(t.slice(spans[0].start, spans[0].end), '9876543210123456');
  assert.equal(/\d{4}/.test(redactSensitive(t).text), false);
});

test('near-leak audit catches OCR-corrupted names that exact matching misses', () => {
  const payload = {kind:'screen-text',text:'Friya Raghunathan'};
  assert.equal(auditSeedLeaks(payload,['Priya Raghunathan']).length, 0);
  assert.equal(auditNearLeaks(payload,['Priya Raghunathan'])[0].edits, 1);
  assert.equal(auditNearLeaks({kind:'screen-text',text:'Place order'},['Priya Raghunathan']).length, 0);
});

test('periodic refresh bounds stale decisions; visible mutations are refreshed immediately', () => {
  const invisible = simulateStaleRedaction([false,true,true,true,true],3,false);
  assert.equal(invisible.leakedSteps,2);
  assert.equal(invisible.maxLeakPersistence,2);
  const visible = simulateStaleRedaction([false,true,true,true,true],3,true);
  assert.equal(visible.leakedSteps,0);
});
