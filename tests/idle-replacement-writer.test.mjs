import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {withIdleReplacementWriter} from '../scripts/idle-replacement-writer.mjs';
const digest='a'.repeat(64),expected={database:'hardware_pos_ars',systemIdentifier:'12345',databaseOid:'678'};
const blocked={startupAllowed:false,recoveryAllowed:false,operationalReady:false,accountingVerified:false,automaticReplayAllowed:false};
const preparation={state:'idle-preparation-verified',incidentDigest:digest,baselineDigest:digest,hydrationReceiptDigest:digest,...blocked};
function fixture(){
 const client=new EventEmitter(),calls=[],locks=new Set(),options={};
 client.connect=async()=>{calls.push('connect');};
 client.end=async()=>{calls.push('end');locks.clear();client.emit('end');};
 client.query=async(sql,args)=>{
  if(sql.includes('pg_control_system()'))return {rows:[{...expected,...options.identity}]};
  if(sql.includes('pg_try_advisory_lock')){const id=args[1];calls.push('lock:'+id);if(options.blockLock===id)return {rows:[{acquired:false}]};locks.add(id);return {rows:[{acquired:true}]};}
  if(sql.includes('ARRAY(SELECT objid::int'))return {rows:[{pid:77,started:'2026-12-07 01:00:00+00',database:expected.database,databaseOid:expected.databaseOid,locks:[...locks].sort()}]};
  if(sql.includes('pg_advisory_unlock')){const id=args[1];calls.push('unlock:'+id);return {rows:[{released:locks.delete(id)}]};}
  if(sql.includes('AS locks FROM pg_stat_activity'))return {rows:[{pid:77,started:'2026-12-07 01:00:00+00',database:expected.database,database_oid:expected.databaseOid,locks:locks.size}]};
  if(sql.includes('FROM pg_tables'))return {rows:[{schemaname:'public',tablename:'products'}]};
  if(sql.includes('AS busy'))return {rows:[{busy:!!options.busy}]};
  if(sql.includes('AS visible'))return {rows:[{visible:true,quiet:!options.busy}]};
  if(sql.includes('count(DISTINCT c.oid)'))return {rows:[{count:1}]};
  if(sql==='BEGIN'||sql==='ROLLBACK'||sql.startsWith('SET LOCAL')||sql.startsWith('LOCK TABLE')||sql.includes('pg_stat_clear_snapshot()'))return {rows:[]};
  throw Error('Unexpected SQL: '+sql);
 };
 const input={client,previousClient:{},expected,preparation,assertLocal:async()=>!options.localLost,reconstruct:async(_client,verify)=>{
  calls.push('reconstruct');await verify();
  return {state:{products:[]},observation:{state:'hydration-state-reconstruction-verified',queryCount:18,stateReconstructed:true,observationVersion:2,observationDigest:digest,applicationHydrated:false,...blocked}};
 },observe:async scope=>{calls.push('observe');await scope.assertActive();return true;}};
 return {client,input,calls,locks,options};
}
test('fresh writer holds gate, writer and transaction fence through protected reconstruction',async()=>{
 const f=fixture(),result=await withIdleReplacementWriter(f.input);
 assert.equal(result.state,'replacement-writer-observed');
 assert.deepEqual(f.calls,['connect','lock:2','lock:1','lock:3','reconstruct','observe','end']);
 for(const key of Object.keys(blocked))assert.equal(result[key],false);
 assert.equal(f.locks.size,0);
});
test('competing writer, surviving transaction and wrong database fail without reconstruction',async()=>{
 for(const change of [{blockLock:2},{blockLock:1},{blockLock:3},{identity:{databaseOid:'999'}},{busy:true}]){
  const f=fixture();Object.assign(f.options,change);await assert.rejects(withIdleReplacementWriter(f.input));assert.ok(!f.calls.includes('reconstruct'));assert.equal(f.calls.at(-1),'end');assert.equal(f.locks.size,0);
 }
});
test('loss of candidate session during reconstruction fails closed and closes candidate',async()=>{
 const f=fixture(),rebuild=f.input.reconstruct;
 f.input.reconstruct=async(...args)=>{const value=await rebuild(...args);f.client.emit('error',Error('Connection lost'));return value;};
 await assert.rejects(withIdleReplacementWriter(f.input));assert.ok(!f.calls.includes('observe'));assert.equal(f.calls.at(-1),'end');
});
test('local evidence change or lost lock during observation cannot complete',async()=>{
 for(const reason of ['local','lock']){
  const f=fixture();f.input.observe=async()=>{if(reason==='local')f.options.localLost=true;else f.locks.delete(3);return true;};
  await assert.rejects(withIdleReplacementWriter(f.input));assert.equal(f.calls.at(-1),'end');
 }
});
test('rejects previous writer, pooled client and unverified preparation without connection',async()=>{
 for(const change of ['previous','pooled','preparation']){
  const f=fixture();
  if(change==='previous')f.input.previousClient=f.client;
  if(change==='pooled')f.client.release=()=>{};
  if(change==='preparation')f.input.preparation={...preparation,operationalReady:true};
  await assert.rejects(withIdleReplacementWriter(f.input));assert.deepEqual(f.calls,[]);
 }
});
test('integrated candidate rehearses handoff and closes with billing still blocked',async()=>{
 const f=fixture();
 f.input.observeHandoff=async proof=>{f.calls.push('handoff');assert.deepEqual([...f.locks],[1]);assert.equal(proof.businessTrafficAllowed,false);return true;};
 const result=await withIdleReplacementWriter(f.input);
 assert.equal(result.handoffRehearsed,true);assert.equal(result.writerRetainedDuringHandoff,true);
 assert.deepEqual(f.calls,['connect','lock:2','lock:1','lock:3','reconstruct','observe','unlock:3','unlock:2','handoff','end']);
 assert.equal(f.locks.size,0);assert.equal(result.operationalReady,false);
});
test('integrated handoff loss closes candidate and refuses successful completion',async()=>{
 const f=fixture();
 f.input.observeHandoff=async()=>{f.locks.delete(1);return true;};
 await assert.rejects(withIdleReplacementWriter(f.input),/ownership differs/);
 assert.equal(f.calls.at(-1),'end');assert.equal(f.locks.size,0);
});
