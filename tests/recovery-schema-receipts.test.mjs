import test from 'node:test';
import assert from 'node:assert/strict';
import {appendSchemaTransactionReceipt,observeSchemaTransactionReceipts} from '../scripts/writer-loss-cold-start.mjs';
const h=c=>c.repeat(64);
const binding={attemptDigest:h('a'),coldDigest:h('b'),pid:123,receiptVersion:2,completedStages:0,pendingStage:1,intents:[h('c')]};
function client(){
 let present=false;const rows=[],sql=[];
 return {rows,sql,async query(q,p){
  sql.push(q);
  if(q.startsWith('SELECT EXISTS'))return {rows:[{present}]};
  if(q.startsWith('SELECT c.relkind'))return {rows:[{relkind:'r',relpersistence:'p',relhastriggers:false,relhasrules:false,relrowsecurity:false,relforcerowsecurity:false}]};
  if(q.startsWith('CREATE SCHEMA')){present=true;return {};}
  if(q.startsWith('CREATE TABLE')||q.startsWith('LOCK TABLE'))return {};
  if(q.startsWith('SELECT stage'))return {rows:[...rows]};
  if(q.startsWith('INSERT')){rows.push({stage:p[0],attempt_digest:p[1],cold_digest:p[2],intent_digest:p[3],process_id:p[4]});return {rowCount:1};}
  throw Error('unexpected SQL');
 }};
}
test('database receipt observes committed intent without allowing replay',async()=>{
 const c=client();
 const before=await observeSchemaTransactionReceipts(c,binding);
 assert.equal(before.committedStages,0);assert.equal(before.automaticReplayAllowed,false);
 await appendSchemaTransactionReceipt(c,binding,1);
 const after=await observeSchemaTransactionReceipts(c,binding);
 assert.equal(after.committedStages,1);assert.equal(after.pendingCommitObserved,true);assert.equal(after.automaticReplayAllowed,false);
 assert.notEqual(after.receiptDigest,before.receiptDigest);
 await assert.rejects(appendSchemaTransactionReceipt(c,binding,1),/existing schema receipt/);
 await assert.rejects(observeSchemaTransactionReceipts(c,{...binding,intents:[h('d')]}),/chain differs/);
 const next={...binding,completedStages:1,pendingStage:2,intents:[h('c'),h('d')]};
 await appendSchemaTransactionReceipt(c,next,2);
 assert.equal((await observeSchemaTransactionReceipts(c,next)).committedStages,2);
 await assert.rejects(observeSchemaTransactionReceipts(client(),next),/conflict/);
 assert.equal((await observeSchemaTransactionReceipts(c,null)).state,'legacy-unavailable');
});

test('receipt format distinguishes legacy 20-stage and new 21-stage coverage',async()=>{
 const c=client();
 for(let n=1;n<=21;n++){
  const b={...binding,completedStages:n-1,pendingStage:n,intents:Array.from({length:n},()=>h('c'))};
  await appendSchemaTransactionReceipt(c,b,n);
  const result=await observeSchemaTransactionReceipts(c,b);
  assert.equal(result.committedStages,n);assert.equal(result.totalStages,21);
 }
 await assert.rejects(observeSchemaTransactionReceipts(c,{...binding,receiptVersion:1,completedStages:20,pendingStage:21,intents:Array(20).fill(h('c'))}),/chain differs/);
});
