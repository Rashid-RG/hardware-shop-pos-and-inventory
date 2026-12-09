import test from 'node:test';
import assert from 'node:assert/strict';
import { invoiceTotals, roundMoney, moneyPercent, appliedInvoiceDiscount } from '../src/utils/invoiceTotals.ts';

test('quotations and register preserve the invoice-wide discount policy', () => {
  assert.deepEqual(invoiceTotals(10000, 10, 1000), {subtotal:10000, tax:1000, total:10000});
  assert.equal(invoiceTotals(10000, 0, 1000).total, 9000);
});
test('line amounts round before tax and final payment', () => {
  assert.deepEqual(invoiceTotals(roundMoney(9.876) * 2, 5, 1), {subtotal:19.76, tax:0.99, total:19.75});
});

test('rejects invalid invoice amounts without propagating NaN or Infinity', () => {
  assert.deepEqual(invoiceTotals(NaN, 18, 100), { subtotal: 0, tax: 0, total: 0 });
  assert.deepEqual(invoiceTotals(Infinity, 18, 100), { subtotal: 0, tax: 0, total: 0 });
  assert.deepEqual(invoiceTotals(-100, 18, -20), { subtotal: 0, tax: 0, total: 0 });
  assert.deepEqual(invoiceTotals(1000, Infinity, NaN), { subtotal: 1000, tax: 0, total: 1000 });
  assert.equal(roundMoney(NaN), 0);
});

test('caps invoice discount at subtotal and keeps the established tax policy', () => {
  assert.deepEqual(invoiceTotals(1000, 10, 999999), { subtotal: 1000, tax: 100, total: 100 });
  assert.deepEqual(invoiceTotals(1000, -10, 250), { subtotal: 1000, tax: 0, total: 750 });
  assert.deepEqual(invoiceTotals(1000, 10, -25), { subtotal: 1000, tax: 100, total: 1100 });
});

test('decimal tax and percentage discounts round half cents consistently', () => {
  assert.equal(roundMoney(10.075),10.08);
  assert.equal(roundMoney(-10.075),-10.07); // retain signed Math.round tie direction
  assert.equal(roundMoney(0.005),0.01);
  assert.equal(roundMoney(1e-7),0);
  assert.equal(roundMoney(1e9),1e9);
  assert.equal(invoiceTotals(13.25,18).tax,2.39);
  assert.equal(invoiceTotals(40.15,10).tax,4.02);
  assert.equal(invoiceTotals(80.30,5).tax,4.02);
  assert.equal(moneyPercent(13.25,18),2.39);
  assert.equal(moneyPercent(2,0.25),0.01);
  assert.equal(appliedInvoiceDiscount(1000,999999),1000);
  assert.equal(appliedInvoiceDiscount(1000,-25),0);
});
test('integer-cent reference agrees for all 140000 audited tax cases', () => {
  for(let cents=1;cents<=20000;cents++){
    for(const rate of [5,10,15,18,20,25,50]){
      const expected=Number((BigInt(cents)*BigInt(rate)+50n)/100n);
      const actual=invoiceTotals(cents/100,rate);
      assert.equal(Math.round(actual.tax*100),expected,'subtotal cents='+cents+' rate='+rate);
      assert.equal(Math.round(actual.total*100),cents+expected);
    }
  }
});
test('fractional percentages and canonical capped discount preserve monetary identities', () => {
  for(let cents=1;cents<=1000;cents+=7){
    for(const basis of [1,25,125,875,1250,1800,3333,9999,10000]){
      const amount=cents/100,rate=basis/100;
      const expected=Number((BigInt(cents)*BigInt(basis)+5000n)/10000n);
      assert.equal(Math.round(moneyPercent(amount,rate)*100),expected);
      const applied=appliedInvoiceDiscount(amount,moneyPercent(amount,rate));
      const result=invoiceTotals(amount,rate,applied);
      assert.equal(Math.round(result.total*100),cents-Math.round(applied*100)+expected);
    }
    assert.equal(appliedInvoiceDiscount(cents/100,1000),cents/100);
    assert.equal(invoiceTotals(cents/100,18,1000).total,invoiceTotals(cents/100,18).tax);
  }
});
