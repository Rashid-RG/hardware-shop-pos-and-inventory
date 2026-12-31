import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import {EventEmitter} from 'node:events';
const source=readFileSync(new URL('../backend/transactionFence.ts',import.meta.url),'utf8');
const {installTransactionFence}=await import('data:text/javascript;base64,'+Buffer.from(transformSync(source,{loader:'ts',format:'esm'}).code).toString('base64'));
function fixture(beginActivity,prepareCommitEvidence,readOnlyScope){
 const pool=new EventEmitter(), calls=[], released=[];
 const flags={admission:false,check:false,commit:false,rollback:false,wrongCommand:false,fenceLost:false};
 const client={query:async sql=>{
   calls.push(sql);
   if((sql==='COMMIT'&&flags.commit)||(sql==='ROLLBACK'&&flags.rollback))throw Error('connection failure');
   return {command:sql==='COMMIT'&&flags.wrongCommand?'ROLLBACK':sql};
 },release:err=>released.push(err)};
 pool.connect=callback=>{client.release=err=>released.push(err);if(callback){callback(undefined,client);return;}return Promise.resolve(client);};
 installTransactionFence(pool,async()=>{calls.push('check');if(flags.check)throw Error('lost');},async()=>{calls.push('fence');if(flags.admission)throw Error('lost');},async()=>{if(flags.fenceLost)throw Error('Transaction fence ownership not verified');},beginActivity,prepareCommitEvidence,readOnlyScope);
 pool.emit('connect',client);pool.emit('acquire',client);
 return {client,flags,calls,released,pool};
}
test('normal transaction returns clean session',async()=>{
 const {client,calls,released,pool}=fixture();
 await pool.connect();
 await client.query('BEGIN');await client.query('SELECT 1');await client.query('COMMIT');client.release();
 assert.deepEqual(calls,['BEGIN','fence','SELECT 1','check','COMMIT']);
 assert.deepEqual(released,[undefined]);
});
test('failed admission rolls back; nested or unadmitted boundaries rejected',async()=>{
 const {client,flags,calls,released,pool}=fixture();
 await pool.connect();
 flags.admission=true;
 await assert.rejects(client.query('BEGIN'),/lost/);
 assert.deepEqual(calls,['BEGIN','fence','ROLLBACK']);
 await assert.rejects(client.query('COMMIT'),/without admitted/);
 flags.admission=false;await client.query('BEGIN');
 await assert.rejects(client.query('BEGIN'),/Nested/);
 await client.query('ROLLBACK');client.release();
 assert.deepEqual(released,[undefined]);
});
test('unfinished or ambiguous sessions are destroyed',async()=>{
 for(const scenario of ['unfinished','commit','rollback','wrongCommand','check']){
  const {client,flags,released,pool}=fixture();
  await pool.connect();
  await client.query('BEGIN');
  if(scenario==='commit'||scenario==='wrongCommand'||scenario==='check'){flags[scenario]=true;await assert.rejects(client.query('COMMIT'));}
  if(scenario==='rollback'){flags.rollback=true;await assert.rejects(client.query('ROLLBACK'));}
  client.release();assert.deepEqual(released,[true],scenario);
 }
});

test('callback checkout exposes protected release after acquisition',async()=>{
 const {client,pool,released}=fixture();
 await new Promise((resolve,reject)=>pool.connect((err,c,release)=>{
  if(err)return reject(err);
  c.query('BEGIN').then(()=>{release();resolve();},reject);
 }));
 assert.deepEqual(released,[true]);
});

test('repeatable read snapshot is admitted and commits without losing its isolation',async()=>{
 const {client,pool,calls,released}=fixture();
 await pool.connect();
 await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 await client.query('SELECT 1');
 await client.query('COMMIT');
 client.release();
 assert.deepEqual(calls,['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY','fence','SELECT 1','check','COMMIT']);
 assert.deepEqual(released,[undefined]);
});

