import test from 'node:test';
import assert from 'node:assert/strict';
import {readCustomerReturnEmailSource} from '../backend/services/customerReturnEmailSource.mjs';
function fixture(kind='partial-return'){
 const j={kind,shop_id:'s',customer_id:'c',source_id:'r'};
 const row={id:'r',shop_id:'s',customer_id:'c',invoice_number:'10010',customer_name:'Customer',day:'2026-12-10',invoice_total:'500.00',net_revenue:'90.00',tax:'10.00',receivable_reduction:'100.00',customer_credit:'0.00',line_count:'1',line_revenue:'90.00',line_tax:'10.00',all_returns:'100.00',evidence_ok:true};
 const calls=[],c={async query(sql,args){calls.push({sql,args});return {rows:[row]};}};
 return {row,calls,read:()=>readCustomerReturnEmailSource(c,j)};
}
test('cancellation and partial return use separately scoped evidence and safe values',async()=>{
 const f=fixture(),r=await f.read();assert.equal(r.amount,100);assert.equal(r.receivableReduction,100);assert.deepEqual(f.calls[0].args,['s','c','r']);assert.match(f.calls[0].sql,/ars_gl_sales_return_lines/);
 const g=fixture('invoice-cancellation'),s=await g.read();assert.equal(s.amount,500);assert.equal(s.receivableReduction,undefined);assert.match(g.calls[0].sql,/EXCEPT/);
});
test('partial return fails closed for mismatch, liability or duplicate value',async()=>{
 for(const patch of [{evidence_ok:false},{customer_id:'other'},{customer_credit:'1'},{line_revenue:'89'},{receivable_reduction:'99'},{all_returns:'501'},{line_count:'0'}]){
  const f=fixture();Object.assign(f.row,patch);await assert.rejects(f.read());
 }
});
test('cancellation requires verified reversal and valid invoice total',async()=>{
 for(const patch of [{evidence_ok:false},{invoice_total:'0'},{day:'2026-02-30'}]){
  const f=fixture('invoice-cancellation');Object.assign(f.row,patch);await assert.rejects(f.read());
 }
});
