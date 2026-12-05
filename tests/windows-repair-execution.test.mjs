import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,realpath,link} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {captureRepairExecutionEvidence,runProtectedRepair} from '../scripts/windows-repair-execution.mjs';
import {switchRepairBuild} from '../scripts/windows-repair-build-switch.mjs';

async function fixture(t){
 const state=await realpath(await mkdtemp(join(tmpdir(),'ars-execution-')));
 t.after(()=>rm(state,{recursive:true,force:true}));
 const folder='repair-preparation-'+'a'.repeat(32),root=join(state,folder);
 await mkdir(root);
 const receiptPath=join(root,'rollback-preparation.json'),planPath=join(root,'activation-plan.json');
 const receipt={schema:1,kind:'windows-repair-rollback-preparation',repairSpecificRollbackTested:true,activationAllowed:false,startupAllowed:false,repairApplied:false,rollbackAllowed:false};
 const raw=JSON.stringify(receipt);
 const plan={schema:1,kind:'windows-repair-activation-plan',repairFolder:folder,rollbackReceiptDigest:createHash('sha256').update(raw).digest('hex')};
 await writeFile(receiptPath,raw);await writeFile(planPath,JSON.stringify(plan));
 return {state,folder,receiptPath,planPath,plan,raw};
}
test('execution evidence rejects changes to plan and rollback receipt',async t=>{
 const f=await fixture(t);
 const check=await captureRepairExecutionEvidence(f.state,f.folder,f.plan);
 assert.equal(await check(),true);
 await writeFile(f.receiptPath,f.raw+' ');
 await assert.rejects(check(),/evidence changed/);
 await writeFile(f.receiptPath,f.raw);
 await writeFile(f.planPath,JSON.stringify(f.plan)+' ');
 await assert.rejects(check(),/evidence changed/);
 await assert.rejects(captureRepairExecutionEvidence(f.state,f.folder,{...f.plan,repairFolder:'different'}),/binding/);
});
test('execution evidence rejects hard-linked rollback receipt',async t=>{
 const f=await fixture(t);
 await link(f.receiptPath,join(f.state,'linked-receipt.json'));
 await assert.rejects(captureRepairExecutionEvidence(f.state,f.folder,f.plan),/Invalid repair execution evidence/);
});
test('incomplete native adapter blocks before mutex or DB access',async()=>{
 await assert.rejects(runProtectedRepair({folder:'repair-preparation-'+'a'.repeat(32),recover:false,native:{withMutex:()=>assert.fail('mutex entered')},database:{verifyDatabase:()=>assert.fail('database accessed')}}),/Complete native repair execution adapter/);
});
test('identical build digests cannot enter switching or protection callback',async t=>{
 const f=await fixture(t);
 await assert.rejects(switchRepairBuild({project:f.state,repairId:'a'.repeat(32),previousDigest:'b'.repeat(64),candidateDigest:'b'.repeat(64),direction:'activate',assertProtected:()=>assert.fail('switch entered')}),/Invalid repair switch binding/);
});
