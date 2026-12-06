import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeCheckoutCheques,planChequeAllocation,checkoutChequeDraftError} from '../src/utils/checkoutCheque.ts';
const day='2026-12-02';
const cheque=(number,amount)=>({chequeNumber:number,issuingBank:'Bank',drawerName:'Trade customer',dueDate:'2027-01-02',amount});
test('multiple cheques and other credit do not count as cleared funds',()=>{
 const rows=normalizeCheckoutCheques([cheque('001',50000),cheque('002',20000)],day);
 assert.deepEqual(planChequeAllocation(100000,rows),{pendingCents:7000000,otherCreditCents:3000000,outstandingCents:10000000});
 assert.throws(()=>planChequeAllocation(60000,rows),/exceed/);
 assert.throws(()=>normalizeCheckoutCheques([cheque('001',1),cheque('001',2)],day),/Duplicate/);
 for(const amount of [0,-1,NaN,Infinity,1.001,'50'])assert.throws(()=>normalizeCheckoutCheques([cheque('001',amount)],day));
 assert.throws(()=>normalizeCheckoutCheques([{...cheque('001',1),dueDate:'2026-12-01'}],day),/date/);
 assert.throws(()=>normalizeCheckoutCheques([],day),/twenty/);
});

test('billing cheque draft uses authoritative date, amount and identity rules',()=>{
 const row=cheque('001',50);
 const check=(rows,outstanding=100,multiple=true)=>checkoutChequeDraftError(rows,day,outstanding,multiple);
 assert.equal(check([row]),'');
 assert.equal(check([{...row,amount:100}],100,false),'');
 assert.match(check([row],100,false),/cover/);
 assert.match(check([row],40),/exceed/);
 assert.match(check([{...row,dueDate:'2027-02-30'}]),/date/);
 assert.match(check([{...row,dueDate:'2026-12-01'}]),/date/);
 assert.match(check([{...row,amount:10000000000}]),/amount/);
 assert.match(check([{...row,amount:50.001}]),/decimal/);
 assert.match(check([{...row,drawerName:'x'.repeat(161)}]),/details/);
 assert.match(check([row,{...row,issuingBank:' BANK ',chequeNumber:' 001 '}]),/Duplicate/);
 assert.match(check([row,{...row,chequeNumber:'002'}],100,false),/one cheque/);
 assert.match(check([],100),/twenty/);
 assert.match(check(Array.from({length:21},(_,i)=>({...row,chequeNumber:String(i)}))),/twenty/);
});