test('checked out clients cannot perform unfenced reads, writes or alternate transaction boundaries',async()=>{
 const {client,pool,calls}=fixture();await pool.connect();
 await assert.rejects(client.query('INSERT INTO sales VALUES (1)'),/admitted fenced/);
 await assert.rejects(client.query({text:'SELECT 1'}),/admitted fenced/);
 assert.deepEqual(calls,[]);
 await client.query('BEGIN');
 await assert.rejects(client.query('END'),/Unsupported transaction boundary/);
 await assert.rejects(client.query({text:'COMMIT'}),/Unsupported transaction boundary/);
 await client.query('ROLLBACK');
 await assert.rejects(client.query('UPDATE sales SET amount=2'),/admitted fenced/);
 assert.deepEqual(calls,['BEGIN','fence','ROLLBACK']);
 client.release();
});
test('no statement can race with admission or commit checks',async()=>{
 const pool=new EventEmitter(),calls=[];
 let admit,commit;
 const admission=new Promise(resolve=>{admit=resolve;}),commitCheck=new Promise(resolve=>{commit=resolve;});
 const client={query:async sql=>{calls.push(sql);return {command:sql};},release:()=>{}};
 pool.connect=()=>Promise.resolve(client);
 let saved;
 installTransactionFence(pool,()=>commitCheck,async c=>{saved=c;await c.query('FENCE');await admission;},async()=>{});pool.emit('connect',client);await pool.connect();
 const begin=client.query('BEGIN');
 await assert.rejects(client.query('UPDATE products SET stock=0'),/admitted fenced/);
 admit();await begin;
 await assert.rejects(saved.query('UNAUTHORIZED'),/scope expired/);
 const finish=client.query('COMMIT');
 await assert.rejects(client.query('DELETE FROM products'),/admitted fenced/);
 await assert.rejects(client.query('ROLLBACK'),/boundary already in progress/);
 commit();await finish;
 assert.deepEqual(calls,['BEGIN','FENCE','COMMIT']);client.release();
});

test('missing transaction-local fence blocks COMMIT before writer verification',async()=>{
 const {client,pool,flags,calls,released}=fixture();await pool.connect();await client.query('BEGIN');flags.fenceLost=true;
 await assert.rejects(client.query('COMMIT'),/fence ownership not verified/);
 assert.deepEqual(calls,['BEGIN','fence']);await client.query('ROLLBACK');client.release();assert.deepEqual(released,[undefined]);
});

test('durable desktop activity covers checkout until verified pool release',async()=>{
 const observed=[];const {pool,client}=fixture(()=>{observed.push('busy');return settled=>observed.push(settled);});
 await pool.connect();assert.deepEqual(observed,['busy']);
 await client.query('BEGIN');await client.query('COMMIT');client.release();
 assert.deepEqual(observed,['busy',true]);
});
test('uncertain transaction release remains unsettled; failed admission never permits SQL',async()=>{
 const observed=[];const {pool,client}=fixture(()=>{observed.push('busy');return settled=>observed.push(settled);});
 await pool.connect();await client.query('BEGIN');client.release();assert.deepEqual(observed,['busy',false]);
 const failed=fixture(()=>{throw Error('Cannot persist busy checkpoint');});
 await assert.rejects(failed.pool.connect(),/Cannot persist busy checkpoint/);
 assert.deepEqual(failed.released,[true]);assert.deepEqual(failed.calls,[]);
});

test('commit evidence must be durable before COMMIT and acknowledged only on success',async()=>{
 const events=[];
 const {client,pool,calls,flags}=fixture(undefined,async()=>{events.push('intent');return ()=>events.push('ack');});
 await pool.connect();await client.query('BEGIN');await client.query('COMMIT');client.release();
 assert.deepEqual(events,['intent','ack']);
 assert.deepEqual(calls,['BEGIN','fence','check','COMMIT']);
 await pool.connect();await client.query('BEGIN');flags.commit=true;
 await assert.rejects(client.query('COMMIT'));client.release();
 assert.deepEqual(events,['intent','ack','intent']);
});
test('failed durable evidence prevents COMMIT, and writer rejection never acknowledges it',async()=>{
 const first=fixture(undefined,async()=>{throw Error('evidence unavailable');});
 await first.pool.connect();await first.client.query('BEGIN');
 await assert.rejects(first.client.query('COMMIT'),/evidence unavailable/);
 assert.deepEqual(first.calls,['BEGIN','fence']);await first.client.query('ROLLBACK');first.client.release();
 let ack=0;const second=fixture(undefined,async()=>()=>ack++);
 await second.pool.connect();await second.client.query('BEGIN');second.flags.check=true;
 await assert.rejects(second.client.query('COMMIT'),/lost/);
 assert.equal(ack,0);assert.deepEqual(second.calls,['BEGIN','fence','check']);
 await second.client.query('ROLLBACK');second.client.release();
});

