import test from 'node:test';
import assert from 'node:assert/strict';
import {bindStagedToolkitReview} from '../scripts/windows-toolkit-staged-review.mjs';
const h=c=>c.repeat(64);
const flags={executionAllowed:false,migrationAllowed:false,activationAllowed:false,startupAllowed:false};
function fixture(){
 const approved={version:'1.0.9',commit:'a'.repeat(40),sourceArchiveDigest:h('b'),nodeSha256:h('c'),root:'C:\\Program Files\\RS Nextward ARS Maintenance Toolkits\\1.0.9'};
 const receipt={schema:1,kind:'windows-protected-toolkit-staging-observation',version:approved.version,commit:approved.commit,sourceArchiveDigest:approved.sourceArchiveDigest,nodeSha256:approved.nodeSha256,inventoryDigest:h('d'),trustDigest:h('e'),metadataDigest:h('f'),ancestorDigest:h('1'),entryCount:10,staged:true,...flags};
 const signed={schema:1,kind:'windows-maintenance-toolkit-publisher-review',version:receipt.version,commit:receipt.commit,sourceArchiveDigest:receipt.sourceArchiveDigest,inventoryDigest:receipt.inventoryDigest,trustDigest:receipt.trustDigest,signatureVerified:true,completeInventoryMatched:true,...flags};
 const first={schema:1,kind:'windows-protected-toolkit-filesystem-observation',root:approved.root,entryCount:receipt.entryCount,metadataDigest:receipt.metadataDigest,ancestorDigest:receipt.ancestorDigest,ntfsObserved:true,alternateStreamsAbsent:true,aclReviewed:true,protectedStoreObserved:true,executionAllowed:false,activationAllowed:false};
 return {approved,receipt,signed,first,last:{...first}};
}
test('staged evidence binds protected directory, signed inventory, source and Node identities without authorization',()=>{
 const result=bindStagedToolkitReview(fixture());assert.match(result.reviewDigest,/^[a-f0-9]{64}$/);assert.equal(result.stagingEvidenceMatched,true);
 for(const k of Object.keys(flags))assert.equal(result[k],false);
});
test('changed approval, receipt, signature or protected metadata fails closed',()=>{
 for(const [section,key,value] of [
 ['approved','nodeSha256',h('9')],['receipt','executionAllowed',true],['receipt','extra',true],
 ['signed','inventoryDigest',h('9')],['signed','signatureVerified',false],
 ['last','ancestorDigest',h('9')],['last','metadataDigest',h('9')],['last','entryCount',11],
 ['last','root','C:\\Other'],['first','protectedStoreObserved',false]
 ]){
  const f=fixture();f[section][key]=value;assert.throws(()=>bindStagedToolkitReview(f),/Invalid|differs/);
 }
});
