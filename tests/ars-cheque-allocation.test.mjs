import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeCheckoutCheques,planChequeAllocation} from '../src/utils/checkoutCheque.ts';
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
