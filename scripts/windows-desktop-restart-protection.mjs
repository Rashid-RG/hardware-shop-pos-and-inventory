import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {withExclusiveDesktopReview} from './desktop-exclusive-review.mjs';
import {inspectDesktopRestartCheckpoint,observeDesktopRestartEvidence,readDesktopEvidence,verifyDesktopSessionDatabase} from './windows-desktop-session-checkpoint.mjs';
import {inspectOperation} from './desktop-transaction-receipt.mjs';
import {observeDesktopCommitIntent} from './windows-desktop-commit-evidence.mjs';
import {inspectProtectedStructuralCounts} from './writer-loss-business-reconciliation.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
export async function reviewDesktopRestartUnderProtection(c,loc,project,version,first=inspectDesktopRestartCheckpoint(loc,project,version)){
 await withMaintenanceSession(c,'hardware_pos_ars',async scope=>{
  await verifyDesktopSessionDatabase(c,first.binding);
  await withMaintenanceTableFence(c,scope,fence=>withExclusiveDesktopReview(c,fence,async strict=>{
   await verifyDesktopSessionDatabase(c,first.binding);
   if(!isDeepStrictEqual(inspectDesktopRestartCheckpoint(loc,project,version),first))throw Error('Desktop restart evidence changed.');
   await strict.assertActive();
  }));
 });
 if(!isDeepStrictEqual(inspectDesktopRestartCheckpoint(loc,project,version),first))throw Error('Desktop restart evidence changed.');
 return first;
}

function snapshotIntents(control){
 const names=fs.readdirSync(control).filter(n=>/^commit-intent-/i.test(n)).sort();
 if(names.length>64)throw Error('Commit evidence inventory exceeds review limit.');
 return names.map(name=>({name,digest:readDesktopEvidence(path.join(control,name),8192).digest}));
}
// Counts only. Do not read draft contents, discard drafts or infer that
// a previously displayed invoice was successfully posted.
export async function inspectInterruptedBusinessSummary(client,assertProtected){
 const structural=await inspectProtectedStructuralCounts(client,assertProtected);
 await assertProtected();
 const q=await client.query("SELECT count(*)::text AS saved FROM public.ars_editable_invoice_drafts");
 const saved=q.rows?.[0]?.saved;
 if(q.rows?.length!==1||typeof saved!=='string'||!/^(0|[1-9][0-9]{0,18})$/.test(saved))throw Error('Invalid saved draft count.');
 await assertProtected();
 return Object.freeze({state:structural.state,checks:structural.checks,savedDraftCount:saved,startupAllowed:false,recoveryAllowed:false,accountingVerified:false,automaticReplayAllowed:false});
}
// Read-only evidence collection for the exact stopped session. Uses the
// same maintenance gate, writer exclusion, table fence and quiet check as
// ordinary restart. A result cannot authorize replay or ordinary startup.
export async function observeBlockedDesktopUnderProtection(c,loc,project,version,first=observeDesktopRestartEvidence(loc,project,version),{businessReview=false}={}){
 const inventory=snapshotIntents(loc.control);
 if(first.phase!=='busy'&&!inventory.length)throw Error('No blocked desktop evidence to observe.');
 const sameEvidence=()=>{
  if(!isDeepStrictEqual(observeDesktopRestartEvidence(loc,project,version),first)||!isDeepStrictEqual(snapshotIntents(loc.control),inventory))throw Error('Blocked desktop evidence changed.');
 };
 const counts={committed:0,aborted:0,unknown:0,inProgress:0};
 let business;
 await withMaintenanceSession(c,'hardware_pos_ars',async scope=>{
  await verifyDesktopSessionDatabase(c,first.binding);
  await withMaintenanceTableFence(c,scope,fence=>withExclusiveDesktopReview(c,fence,async strict=>{
   sameEvidence();
   for(const entry of inventory){
    const observed=await observeDesktopCommitIntent({control:loc.control,file:path.join(loc.control,entry.name),identity:{...first.binding,pid:first.pid,pipe:first.pipe},client:c,assertProtected:async()=>{await strict.assertActive();return true;}});
    if(observed.intentDigest!==entry.digest)throw Error('Commit evidence changed.');
    const key=observed.status==='in progress'?'inProgress':observed.status;
    counts[key]++;
   }
   if(businessReview===true)business=await inspectInterruptedBusinessSummary(c,strict.assertActive);
   await strict.assertActive();sameEvidence();
  }));
 });
 sameEvidence();
 return Object.freeze({schema:1,kind:'windows-desktop-blocked-observation',recordDigest:first.recordDigest,checkpointDigest:first.checkpointDigest,phase:first.phase,counts:Object.freeze(counts),intentCount:inventory.length,...(business?{business}:{}),databaseVerified:true,startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false});
}

