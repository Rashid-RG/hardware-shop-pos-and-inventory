import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readCheckoutReply} from '../src/utils/checkoutOutcome.mjs';
const files=Object.fromEntries(["src/utils/invoiceDraftWorkspace.ts","src/components/POSView.tsx","src/components/CashDrawerView.tsx","backend/invoiceDraftStore.mjs"].map(path=>[path,readFileSync(new URL('../'+path,import.meta.url),'utf8')]));

const helper=files['src/utils/invoiceDraftWorkspace.ts'];
const pos=files['src/components/POSView.tsx'];
const cash=files['src/components/CashDrawerView.tsx'];
const source=helper.slice(helper.indexOf('export function invoiceDraftHasWork'));
const hasWork=new Function(source.replace('export function invoiceDraftHasWork(draft:EditableInvoiceDraft):boolean','function invoiceDraftHasWork(draft)')+'return invoiceDraftHasWork;')();
const blank={schema:1,lines:[],customerId:'',salesRepId:'',customerName:'',customerPhone:'',customerAddress:'',discountMode:'amount',discountInput:'0',paymentMethod:'Credit Account',invoiceAccountId:'',creditDueDate:'',creditEvidence:'',wholesaleMeta:{transportCharges:'',deliveryCharges:'',warrantyInformation:'',dispatchMethod:'',vehicleNumber:'',deliveryNoteNumber:'',batchNumber:'',supplierReference:'',deliveryStatus:''},chequeSelected:false,chequeRows:[{chequeNumber:'',issuingBank:'',drawerName:'',dueDate:'',note:'',amount:''}],multipleChequeAmounts:false,mixedSelected:false,mixedCash:'',mixedBank:'',mixedCashAccount:'',mixedBankAccount:''};
test('fresh invoice defaults are clean',()=>{assert.equal(hasWork(blank),false);});
test('directory selections, modes, format and automatic cash never start a bill',()=>{
 for(const billingMode of ['retail','wholesale','dealer']){
  for(const receiptFormat of ['a4','thermal','thermal58']){
   const setup={...blank,customerId:'c',salesRepId:'rep',customerName:'Shop',customerPhone:'123',customerAddress:'Road',
    paymentMethod:'Cash',wholesaleMeta:{...blank.wholesaleMeta,billingMode,receiptFormat,cashTendered:''}};
   assert.equal(hasWork(setup),false);
   assert.equal(hasWork({...setup,lines:[{quantity:1}]}),true);
   assert.equal(hasWork({...setup,wholesaleMeta:{...setup.wholesaleMeta,cashTendered:'500'}}),true);
  }
 }
});
test('unsaved financial and manually entered details stay protected before adding items',()=>{
 for(const key of ['customerName','customerPhone','customerAddress','invoiceAccountId','creditDueDate','creditEvidence','mixedCash','mixedBank','mixedCashAccount','mixedBankAccount'])assert.equal(hasWork({...blank,[key]:'value'}),true,key);
 for(const key of ['chequeSelected','multipleChequeAmounts','mixedSelected'])assert.equal(hasWork({...blank,[key]:true}),true,key);
 for(const key of Object.keys(blank.wholesaleMeta))assert.equal(hasWork({...blank,wholesaleMeta:{...blank.wholesaleMeta,[key]:'value'}}),true,key);
 for(const key of Object.keys(blank.chequeRows[0]))assert.equal(hasWork({...blank,chequeRows:[{...blank.chequeRows[0],[key]:'value'}]}),true,key);
 assert.equal(hasWork({...blank,discountInput:'10'}),true);
 assert.equal(hasWork({...blank,discountMode:'percent'}),false);
 assert.equal(hasWork({...blank,paymentMethod:'Cash'}),false);
 assert.equal(hasWork({...blank,lines:[{}]}),true);
});
test('session protection, save admission and navigation use the same work detector',()=>{
 assert.match(pos,/const draftHasWork=invoiceDraftHasWork\(makeEditableDraft\(\)\)/);
 assert.match(pos,/if \(!draftHasWork && !pending && !requestBody\) sessionStorage.removeItem/);
 assert.match(pos,/savedAction.current\|\|!draftHasWork\)return false/);
 assert.match(pos,/if\(!draftHasWork\)return 'clean'/);
 assert.match(pos,/return !draftHasWork;/);
 assert.match(pos,/if\(draftHasWork && !await confirmation.ask/);
 assert.match(pos,/disabled=\{!draftCanCheckout\|\|isSubmitting\|\|checkoutUncertain\|\|!draftHasWork\}/);
 assert.match(files['backend/invoiceDraftStore.mjs'],/!Array.isArray\(raw.lines\)\|\|raw.lines.length>500/);
});
test('confirmed sale clears all draft metadata before asynchronous receipt work',async()=>{
 const a=pos.indexOf("const response = await readCheckoutReply("),b=pos.indexOf("let invoiceQrData",a);
 assert.ok(a>=0&&b>a,'Expected the guarded checkout and receipt boundary');
 const reset=pos.slice(a,b);
 for(const expected of ["setCart([])","setSelectedCustomer({id:''","setSelectedSalesRepId('')","setBillingCustomerName('')","setBillingCustomerPhone('')","setBillingCustomerAddress('')","setDiscountMode('amount')","setDiscountInput('0')","setPaymentMethod('Credit Account')","setInvoiceAccountId('')","setCreditDueDate('')","setCreditEvidence('')","setChequeSelected(false)","setChequeRows([blankCheque()])","setMultipleChequeAmounts(false)","resetMixed()","setWholesaleMetaDraft(newInvoiceMeta())","setSavedAttached(false)"])assert.ok(reset.includes(expected),expected);
 const defaults=pos.slice(pos.indexOf('const emptyInvoiceMeta ='),pos.indexOf('const [wholesaleMetaDraft,'));
 for(const field of ['transportCharges','deliveryCharges','warrantyInformation','dispatchMethod','vehicleNumber','deliveryNoteNumber','batchNumber','supplierReference','deliveryStatus'])
  assert.ok(defaults.includes(field+":''"),field);
 const accepted=reset.indexOf('if (response.ok)');
 const confirmed=reset.indexOf('const completedTx = response.data;');
 assert.ok(accepted>=0&&confirmed>accepted&&confirmed<reset.indexOf('setCart([])'));
 const requestId='7cdc7b81-2420-4782-83ef-ce407cb09561';
 for(const data of [null,{}, {id:'tx-'+requestId}, {id:'tx-other',invoiceNumber:'INV-1'},
                    {id:'tx-'+requestId,invoiceNumber:'  '}]){
  await assert.rejects(readCheckoutReply({ok:true,json:async()=>data},JSON.stringify({requestId})),/Unverified invoice/);
 }
});
test('cash shift draft and active operation block external navigation and native close',()=>{
 assert.match(cash,/useWorkspaceBlocker\(\(\)=>shiftLock.current\|\|isBusy\|\|shiftDraftDirty\|\|uncertain\)/);
 assert.match(cash,/const shiftDraftDirty=!!\(floatAmount\|\|actualCash\|\|closingNote\)/);
 assert.match(cash,/Discard unrecorded cash shift details/);
 assert.match(cash,/headers.set\('X-Shop-Id',taxConfig.activeShopId\)/);
 assert.match(cash,/closingShiftId!==openShift.id/);
 assert.match(cash,/if\(shiftLock.current\|\|isBusy\|\|uncertain\|\|openShift/);
 assert.equal((cash.match(/shiftLock.current=true;setIsBusy\(true\)/g)||[]).length,3);
});
test('uncertain cash shift requires review and does not retry automatically',()=>{
 assert.equal((cash.match(/if\(res.status>=500\)setUncertain\(true\)/g)||[]).length,2);
 assert.match(cash,/Acknowledge after review/);
 assert.match(cash,/Have you independently verified the recorded shift and cash details/);
 assert.match(cash,/const switchWorkspace=.*if\(shiftLock.current\|\|isBusy\)return;setWorkspace\(id\)/);
 assert.match(cash,/Shift result not confirmed/);
});
