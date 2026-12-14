import {watchApiWrites} from './pendingWrites.mjs';
// No host objects, credentials, invoice contents or database authority cross this interface.
const prefix='ars:invoice-draft:v1:';
export function createDesktopCloseBridge(storage,hasOpenEditor=()=>false){
 let editor=null, operation=null;
 const blockers=new Set();
 function inspectNavigation(){
  try{
   if(operation?.pending||hasOpenEditor())return 'busy';
   for(const blocker of blockers)if(blocker()!==false)return 'busy';
   const active=editor?editor.inspect():'clean';
   return ['clean','dirty','busy','unconfirmed','unavailable'].includes(active)?active:'unavailable';
  }catch{return 'unavailable';}
 }
 function inspect(){
  try{
   const active=inspectNavigation();
   if(active==='busy'||active==='unconfirmed'||active==='unavailable')return active;
   // Never read or discard another operator's or shop's workspace here.
   for(let i=0;i<storage.length;i++){
    const key=storage.key(i);
    if(typeof key!=='string')return 'unavailable';
    if(key.startsWith(prefix)&&key!==editor?.key)return 'offscreen';
   }
   return active;
  }catch{return 'unavailable';}
 }
 return {
  register(value){editor=value;return ()=>{if(editor===value)editor=null;};},
  registerBlocker(inspectBlocked){
   if(typeof inspectBlocked!=='function')throw Error('Workspace guard requires an inspector.');
   blockers.add(inspectBlocked);return ()=>{blockers.delete(inspectBlocked);};
  },
  inspect,
  inspectNavigation,
  prepareNavigation(){
   if(inspectNavigation()!=='clean')return false;
   try{return !editor?.leave||editor.leave()===true;}catch{return false;}
  },
  async resolveNavigation(choice){
   if(!['save','discard'].includes(choice)||inspectNavigation()!=='dirty'||!editor)return false;
   const bound=editor,current={id:null,pending:true,result:'failed'};operation=current;
   try{
    const ok=await bound.resolve(choice);
    return ok===true&&editor?.key===bound.key;
   }catch{return false;}finally{current.pending=false;}
  },
  begin(choice,id){
   if(!['save','discard'].includes(choice)||typeof id!=='string'||!id||operation?.pending||inspect()!=='dirty'||!editor)return 'rejected';
   const bound=editor;const current={id,pending:true,result:'failed'};operation=current;
   Promise.resolve().then(()=>bound.resolve(choice)).then(ok=>{
    current.result=ok===true&&editor?.key===bound.key?'verified':'failed';
   }).catch(()=>{current.result='failed';}).finally(()=>{current.pending=false;});
   return 'accepted';
  },
  poll(id){return operation?.id===id?(operation.pending?'busy':operation.result):'failed';}
 };
}
let bridge;
export function desktopCloseBridge(){
 if(!bridge)bridge=createDesktopCloseBridge(window.sessionStorage,()=>!!document.querySelector('[aria-modal="true"],dialog[open]'));
 return bridge;
}
export function installDesktopCloseBridge(target){
 const value=desktopCloseBridge();
 const writes=watchApiWrites(target);
 const api=Object.freeze({inspect:()=>writes.busy()?'busy':value.inspect(),begin:(choice,id)=>writes.busy()?'rejected':value.begin(choice,id),poll:id=>writes.busy()?'busy':value.poll(id)});
 Object.defineProperty(target,'__arsDesktopClose',{value:api,configurable:true});
 return ()=>{writes.dispose();if(target.__arsDesktopClose===api)delete target.__arsDesktopClose;};
}

// PostgreSQL JSONB can reorder keys. Compare JSON content, not insertion order.
export function sameEditableDraft(a,b){
 const normalize=value=>JSON.stringify(value,(_key,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
 try{return !!a&&!!b&&normalize(a)===normalize(b);}catch{return false;}
}
