import test from 'node:test';
import assert from 'node:assert/strict';
import {coordinateInstalledUpdate} from '../scripts/installed-update-coordinator.mjs';
const old='a'.repeat(64),candidate='b'.repeat(64),backup='c'.repeat(64);
const approved={confirmation:'INSTALL VERIFIED UPDATE'};
function fixture({failCandidate=false,failStop=false,lose=false,failCommit=false,phase='prepared',pointer=old}={}){
 let journal={schema:1,id:'d'.repeat(32),previous:old,candidate,backup,phase},active=false,running=null;
 const events=[],abort=new AbortController();
 const adapter={
  async withProtection(fn){active=true;try{return await fn({signal:abort.signal,assertActive:async()=>active&&!abort.signal.aborted});}finally{active=false;}},
  async readJournal(){return {...journal};},
  async verifyBackup(){return active;},async verifyReleases(){return active;},
  async appendJournal(before,next){assert.equal(active,true);assert.deepEqual(before,journal);journal={...next};events.push(next.phase);return true;},
  async selectedDigest(){return pointer;},
  async stopAndVerify(){events.push('stop');if(failStop&&running===candidate)return false;running=null;return true;},
  async selectRelease(from,to){assert.equal(active,true);assert.equal(running,null);assert.equal(pointer,from);pointer=to;events.push('select:'+to);return true;},
  async startProtected(target){assert.equal(active,true);assert.equal(pointer,target);running=target;events.push('start:'+target);return {digest:target,pid:123};},
  async verifyReadiness(receipt){if(lose&&receipt.digest===candidate)abort.abort();return !(failCandidate&&receipt.digest===candidate);},
  async commitOperational(receipt,before,final){assert.equal(active,true);assert.equal(receipt.digest,running);assert.deepEqual(before,journal);if(failCommit)throw Error('uncertain commit');journal={...journal,phase:final};events.push(final);return true;}
 };
 return {adapter,events,state:()=>({journal,pointer,running})};
}
test('integrated lifecycle completes only after verified protected startup',async()=>{
 const f=fixture();assert.deepEqual(await coordinateInstalledUpdate(f.adapter,approved),{status:'completed',digest:candidate});
 assert.deepEqual(f.events,['stop','switching','select:'+candidate,'candidate-selected','start:'+candidate,'candidate-ready','committing','completed']);
});
test('candidate failure stops before reversing and verifies previous release',async()=>{
 const f=fixture({failCandidate:true});assert.deepEqual(await coordinateInstalledUpdate(f.adapter,approved),{status:'rolled-back',digest:old});
 assert.ok(f.events.indexOf('rollback-required')>f.events.lastIndexOf('stop'));assert.equal(f.state().pointer,old);
});
test('unconfirmed shutdown never reverses active pointer',async()=>{
 const f=fixture({failCandidate:true,failStop:true});await assert.rejects(coordinateInstalledUpdate(f.adapter,approved),/shutdown unconfirmed/);
 assert.equal(f.state().pointer,candidate);assert.equal(f.state().journal.phase,'manual-recovery-required');
});
test('protection loss retains nonterminal evidence and never rolls back unprotected',async()=>{
 const f=fixture({lose:true});await assert.rejects(coordinateInstalledUpdate(f.adapter,approved),/protection lost/);
 assert.equal(f.state().journal.phase,'candidate-selected');assert.equal(f.state().pointer,candidate);
});
test('interrupted switch recovers previous without starting candidate',async()=>{
 for(const phase of ['switching','candidate-selected','candidate-ready','rollback-required','previous-selected','previous-ready']){
  const f=fixture({phase,pointer:candidate});assert.equal((await coordinateInstalledUpdate(f.adapter,{...approved,recover:true})).status,'rolled-back');
  assert.ok(!f.events.includes('start:'+candidate));
 }
});
test('uncertain operational commit never triggers blind rollback',async()=>{
 const f=fixture({failCommit:true});await assert.rejects(coordinateInstalledUpdate(f.adapter,approved),/uncertain commit/);
 assert.equal(f.state().pointer,candidate);assert.equal(f.state().journal.phase,'manual-recovery-required');
 await assert.rejects(coordinateInstalledUpdate(f.adapter,{...approved,recover:true}),/authenticated review/);
});
test('missing approval and interrupted non-recovery request are rejected without writes',async()=>{
 const f=fixture({phase:'candidate-selected',pointer:candidate});
 await assert.rejects(coordinateInstalledUpdate(f.adapter),/authorization/);
 await assert.rejects(coordinateInstalledUpdate(f.adapter,approved),/requires recovery/);
 assert.deepEqual(f.events,[]);
});

