import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCustomerLedger, filterCustomerLedger } from '../src/utils/customerLedger.ts';

const customer = { id:'c1', shopId:'s1', name:'Shop 1', phone:'', email:'', address:'', loyaltyBalance:0, purchaseCount:2, creditBalance:400 };
const invoice = (id, total, date, other={}) => ({ id, shopId:'s1', customerId:'c1', invoiceNumber:id, date, total, paymentMethod:'Credit Account', status:'Completed', items:[], ...other });
const payment = (id, amount, date) => ({ id, shopId:'s1', customerId:'c1', customerName:'Shop 1', amount, date, paymentMethod:'Cash' });

test('ledger includes credit sales, repayments and dated refund reversals', () => {
  const ledger=buildCustomerLedger(customer, [
    invoice('A',1000,'2026-10-01'),
    invoice('B',300,'2026-10-03',{status:'Refunded',refundedAt:'2026-10-06'}),
    invoice('cash',500,'2026-10-04',{paymentMethod:'Cash'}),
  ],[payment('p1',600,'2026-10-05')]);
  assert.deepEqual(ledger.entries.map(x=>x.kind),['Credit invoice','Credit invoice','Credit repayment','Credit refund']);
  assert.deepEqual(ledger.entries.map(x=>x.balance),[1000,1300,700,400]);
  assert.equal(ledger.closingBalance,400);
  assert.equal(ledger.openingBalance,0);
  assert.equal(ledger.hasOpeningDifference,false);
});

test('unexplained historical opening differences are clearly flagged',()=>{
  const ledger=buildCustomerLedger({...customer,creditBalance:900},[invoice('A',1000,'2026-10-01')],[payment('p1',600,'2026-10-05')]);
  assert.equal(ledger.openingBalance,500);
  assert.equal(ledger.hasOpeningDifference,true);
  assert.equal(ledger.entries.at(-1).balance,900);
});

test('filters keep actual running balance rather than invent filtered closing balance',()=>{
  const ledger=buildCustomerLedger(customer,[invoice('A',1000,'2026-10-01')],[payment('p1',600,'2026-10-05')]);
  const filtered=filterCustomerLedger(ledger,{kind:'Credit repayment',from:'2026-10-02'});
  assert.equal(filtered.entries.length,1);
  assert.equal(filtered.entries[0].balance,400);
  assert.equal(filtered.filteredDebit,0);
  assert.equal(filtered.filteredCredit,600);
  assert.equal(filtered.isFiltered,true);
});

test('cross-shop records cannot enter the credit ledger',()=>{
  const ledger=buildCustomerLedger(customer,[invoice('A',1000,'2026-10-01',{shopId:'another'})],[{...payment('p1',600,'2026-10-05'),shopId:'another'}]);
  assert.equal(ledger.entries.length,0);
  assert.equal(ledger.openingBalance,400);
});

test('undated refunds cannot falsely claim a dated financial history',()=>{
  assert.throws(()=>buildCustomerLedger(customer,[invoice('A',1000,'2026-10-01',{status:'Refunded'})],[]),/Refund date missing/);
});

test('activated historical opening is a dated debit, not an unexplained difference',()=>{
 const opening={id:'old1',shopId:'s1',customerId:'c1',billNumber:'OLD-001',activationDay:'2026-10-01',openingAmount:1000};
 const ledger=buildCustomerLedger({...customer,creditBalance:750},[invoice('A',100,'2026-10-02')],[payment('p1',350,'2026-10-03')],[opening]);
 assert.equal(ledger.openingBalance,0);assert.equal(ledger.entries[0].kind,'Historical opening');assert.equal(ledger.entries[0].reference,'OLD-001');assert.equal(ledger.closingBalance,750);assert.deepEqual(ledger.entries.map(x=>x.balance),[1000,1100,750]);
 assert.throws(()=>buildCustomerLedger(customer,[],[],[opening,opening]),/duplicate historical opening/);
 assert.equal(buildCustomerLedger(customer,[],[],[{...opening,shopId:'other'}]).entries.length,0);
});

test('posted partial sales returns and actual refunded collections are dated separate movements',()=>{
 const a=invoice('A',1000,'2026-10-01');
 const b=invoice('B',300,'2026-10-02',{status:'Refunded',refundedAt:'2026-10-06'});
 const p={...payment('p2',100,'2026-10-03'),invoiceId:'B'};
 const history={shopId:'s1',returns:[{id:'r1',shopId:'s1',customerId:'c1',invoiceId:'A',date:'2026-10-04',reason:'Returned goods',total:200,receivableReduction:200,customerCredit:0}],refunds:[{id:'f1',shopId:'s1',customerId:'c1',invoiceId:'B',paymentId:'p2',date:'2026-10-06',amount:100}]};
 const ledger=buildCustomerLedger({...customer,creditBalance:800},[a,b],[p],[],history);
 assert.equal(ledger.openingBalance,0);
 assert.deepEqual(ledger.entries.map(x=>x.kind),['Credit invoice','Credit invoice','Credit repayment','Sales return','Collection refunded','Credit refund']);
 assert.equal(ledger.closingBalance,800);
 assert.throws(()=>buildCustomerLedger({...customer,creditBalance:800},[a,b],[p],[],{...history,refunds:[]}),/Refund movement history/);
});
