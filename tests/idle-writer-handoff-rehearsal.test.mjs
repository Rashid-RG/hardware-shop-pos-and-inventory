import test from 'node:test';
import assert from 'node:assert/strict';
import {rehearseIdleWriterHandoff} from '../scripts/idle-writer-handoff-rehearsal.mjs';
const owner={pid:77,started:'2026-12-07 01:00:00+00',database:'hardware_pos_ars',databaseOid:'678'};
function fixture(){
 const locks=new Set([1,2,3]),released=[],controller=new AbortController(),options={};
 const client={query:async(sql,args)=>{
  if(sql.includes('AS locks FROM pg_stat_activity')&&sql.includes('count(DISTINCT'))return {rows:[{...owner,database_oid:owner.databaseOid,locks:locks.size}]};
  if(sql.includes('ARRAY(SELECT objid::int'))return {rows:[{...owner,...options.identity,locks:[...locks].sort()}]};
  if(sql.includes('pg_advisory_unlock')){const id=args[1];released.push(id);if(options.failRelease===id)return {rows:[{released:false}]};const ok=locks.delete(id);if(options.loseWriter)locks.delete(1);if(options.abortOnRelease)controller.abort();return {rows:[{released:ok}]};}
  if(sql.includes('pg_stat_clear_snapshot()'))return {rows:[]};
  if(sql.includes('AS visible'))return {rows:[{visible:!options.hidden,quiet:!options.busy}]};
  throw Error('Unexpected SQL: '+sql);
 }};
 const input={signal:controller.signal,assertLocal:async()=>!options.localLost,observe:async()=>true};
 return {client,locks,released,controller,options,input};
}
test('handoff releases transition locks in order but retains writer and never authorizes billing',async()=>{
 const f=fixture(),r=await rehearseIdleWriterHandoff(f.client,owner,f.input);
 assert.deepEqual(f.released,[3,2]);assert.deepEqual([...f.locks],[1]);assert.equal(r.writerRetained,true);
 for(const key of ['startupAllowed','recoveryAllowed','operationalReady','businessTrafficAllowed','automaticReplayAllowed'])assert.equal(r[key],false);
});
test('writer loss and unconfirmed release fail before observation',async()=>{
 for(const options of [{loseWriter:true},{failRelease:3},{failRelease:2},{abortOnRelease:true}]){
  const f=fixture();Object.assign(f.options,options);let observed=false;f.input.observe=async()=>{observed=true;return true;};
  await assert.rejects(rehearseIdleWriterHandoff(f.client,owner,f.input));assert.equal(observed,false);
 }
});
test('wrong backend, competing session, unavailable visibility or local protection blocks release',async()=>{
 for(const options of [{identity:{pid:99}},{busy:true},{hidden:true},{localLost:true}]){
  const f=fixture();Object.assign(f.options,options);await assert.rejects(rehearseIdleWriterHandoff(f.client,owner,f.input));assert.deepEqual(f.released,[]);
 }
});
test('writer ownership rechecked after durable observation',async()=>{
 const f=fixture();f.input.observe=async()=>{f.locks.delete(1);return true;};
 await assert.rejects(rehearseIdleWriterHandoff(f.client,owner,f.input),/ownership differs/);
});
test('failed evidence retention does not complete handoff',async()=>{
 const f=fixture();f.input.observe=async()=>false;
 await assert.rejects(rehearseIdleWriterHandoff(f.client,owner,f.input),/not retained/);
});
