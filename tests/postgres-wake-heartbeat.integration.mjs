// No ERP configuration, business tables, or Windows installation. Each test
// uses only its own loopback fixture connection and session advisory lock.
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {confirmRegisteredIdleWriterHeartbeat,createWriterReadSingleFlight} from '../scripts/writer-heartbeat-recheck.mjs';

const url=new URL(process.env.DATABASE_URL||'postgresql://invalid/invalid');
if(url.protocol!=='postgresql:'||url.hostname!=='127.0.0.1'||url.pathname!=='/hardware_pos_ci'||url.search||url.hash)
 throw Error('Disposable loopback hardware_pos_ci required.');
const lockClass=7130145;
async function writer(t){
 const client=new pg.Client({connectionString:url.href,query_timeout:5000,connectionTimeoutMillis:5000});
 await client.connect();
 t.after(()=>client.end());
 const pid=client.processID;
 const keys=[lockClass,pid];
 const lock=await client.query('SELECT pg_try_advisory_lock($1::int,$2::int) AS owned',keys);
 assert.equal(lock.rows[0].owned,true);
 const probe=async()=>{
  const {rows}=await client.query(`SELECT pg_backend_pid() AS backend, EXISTS (
   SELECT 1 FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid() AND granted
   AND classid=$1::oid AND objid=$2::oid AND objsubid=2 AND mode='ExclusiveLock'
  ) AS owned`,keys);
  assert.equal(rows[0].backend,pid);
  return rows[0].owned;
 };
 return {client,probe,keys};
}
const options=()=>({lastVerifiedAt:Date.now()-60000,eligible:()=>true,idleCheckpoint:()=>'e'.repeat(64),activityEpoch:()=>0n});

test('a real timed-out PostgreSQL read at wake recovers on the original backend only', {timeout:30000},async t=>{
 const {client,probe}=await writer(t);
 const run=createWriterReadSingleFlight();
 let paused=false,attempts=0,timeouts=0;
 const check=()=>confirmRegisteredIdleWriterHeartbeat(async()=>{
  assert.equal(paused,true);
  if(++attempts===1){
   try{await client.query('SELECT pg_sleep(5.4)');}
   catch(e){assert.equal(e.message,'Query read timeout');timeouts++;throw e;}
  }
  return probe();
 },{...options(),onRetry:()=>{paused=true;}});
 const watchdog=run(client,check);
 const foreground=run(client,check);
 assert.equal(watchdog,foreground);
 assert.equal(await foreground,true);
 assert.equal(timeouts,1);
 assert.equal(attempts,2);
 assert.equal(run.pending(client),false);
});

test('a delayed response cannot recreate a released lock or accept a different owner', {timeout:15000},async t=>{
 const {client,probe,keys}=await writer(t);
 const other=await writer(t);
 let reads=0;
 const result=await confirmRegisteredIdleWriterHeartbeat(async()=>{
  if(++reads===1){
   await client.query({text:'SELECT pg_sleep(0.5)',query_timeout:100});
   assert.fail('Expected a delayed query');
  }
  return probe();
 },{...options(),onRetry:()=>{},wait:async()=>{
  assert.ok((await client.query('SELECT pg_advisory_unlock($1::int,$2::int) AS released',keys)).rows[0].released);
  assert.ok((await other.client.query('SELECT pg_try_advisory_lock($1::int,$2::int) AS owned',keys)).rows[0].owned);
 }});
 assert.equal(result,false);
 assert.equal(reads,2);
 assert.equal(await probe(),false);
});
