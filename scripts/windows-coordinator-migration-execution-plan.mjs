// Non-authorizing execution plan. The public activation/recovery route stays
// disabled until actual signed Windows acceptance is completed.
import {isAbsolute,join} from 'node:path';
import {createMigrationTransactionBinding,assertSameMigrationTransactionBinding} from './windows-coordinator-migration-transaction-binding.mjs';
import {requireRecoverableBinding,assertRecoveryPair,assertSameRecoveryReview} from './installed-recovery-entry-binding.mjs';
import {validateCompatibilityPrerequisites} from './installed-coordinator-preflight.mjs';
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
const dbKeys=['database','databaseOid','systemIdentifier'];
export function planProtectedMigration({loc,toolProject,previous,candidate,review,windowsImages,expected,confirmation,recoveryId,recoveryReview,latestRecoveryReview,acceptanceOnly=false}={}){
 const recovering=recoveryId!==undefined;
 if(loc?.platform!=='win32'||!isAbsolute(loc.state||'')||!isAbsolute(toolProject||'')||!same(previous?.project,toolProject)||!same(candidate?.project,join(loc.state,'prepared-releases',candidate?.version||''))||expected?.database!=='hardware_pos_ars'||!/^\d{1,10}$/.test(expected.databaseOid||'')||!/^\d{1,20}$/.test(expected.systemIdentifier||'')||confirmation!==(recovering?'RECOVER VERIFIED COORDINATOR MIGRATION':'INSTALL VERIFIED COORDINATOR MIGRATION'))throw Error('Exact migration scope and explicit approval required.');
 const pair={platform:loc.platform,previous,candidate};
 const migrationBinding=createMigrationTransactionBinding(review,{...pair,recoveryId,acceptanceOnly});
 validateCompatibilityPrerequisites('win32',windowsImages);
 if(recovering){
  const retained=requireRecoverableBinding(recoveryReview,recoveryId,{migrationBinding});
  assertRecoveryPair(retained,{previous,candidate},expected);
  assertSameRecoveryReview(recoveryReview,latestRecoveryReview);
  assertSameMigrationTransactionBinding(retained.migrationBinding,migrationBinding,pair);
 }else if(recoveryReview!==undefined||latestRecoveryReview!==undefined)throw Error('Recovery evidence cannot be used for a fresh migration.');
 const descriptor=r=>Object.freeze(Object.fromEntries(['project','version','digest','serverDigest'].map(k=>[k,r[k]])));
 return Object.freeze({schema:1,kind:'windows-coordinator-migration-execution-plan',toolProject,previous:descriptor(previous),candidate:descriptor(candidate),correctedToolkit:descriptor(candidate),expected:Object.freeze(Object.fromEntries(dbKeys.map(k=>[k,expected[k]]))),windowsImages:Object.freeze({previous:windowsImages.previous,candidate:windowsImages.candidate}),migrationBinding,...(recovering?{recoveryId}:{}),executionAllowed:false,migrationAllowed:false,activationAllowed:false});
}
