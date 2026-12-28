import assert from 'node:assert/strict';
import test from 'node:test';
import { formatPersistence, leakPersistence, median, staleSteps, summarise } from './stale-metrics.js';

const row = (step, truth, judged) => ({ step, truth, judged });

test('caught at the first tick after the mutation: persistence 0', () => {
  const t = [row(0, false, false), row(1, false, false), row(2, true, true), row(3, true, true)];
  assert.deepEqual(leakPersistence(t, 2), { steps: 0, censored: false });
  assert.deepEqual(staleSteps(t), []);
});

test('stale for three steps, then caught', () => {
  const t = [row(4, true, false), row(5, true, false), row(6, true, false), row(7, true, true)];
  assert.deepEqual(leakPersistence(t, 4), { steps: 3, censored: false });
  assert.deepEqual(staleSteps(t), [4, 5, 6]);
});

test('never caught within the horizon is right-censored', () => {
  const t = [row(5, true, false), row(6, true, false), row(7, true, false)];
  assert.deepEqual(leakPersistence(t, 5), { steps: 3, censored: true });
});

test('personal data that disappears ends the stale run uncensored', () => {
  const t = [row(5, true, false), row(6, true, false), row(7, false, false)];
  assert.deepEqual(leakPersistence(t, 5), { steps: 2, censored: false });
});

test('a run where the region never held personal data is flagged void', () => {
  const t = [row(5, false, false), row(6, false, false)];
  assert.equal(leakPersistence(t, 5).noTruth, true);
});

test('steps before the mutation are ignored', () => {
  const t = [row(0, true, false), row(1, false, false), row(2, true, true)];
  assert.deepEqual(leakPersistence(t, 1), { steps: 0, censored: false });
});

test('median and summary', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([]), null);
  const runs = [
    { persistence: { steps: 19, censored: true }, observerFired: false, detectionMs: null, detectionSteps: null, tickMsMedian: 1, visionCallsPerStep: 0 },
    { persistence: { steps: 18, censored: true }, observerFired: false, detectionMs: null, detectionSteps: null, tickMsMedian: 2, visionCallsPerStep: 0 },
  ];
  const s = summarise(runs);
  assert.equal(s.censoredRuns, 2);
  assert.equal(s.detected, 0);
  assert.equal(formatPersistence(s), '>= 18.5 (never caught)');
  assert.equal(formatPersistence(summarise([{ ...runs[0], persistence: { steps: 0, censored: false }, detectionSteps: 0 }])), '0');
});
