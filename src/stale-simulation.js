export function simulateStaleRedaction(piiPresence, interval, mutationObserverSeesChanges) {
  if (!Array.isArray(piiPresence) || piiPresence.some(x => typeof x !== 'boolean'))
    throw new TypeError('piiPresence must be an array of booleans');
  if (!Number.isInteger(interval) || interval < 1) throw new RangeError('interval must be >= 1');
  let cachedSensitive = false;
  const trace = [];
  for (let step = 0; step < piiPresence.length; step++) {
    const refresh = step === 0 || step % interval === 0 || (mutationObserverSeesChanges && step > 0);
    if (refresh) cachedSensitive = piiPresence[step];
    const leaked = piiPresence[step] && !cachedSensitive;
    trace.push({step, refresh, piiPresent: piiPresence[step], cachedSensitive, leaked});
  }
  const runs = [];
  for (let i = 0; i < trace.length; i++) {
    if (!trace[i].leaked || (i > 0 && trace[i - 1].leaked)) continue;
    let n = 0;
    for (let j = i; j < trace.length && trace[j].leaked; j++) n++;
    runs.push(n);
  }
  return {
    steps: trace,
    leakedSteps: trace.filter(x => x.leaked).length,
    leakPersistenceByEvent: runs,
    maxLeakPersistence: runs.length ? Math.max(...runs) : 0,
  };
}
