import test from 'node:test';
import assert from 'node:assert/strict';
import {bindNativeToolkitReview} from '../scripts/windows-maintenance-toolkit-native-review.mjs';
const root='C:\\fixture\\toolkit';
const signed={schema:1,kind:'windows-maintenance-toolkit-publisher-review',signatureVerified:true,completeInventoryMatched:true,inventoryDigest:'a'.repeat(64),trustDigest:'b'.repeat(64),executionAllowed:false,migrationAllowed:false,activationAllowed:false,startupAllowed:false};
const native={schema:1,kind:'windows-toolkit-filesystem-observation',root,entryCount:21,metadataDigest:'c'.repeat(64),ntfsObserved:true,alternateStreamsAbsent:true,aclReviewed:true,executionAllowed:false,activationAllowed:false};
test('native filesystem evidence binds to the signed complete inventory without enabling execution',()=>{
 const r=bindNativeToolkitReview(root,signed,native,native,20);
 assert.match(r.reviewDigest,/^[a-f0-9]{64}$/);
 assert.equal(r.nativeFilesystemObserved,true);
 for(const k of ['executionAllowed','migrationAllowed','activationAllowed','startupAllowed'])assert.equal(r[k],false);
});
test('changed ACL metadata, entry counts, root and signature evidence block native review',()=>{
 for(const altered of [{...native,metadataDigest:'d'.repeat(64)},{...native,entryCount:20},{...native,root:'C:\\other'},{...native,alternateStreamsAbsent:false},{...native,aclReviewed:false}]){
  assert.throws(()=>bindNativeToolkitReview(root,signed,native,altered,20),/mismatch/);
 }
 assert.throws(()=>bindNativeToolkitReview(root,{...signed,signatureVerified:false},native,native,20),/mismatch/);
});
