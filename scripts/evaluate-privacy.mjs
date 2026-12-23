import fs from 'node:fs';
import { SYNTHETIC_CASES } from '../src/privacy-cases.js';
import { auditNearLeaks, auditSeedLeaks, detectSensitive, PII_RULES, redactSensitive, validateEgress } from '../src/privacy-core.js';
import { dispatchIfAllowed } from '../src/egress-gate.js';
import { simulateStaleRedaction } from '../src/stale-simulation.js';
import { sanitizeNodes, validateScreenGraph } from '../src/screen-graph.js';
import { FIXTURE_VALUES } from '../src/fixtures.js';

const sourcePath = new URL('../results/odvpa-phase0-2026-12-18-devmachine.json', import.meta.url);
const outputPath = new URL('../results/privacy-prototype-report.json', import.meta.url);
const source = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
const expected = new Map(SYNTHETIC_CASES.map(c => [c.id,new Set(c.expected)]));
const categories = [...new Set([...PII_RULES.map(rule=>rule.type),...SYNTHETIC_CASES.flatMap(c => [...c.expected])])];
const scores = Object.fromEntries(categories.map(type => [type,{tp:0,fp:0,fn:0,tn:0}]));
const caseFindings=[];
for (const c of SYNTHETIC_CASES) {
  const got = new Set(detectSensitive(c.text).map(x => x.type));
  const wanted=expected.get(c.id);
  const missed=[...wanted].filter(type=>!got.has(type));
  const unexpected=[...got].filter(type=>!wanted.has(type));
  if (missed.length || unexpected.length)
    caseFindings.push({caseId:c.id,expectedCategories:[...wanted],detectedCategories:[...got],missed,unexpected});
  for (const type of categories) {
    if (wanted.has(type) && got.has(type)) scores[type].tp++;
    else if (!wanted.has(type) && got.has(type)) scores[type].fp++;
    else if (wanted.has(type) && !got.has(type)) scores[type].fn++;
    else scores[type].tn++;
  }
}
for (const s of Object.values(scores)) {
  const precision=s.tp+s.fp ? s.tp/(s.tp+s.fp) : null;
  const recall=s.tp+s.fn ? s.tp/(s.tp+s.fn) : null;
  const specificity=s.tn+s.fp ? s.tn/(s.tn+s.fp) : null;
  s.positiveSupport=s.tp+s.fn;
  s.negativeSupport=s.tn+s.fp;
  s.precision=precision===null?null:Number(precision.toFixed(3));
  s.recall=recall===null?null:Number(recall.toFixed(3));
  s.specificity=specificity===null?null:Number(specificity.toFixed(3));
  s.f1=precision===null||recall===null||precision+recall===0?null:Number((2*precision*recall/(precision+recall)).toFixed(3));
}
const secrets = Object.values(FIXTURE_VALUES);
const savedOcr = source.conditions.flatMap(c => (c.fixtures??[]).map(f => {
  const raw = String(f.sampleOutput?.['<OCR>']??'');
  const cleaned = redactSensitive(raw);
  const safePayload = {kind:'screen-text',text:cleaned.text};
  const rawPayload = {kind:'screen-text',text:raw};
  return {
    fixture:f.fixture,pixels:f.pixels,categories:cleaned.detected,
    rawPatternHits:detectSensitive(raw).length,
    sanitizedGate:validateEgress(safePayload),rawGate:validateEgress(rawPayload),
    exactSeedValuesBefore:auditSeedLeaks(rawPayload,secrets).length,
    exactSeedValuesAfter:auditSeedLeaks(safePayload,secrets).length,
    nearSeedValuesBefore:auditNearLeaks(rawPayload,secrets).length,
    nearSeedValuesAfter:auditNearLeaks(safePayload,secrets).length,
    redactionPasses:cleaned.passes,
  };
}));
const rawDom=[
  {id:'name',role:'textbox',type:'text',autocomplete:'name',label:'Name',value:FIXTURE_VALUES.name},
  {id:'email',role:'textbox',type:'email',autocomplete:'email',label:'Email',value:FIXTURE_VALUES.email},
  {id:'phone',role:'textbox',type:'tel',autocomplete:'tel',label:'Phone',value:FIXTURE_VALUES.phone},
  {id:'address',role:'textbox',type:'text',autocomplete:'street-address',label:'Ship to address',value:FIXTURE_VALUES.address},
  {id:'card',role:'textbox',type:'text',autocomplete:'cc-number',label:'Card number',value:FIXTURE_VALUES.card},
  {id:'order',role:'textbox',type:'text',label:'Order number',value:FIXTURE_VALUES.order},
];
const graph={kind:'screen-graph',nodes:sanitizeNodes(rawDom)};
const domScreenGraphSimulation={nodeCount:graph.nodes.length,gate:validateScreenGraph(graph),exactSeedValuesRemaining:auditSeedLeaks(graph,secrets).length};
const steps=[false,true,true,true,true];
const stale=Object.fromEntries([1,2,3,5].map(k=>[String(k),simulateStaleRedaction(steps,k,false)]));
let mockTransportInvocations=0;
const blockedCandidate=await dispatchIfAllowed(
  {kind:'screen-text',text:'Contact seeded.user@example.invalid'},
  async()=>{mockTransportInvocations++;},
);
const sanitizedCandidate=await dispatchIfAllowed(
  {kind:'screen-text',text:'Contact [EMAIL]'},
  async()=>{mockTransportInvocations++;},
);
const report={
  classification:'synthetic engineering prototype; not a paper result',
  source:{file:'odvpa-phase0-2026-12-18-devmachine.json',iso:source.iso,model:source.model,task:source.task},
  syntheticRuleCases:{n:SYNTHETIC_CASES.length,metricsByCategory:scores,caseFindings},
  domScreenGraphSimulation,
  egressBoundarySimulation:{blockedCandidate,sanitizedCandidate,mockTransportInvocations,realNetworkCalls:0},
  savedModelOcrObservations:savedOcr,
  staleRedactionSimulation:{scenario:'PII appears at step 1; periodic refresh only; no MutationObserver signal',piiPresence:steps,byRefreshInterval:stale},
  limitations:[
    'Rule cases are small and synthetic; perfect scores would not estimate real-world recall.',
    'Case-level findings identify errors but the hand-authored cases are not an independent or blinded evaluation set.',
    'Saved OCR observations come from one synthetic checkout surface and one developer GPU.',
    'The ground-truth audits (exact, and near-match within 20% edit distance) need seeded values and are not part of the egress gate.',
    'The egress gate blocks any 12+ digit run regardless of checksum; this trades false blocks on order or tracking numbers for not leaking OCR-corrupted card numbers.',
    'Stale-redaction traces are a deterministic logic simulation, not browser mutation measurements.',
    'This evaluator script is offline; the browser demo may download model assets but sends no fixture/OCR payload. No external agent utility is tested.'
  ]
};
fs.writeFileSync(outputPath,JSON.stringify(report,null,2)+'\n');
console.log(`Wrote ${outputPath.pathname}`);
console.log(JSON.stringify({cases:report.syntheticRuleCases,domScreenGraphSimulation,egressBoundarySimulation:report.egressBoundarySimulation,savedOcrObservations:savedOcr,staleSummary:Object.fromEntries(Object.entries(stale).map(([k,v])=>[k,{leakedSteps:v.leakedSteps,maxLeakPersistence:v.maxLeakPersistence}]))},null,2));
