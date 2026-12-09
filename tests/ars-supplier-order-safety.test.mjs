import {tsImport} from 'tsx/esm/api';
import test from 'node:test';
import assert from 'node:assert/strict';
const {supplierOrderBalances}=await tsImport('../backend/supplierAdvance.ts',import.meta.url);
const {recordPurchaseReturn}=await tsImport('../backend/purchaseReturns.ts',import.meta.url);

function mock({reversed=false,future=false}={}){
 const queries=[];
 const client={release(){},async query(sql,args=[]){
  queries.push({sql,args});
  let rows=[];
  if(sql==='BEGIN'||sql==='ROLLBACK'||sql==='COMMIT'||sql.includes('pg_advisory_xact_lock')){}
  else if(sql.startsWith('SELECT purchase_order_id,return_date')){}
  else if(sql.includes('FROM ars_gl_cutover'))rows=[{posting_enabled:true,day:'2026-01-01'}];
  else if(sql.startsWith('SELECT status FROM purchase_orders'))rows=[{status:'Received'}];
  else if(sql.includes('FROM ars_landed_cost_approvals')){}
  else if(sql.startsWith('SELECT id FROM purchase_orders'))rows=[{id:'po-1'}];
  else if(sql.startsWith('SELECT 1 FROM supplier_payments')){}
  else if(sql.startsWith('SELECT a.code FROM ars_gl_account_mappings'))rows=[{code:args[1]==='supplierAdvances'?'1100':'2100'}];
  else if(sql.includes("r.source_kind='Reversal'"))rows=reversed?[{exists:1}]:[];
  else if(sql.includes('GROUP BY l.account_code'))rows=[{account_code:'2100',net:'-80.00'}];
  else if(sql.includes('j.posting_date>$3'))rows=future?[{exists:1}]:[];
  else throw Error('Unexpected query: '+sql);
  return {rows,rowCount:rows.length};
 }};
 return {client,queries,db:{connect:async()=>client}};
}
test('supplier allocation refuses reversed journals before computing balances',async()=>{
 const {client,queries}=mock({reversed:true});
 await assert.rejects(supplierOrderBalances(client,'shop-1','po-1'),/Reversed supplier journals require reconciliation/);
 const q=queries.find(x=>x.sql.includes("r.source_kind='Reversal'"));
 assert.deepEqual(q.args,['shop-1','po-1']);
 for(const kind of ['SupplierPayment','PurchaseReceipt','ReceiptBatch','PurchaseReturn','SupplierReturnRefund'])assert.ok(q.sql.includes("'"+kind+"'"));
 assert.ok(!queries.some(x=>x.sql.includes('GROUP BY l.account_code')));
});
test('unreversed order retains exact supplier balance allocation',async()=>{
 const {client}=mock();
 assert.deepEqual(await supplierOrderBalances(client,'shop-1','po-1'),{advance:0n,payable:8000n,advanceAccount:'1100',payableAccount:'2100'});
});
test('backdated supplier return rolls back before stock or journal writes',async()=>{
 const {db,queries}=mock({future:true});
 await assert.rejects(recordPurchaseReturn(db,{shopId:'shop-1',id:'return-1',poId:'po-1',actor:'tester',date:'2026-02-01',reason:'Damaged',evidence:'Test credit note',items:[{itemId:1,baseQuantity:1,supplierCredit:'10.00'}]}),/Return date precedes later supplier transactions/);
 const q=queries.find(x=>x.sql.includes('j.posting_date>$3'));
 assert.deepEqual(q.args,['shop-1','po-1','2026-02-01']);
 for(const kind of ['SupplierPayment','PurchaseReceipt','ReceiptBatch','PurchaseReturn','SupplierReturnRefund'])assert.ok(q.sql.includes("'"+kind+"'"));
 assert.equal(queries.at(-1).sql,'ROLLBACK');
 assert.ok(!queries.some(x=>/^\s*(INSERT|UPDATE|DELETE)\b/.test(x.sql)));
});
