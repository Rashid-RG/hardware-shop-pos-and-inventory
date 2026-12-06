import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeImmediateCheckoutPayments,planMixedCheckout} from '../src/utils/mixedCheckout.ts';
const payments=normalizeImmediateCheckoutPayments([{method:'Cash',accountId:'cash',amount:20000},{method:'Bank Transfer',accountId:'bank',amount:10000}]);
test('immediate funds reduce debt but pending cheques do not',()=>{
 assert.deepEqual(planMixedCheckout(100000,payments,[{amount:50000}]),{totalCents:10000000,receivedCents:3000000,pendingCents:5000000,outstandingCents:7000000,otherCreditCents:2000000});
 assert.throws(()=>planMixedCheckout(100000,payments,[{amount:70000.01}]),/exceed/);
 assert.throws(()=>planMixedCheckout(30000,payments),/remaining debt/);
 assert.throws(()=>normalizeImmediateCheckoutPayments([{method:'Cash',accountId:'cash',amount:1},{method:'Cash',accountId:'other',amount:1}]),/distinct/);
 assert.throws(()=>normalizeImmediateCheckoutPayments([{method:'Bank Transfer',accountId:'bank',amount:1.001}]),/decimal/);
});
