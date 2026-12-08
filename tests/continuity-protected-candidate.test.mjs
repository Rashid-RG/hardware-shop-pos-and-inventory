import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {observeContinuityProtectedCandidate,transferLiveContinuityWriter} from '../scripts/continuity-protected-candidate.mjs';
const digest='a'.repeat(64),expected={database:'hardware_pos_ars',systemIdentifier:'123',databaseOid:'456'};
const guardian={pid:10,started:'2026-12-07 01:00:00+00'},previous={pid:20,started:guardian.started};
function fixture(){
 const calls=[],flags={},locks=new Set(),client=new EventEmitter();
 client.connect=async()=>{calls.push('connect');};
 client.end=async()=>{calls.push('end');locks.clear();};
 client.query=async(sql,args)=>{
  if(sql.includes('CROSS JOIN pg_control_system()'))return {rows:[{pid:30,started:guardian.started,...expected,...flags.identity}]};
  if(sql.includes(' AS witness'))return {rows:[{visible:!flags.hidden,quiet:!flags.busy,witness:!flags.noWitness}]};
  if(sql.includes('pg_stat_clear_snapshot()'))return {rows:[]};
  if(sql.includes('pg_try_advisory_lock')){calls.push('lock:'+args[1]);if(flags.block===args[1])return {rows:[{acquired:false}]};locks.add(args[1]);return {rows:[{acquired:true}]};}
  if(sql.includes(' AS locks')&&sql.includes('FROM pg_locks'))return {rows:[{locks:[...locks].sort((a,b)=>a-b)}]};
  if(sql.includes('pg_advisory_unlock')){calls.push('unlock:'+args[1]);return {rows:[{released:!flags.releaseFailed&&locks.delete(args[1])}]};}
  if(sql.includes('FROM pg_tables'))return {rows:[{schemaname:'public',tablename:'products'}]};
  if(sql.includes('count(DISTINCT c.oid)'))return {rows:[{count:flags.tableLost?0:1}]};
  if(sql==='BEGIN'||sql==='ROLLBACK'||sql.startsWith('SET LOCAL')||sql.startsWith('LOCK TABLE')){calls.push(sql);return {rows:[]};}
  throw Error('Unexpected SQL: '+sql);
 };
 const input={client,guardian,previous,expected,incidentDigest:digest,assertContinuous:async()=>!flags.continuityLost,assertLocal:async()=>!flags.localLost,reconstruct:async(_client,verify)=>{
  calls.push('reconstruct');await verify();
  return {state:{products:[]},observation:{state:'hydration-state-reconstruction-verified',queryCount:18,observationVersion:2,stateReconstructed:true,observationDigest:digest,applicationHydrated:false,startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false}};
 }};
 return {input,calls,flags,locks,client};
}
test('candidate checks surviving guardian, exclusive writer and fence, and closes without billing',async()=>{
 const f=fixture(),r=await observeContinuityProtectedCandidate(f.input);
 assert.equal(r.state,'continuity-candidate-observed');assert.equal(r.queryCount,18);
 for(const k of ['startupAllowed','recoveryAllowed','operationalReady','businessTrafficAllowed','automaticReplayAllowed'])assert.equal(r[k],false);
 assert.deepEqual(f.calls.filter(x=>x.startsWith('lock:')),['lock:1','lock:3']);
 assert.equal(f.calls.at(-2),'ROLLBACK');assert.equal(f.calls.at(-1),'end');assert.equal(f.locks.size,0);
});
test('foreign clients, missing guardian, invisible sessions and wrong database fail before reconstruction',async()=>{
 for(const bad of [{busy:true},{noWitness:true},{hidden:true},{identity:{databaseOid:'999'}},{identity:{pid:20}},{block:1},{block:3}]){
  const f=fixture();Object.assign(f.flags,bad);await assert.rejects(observeContinuityProtectedCandidate(f.input));assert.ok(!f.calls.includes('reconstruct'));assert.equal(f.calls.at(-1),'end');
 }
});
test('loss of continuity, table protection or local incident evidence aborts reconstruction',async()=>{
 for(const flag of ['continuityLost','localLost','tableLost']){
  const f=fixture(),original=f.input.reconstruct;f.input.reconstruct=async(...args)=>{const r=await original(...args);f.flags[flag]=true;return r;};
  await assert.rejects(observeContinuityProtectedCandidate(f.input));assert.equal(f.calls.at(-2),'ROLLBACK');assert.equal(f.calls.at(-1),'end');
 }
});
test('candidate connection failure and incomplete hydration fail closed',async()=>{
 for(const mode of ['connection','hydration']){
  const f=fixture(),original=f.input.reconstruct;
  f.input.reconstruct=async(...args)=>{const r=await original(...args);if(mode==='connection')f.client.emit('error',Error('lost'));else r.observation.queryCount=17;return r;};
  await assert.rejects(observeContinuityProtectedCandidate(f.input));assert.equal(f.calls.at(-1),'end');
 }
});

test('continuity handoff retains only the candidate writer while independent gate survives',async()=>{
 const f=fixture();
 f.input.observeHandoff=async(proof,verify)=>{
  assert.deepEqual([...f.locks],[1]);
  assert.equal(proof.writerRetained,true);assert.equal(proof.transactionFenceReleased,true);
  assert.equal(proof.businessTrafficAllowed,false);
  await verify();return true;
 };
 const r=await observeContinuityProtectedCandidate(f.input);
 assert.equal(r.handoffObserved,true);assert.equal(r.writerRetainedDuringHandoff,true);assert.equal(r.operationalReady,false);
 assert.equal(f.calls.at(-2),'unlock:3');assert.equal(f.calls.at(-1),'end');
});
test('failed fence release or evidence retention never reports handoff success',async()=>{
 for(const reason of ['release','receipt','writer','guardian']){
  const f=fixture();let observed=false;
  if(reason==='release')f.flags.releaseFailed=true;
  f.input.observeHandoff=async()=>{
   observed=true;
   if(reason==='receipt')return false;
   if(reason==='writer')f.locks.delete(1);
   if(reason==='guardian')f.flags.continuityLost=true;
   return true;
  };
  await assert.rejects(observeContinuityProtectedCandidate(f.input));
  assert.equal(observed,reason!=='release');assert.equal(f.calls.at(-1),'end');assert.equal(f.locks.size,0);
 }
});

test('live writer transfer rejects unregistered runtime before connecting',async()=>{
 const f=fixture();
 await assert.rejects(transferLiveContinuityWriter({...f.input,runtime:'not-a-registered-runtime'},()=>true),/awaits native acceptance/);
 assert.equal(f.calls.length,0);
});
