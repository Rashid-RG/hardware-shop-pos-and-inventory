import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../src/components/CustomerEmployeeView.tsx',import.meta.url),'utf8');
test('all payment entry points initialize the same clean draft and refuse to replace pending work',()=>{
 assert.match(s,/if\(paymentDraft\|\|pendingCollection\|\|paymentLock.current\|\|paymentDiscard.request\|\|customer.id==='cust-walkin'\)return/);
 assert.match(s,/paymentInitial.current=\{invoiceId,date\}/);
 for(const entry of ['openCustomerPayment(customer,invoice.id)','openCustomerPayment(c)','openCustomerPayment(selectedCustomer,selectedInvoice.id)','openCustomerPayment(selectedCustomer)'])assert.ok(s.includes(entry),entry);
 assert.equal((s.match(/setPaymentDraft\(customer\)/g)||[]).length,1);
});
test('close protection does not post money or delete preserved requests',()=>{
 const close=s.slice(s.indexOf('const closePaymentEditor='),s.indexOf('const openPaymentReceipt='));
 assert.match(s,/paymentInvoiceId!==paymentInitial.current.invoiceId/);
 assert.match(s,/paymentDate!==paymentInitial.current.date/);
 assert.match(s,/!representativeCollection&&destinationAccountId!==''/);
 assert.match(close,/pendingCollection\|\|isPaymentSubmitting\|\|paymentLock.current/);
 assert.match(close,/paymentDirty&&!await paymentDiscard.ask/);
 assert.match(close,/confirmLabel:'Discard draft'/);
 assert.match(close,/event.preventDefault\(\);void closePaymentEditor\(\)/);
 assert.doesNotMatch(close,/requestSubmit|onAddCreditPayment|localStorage|submitPreservedCollection/);
});
test('payment form retains validated explicit save and print actions and durable retry identity',()=>{
 const start=s.indexOf('id="ars-customer-payment-editor"'),end=s.indexOf('</EditorDialogFrame>',start);
 assert.ok(start>=0&&end>start);
 const form=s.slice(start,end);
 assert.match(form,/<fieldset disabled=\{isPaymentSubmitting\}/);
 assert.match(form,/min-h-0 flex-1 overflow-y-auto/);
 assert.match(form,/shrink-0 border-t/);
 assert.match(form,/onClick=\{\(\)=>void closePaymentEditor\(\)\}/);
 assert.match(form,/type="submit" data-receipt="print"/);
 assert.equal((form.match(/disabled=\{!!pendingCollection \|\| isPaymentSubmitting \|\| !collectionReady\}/g)||[]).length,2);
 assert.doesNotMatch(form,/\bnoValidate\b|formNoValidate/);
 assert.match(s,/requestId:crypto.randomUUID\(\)/);
 assert.match(s,/localStorage.setItem\(paymentStorageKey,JSON.stringify\(request\)\)/);
 assert.match(s,/await submitPreservedCollection\(request,printRequested,preview\)/);
 assert.match(s,/const savedPayment=await onAddCreditPayment\(request\);\s*localStorage.removeItem\(paymentStorageKey\)/);
 assert.match(s,/submitPreservedCollection\(pendingCollection\)/);
});
