import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareHeldCustomerEmail} from '../backend/services/customerEmailPreparation.mjs';
const shop={id:'s',name:'ARS Distributors'},job={id:'statement:test',shop_id:'s',customer_id:'c',incarnation:'2026-10-01',preference_revision:'r',recipient:'c@example.com',kind:'monthly-statement',source_id:'2026-11'};
function fixture(){
 const customer={name:'Customer',day:'2026-12-10'},statement={month:'2026-11',from:'2026-11-01',to:'2026-11-30',opening:100,debit:50,credit:40,closing:110,entries:[{day:'2026-11-02',kind:'Credit invoice',reference:'INV-1',debit:50,credit:0,balance:150},{day:'2026-11-03',kind:'Credit repayment',reference:'PAY-1',debit:0,credit:40,balance:110}]};
 const c={async query(sql){return {rows:sql.startsWith('SELECT o.id')?[job]:sql.startsWith('SELECT name,')?[customer]:[]};},release(){}};
 const args={db:{connect:async()=>c,query:async()=>({rows:[job]})},shop,jobId:job.id,readStatement:async(client,s,id,day)=>{assert.equal(client,c);assert.equal(s,'s');assert.equal(id,'c');assert.equal(day,customer.day);return statement;},renderStatement:async report=>{assert.equal(report.filename,'Statement-2026-11');return Buffer.from('%PDF-1.4\n%%EOF\n');}};
 return {args,customer,statement};
}
test('monthly statement fingerprint binds complete ledger and PDF before every admission',async()=>{
 const f=fixture(),p=await prepareHeldCustomerEmail(f.args);
 assert.equal(p.transportSnapshot.statement.closing,110);assert.equal(p.message.attachments[0].filename,'Statement-2026-11.pdf');assert.equal(await p.validateSource(),true);
 assert.equal(await p.validateSource({...p.transportSnapshot,attachment:{content:'different'}}),false);
 f.statement.entries[0].reference='changed';assert.equal(await p.validateSource(),false);
});
test('missing renderer, month rollover or unreconciled totals fail closed',async()=>{
 const f=fixture();await assert.rejects(prepareHeldCustomerEmail({...f.args,renderStatement:undefined}));
 const p=await prepareHeldCustomerEmail(f.args);f.customer.day='2027-01-01';assert.equal(await p.validateSource(),false);await assert.rejects(prepareHeldCustomerEmail(f.args));
 const g=fixture();g.statement.closing=111;await assert.rejects(prepareHeldCustomerEmail(g.args));
});
