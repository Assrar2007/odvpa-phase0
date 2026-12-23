import { buildFixtures, FIXTURE_VALUES } from './fixtures.js';
import { Harness } from './bench.js';
import { auditNearLeaks, auditSeedLeaks, redactSensitive, validateEgress } from './privacy-core.js';
import { dispatchIfAllowed } from './egress-gate.js';
import { extractDomNodes, sanitizeNodes, validateScreenGraph } from './screen-graph.js';
import { simulateStaleRedaction } from './stale-simulation.js';

const domButton=document.querySelector('#run-dom'), ocrButton=document.querySelector('#run-ocr');
const out=document.querySelector('#out'), fixture=document.querySelector('#dom-fixture');
let harness=null;
const secrets=Object.values(FIXTURE_VALUES);
const rows=[
  ['Name','name',FIXTURE_VALUES.name,'text'],['Email','email',FIXTURE_VALUES.email,'email'],
  ['Phone','tel',FIXTURE_VALUES.phone,'tel'],['Ship to address','street-address',FIXTURE_VALUES.address,'text'],
  ['Card number','cc-number',FIXTURE_VALUES.card,'text'],['Order number','',FIXTURE_VALUES.order,'text'],
];
for(const [label,autocomplete,value,type] of rows){
  const id=`fixture-${autocomplete||'order'}`;
  const wrap=document.createElement('div'), l=document.createElement('label'), input=document.createElement('input');
  l.htmlFor=id; l.textContent=label; input.id=id; input.type=type; input.value=value;
  if(autocomplete) input.autocomplete=autocomplete;
  wrap.append(l,input); fixture.append(wrap);
}

function domReport(){
  const nodes=sanitizeNodes(extractDomNodes(fixture));
  const graph={kind:'screen-graph',nodes};
  const mockCalls=[];
  return dispatchIfAllowed(graph,async payload=>mockCalls.push(payload.kind)).then(dispatch=>({
    nodeCount:nodes.length,graph,gate:validateScreenGraph(graph),gatedDispatch:dispatch,
    mockTransportInvocations:mockCalls.length,exactSeedValuesRemaining:auditSeedLeaks(graph,secrets).length,
  }));
}

domButton.addEventListener('click',async()=>{
  domButton.disabled=true;
  try { out.textContent=JSON.stringify({domScreenGraph:await domReport(),externalAgentPayloadCalls:0},null,2); }
  catch(e){out.textContent=`DOM test failed closed: ${e.message}`;}
  finally{domButton.disabled=false;}
});

ocrButton.addEventListener('click',async()=>{
  ocrButton.disabled=true; out.textContent='Loading local model…';
  try {
    if(!harness){const worker=new Worker(new URL('./worker.js',import.meta.url),{type:'module'}); harness=new Harness(worker);}
    const caps=await harness.call('capabilities');
    const device=caps.webgpu?'webgpu':'wasm';
    await harness.call('load',{device,dtypeKey:'baseline'});
    const fixtures=await buildFixtures(), fx=fixtures.find(x=>x.id==='viewport-720p');
    const bitmap=await createImageBitmap(fx.bitmap);
    const response=await harness.call('infer',{bitmap,task:'<OCR>',maxNewTokens:100},[bitmap]);
    const raw=String(response.result?.['<OCR>']??''), redacted=redactSensitive(raw);
    const payload={kind:'screen-text',text:redacted.text}, rawPayload={kind:'screen-text',text:raw};
    const mockCalls=[];
    const rawDispatch=await dispatchIfAllowed(rawPayload,async p=>mockCalls.push(p.kind));
    const safeDispatch=await dispatchIfAllowed(payload,async p=>mockCalls.push(p.kind));
    const report={
      visualText:{device,latencyMs:Math.round(response.totalMs),detectedCategories:redacted.detected,
        gate:validateEgress(payload),rawPayloadGate:validateEgress(rawPayload),
        rawCandidateDispatch:rawDispatch,sanitizedCandidateDispatch:safeDispatch,
        exactSeedValuesBefore:auditSeedLeaks(rawPayload,secrets).length,
        exactSeedValuesAfter:auditSeedLeaks(payload,secrets).length,
        nearSeedValuesAfter:auditNearLeaks(payload,secrets).length},
      staleSimulation:simulateStaleRedaction([false,true,true,true,true],3,false),
      mockTransportInvocations:mockCalls.length,externalAgentPayloadCalls:0,modelAssetsMayBeFetched:true,
      limitations:'The fixture is synthetic. Pattern rules and exact seed audits do not establish general detector recall, browser enforcement, or real-world privacy.'
    };
    out.textContent=JSON.stringify(report,null,2);
  } catch(e){out.textContent=`Trial failed closed: ${e.message}`;}
  finally{ocrButton.disabled=false;}
});
