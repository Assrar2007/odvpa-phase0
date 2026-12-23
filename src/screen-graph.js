const AUTOFILL = new Map([
  ['name','NAME'],['given-name','NAME'],['additional-name','NAME'],['family-name','NAME'],
  ['email','EMAIL'],['tel','PHONE'],['tel-national','PHONE'],
  ['street-address','ADDRESS'],['address-line1','ADDRESS'],['postal-code','ADDRESS'],
  ['cc-number','CARD'],['cc-exp','CARD'],['cc-csc','CARD'],
]);
const LABEL_RULES = [
  [/\b(name|first name|last name)\b/i,'NAME'],[/\b(e-?mail)\b/i,'EMAIL'],
  [/\b(phone|mobile|telephone)\b/i,'PHONE'],[/\b(address|postal code|zip code)\b/i,'ADDRESS'],
  [/\b(card number|credit card|cvv|cvc)\b/i,'CARD'],[/\b(order id|order number)\b/i,'ORDER'],
];
const SAFE_LABEL = {NAME:'Name',EMAIL:'Email',PHONE:'Phone',ADDRESS:'Address',CARD:'Payment card',ORDER:'Order',PASSWORD:'Password'};
const ROLES = new Set(['textbox','password','button','link','checkbox','radio','combobox','listbox','option','image','canvas','unknown']);
const SOURCES = new Set(['dom','aria','ocr']);
const NODE_KEYS = ['id','role','bbox','text','source'];
const MAX_NODES = 1000, MAX_TEXT = 5000;

export function semanticSensitivity(node) {
  const type=String(node.type??'').toLowerCase();
  if (type==='password') return 'PASSWORD';
  if (type==='email') return 'EMAIL';
  if (type==='tel') return 'PHONE';
  for (const token of String(node.autocomplete??'').toLowerCase().split(/\s+/))
    if (AUTOFILL.has(token)) return AUTOFILL.get(token);
  const label=[node.label,node.ariaLabel,node.name].filter(Boolean).join(' ');
  for (const [rule,category] of LABEL_RULES) if (rule.test(label)) return category;
  return null;
}

export function sanitizeNodes(rawNodes) {
  if (!Array.isArray(rawNodes) || rawNodes.length>MAX_NODES) throw new TypeError('nodes must be an array of at most 1000 items');
  return rawNodes.map((node,index)=>{
    if (!node || typeof node!=='object') throw new TypeError('malformed node');
    const category=semanticSensitivity(node);
    const value=String(node.value??node.text??'').slice(0,MAX_TEXT);
    const detected=detectSensitive(value);
    const inferred=category??detected[0]?.type??null;
    const text=inferred ? `${SAFE_LABEL[inferred]??'Sensitive data'}: [${inferred}]` : redactSensitive(value).text;
    const role=ROLES.has(node.role)?node.role:'unknown';
    const source=SOURCES.has(node.source)?node.source:'dom';
    return {id:`node-${index+1}`,role,bbox:normalizeBox(node.bbox),text,source};
  });
}

function normalizeBox(box) {
  if (!box || !['x','y','width','height'].every(k=>Number.isFinite(box[k]))) return null;
  const clamp=x=>Math.max(0,Math.min(1,x));
  const x=clamp(box.x), y=clamp(box.y);
  return {x,y,width:Math.min(clamp(box.width),1-x),height:Math.min(clamp(box.height),1-y)};
}

