import test from 'node:test';
import assert from 'node:assert/strict';
import {validateFinalCompatibilityReceipt,requiredTables} from '../scripts/installed-final-compatibility-receipt.mjs';
const previous={project:'/old',version:'1.0.0',digest:'a'.repeat(64),serverDigest:'b'.repeat(64)},candidate={project:'/new',version:'2.0.0',digest:'c'.repeat(64),serverDigest:'d'.repeat(64)};
const request={id:'e'.repeat(32),backup:'f'.repeat(64),archiveSha256:'1'.repeat(64),previous,candidate};
const tables=Object.fromEntries(requiredTables.map((k,i)=>[k,{rows:i}]));
const flags={authenticatedReadsPassed:true,authenticatedWritesPassed:true,backwardStartupPassed:true,backwardReadsPassed:true,backwardWritesPassed:true};
const base={...request,schema:1,kind:'installed-final-compatibility-native',activationAllowed:false,activationApproved:false,version:candidate.version,restoredRowCounts:Object.fromEntries(requiredTables.map((k,i)=>[k,i])),...flags};
test('requires exact pinned backup and both executable identities',()=>{
 const mint={...base,restoreTestPassed:true,migrationCompatibilityPassed:true,buildFingerprint:'2'.repeat(64),previousBuildFingerprint:'3'.repeat(64)};
 assert.equal(validateFinalCompatibilityReceipt('linux',mint,request,tables),true);
 for(const patch of [{backup:'0'.repeat(64)},{archiveSha256:'0'.repeat(64)},{previous:{...previous,serverDigest:'0'.repeat(64)}},{backwardWritesPassed:false},{migrationCompatibilityPassed:false},{activationAllowed:true}])assert.throws(()=>validateFinalCompatibilityReceipt('linux',{...mint,...patch},request,tables));
 assert.throws(()=>validateFinalCompatibilityReceipt('linux',{...mint,restoredRowCounts:{...mint.restoredRowCounts,products:99}},request,tables),/row counts/);
});
test('Windows requires exact pinned dependency images and historical comparisons',()=>{
 const images={dependencyImage:'sha256:'+'a'.repeat(64),previousDependencyImage:'sha256:'+'b'.repeat(64)};
 const win={...base,dependencyImageId:images.dependencyImage,previousDependencyImageId:images.previousDependencyImage,offlineRestorePassed:true,candidateStartupPassed:true,historicalRowsCompared:true,preparedDigest:candidate.digest,previousBuildDigest:'4'.repeat(64)};
 assert.equal(validateFinalCompatibilityReceipt('win32',win,{...request,...images},tables),true);
 assert.throws(()=>validateFinalCompatibilityReceipt('win32',{...win,dependencyImageId:'node:22'},{...request,...images},tables));
 assert.throws(()=>validateFinalCompatibilityReceipt('win32',{...win,historicalRowsCompared:false},{...request,...images},tables));
});
