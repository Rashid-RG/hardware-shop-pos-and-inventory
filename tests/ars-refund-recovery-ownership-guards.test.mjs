import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const files=Object.fromEntries(["src/utils/refundRecovery.ts","src/components/MixedInvoiceRefundPanel.tsx","src/components/CustomerEmployeeView.tsx","src/components/PartnerCapitalView.tsx","server.ts"].map(path=>[path,readFileSync(new URL('../'+path,import.meta.url),'utf8')]));
const helper=files['src/utils/refundRecovery.ts'];
const js=helper.slice(helper.indexOf('export const refundRecoveryKey'),helper.indexOf('export function refundRecoveryState'))
 .replaceAll('export ','').replace('(shopId:string,invoiceId:string)','(shopId,invoiceId)')
 .replace('(storage:Storage,shopId:string,invoiceId:string):{state:\'clear\'|\'pending\'|\'unavailable\';marker?:RefundRecoveryMarker}','(storage,shopId,invoiceId)')
 .replaceAll('(storage:Storage,marker:RefundRecoveryMarker):boolean','(storage,marker)');
const {readRefundRecovery,preserveRefundRecovery,retireRefundRecovery,refundRecoveryKey}=new Function(js+'return {readRefundRecovery,preserveRefundRecovery,retireRefundRecovery,refundRecoveryKey};')();
const marker={schema:1,shopId:'shop-a',invoiceId:'invoice-a',fingerprint:'a'.repeat(64),createdAt:'2026-12-10T00:00:00Z'};
function memory(){const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};}
test('refund warning survives component restart and is isolated to shop and invoice',()=>{
 const s=memory();assert.equal(readRefundRecovery(s,'shop-a','invoice-a').state,'clear');
 assert.equal(preserveRefundRecovery(s,marker),true);
 assert.deepEqual(readRefundRecovery(s,'shop-a','invoice-a'),{state:'pending',marker});
 assert.equal(readRefundRecovery(s,'shop-b','invoice-a').state,'clear');
 assert.equal(readRefundRecovery(s,'shop-a','invoice-b').state,'clear');
 assert.equal(preserveRefundRecovery(s,{...marker,fingerprint:'b'.repeat(64)}),false);
});
test('corrupt or unavailable recovery storage fails closed',()=>{
 const s=memory();s.setItem(refundRecoveryKey('shop-a','invoice-a'),'{}');
 assert.equal(readRefundRecovery(s,'shop-a','invoice-a').state,'unavailable');
 assert.equal(preserveRefundRecovery(s,marker),false);
 const broken={getItem(){throw Error('storage unavailable')}};
 assert.equal(readRefundRecovery(broken,'shop-a','invoice-a').state,'unavailable');
 assert.equal(preserveRefundRecovery(broken,marker),false);
});
test('retirement cannot delete a different saved review',()=>{
 const s=memory();assert.equal(preserveRefundRecovery(s,marker),true);
 assert.equal(retireRefundRecovery(s,{...marker,fingerprint:'b'.repeat(64)}),false);
 assert.equal(readRefundRecovery(s,'shop-a','invoice-a').state,'pending');
 assert.equal(retireRefundRecovery(s,marker),true);
 assert.equal(readRefundRecovery(s,'shop-a','invoice-a').state,'clear');
});
test('refund submission requires saved marker and reconciliation cannot submit a refund',()=>{
 const p=files['src/components/MixedInvoiceRefundPanel.tsx'];
 const submit=p.slice(p.indexOf('const submit=async'),p.indexOf('const verifyRecordedStatus'));
 assert.ok(submit.indexOf('preserveRefundRecovery')<submit.indexOf("fetch(url+'/refund'"));
 assert.match(submit,/if\(!preserveRefundRecovery/);
 assert.match(submit,/refundReviewFingerprint:preview.reviewFingerprint/);
 const read=p.slice(p.indexOf('const verifyRecordedStatus'),p.indexOf('return <section'));
 assert.match(read,/fetch\(url\+'\/refund-status'/);
 assert.match(read,/data.shopId!==shopId\|\|data.invoiceId!==invoice.id/);
 assert.match(read,/data.status==='Refunded'/);
 assert.match(read,/independently reconciled/);
 assert.ok(!read.includes("method:'POST'"));
 assert.match(files['src/components/CustomerEmployeeView.tsx'],/selectedRefundRecovery==='pending'/);
});
test('partner drafts retain baseline and require comparison under the server lock',()=>{
 const p=files['src/components/PartnerCapitalView.tsx'];
 assert.match(p,/ownershipDirty\|\|ownershipBusy.current/);
 assert.match(p,/previous\[partner.id\]\?previous\[partner.id\].baseline:partner.ownership_percent/);
 assert.match(p,/draft.baseline!==partner.ownership_percent/);
 assert.match(p,/expectedOwnershipPercent:draft.baseline===null\?null:Number\(draft.baseline\)/);
 assert.match(p,/onClick=\{\(\)=>discardOwnership\(p.id\)\}/);
 const s=files['server.ts'];const route=s.slice(s.indexOf("app.put('/api/ars/partners/:id/ownership'"),s.indexOf('// Historical allocations and capital entries'));
 assert.ok(route.indexOf('FOR UPDATE')<route.indexOf('if(hasExpected&&(existing.ownership_percent'));
 assert.ok(route.indexOf('if(hasExpected&&(existing.ownership_percent')<route.indexOf('UPDATE ars_business_partners'));
 assert.match(route,/assertWriterBeforeCommit/);
});
test('refund status endpoint is scoped, read only and manager restricted',()=>{
 const s=files['server.ts'];const route=s.slice(s.indexOf("app.get('/api/transactions/:id/refund-status'"),s.indexOf("app.get('/api/transactions/:id/mixed-refund-preview'"));
 assert.match(route,/requireRole\(\['Super Admin', 'Store Manager'\]\)/);
 assert.match(route,/WHERE shop_id=\$1 AND id=\$2/);
 assert.match(route,/Cache-Control','no-store/);
 assert.match(route,/!databaseWriteHealthy\|\|interruptedWriteRequiresReview/);
 assert.ok(!/INSERT INTO|UPDATE sales_transactions|DELETE FROM/.test(route));
});
