import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {withExclusiveDesktopReview} from './desktop-exclusive-review.mjs';
import {inspectDesktopRestartCheckpoint,observeDesktopRestartEvidence,readDesktopEvidence,verifyDesktopSessionDatabase} from './windows-desktop-session-checkpoint.mjs';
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
