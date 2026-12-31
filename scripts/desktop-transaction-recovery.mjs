import {setTimeout as delay} from 'node:timers/promises';
import {operationId} from './desktop-transaction-routes.mjs';
import {operationProof,writeReceipt,inspectOperation} from './desktop-transaction-receipt.mjs';
import {inspectProtectedStructuralCounts} from './writer-loss-business-reconciliation.mjs';

// The transport identifier only locates a short-lived response. It cannot
// authorize a commit, select an operation proof or grant access to a shop.
export function createReplyStore(){
 const entries=new Map();
 function prune(){
  for(const [key,entry] of entries)if(entry.expires<=Date.now())entries.delete(key);
 }
 return {
  reserve(key,session,shop){
   if(!operationId(key)||!session||!shop)return;
   prune();
   if(entries.has(key))throw Error('Duplicate delivery identifier.');
   while(entries.size>=128)entries.delete(entries.keys().next().value);
   const entry={session,shop,expires:Date.now()+120000};
   entries.set(key,entry);
   const timer=setTimeout(()=>{if(entries.get(key)===entry)entries.delete(key);},120000);
   timer.unref();
   return (status,bytes)=>{
    if(entries.get(key)!==entry||!Buffer.isBuffer(bytes)||bytes.length>262144)return;
    entry.payload={status,bytes:Buffer.from(bytes)};
   };
  },
  get(key,session,shop){
   prune();
   const entry=entries.get(key);
   if(entry&&session===entry.session&&shop===entry.shop)return entry.payload;
  }
 };
}

// Only database-only handlers can join this path. A disconnect waits for
// the original handler and its final release, never another invocation.
export function beginDatabaseCommand({input,checkpoint,owner,response,admission,remember,verify,healthy,checking}){
 const initial=operationProof(input);
 const isolated=checkpoint.markOperation(owner,initial);
 let proof,digest,ack=false,aborted=false,ambiguous=false,closed=false,ended=false,code,reply;
 const command={
  async prepare(query,xid){
   if(!owner.open||ended)throw Error('Transaction outlived its request.');
   if(aborted)throw Error('Aborted transaction cannot resume.');
   if(proof)ambiguous=true;
   const current=checkpoint.bindOperation(owner,initial.id,xid);
   if(!current||ambiguous){ambiguous=true;return;}
   proof={...initial,xid};digest=current;
   await writeReceipt(query,proof,digest);
   return digest;
  },
  acknowledged(xid){
   if(!proof||proof.xid!==xid||ack)throw Error('Unexpected transaction acknowledgement.');
   ack=true;
  },
  aborted(xid){
   if(!proof||proof.xid!==xid||ack||aborted||ambiguous)throw Error('Unexpected transaction abort.');
   aborted=true;
  },
  async verifyLostCommit(xid,binding){
   if(!proof||proof.xid!==xid||binding!==digest||ack||ambiguous||!isolated)return false;
   const bound=()=>healthy()&&checkpoint.operationCurrent(owner,initial.id,digest);
   if(!bound())return false;
   let state;
   const verified=await verify(async client=>{
    const result=await inspectOperation(client,proof,digest);
    state=result.state;
    return ['committed','aborted'].includes(state)&&bound();
   });
   if(verified!==true||!bound())return false;
   return state==='aborted'?'aborted':state==='committed';
  }
 };
 let resolve;
 const terminal=new Promise(done=>{resolve=done;});
 async function settle(){
  checking(true);
  let timeout;
  try{
   if(!await Promise.race([terminal,new Promise(done=>{timeout=setTimeout(()=>done(false),60000);timeout.unref();})]))return false;
   // res.end may precede the handler's finally block.
   for(let i=0;i<60&&!checkpoint.settledCommand(owner);i++)await delay(50);
   if(!healthy()||ambiguous||!checkpoint.settledCommand(owner))return false;
   // A completed rejection with a clean checkout and no commit attempt
   // has no effect to reapply. Never use a response code on its own.
   if(!proof)return isolated&&code>=400&&code<500;
   if(aborted){
    if(code!==409||!checkpoint.operationCurrent(owner,initial.id,digest))return false;
    remember?.(code,reply);
    return true;
   }
   if(!ack||code<200||code>=300)return false;
   const ok=await verify(async client=>{
    if((await inspectOperation(client,proof,digest)).state!=='committed')return false;
    const checks=await inspectProtectedStructuralCounts(client,async()=>{
     if(!healthy())throw Error('Writer changed.');
    });
    return checks.state==='structural-checks-matched';
   });
   if(!ok||!healthy()||!checkpoint.settledCommand(owner))return false;
   remember?.(code,reply);
   return true;
  }catch{return false;}
  finally{clearTimeout(timeout);checking(false);}
 }
 admission.trackDatabaseCommand(response,()=>{closed=true;return settle();});
 // The client can distinguish a proven failed save from an unknown
 // outcome. Do not replay the command, including after a database abort.
 const json=response.json;
 if(json)response.json=function(body){
  if(aborted&&healthy()&&!ambiguous&&checkpoint.operationCurrent(owner,initial.id,digest)){
   response.statusCode=409;
   body={code:'TRANSACTION_ROLLED_BACK',error:'The transaction was rolled back. No changes were saved.'};
  }
  return json.call(this,body);
 };
 const end=response.end;
 response.end=function(bytes,...args){
  if(!ended){
   ended=true;code=response.statusCode;
   if(remember&&((code>=200&&code<300)||(aborted&&code===409))&&String(response.getHeader('content-type')).includes('application/json')){
    if(typeof bytes==='string')reply=Buffer.from(bytes);
    else if(Buffer.isBuffer(bytes))reply=bytes;
   }
   resolve(true);
  }
  return end.call(this,bytes,...args);
 };
 response.once('finish',()=>{
  // An HTTP finish can still lose the last network packet. Keep only
  // original confirmed JSON from this authenticated request, in RAM.
  if(!closed&&ended&&(ack||aborted)&&!ambiguous&&healthy())remember?.(code,reply);
 });
 return command;
}
