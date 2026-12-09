import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('refund preflight is non-posting and limited to managers',()=>{
 const helper=read('backend/mixedCheckoutRefund.ts'),db=read('backend/db.ts'),server=read('server.ts');
 assert.ok(helper.indexOf('if(input.previewOnly)return')<helper.indexOf('INSERT INTO ars_financial_movements'));
 assert.match(db,/confirmed:false,previewOnly:true/);
 assert.match(server,/mixed-refund-preview', requireRole\(\['Super Admin', 'Store Manager'\]\)/);
});
test('operator must review original accounts and confirm before submitting',()=>{
 const ui=read('src/components/MixedInvoiceRefundPanel.tsx'),customer=read('src/components/CustomerEmployeeView.tsx');
 assert.match(ui,/refundFundsConfirmed:true/);
 assert.match(ui,/disabled=\{!confirmed\|\|busy\}/);
 assert.match(ui,/data\.invoiceId!==invoice\.id/);
 assert.match(ui,/setOutcome\('uncertain'\)/);
 assert.match(ui,/outcome!=='idle'/);
 assert.match(customer,/selectedInvoice.shopId===collectionShopId/);
});


test('full refund review uses a bounded modal and does not discard confirmed or uncertain work on close',()=>{
 const ui=read('src/components/MixedInvoiceRefundPanel.tsx');
 assert.match(ui,/closeBlocked=busy\|\|\(outcome==='idle'&&confirmed\)/);
 assert.match(ui,/const closeReview=\(\)=>\{if\(lock\.current\|\|closeBlocked\)return;if\(outcome==='idle'&&reason\.trim\(\)&&!window\.confirm\([^)]*\)\)return;setReviewOpen\(false\);if\(outcome==='idle'\)setReason\(''\);\};/);
 const close=ui.slice(ui.indexOf('const closeReview='),ui.indexOf('useEffect(()=>{'));
 assert.doesNotMatch(close,/retireRefundRecovery|localStorage|fetch\(|submit\(/);
 assert.match(ui,/dialog\.showModal\(\)/);
 assert.match(ui,/onCancel=\{event=>\{event\.preventDefault\(\);closeReview\(\);\}\}/);
 assert.match(ui,/previous\?\.isConnected\)previous\.focus\(\)/);
 assert.match(ui,/<EditorDialogFrame title="Review full invoice refund"/);
 assert.match(ui,/busy=\{closeBlocked\} onClose=\{closeReview\}/);
 assert.match(ui,/min-h-0 flex-1 overflow-y-auto/);
 assert.match(ui,/shrink-0 flex flex-wrap justify-end/);
 assert.match(ui,/disabled=\{busy\|\|confirmed\}/);
 assert.match(ui,/disabled=\{!confirmed\|\|busy\}/);
 assert.match(ui,/Refund outcome uncertain\. Do not repeat the refund/);
 assert.match(ui,/refundReviewFingerprint:preview\.reviewFingerprint/);
 assert.match(ui,/if\(lock\.current\|\|!preview\|\|!confirmed\|\|outcome!=='idle'\|\|recoveryOnly\)return/);
});
