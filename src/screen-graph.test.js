import assert from 'node:assert/strict';
import test from 'node:test';
import { sanitizeNodes, semanticSensitivity, validateScreenGraph } from './screen-graph.js';

test('autocomplete tokens and labels flag semantic sensitivity, generic ARIA roles do not',()=>{
  assert.equal(semanticSensitivity({type:'text',autocomplete:'section-checkout email'}),'EMAIL');
  assert.equal(semanticSensitivity({role:'textbox',ariaLabel:'Search'}),null);
  assert.equal(semanticSensitivity({role:'textbox',ariaLabel:'Account email'}),'EMAIL');
  assert.equal(semanticSensitivity({type:'password'}),'PASSWORD');
});

test('sanitizes sensitive values and emits only graph-safe fields',()=>{
  const nodes=sanitizeNodes([
    {id:'email',role:'textbox',type:'email',label:'Email',value:'user@example.invalid',bbox:{x:0.1,y:0.2,width:0.3,height:0.1}},
    {id:'plain',role:'textbox',label:'Search',value:'weather today',bbox:{x:0,y:0,width:1,height:0.1}},
  ]);
  assert.equal(nodes[0].text,'Email: [EMAIL]');
  assert.equal(nodes[1].text,'weather today');
  assert.equal('value' in nodes[0],false);
  assert.equal(validateScreenGraph({kind:'screen-graph',nodes}).allowed,true);
});

test('graph validator rejects secrets, screenshots, and invalid bounding boxes',()=>{
  const base={id:'node-1',role:'textbox',bbox:null,text:'safe',source:'dom'};
  assert.equal(validateScreenGraph({kind:'screen-graph',nodes:[{...base,text:'mail a@b.com'}]}).reason,'sensitive-pattern-remains');
  assert.equal(validateScreenGraph({kind:'screen-graph',nodes:[base],image:'pixels'}).reason,'payload-schema');
  assert.equal(validateScreenGraph({kind:'screen-graph',nodes:[{...base,bbox:{x:2,y:0,width:1,height:1}}]}).reason,'invalid-bounds');
  assert.equal(validateScreenGraph({kind:'screen-graph',nodes:[{...base,bbox:{x:0,y:0,width:1,height:1,secret:'leak'}}]}).reason,'invalid-bounds');
  assert.equal(validateScreenGraph({kind:'screen-graph',nodes:[{...base,bbox:{x:0.8,y:0,width:0.8,height:0.2}}]}).reason,'invalid-bounds');
});


test('page-controlled ids and labels never enter the sanitized graph',()=>{
  const nodes=sanitizeNodes([{id:'private@example.invalid',role:'textbox',type:'email',label:'Email contact raw@example.invalid',value:'person@example.invalid'}]);
  assert.equal(nodes[0].id,'node-1');
  assert.equal(nodes[0].text,'Email: [EMAIL]');
  assert.equal(validateScreenGraph({kind:'screen-graph',nodes}).allowed,true);
  assert.equal(validateScreenGraph({kind:'screen-graph',nodes:[{...nodes[0],id:'private@example.invalid'}]}).reason,'node-schema');
});

test('normalizes boxes to the viewport and rejects duplicate node ids',()=>{
  const [node]=sanitizeNodes([{role:'button',text:'Continue',bbox:{x:0.8,y:0.9,width:0.8,height:0.8}}]);
  assert.equal(node.bbox.x+node.bbox.width<=1,true);
  assert.equal(node.bbox.y+node.bbox.height<=1,true);
  assert.equal(validateScreenGraph({kind:'screen-graph',nodes:[node,{...node}]}).reason,'duplicate-node-id');
});
