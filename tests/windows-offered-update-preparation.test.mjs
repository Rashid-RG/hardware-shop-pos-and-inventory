import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareOfferedWindowsUpdate,preparationFailureCode} from '../scripts/windows-offered-update-preparation.mjs';
function fixture({staged=false,prepared=false}={}){
 let offer={installationEnabled:true,state:'available',version:'1.0.6',installedVersion:'1.0.5'};
 const calls=[];
 const deps={
  status:async()=>({...offer}),preflight:async()=>calls.push('preflight'),
  inventory:async()=>({staged,prepared}),
  prepare:async(v)=>{calls.push('download');prepared=true;return {phase:'build-staged',version:v}},
  build:async()=>{calls.push('build');prepared=true;return {phase:'build-staged'}}
 };
 return {deps,calls,offer};
}
test('fresh signed offer prepares without granting activation',async()=>{
 const f=fixture();const r=await prepareOfferedWindowsUpdate('1.0.6',f.deps);
 assert.deepEqual(f.calls,['preflight','download','preflight']);
 assert.equal(r.prepared,true);assert.equal(r.activationAllowed,false);assert.equal(r.operationalReady,false);
});
test('retained staged source goes through verified build',async()=>{
 const f=fixture({staged:true});await prepareOfferedWindowsUpdate('1.0.6',f.deps);
 assert.deepEqual(f.calls,['preflight','build','preflight']);
});
test('existing prepared folder is retained for independent coordinator verification',async()=>{
 const f=fixture({prepared:true});const r=await prepareOfferedWindowsUpdate('1.0.6',f.deps);
 assert.deepEqual(f.calls,['preflight','preflight']);assert.equal(r.activationAllowed,false);
});
test('disabled activation, changed offer and non-newer version reject before preparation',async()=>{
 for(const change of [{installationEnabled:false},{version:'1.0.7'},{installedVersion:'1.0.6'},{state:'unavailable'}]){
  const f=fixture();Object.assign(f.offer,change);
  await assert.rejects(prepareOfferedWindowsUpdate('1.0.6',f.deps));assert.deepEqual(f.calls,['preflight']);
 }
});
test('failed build or changed offer during preparation cannot proceed',async()=>{
 const f=fixture();f.deps.prepare=async()=>({phase:'failed'});
 await assert.rejects(prepareOfferedWindowsUpdate('1.0.6',f.deps),/not verified/);
 const g=fixture();const p=g.deps.prepare;g.deps.prepare=async(v)=>{const r=await p(v);g.offer.version='1.0.7';return r;};
 await assert.rejects(prepareOfferedWindowsUpdate('1.0.6',g.deps),/changed/);
});
test('incident preflight blocks preparation',async()=>{
 const f=fixture();f.deps.preflight=async()=>{throw Error('recovery required')};
 await assert.rejects(prepareOfferedWindowsUpdate('1.0.6',f.deps),/recovery required/);assert.deepEqual(f.calls,[]);
});

test('preparation exposes only fixed support codes and never raw error details',()=>{
 for(const reason of ['runtime','inputs','signature','manifest','checksum','extraction','dependencies','build','fingerprint']){
  assert.equal(preparationFailureCode({failureReason:reason}), 'ARS-PREP-'+reason.toUpperCase());
  assert.equal(preparationFailureCode({stderr:'ARS_PREPARATION_FAILURE='+reason+'\n'}), 'ARS-PREP-'+reason.toUpperCase());
 }
 for(const error of [null,{},new Error('sensitive local path'),{failureReason:'secret'},{stderr:'ARS_PREPARATION_FAILURE=dependencies-secret'},{stderr:'prefixARS_PREPARATION_FAILURE=build'}]){
  assert.equal(preparationFailureCode(error),'ARS-PREP-BLOCKED');
 }
});
test('structured failed preparation remains a failure and never grants activation',async()=>{
 const f=fixture();f.deps.prepare=async()=>({phase:'build-failed',failureReason:'dependencies'});
 await assert.rejects(prepareOfferedWindowsUpdate('1.0.6',f.deps),e=>preparationFailureCode(e)==='ARS-PREP-DEPENDENCIES');
 assert.deepEqual(f.calls,['preflight']);
});