// Only an isolated checkout may leave this proof. The checkpoint is still
// busy. Neither a missing receipt nor a terminal xid by itself clears it.
import {createHash,randomUUID} from 'node:crypto';
import {observeManagedCheckout} from './windows-managed-desktop-session-binding.mjs';
const hashScope=(shop,email)=>createHash('sha256').update(JSON.stringify([shop,email.toLowerCase()])).digest('hex');
export async function inspectCheckoutDisposition(client,proof){
 if(!proof||typeof proof.id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(proof.id)||
   ![proof.fingerprint,proof.scopeDigest].every(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v))||Object.keys(proof).length!==3)throw Error('Invalid checkout proof.');
 const args=['tx-'+proof.id];
 const receipts=(await client.query('SELECT actor,shop_id,fingerprint,xmin::text AS xid FROM public.ars_invoice_requests WHERE id=$1',args)).rows;
 const sales=(await client.query('SELECT shop_id,status,refunded_at,invoice_number FROM public.sales_transactions WHERE id=$1',args)).rows;
 const drafts=(await client.query(`SELECT d.shop_id,d.revision::text,u.email,u.created_at,d.owner_created_at FROM public.ars_editable_invoice_drafts d
   LEFT JOIN public.users u ON u.id=d.owner_id WHERE d.checkout_revision=$1 OR d.revision=$1`,[proof.id])).rows;
 const receipt=receipts[0],sale=sales[0],draft=drafts[0];
 if(!receipts.length&&!sales.length&&drafts.length===1&&draft.revision===proof.id&&draft.email&&draft.created_at?.toISOString()===draft.owner_created_at&&hashScope(draft.shop_id,draft.email)===proof.scopeDigest){
  const prepared=await client.query('SELECT 1 AS present FROM public.ars_editable_invoice_drafts WHERE checkout_revision=$1 AND revision=$1',[proof.id]);
  if(prepared.rows.length===1)return {state:'draft'};
 }
 if(!drafts.length&&receipts.length===1&&sales.length===1&&receipt.fingerprint===proof.fingerprint&&receipt.shop_id===sale.shop_id&&
    hashScope(receipt.shop_id,receipt.actor)===proof.scopeDigest&&sale.status==='Completed'&&sale.refunded_at===null&&sale.invoice_number?.trim())return {state:'posted',xid:receipt.xid};
 throw Error('Ambiguous checkout evidence.');
}
function absent(pid){
 try{process.kill(pid,0);}catch(error){if(error?.code==='ESRCH')return true;}
 throw Error('Original desktop process cannot be excluded.');
}
// The native launcher independently holds its mutex, verifies paths, the
// prior process, listener, OS boot, checkpoint and selected build. Re-prove
// PostgreSQL exclusion and bind every observation to the exact same files.
export async function reviewStoppedCheckout(c,loc,project,version,configurationDigest,managed=false){
 if(process.platform!=='win32'||loc.platform!=='win32')throw Error('Windows required.');
 return withMaintenanceSession(c,'hardware_pos_ars',scope=>withMaintenanceTableFence(c,scope,fence=>withExclusiveDesktopReview(c,fence,async strict=>{
  const inventory=snapshotIntents(loc.control);
  if(inventory.length>1)throw Error('Other transaction evidence retained.');
  const intent=inventory[0];
  const read=()=>managed?observeManagedCheckout(c,loc,project,version,intent?.name):observeDesktopRestartEvidence(loc,project,version);
  const first=await read();
  if(first.phase!=='busy'||!!first.checkout===!!first.operation||first.binding.configurationDigest!==configurationDigest)throw Error('Isolated operation required.');
  const operation=first.operation;
  if(operation){
   const pkg=JSON.parse(readDesktopEvidence(path.join(project,'package.json')).raw);
   const test=pkg.arsWindowsTestMailProtocol==='staging-owner-v1'&&
    !['arsWindowsInvoiceProtocol','arsWindowsRecoveryProtocol','arsWindowsServiceReview','arsProductionWorkersSubdomain'].some(k=>Object.hasOwn(pkg,k));
   const service=pkg.arsWindowsRecoveryProtocol==='production-recovery-v1'&&pkg.arsWindowsInvoiceProtocol==='production-invoices-v1'&&
    pkg.arsWindowsPhoneProtocol==='recovery-only-v1'&&!Object.hasOwn(pkg,'arsWindowsTestMailProtocol')&&!Object.hasOwn(pkg,'arsWindowsServiceReview');
   if(version!=='1.1.21'||pkg.version!==version||(!test&&!service))
    throw Error('Operation recovery unavailable.');
  }
  const disposition=()=>operation?inspectOperation(c,operation,first.checkpointDigest):inspectCheckoutDisposition(c,first.checkout);
  const recheck=async()=>{
   absent(first.pid);
   if(operation&&readDesktopEvidence(path.join(loc.control,first.checkpointName+'.reserve')).digest!==first.checkpointDigest)
    throw Error('The two operation checkpoints differ.');
   if(!isDeepStrictEqual(snapshotIntents(loc.control),inventory)||!isDeepStrictEqual(first,await read()))throw Error('Checkout review changed.');
   await strict.assertActive();
   return true;
  };
  await recheck();
  await verifyDesktopSessionDatabase(c,first.binding);
  const outcome=await disposition();
  if((await inspectProtectedStructuralCounts(c,strict.assertActive)).state!=='structural-checks-matched')throw Error('Structural review required.');
  let source;
  if(intent){
   source=path.join(loc.control,intent.name);
   const observation=await observeDesktopCommitIntent({control:loc.control,file:source,identity:{...first.binding,pid:first.pid,pipe:first.pipe},client:c,assertProtected:recheck});
   const raw=readDesktopEvidence(source,8192),details=JSON.parse(raw.raw);
   if(observation.intentDigest!==intent.digest||raw.digest!==intent.digest)throw Error('Commit evidence changed.');
   if(operation){
    if(details.operation!==first.checkpointDigest||Object.hasOwn(details,'checkout')||details.xid!==operation.xid||
       observation.status!==outcome.state||!['committed','aborted'].includes(outcome.state))throw Error('Operation and commit evidence differ.');
   }else if(details.checkout!==first.checkpointDigest||Object.hasOwn(details,'operation')||
     (outcome.state==='posted'?(observation.status!=='committed'||String(BigInt(details.xid)%4294967296n)!==outcome.xid):observation.status!=='aborted'))throw Error('Commit and invoice disposition differ.');
  }
  if(!isDeepStrictEqual(outcome,await disposition()))throw Error('Checkout changed.');
  await recheck();
  const receipt={schema:1,kind:operation?'verified-stopped-operation':'verified-stopped-checkout',recordDigest:first.recordDigest,checkpointDigest:first.checkpointDigest,previousPhase:'busy',disposition:outcome.state,intentDigest:intent?.digest??null,automaticReplayAllowed:false};
  const archive=path.join(loc.control,(operation?'verified-operation-':'verified-checkout-')+randomUUID());
  fs.mkdirSync(archive,{mode:0o700});
  const record=path.join(archive,'review.json'),raw=Buffer.from(JSON.stringify(receipt)+'\n');
  const fd=fs.openSync(record,'wx',0o600);
  try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  if(!readDesktopEvidence(record).raw.equals(raw))throw Error('Review receipt changed.');
  await recheck();
  if(intent){
   const retained=path.join(archive,intent.name);
   if(readDesktopEvidence(source,8192).digest!==intent.digest)throw Error('Retained intent changed.');
   fs.renameSync(source,retained);
   if(readDesktopEvidence(retained,8192).digest!==intent.digest)throw Error('Checkout archive differs.');
  }
  await strict.assertActive();
  if(snapshotIntents(loc.control).length||!isDeepStrictEqual(first,await read()))throw Error('Final checkout verification failed.');
  // The review reports the current drain of this one stopped request,
  // keeping the original busy checkpoint, its digest and the disposition.
  return Object.freeze({...first,previousPhase:'busy',phase:'drained',...(operation?{operationDisposition:outcome.state}:{checkoutDisposition:outcome.state}),automaticReplayAllowed:false});
 })));
}
