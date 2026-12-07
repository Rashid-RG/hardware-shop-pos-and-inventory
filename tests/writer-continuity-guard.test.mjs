import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {establishWriterContinuity} from '../scripts/writer-continuity-guard.mjs';
const expected={database:'hardware_pos_ars',databaseOid:'123',systemIdentifier:'456'};
function fixture(){
 const flags={writer:true,gate:true,local:true,shared:false},calls=[];
 function session(pid){
  const c=new EventEmitter();
  c.connect=async()=>{calls.push('connect:'+pid);};
  c.end=async()=>{calls.push('close:'+pid);c.emit('end');};
  c.query=async(sql,args)=>{
   if(sql.includes('CROSS JOIN pg_control_system()'))return {rows:[{pid:c.pid??pid,started:'2026-12-07 01:00:00+00',...expected,...c.identity}]};
   if(sql.includes('pg_try_advisory_lock_shared')){calls.push('gate');flags.shared=flags.gate;if(flags.loseWriterOnGate)flags.writer=false;return {rows:[{acquired:flags.gate}]};}
   if(sql.includes('AS owned'))return {rows:[{owned:args[1]===1?flags.writer:flags.shared}]};
   throw Error('Unexpected SQL: '+sql);
  };return c;
 }
 const writer=session(10),guardian=session(20);
 const input={writer,guardian,expected,assertLocal:async()=>flags.local};
 return {input,writer,guardian,flags,calls};
}
test('independent guardian retains shared gate after original writer loss',async()=>{
 const f=fixture(),guard=await establishWriterContinuity(f.input);
 assert.equal(guard.previous.pid,10);assert.equal(guard.owner.pid,20);
 f.flags.writer=false;assert.equal(await guard.assertContinuous(),true);
 await guard.close();await assert.rejects(guard.assertContinuous());
 assert.deepEqual(f.calls,['connect:20','gate','close:20']);
});
test('writer loss during guard acquisition is rejected',async()=>{
 const f=fixture();f.flags.loseWriterOnGate=true;
 await assert.rejects(establishWriterContinuity(f.input));assert.equal(f.calls.at(-1),'close:20');
});
test('wrong database and gate conflict never establish continuity',async()=>{
 for(const mode of ['identity','gate']){
  const f=fixture();if(mode==='identity')f.guardian.identity={databaseOid:'999'};else f.flags.gate=false;
  await assert.rejects(establishWriterContinuity(f.input));assert.equal(f.calls.at(-1),'close:20');
 }
});
test('guardian error or end permanently invalidates proof',async()=>{
 for(const event of ['error','end']){
  const f=fixture(),guard=await establishWriterContinuity(f.input);
  f.guardian.emit(event,Error('disconnected'));await assert.rejects(guard.assertContinuous());
  await assert.rejects(guard.assertContinuous());await guard.close();
 }
});
test('changed backend, missing lock or local evidence failure cannot recover continuity',async()=>{
 for(const mode of ['pid','lock','local']){
  const f=fixture(),guard=await establishWriterContinuity(f.input);
  if(mode==='pid')f.guardian.pid=99;if(mode==='lock')f.flags.shared=false;if(mode==='local')f.flags.local=false;
  await assert.rejects(guard.assertContinuous());
  f.guardian.pid=20;f.flags.shared=true;f.flags.local=true;await assert.rejects(guard.assertContinuous());await guard.close();
 }
});
test('reject same client or pooled guardian before connection',async()=>{
 for(const mode of ['same','pool']){
  const f=fixture();if(mode==='same')f.input.guardian=f.writer;else f.guardian.release=()=>{};
  await assert.rejects(establishWriterContinuity(f.input));assert.deepEqual(f.calls,[]);
 }
});
