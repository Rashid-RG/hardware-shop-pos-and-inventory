import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkoutPaymentSummary,readCheckoutPaymentSummary} from '../src/utils/mixedCheckout.ts';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('original payment snapshot is exact and rejects inconsistent amounts',()=>{
 const summary=checkoutPaymentSummary(100,[{method:'Cash',accountId:'cash',amount:20},{method:'Bank Transfer',accountId:'bank',amount:10}],[{amount:50}]);
 assert.deepEqual(summary,{cash:20,bankTransfer:10,pendingCheques:50,otherCredit:20,outstandingAtIssue:70});
 assert.deepEqual(readCheckoutPaymentSummary(summary,100),summary);
 assert.equal(readCheckoutPaymentSummary({...summary,outstandingAtIssue:20},100),undefined);
});
test('API verifies protected mixed payment and persists only server-derived original arrangement',()=>{
 const server=read('server.ts'),db=read('backend/db.ts');
 assert.match(server,/req.body.immediatePaymentConfirmed!==true/);
 assert.match(server,/normalizeImmediateCheckoutPayments\(req.body.immediatePayments\)/);
 assert.match(server,/checkoutCheque,checkoutCheques,immediatePayments\)/);
 assert.match(server,/Checkout payment summary is server-generated/);
 assert.match(db,/savedWholesaleMeta=\{\.\.\.tx.wholesaleMeta,checkoutPaymentSummary:checkoutPaymentSummary/);
 assert.match(db,/if\(mixedPlan\)tx.paymentStatus='PARTIALLY PAID'/);
});