export function validateScreenGraph(payload) {
  if (!isPlainRecord(payload) || !hasOnlyDataProperties(payload) ||
      Object.keys(payload).length!==2 || Object.keys(payload).some(k=>!['kind','nodes'].includes(k)) || payload.kind!=='screen-graph' ||
      !Array.isArray(payload.nodes) || payload.nodes.length>MAX_NODES)
    return {allowed:false,reason:'payload-schema'};
  const ids=new Set();
  for (const node of payload.nodes) {
    if (!isPlainRecord(node) || !hasOnlyDataProperties(node) ||
        Object.keys(node).length!==NODE_KEYS.length || NODE_KEYS.some(k=>!Object.hasOwn(node,k)) || Object.keys(node).some(k=>!NODE_KEYS.includes(k)) ||
        typeof node.id!=='string' || !/^node-\d+$/.test(node.id) || node.id.length>12 ||
        typeof node.text!=='string' || node.text.length>MAX_TEXT ||
        !ROLES.has(node.role) || !SOURCES.has(node.source))
      return {allowed:false,reason:'node-schema'};
    if (ids.has(node.id)) return {allowed:false,reason:'duplicate-node-id'};
    ids.add(node.id);
    if (node.bbox!==null && (!isPlainRecord(node.bbox) || !hasOnlyDataProperties(node.bbox) ||
        Object.keys(node.bbox).some(k=>!['x','y','width','height'].includes(k)) || Object.keys(node.bbox).length!==4 ||
        !['x','y','width','height'].every(k=>Number.isFinite(node.bbox[k]) && node.bbox[k]>=0 && node.bbox[k]<=1) ||
        node.bbox.x+node.bbox.width>1 || node.bbox.y+node.bbox.height>1))
      return {allowed:false,reason:'invalid-bounds'};
    if (detectForEgress(node.id).length || detectForEgress(node.text).length)
      return {allowed:false,reason:'sensitive-pattern-remains'};
  }
  return {allowed:true,reason:'typed-graph-only'};
}

function isPlainRecord(value) {
  if (!value || typeof value!=='object' || Array.isArray(value)) return false;
  const proto=Object.getPrototypeOf(value);
  return proto===Object.prototype || proto===null;
}

function hasOnlyDataProperties(value) {
  const descriptors=Object.getOwnPropertyDescriptors(value);
  return Reflect.ownKeys(value).length===Object.keys(value).length &&
    Object.values(descriptors).every(d=>'value' in d);
}

// Raw page attributes remain local until sanitizeNodes() has produced the allowlisted graph.
export function extractDomNodes(root=document) {
  const view=root.defaultView??globalThis.window;
  const vw=view?.innerWidth||1, vh=view?.innerHeight||1;
  return [...root.querySelectorAll('input,textarea,select,button,a[href],[role],[aria-label],canvas')]
    .filter(el=>{
      const rect=el.getBoundingClientRect(), style=view?.getComputedStyle?.(el);
      return rect.width>0 && rect.height>0 && style?.visibility!=='hidden' && style?.display!=='none';
    })
    .map((el,index)=>{
      const r=el.getBoundingClientRect();
      const label=[...(el.labels??[])].map(x=>x.innerText||x.textContent||'').join(' ').trim();
      const ariaLabel=el.getAttribute('aria-label')||'';
      const labelledby=el.getAttribute('aria-labelledby');
      const related=labelledby ? labelledby.split(/\s+/).map(id=>{
        const target=root.getElementById?.(id)??[...(root.querySelectorAll?.('[id]')??[])].find(x=>x.id===id);
        return target?.textContent||'';
      }).join(' ').trim() : '';
      const role=el.getAttribute('role') || inferredRole(el);
      const value=('value' in el)?el.value:(el.innerText||el.textContent||ariaLabel||'');
      return {
        id:el.id||`snapshot-${index}`,role,type:el.getAttribute('type')||'',
        autocomplete:el.getAttribute('autocomplete')||'',label,ariaLabel:ariaLabel||related,
        name:el.getAttribute('name')||'',value,source:ariaLabel||related||el.hasAttribute('role')?'aria':'dom',
        bbox:{x:r.left/vw,y:r.top/vh,width:r.width/vw,height:r.height/vh},
      };
    });
}

function inferredRole(el) {
  const tag=el.tagName.toLowerCase();
  if (tag==='input') return el.type==='password'?'password':el.type==='checkbox'?'checkbox':el.type==='radio'?'radio':'textbox';
  if (tag==='textarea') return 'textbox';
  if (tag==='select') return 'combobox';
  if (tag==='button') return 'button';
  if (tag==='a') return 'link';
  if (tag==='canvas') return 'canvas';
  return 'unknown';
}

import { detectForEgress, detectSensitive, redactSensitive } from './privacy-core.js';
