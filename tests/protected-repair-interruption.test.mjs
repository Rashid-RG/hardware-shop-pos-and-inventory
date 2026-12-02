import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {access,mkdir,mkdtemp,readFile,realpath,rm,writeFile,rename,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {retainProtectedRepairInterruption} from '../scripts/protected-repair-interruption.mjs';

async function fixture(t){
 const state=await realpath(await mkdtemp(join(tmpdir(),'ars-protected-repair-')));
 t.after(()=>rm(state,{recursive:true,force:true}));
 const repairFolder='repair-preparation-'+'a'.repeat(32);
 const control=join(state,'desktop-control');
 const folder=join(state,repairFolder);
 await Promise.all([mkdir(control),mkdir(folder)]);
 const flags={activationAllowed:false,startupAllowed:false,repairApplied:false,rollbackAllowed:false};
 const receipt=join(folder,'rollback-preparation.json');
 const bytes=JSON.stringify({schema:1,kind:'windows-repair-rollback-preparation',repairSpecificRollbackTested:true,...flags});
 await writeFile(receipt,bytes);
 const plan={schema:1,kind:'windows-repair-activation-plan',observationOnly:true,repairFolder,
  rollbackReceiptDigest:createHash('sha256').update(bytes).digest('hex'),
  fileSwitchAllowed:false,continuousExclusionVerified:false,nativeHostRepairCertified:false,...flags};
 return {state,plan,receipt,marker:join(control,'repair-interrupted.json')};
}

test('protected repair marker rejects modified evidence and existing records',async t=>{
 const {state,plan,receipt,marker}=await fixture(t);
 const scope={signal:new AbortController().signal,assertActive:async()=>true};
 const retain=()=>retainProtectedRepairInterruption(state,plan,scope,async()=>true);
 const originalReceipt=await readFile(receipt);
 await writeFile(receipt,Buffer.concat([originalReceipt,Buffer.from('\n')]));
 await assert.rejects(retain(),/Rollback receipt mismatch/);
 await assert.rejects(access(marker),{code:'ENOENT'});
 await writeFile(receipt,originalReceipt);
 assert.equal((await retain()).markerRetained,true);
 const retained=await readFile(marker);
 assert.equal(JSON.parse(retained).rollbackReceiptDigest,plan.rollbackReceiptDigest);
 await assert.rejects(retain(),{code:'EEXIST'});
 assert.deepEqual(await readFile(marker),retained);
});

test('protected repair retains the startup block when protection is lost after publication',async t=>{
 const {state,plan,marker}=await fixture(t);
 const controller=new AbortController();
 const scope={signal:controller.signal,async assertActive(){
  if(await access(marker).then(()=>true,error=>{
   if(error.code!=='ENOENT')throw error;
   return false;
  }))controller.abort();
 }};
 await assert.rejects(retainProtectedRepairInterruption(state,plan,scope,async()=>true),/Repair protection unavailable/);
 const retained=JSON.parse(await readFile(marker,'utf8'));
 assert.equal(retained.phase,'pre-activation');
 for(const flag of ['startupAllowed','activationAllowed','repairApplied','rollbackAllowed'])assert.equal(retained[flag],false);
});

test('execution marker binds the staged and previous builds to the protected database',async t=>{
 const {state,plan,marker}=await fixture(t);
 const previousDigest='b'.repeat(64);
 plan.previousProject=state;
 plan.previousBuildDigest=previousDigest;
 const scope={signal:new AbortController().signal,owner:{database:'hardware_pos_ars',databaseOid:'42'},assertActive:async()=>true};
 const execution={project:state,previousDigest,candidateDigest:'c'.repeat(64),database:'hardware_pos_ars',databaseOid:'42',systemIdentifier:'12345'};
 await assert.rejects(retainProtectedRepairInterruption(state,plan,scope,async()=>true,{...execution,databaseOid:'43'}),/Invalid repair execution binding/);
 await assert.rejects(access(marker),{code:'ENOENT'});
 await retainProtectedRepairInterruption(state,plan,scope,async()=>true,execution);
 assert.deepEqual(JSON.parse(await readFile(marker,'utf8')).executionBinding,execution);
});

test('protected repair marker refuses a linked repair preparation directory',async t=>{
 const {state,plan,marker}=await fixture(t);
 const folder=join(state,plan.repairFolder),moved=join(state,'retained-original');
 await rename(folder,moved);
 await symlink(moved,folder,process.platform==='win32'?'junction':'dir');
 const scope={signal:new AbortController().signal,assertActive:async()=>true};
 await assert.rejects(retainProtectedRepairInterruption(state,plan,scope,async()=>true),/Invalid repair evidence path/);
 await assert.rejects(access(marker),{code:'ENOENT'});
});
