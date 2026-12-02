import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,writeFile,realpath,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildDigest} from '../scripts/windows-repair-build-switch.mjs';
import {executeRepairHandoffTransition} from '../scripts/windows-repair-handoff-transition.mjs';

async function fixture(t,{failCandidate=false,loseGate=false,uncertainExit=false,recover=false}={}){
 const project=await realpath(await mkdtemp(join(tmpdir(),'ars-repair-handoff-')));
 t.after(()=>rm(project,{recursive:true,force:true}));
 const repairId='a'.repeat(32),live=join(project,'dist'),next=join(project,'.ars-repair-'+repairId+'-candidate');
 for(const [path,value] of [[live,'previous'],[next,'candidate']]){
  await mkdir(path);
  for(const name of ['server.cjs','index.html'])await writeFile(join(path,name),value);
 }
 const binding={project,repairId,previousDigest:await buildDigest(live),candidateDigest:await buildDigest(next)};
 let table=false,active=null,exited=false;
 const abort=new AbortController(),trace=[];
 const scope={
  signal:abort.signal,
  async assertActive(){assert.equal(abort.signal.aborted,false);return true;},
  async recoverFailedCandidate(stop){
   if(active){assert.equal(await stop(active),true);assert.equal(exited,true);active=null;trace.push('reclaimed-failed');}
   return true;
  },
  async reclaimAfterStop(){assert.ok(active);assert.equal(exited,true);active=null;trace.push('reclaimed');return true;}
 };
 const native={
  async authenticateChild(){throw Error('transport fixture only');},
  async verifyChildStopped(){throw Error('transport fixture only');},
  async noProtectedChild(){return active===null;},
  async startRepairProtected(target){
   assert.equal(table,false,'table fence must end before child startup');
   assert.equal(active,null);
   assert.equal(await buildDigest(live),target);
   active={pid:1234,digest:target,businessTrafficAllowed:false};exited=false;trace.push(target===binding.candidateDigest?'candidate-start':'previous-start');
   return active;
  },
  async verifyRepairReadiness(proof){
   if(proof.digest===binding.candidateDigest&&loseGate){abort.abort();throw Error('gate lost');}
   return !(proof.digest===binding.candidateDigest&&(failCandidate||uncertainExit));
  },
  async stopRepairProtected(){exited=true;trace.push('stopped');return true;},
  async stopFailedRepairChild(){
   if(uncertainExit)return false;
   exited=true;trace.push('failed-stopped');return true;
  }
 };
 const run=(onVerified)=>executeRepairHandoffTransition({binding,recover,scope,native,onVerified,assertStopped:async()=>active===null,
  withTableFence:async work=>{
   assert.equal(active,null);assert.equal(table,false);table=true;trace.push('table-fence');
   try{return await work({assertActive:async()=>{assert.equal(table,true);return true;}});}
   finally{table=false;trace.push('table-released');}
  }});
 return {run,live,trace};
}
test('candidate startup occurs after table fence release and returns only after child exit and reclaim',async t=>{
 const f=await fixture(t);
 assert.equal(await f.run(),'candidate-verified');
 assert.deepEqual(f.trace,['table-fence','table-released','candidate-start','stopped','reclaimed']);
 assert.equal(await readFile(join(f.live,'server.cjs'),'utf8'),'candidate');
});
test('failed candidate is stopped and writer reclaimed before rollback starts',async t=>{
 const f=await fixture(t,{failCandidate:true});
 assert.equal(await f.run(),'previous-verified');
 assert.deepEqual(f.trace,['table-fence','table-released','candidate-start','failed-stopped','reclaimed-failed','table-fence','table-released','previous-start','stopped','reclaimed']);
 assert.equal(await readFile(join(f.live,'server.cjs'),'utf8'),'previous');
});
test('lost gate blocks rollback and leaves selected files for recovery',async t=>{
 const f=await fixture(t,{loseGate:true});
 await assert.rejects(f.run(),/protection lost/);
 assert.deepEqual(f.trace,['table-fence','table-released','candidate-start']);
 assert.equal(await readFile(join(f.live,'server.cjs'),'utf8'),'candidate');
});
test('unconfirmed child exit blocks rollback',async t=>{
 const f=await fixture(t,{uncertainExit:true});
 await assert.rejects(f.run());
 assert.deepEqual(f.trace,['table-fence','table-released','candidate-start']);
 assert.equal(await readFile(join(f.live,'server.cjs'),'utf8'),'candidate');
});
test('interrupted repair chooses previous build without attempting candidate startup',async t=>{
 const f=await fixture(t,{recover:true});
 assert.equal(await f.run(),'previous-verified');
 assert.deepEqual(f.trace,['table-fence','table-released','previous-start','stopped','reclaimed']);
 assert.equal(await readFile(join(f.live,'server.cjs'),'utf8'),'previous');
});

test('completion persistence failure retains verified candidate instead of rolling back',async t=>{
 const f=await fixture(t);
 let observed=false;
 await assert.rejects(f.run(async(status,proof)=>{
  assert.equal(status,'candidate-verified');
  assert.equal(proof.businessTrafficAllowed,false);
  assert.deepEqual(f.trace,['table-fence','table-released','candidate-start','stopped','reclaimed']);
  observed=true;
  throw Error('completion persistence failed');
 }),/completion persistence failed/);
 assert.equal(observed,true);
 assert.equal(await readFile(join(f.live,'server.cjs'),'utf8'),'candidate');
 assert.deepEqual(f.trace,['table-fence','table-released','candidate-start','stopped','reclaimed']);
});
