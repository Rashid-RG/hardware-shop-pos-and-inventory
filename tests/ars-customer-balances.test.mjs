import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {tsImport} from 'tsx/esm/api';
const {customerRows}=await tsImport('../src/components/CustomerBalances.tsx',import.meta.url);

const account={id:'abc',name:'Sample Shop',requires_review:false,unallocated_payments:0,difference:0,pending_cheques:0,recorded_balance:200};
const contact={id:'abc',name:account.name,shopId:'one',phone:'555211',creditBalance:200};
const bill={customer_id:'abc',source:'Sale',invoice_number:'SALE-1',id:'i1',overdue_days:32,bucket:'31–60',outstanding:100,pending_cheques:0};
const other={...bill,id:'i2',invoice_number:'SALE-2',overdue_days:1,bucket:'1–30'};
const data={customers:[account],invoices:[bill,other]};
const list=(d=data,q='',b='',shop='one')=>customerRows(d,[contact],shop,q,b);
test('customer search and aging preserve account balance and target only the matching bill',()=>{
 assert.equal(list(data,'5552')[0].available.length,2);
 assert.equal(list(data,'5552','','two').length,0);
 assert.equal(list(data,'','','two')[0].available.length,0);
 assert.equal(list(data,'sale-2')[0].available[0].id,'i2');
 assert.equal(list(data,'sale-2','31–60').length,0);
 const [row]=list(data,'','1–30');
 assert.equal(row.days,32);
 assert.equal(row.account.recorded_balance,200);
 assert.deepEqual(row.available.map(b=>b.id),['i2']);
});
test('a disputed bill outside the filter, pending cheque or stale contact blocks shortcuts',()=>{
 for(const patch of [{difference:1},{unallocated_payments:1},{pending_cheques:1},{requires_review:true},{recorded_balance:300}]){
  assert.equal(list({...data,customers:[{...account,...patch}]})[0].available.length,0);
 }
 assert.equal(list({...data,invoices:[{...bill,bucket:'Review'},other]},'','1–30')[0].available.length,0);
 for(const source of ['Historical',undefined])assert.equal(list({...data,invoices:[{...bill,source}]})[0].available.length,0);
});
test('dedicated balances preserve manager scope, consent and explicit user sharing',()=>{
 const read=file=>readFileSync(new URL('../src/components/'+file+'.tsx',import.meta.url),'utf8');
 assert.match(read('Sidebar'),/id: 'customer-outstandings'.*roles: MANAGERS/);
 assert.match(read('CustomerBalances'),/canManage=\{role==='Super Admin'\}/);
 assert.match(read('CustomerBalances'),/onlyCustomer=\{selected\}/);
 assert.match(read('CustomerLedgerPanel'),/allowShare && !ledger.hasOpeningDifference/);
 assert.match(read('ReportExportMenu'),/navigator.canShare/);
 assert.doesNotMatch(read('CustomerBalances'),/method:\s*'POST'/);
});
