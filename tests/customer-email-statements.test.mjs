import test from 'node:test';
import assert from 'node:assert/strict';
import {previousCustomerStatementMonth,reconcileCustomerStatement} from '../backend/services/customerEmailStatements.mjs';
import {customerMonthlyStatementEmail} from '../backend/services/businessEmail.mjs';
const asOf='2026-12-10',period=previousCustomerStatementMonth(asOf);
const row=(id,kind,day,debit,credit,balance)=>({id,kind,day,debit,credit,balance,reference:id});
const ledger={openingBalance:0,closingBalance:125000,hasOpeningDifference:false,entries:[
 row('h','Historical opening','2026-10-01',100000,0,100000),row('i','Credit invoice','2026-11-01',100000,0,200000),
 row('p','Credit repayment','2026-11-05',0,50000,150000),row('r','Sales return','2026-11-20',0,10000,140000),
 row('p2','Credit repayment','2026-12-01',0,15000,125000)]};
test('month boundaries include leap year and year rollover',()=>{
 assert.deepEqual(previousCustomerStatementMonth('2024-03-01'),{from:'2024-02-01',to:'2024-02-29',month:'2024-02'});
 assert.equal(previousCustomerStatementMonth('2026-01-01').from,'2025-12-01');
 assert.throws(()=>previousCustomerStatementMonth('2026-02-30'));
});
test('period uses whole ledger including returns and excludes subsequent collections',()=>{
 const s=reconcileCustomerStatement(ledger,asOf,period);
 assert.equal(s.opening,100000);assert.equal(s.debit,100000);assert.equal(s.credit,60000);assert.equal(s.closing,140000);assert.equal(s.entries.length,3);
 assert.equal(s.totals.returns,10000);assert.equal(s.totals.payments,50000);
});
test('cancellation and refund of previously collected money are separate movements',()=>{
 const l={openingBalance:0,closingBalance:0,hasOpeningDifference:false,entries:[row('i','Credit invoice','2026-11-01',100,0,100),row('p','Credit repayment','2026-11-02',0,30,70),row('pr','Collection refunded','2026-11-03',30,0,100),row('r','Credit refund','2026-11-03',0,100,0)]};
 const s=reconcileCustomerStatement(l,asOf,period);assert.equal(s.closing,0);assert.equal(s.totals.collectionRefunds,30);assert.equal(s.totals.cancellations,100);
});
test('unexplained differences, duplicate movements, bad dates, invalid balances or wrong period are rejected',()=>{
 for(const l of [{...ledger,hasOpeningDifference:true},{...ledger,openingBalance:1},{...ledger,closingBalance:0},{...ledger,entries:[...ledger.entries,ledger.entries.at(-1)]},{...ledger,entries:[{...ledger.entries[0],day:'2026-02-30'},...ledger.entries.slice(1)]},{...ledger,entries:[{...ledger.entries[0],balance:1},...ledger.entries.slice(1)]}])assert.throws(()=>reconcileCustomerStatement(l,asOf,period));
 assert.throws(()=>reconcileCustomerStatement(ledger,asOf,{from:'2026-12-01',to:'2026-12-31'}));
});
test('statement email differentiates period closing and current debt, retains footer',()=>{
 const m=customerMonthlyStatementEmail({...reconcileCustomerStatement(ledger,asOf,period),customerName:'A & B'});
 assert.match(m.text,/Closing outstanding: LKR 140,000\.00/);assert.match(m.text,/not necessarily the current amount due/);assert.match(m.html,/A &amp; B/);assert.match(m.text,/Please do not reply/);
 assert.throws(()=>customerMonthlyStatementEmail({...reconcileCustomerStatement(ledger,asOf,period),customerName:'A',closing:125000}));
});
