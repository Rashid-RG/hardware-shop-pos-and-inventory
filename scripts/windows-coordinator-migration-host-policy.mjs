// Pure request and argument policy. These values do not grant execution.
import {win32} from 'node:path';
import {managedTestPrevious,managedTestPreviousServerDigest,managedTestVersion} from './windows-managed-test-transition-policy.mjs';
export function migrationReviewWorkerArguments({original,toolkitDigest}={}){
 if(typeof original!=='string'||!/^[A-Za-z]:\\/.test(original)||win32.normalize(original)!==original||typeof toolkitDigest!=='string'||!/^[a-f0-9]{64}$/.test(toolkitDigest))throw Error('Bound migration worker arguments required.');
 return ['-MigrationReviewOnly','-RegisteredOriginalProject',original,'-MigrationToolkitDigest',toolkitDigest];
}
export function assertMigrationReviewRequest(action,args){
 if(!['assert-mutex','assert-service','database-identity','release-review','compatibility-images'].includes(action))throw Error('Migration review cannot mutate lifecycle.');
 if(action==='compatibility-images'&&args?.prepare!==false)throw Error('Migration review cannot prepare images.');
 return true;
}

// Execution scope is independent of approval. This function never grants
// execution; it only rejects requests outside an already reviewed pair.
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const samePath=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
const sameRelease=(a,b)=>!!a&&!!b&&samePath(a.project,b.project)&&a.version===b.version&&a.digest===b.digest&&a.serverDigest===b.serverDigest;
export function assertMigrationExecutionRequest(action,args,{previous,candidate,recoveryId,transactionId,managedTest=false,managedPreviousReceipt}={}){
 if(!['shutdown','restart','assert-stopped'].includes(action))return assertMigrationReviewRequest(action,args);
 if(action==='assert-stopped')return true;
 if(!previous||!candidate||!digest(previous.digest)||!digest(previous.serverDigest)||!digest(candidate.digest)||!digest(candidate.serverDigest)||previous.digest===candidate.digest||(managedTest?(recoveryId!==undefined||candidate.version!==managedTestVersion||Object.keys(managedTestPrevious).some(k=>previous[k]!==managedTestPrevious[k])||!managedPreviousReceipt||managedPreviousReceipt.serverDigest!==managedTestPreviousServerDigest||previous.serverDigest!==managedTestPreviousServerDigest||Object.keys(managedTestPrevious).some(k=>managedPreviousReceipt[k]!==managedTestPrevious[k])):previous.version!=='1.0.12')||(recoveryId!==undefined&&!id(recoveryId)))throw Error('Exact authenticated migration pair required.');
 if(action==='shutdown'){
  if(!id(args?.updateId)||args.previous!==previous.digest||args.candidate!==candidate.digest||!samePath(args.project,previous.project)||args.version!==previous.version||typeof args.recover!=='boolean'||(recoveryId!==undefined&&(args.updateId!==recoveryId||!args.recover))||(recoveryId===undefined&&args.recover)||(transactionId!==undefined&&args.updateId!==transactionId))throw Error('Migration shutdown scope differs.');
 }else if(!id(transactionId)||args?.updateId!==transactionId||(!sameRelease(args,previous)&&!sameRelease(args,candidate)))throw Error('Migration restart scope differs.');
 return true;
}
