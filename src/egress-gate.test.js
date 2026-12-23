import assert from 'node:assert/strict';
import test from 'node:test';
import { dispatchIfAllowed } from './egress-gate.js';

test('blocked text never invokes the transport', async () => {
  let calls = 0;
  const result = await dispatchIfAllowed(
    { kind: 'screen-text', text: 'Contact person@example.invalid' },
    async () => { calls++; },
  );
  assert.deepEqual(result, { allowed: false, sent: false, reason: 'sensitive-pattern-remains' });
  assert.equal(calls, 0);
});

test('valid sanitized graph reaches only the supplied mock transport', async () => {
  const received = [];
  const result = await dispatchIfAllowed(
    { kind: 'screen-graph', nodes: [{ id: 'node-1', role: 'textbox', bbox: null, text: 'Email: [EMAIL]', source: 'dom' }] },
    async payload => received.push({kind:payload.kind,frozen:Object.isFrozen(payload),nodesFrozen:Object.isFrozen(payload.nodes),nodeFrozen:Object.isFrozen(payload.nodes[0])}),
  );
  assert.equal(result.allowed, true);
  assert.equal(result.sent, true);
  assert.deepEqual(received, [{kind:'screen-graph',frozen:true,nodesFrozen:true,nodeFrozen:true}]);
});

test('accessors and inherited schema fields fail closed without invoking transport', async () => {
  let calls = 0;
  const accessor = { kind: 'screen-text' };
  Object.defineProperty(accessor, 'text', { enumerable: true, get() { throw new Error('must not run'); } });
  const inherited = Object.assign(Object.create({ kind: 'screen-text' }), { text: 'safe' });
  for (const payload of [accessor, inherited]) {
    const result = await dispatchIfAllowed(payload, async () => { calls++; });
    assert.equal(result.allowed, false);
    assert.equal(result.sent, false);
  }
  assert.equal(calls, 0);
});
