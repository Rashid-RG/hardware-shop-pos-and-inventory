import test from 'node:test';
import assert from 'node:assert/strict';
import {readCustomerChequeEmailSource} from '../backend/services/customerChequeEmailSource.mjs';
const j={shop_id:'s',customer_id:'c',source_id:'event'};
function fixture(path){
 const status=path.at(-1),row={id:'event',shop_id:'s',customer_id:'c',cheque_id:'cheque-1',status,next_status:status,day:'2026-12-10',received_day:'2026-12-10',due_day:'2026-12-10',amount:'100.00',customer_name:'Customer',evidence_ok:true};
 const history=path.map((next_status,i)=>({id:i===path.length-1?'event':'prior-'+i,previous_status:path[i-1]??null,next_status,day:row.day}));
 const calls=[];const c={async query(sql,args){calls.push({sql,args});return {rows:sql.startsWith('SELECT e.id')?[row]:history};}};
 return {c,row,history,calls};
}
test('all valid current cheque paths prepare only safe event fields',async()=>{
 for(const path of [['Received'],['Received','Deposited'],['Received','Deposited','Cleared'],['Received','Deposited','Bounced'],['Received','Returned'],['Received','Deposited','Returned'],['Received','Cancelled']]){
  const f=fixture(path),s=await readCustomerChequeEmailSource(f.c,j);
  assert.deepEqual(s,{eventId:'event',customerName:'Customer',status:path.at(-1),date:'2026-12-10',amount:100,reference:'cheque-1'});
  assert.deepEqual(f.calls[0].args,['s','c','event']);assert.match(f.calls[0].sql,/ars_gl_lines/);assert.match(f.calls[0].sql,/Invoice Refund/);
 }
});
test('stale status, wrong scope, missing clearance evidence, or corrupt history stays held',async()=>{
 for(const patch of [{next_status:'Received'},{customer_id:'other'},{evidence_ok:false},{amount:'0'}]){
  const f=fixture(['Received','Deposited','Cleared']);Object.assign(f.row,patch);await assert.rejects(readCustomerChequeEmailSource(f.c,j));
 }
 const f=fixture(['Received','Deposited','Cleared']);f.history[1].previous_status=null;await assert.rejects(readCustomerChequeEmailSource(f.c,j));
});