test('lost committing acknowledgement never starts automatic rollback',async()=>{
 const f=fixture();const append=f.adapter.appendJournal;
 f.adapter.appendJournal=async(before,next)=>{
  if(next.phase==='committing')throw Error('commit journal acknowledgement lost');
  return append(before,next);
 };
 await assert.rejects(coordinateInstalledUpdate(f.adapter,approved),/acknowledgement lost/);
 assert.equal(f.state().pointer,candidate);
 assert.equal(f.state().journal.phase,'manual-recovery-required');
 assert.equal(f.events.filter(x=>x==='stop').length,1);
 assert.ok(!f.events.includes('rollback-required'));
});
test('terminal commit with a changed selected pointer is not success or rollback authorization',async()=>{
 const f=fixture();const commit=f.adapter.commitOperational;let committed=false;
 f.adapter.commitOperational=async(...args)=>{const result=await commit(...args);committed=true;return result;};
 const selected=f.adapter.selectedDigest;
 f.adapter.selectedDigest=async()=>committed?old:selected();
 await assert.rejects(coordinateInstalledUpdate(f.adapter,approved),/selection changed/);
 assert.equal(f.events.filter(x=>x==='stop').length,1);
 assert.ok(!f.events.includes('rollback-required'));
});
test('terminal evidence changed during post-commit verification never reports success',async()=>{
 const f=fixture();const read=f.adapter.readJournal;let terminalReads=0;
 f.adapter.readJournal=async()=>{const j=await read();if(j.phase==='completed'&&++terminalReads>1)return {...j,phase:'rolled-back'};return j;};
 await assert.rejects(coordinateInstalledUpdate(f.adapter,approved),/completion evidence changed/);
 assert.ok(!f.events.includes('rollback-required'));
});

test('candidate recovery callback runs before journal verification, not after commit uncertainty',async()=>{
 const f=fixture({failCandidate:true});let calls=0;
 f.adapter.prepareRollback=async j=>{calls++;assert.equal(j.phase,'candidate-selected');return true;};
 assert.equal((await coordinateInstalledUpdate(f.adapter,approved)).status,'rolled-back');assert.equal(calls,1);
 const u=fixture({failCommit:true});u.adapter.prepareRollback=async()=>assert.fail('uncertain commit');
 await assert.rejects(coordinateInstalledUpdate(u.adapter,approved),/uncertain commit/);
});

test('candidate startup failure with uncertain process exit never reverses pointer',async()=>{
 const f=fixture();
 let uncertain=false;
 f.adapter.startProtected=async()=>{uncertain=true;throw Error('Protected process authentication failed and shutdown is unconfirmed.');};
 f.adapter.stopAndVerify=async()=>!uncertain;
 await assert.rejects(coordinateInstalledUpdate(f.adapter,approved),/shutdown unconfirmed/);
 assert.equal(f.state().pointer,candidate);
 assert.equal(f.state().journal.phase,'manual-recovery-required');
 assert.ok(!f.events.includes('rollback-required'));
});
test('previous version startup failure retains manual recovery instead of claiming rollback success',async()=>{
 const f=fixture({failCandidate:true});
 const start=f.adapter.startProtected;
 f.adapter.startProtected=async target=>{if(target===old)throw Error('Previous readiness unavailable.');return start(target);};
 await assert.rejects(coordinateInstalledUpdate(f.adapter,approved),/Previous readiness unavailable/);
 assert.equal(f.state().pointer,old);
 assert.equal(f.state().journal.phase,'manual-recovery-required');
 assert.ok(!f.events.includes('rolled-back'));
});

test('authenticated prepared-state recovery starts only the previous version',async()=>{
 const f=fixture();
 await assert.rejects(coordinateInstalledUpdate(f.adapter,{...approved,recover:true}),/authenticated recovery/);
 assert.deepEqual(f.events,[]);
 assert.equal((await coordinateInstalledUpdate(f.adapter,{...approved,recover:true,recoverPrepared:true})).status,'rolled-back');
 assert.ok(!f.events.includes('start:'+candidate));
 assert.ok(!f.events.includes('switching'));
 assert.equal(f.state().pointer,old);
});
test('prepared-state recovery rejects an unexpected selected candidate without mutation',async()=>{
 const f=fixture({pointer:candidate});
 await assert.rejects(coordinateInstalledUpdate(f.adapter,{...approved,recover:true,recoverPrepared:true}),/pointer mismatch/);
 assert.deepEqual(f.events,[]);
});
