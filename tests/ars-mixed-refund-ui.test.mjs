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
