import { validateEgress } from './privacy-core.js';
import { validateScreenGraph } from './screen-graph.js';

// One explicit boundary for demo payloads. The supplied transport is invoked
// only after a known payload kind passes its validator. This is an application
// guard, not a browser sandbox against code that bypasses this module.
export function validateOutbound(payload) {
  if (!isPlainRecord(payload) || !hasOnlyDataProperties(payload))
    return { allowed: false, reason: 'payload-schema' };
  if (!Object.hasOwn(payload, 'kind')) return { allowed: false, reason: 'payload-schema' };
  if (payload.kind === 'screen-text') return validateEgress(payload);
  if (payload.kind === 'screen-graph') return validateScreenGraph(payload);
  return { allowed: false, reason: 'payload-schema' };
}

export async function dispatchIfAllowed(payload, transport) {
  if (typeof transport !== 'function')
    return { allowed: false, sent: false, reason: 'transport-unavailable' };
  let decision;
  try { decision = validateOutbound(payload); }
  catch { decision = { allowed: false, reason: 'validator-error' }; }
  if (!decision.allowed) return { allowed: false, sent: false, reason: decision.reason };
  try {
    await transport(snapshot(payload));
    return { allowed: true, sent: true, reason: decision.reason };
  } catch {
    return { allowed: true, sent: false, reason: 'transport-error' };
  }
}

function snapshot(payload) {
  if (payload.kind === 'screen-text')
    return Object.freeze({ kind: 'screen-text', text: payload.text });
  const nodes = payload.nodes.map(node => Object.freeze({
    id: node.id,
    role: node.role,
    bbox: node.bbox === null ? null : Object.freeze({
      x: node.bbox.x, y: node.bbox.y, width: node.bbox.width, height: node.bbox.height,
    }),
    text: node.text,
    source: node.source,
  }));
  return Object.freeze({ kind: 'screen-graph', nodes: Object.freeze(nodes) });
}

function isPlainRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasOnlyDataProperties(value) {
  const descriptors = Object.getOwnPropertyDescriptors(value);
  return Reflect.ownKeys(value).length === Object.keys(value).length &&
    Object.values(descriptors).every(d => 'value' in d);
}