test('audited desktop reads use a PostgreSQL read-only transaction while ordinary writes retain the normal fence',async()=>{
 let read=true;
 const events=[];
 const {pool,client,calls}=fixture(()=>settled=>events.push(settled),undefined,()=>read);
 await pool.connect();await client.query('BEGIN');await client.query('SELECT 1');
 await assert.rejects(client.query('SET TRANSACTION READ WRITE'),/cannot change transaction mode/);
 await client.query('COMMIT');client.release();
 assert.deepEqual(calls,['BEGIN READ ONLY','fence','SELECT 1','check','COMMIT']);
 assert.deepEqual(events,[true]);
 read=false;
 await pool.connect();await client.query('BEGIN');await client.query('INSERT INTO customers VALUES (1)');await client.query('COMMIT');client.release();
 assert.deepEqual(calls.slice(-5),['BEGIN','fence','INSERT INTO customers VALUES (1)','check','COMMIT']);
 assert.deepEqual(events,[true,true]);
});
test('an uncertain database operation in an audited read scope still prevents normal settlement',async()=>{
 const events=[];
 const {pool,client,flags}=fixture(()=>settled=>events.push(settled),undefined,()=>true);
 await pool.connect();await client.query('BEGIN');flags.commit=true;
 await assert.rejects(client.query('COMMIT'));
 client.release();
 assert.deepEqual(events,[false]);
});

test('report and reminder repeatable reads retain isolation, writer protection and audited read restrictions',async()=>{
 for(const readOnly of [true,false]){
  const {client,pool,calls,flags,released}=fixture(undefined,undefined,()=>readOnly);
  await pool.connect();
  await assert.rejects(client.query('BEGIN ISOLATION LEVEL REPEATABLE READ; COMMIT'));
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  assert.equal(calls[0],'BEGIN ISOLATION LEVEL REPEATABLE READ'+(readOnly?' READ ONLY':''));
  assert.equal(calls[1],'fence');
  if(readOnly)await assert.rejects(client.query('SET TRANSACTION READ WRITE'));
  flags.fenceLost=true;
  await assert.rejects(client.query('COMMIT'),/fence ownership/);
  await client.query('ROLLBACK');client.release();
  assert.equal(calls.includes('COMMIT'),false);assert.deepEqual(released,[undefined]);
 }
});

test('lost COMMIT reply requires affirmative independent evidence and never repeats COMMIT',async()=>{
 for(const confirmed of [true,false,undefined]){
  let acknowledgements=0;
  const acknowledge=()=>{acknowledgements++;};
  acknowledge.verifyLostCommit=async()=>confirmed;
  const {client,pool,flags,released,calls}=fixture(undefined,async()=>acknowledge);
  await pool.connect();await client.query('BEGIN');flags.commit=true;
  if(confirmed)assert.equal((await client.query('COMMIT')).command,'COMMIT');
  else await assert.rejects(client.query('COMMIT'),/connection failure/);
  client.release();
  assert.equal(acknowledgements,confirmed?1:0);
  assert.equal(calls.filter(sql=>sql==='COMMIT').length,1);
  assert.deepEqual(released,[true]);
 }
});

test('confirmed database abort retires the connection and cannot report a successful write',async()=>{
 const completed=[];
 const ack=()=>assert.fail('abort cannot acknowledge a commit');
 ack.verifyLostCommit=async()=>'aborted';
 const {client,pool,flags,released,calls}=fixture(()=>ok=>completed.push(ok),async()=>ack);
 await pool.connect();await client.query('BEGIN');flags.commit=true;
 await assert.rejects(client.query('COMMIT'),/connection failure/);
 await client.query('ROLLBACK');
 await assert.rejects(client.query('BEGIN'),/Retired/);
 client.release();
 assert.deepEqual(completed,[true]);
 assert.deepEqual(released,[true]);
 assert.deepEqual(calls,['BEGIN','fence','check','COMMIT']);
});
