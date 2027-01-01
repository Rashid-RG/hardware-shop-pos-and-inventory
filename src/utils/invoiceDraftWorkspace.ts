import type {CartItem,Customer,Product} from '../types';
import {catalogRate, isBillingMode} from './billingMode.ts';
export type DraftPaymentMethod='Cash'|'Credit Card'|'Debit Card'|'QR Code'|'Bank Transfer'|'Mobile Wallet'|'Credit Account';
export type EditableDraftLine={productId:string;sellingUnitId?:string;variantId?:string;quantity:number;discount:number;discountAmount?:number;customUnitPrice?:number;priceTier?:'wholesale'|'dealer';priceOverrideReason?:string;invoiceDescription?:string;catalogUnitPrice?:number;baseUnitsPerSaleUnit?:number};
export type EditableInvoiceDraft={
 schema:1;lines:EditableDraftLine[];discountMode:'amount'|'percent';discountInput:string;paymentMethod:DraftPaymentMethod;
 customerId?:string;salesRepId?:string;customerName?:string;customerPhone?:string;customerAddress?:string;invoiceAccountId?:string;creditDueDate?:string;creditEvidence?:string;
 wholesaleMeta?:Record<string,string>;chequeSelected?:boolean;chequeRows?:Partial<{chequeNumber:string;issuingBank:string;drawerName:string;dueDate:string;note:string;amount:string}>[];
 multipleChequeAmounts?:boolean;mixedSelected?:boolean;mixedCash?:string;mixedBank?:string;mixedCashAccount?:string;mixedBankAccount?:string;
};
export type SavedInvoiceDraft={revision:string;checkoutRevision?:string;draft:EditableInvoiceDraft;updatedAt:string};

// A directory shortcut applies only to a new invoice. Even a draft without a
// buyer must keep its original selection until the operator changes it.
export function initialInvoiceCustomer(
  draft: {customer?: Customer} | null,
  requestedId: string | undefined,
  shopId: string | undefined,
  customers: readonly Customer[],
): Customer | undefined {
  if (draft) return draft.customer;
  if (!shopId || !requestedId || requestedId === 'cust-walkin') return;
  const matches = customers.filter(c => c.shopId === shopId && c.id === requestedId);
  return matches.length === 1 ? matches[0] : undefined;
}

export function snapshotInvoiceLines(cart:CartItem[]):EditableDraftLine[]{
 return cart.map(line=>({
  productId:line.product.id,sellingUnitId:line.sellingUnitId,variantId:line.variantId,
  quantity:line.quantity,discount:line.discount,discountAmount:line.discountAmount,customUnitPrice:line.customUnitPrice,
  priceTier:line.priceTier,priceOverrideReason:line.priceOverrideReason,invoiceDescription:line.invoiceDescription,
  catalogUnitPrice:line.unitPrice??line.product.variants?.find(v=>v.id===line.variantId)?.sellingPrice??line.product.sellingPrice,
  baseUnitsPerSaleUnit:line.product.sharedStockUnits?.units.find(u=>u.id===line.sellingUnitId)?.baseUnits
 }));
}
// Restore against current scoped catalog only. No stale product/stock snapshots,
// no automatic selection of another unit, no transaction submission.
export function restoreInvoiceLines(draft:EditableInvoiceDraft,products:Product[],shopId:string,manager:boolean){
 const warnings:string[]=[],cart:CartItem[]=[];
 const keys=new Set<string>();
 for(const line of draft.lines){
  const product=products.find(p=>p.id===line.productId&&p.shopId===shopId);
  if(!product||product.status==='Inactive')throw Error('A saved product is unavailable in this shop. The saved draft has been retained.');
  const variant=product.variants?.find(v=>v.id===line.variantId);
  const unit=product.sharedStockUnits?.units.find(u=>u.id===line.sellingUnitId);
  if(product.sharedStockUnits?(!unit||!!line.variantId||!!product.variants?.length): (!!line.sellingUnitId|| (!!product.variants?.length||!!line.variantId)&&!variant))throw Error(product.name+': saved selling unit is unavailable. The draft has been retained.');
  const key=JSON.stringify([product.id,line.sellingUnitId||null,line.variantId||null]);
  if(keys.has(key)||!Number.isSafeInteger(line.quantity)||line.quantity<1)throw Error('Saved invoice contains invalid or duplicate lines.');
  keys.add(key);
  if((line.customUnitPrice!==undefined||line.priceTier!==undefined||line.priceOverrideReason!==undefined)&&!manager)throw Error('This draft contains manager-authorized pricing. Ask an authorized manager to resolve the draft without discarding it.');
  const rate=unit?.sellingPrice??variant?.sellingPrice??product.sellingPrice;
  if(!Number.isFinite(rate)||rate<0)throw Error(product.name+': current selling price is invalid.');
  if(line.catalogUnitPrice===undefined||line.catalogUnitPrice!==rate)warnings.push(product.name+': review current catalog price.');
  if(unit&&line.baseUnitsPerSaleUnit!==unit.baseUnits)warnings.push(product.name+': review current '+unit.label+' unit size.');
  if(line.priceTier){
   if(!unit&&!isBillingMode(draft.wholesaleMeta?.billingMode))throw Error(product.name+': saved configured price tier is no longer available.');
   try{if(catalogRate(unit??variant??product,line.priceTier)!==line.customUnitPrice)warnings.push(product.name+': configured price tier changed; review the line rate.');}
   catch{warnings.push(product.name+': configured price tier unavailable; review the line rate.');}
  }
  cart.push({product,quantity:line.quantity,discount:line.discount,discountAmount:line.discountAmount,
   sellingUnitId:unit?.id,variantId:variant?.id,variantName:variant?.name,variantUnit:unit?.label??variant?.unit,
   variantSku:variant?.sku,variantBarcode:variant?.barcode,unitPrice:rate,
   unitCostPrice:unit?Math.round(product.costPrice*unit.baseUnits*100)/100:variant?.costPrice,
   customUnitPrice:line.customUnitPrice,priceTier:line.priceTier,priceOverrideReason:line.priceOverrideReason,invoiceDescription:line.invoiceDescription});
 }
 return {cart,warnings:[...new Set(warnings)]};
}
export function canCheckoutWithSavedDraft(saved:SavedInvoiceDraft|null|undefined,attached:boolean,busy:boolean,error:string){
 return saved!==undefined&&!busy&&!error&&(saved===null||attached);
}
export function validateSavedInvoiceDraft(value:unknown):SavedInvoiceDraft{
 const v=value as SavedInvoiceDraft;
 if(!v||typeof v!=='object'||typeof v.revision!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v.revision)||v.draft?.schema!==1||!Array.isArray(v.draft.lines)||typeof v.updatedAt!=='string')throw Error('Invalid saved invoice draft response.');
 if(v.checkoutRevision!==undefined&&(typeof v.checkoutRevision!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v.checkoutRevision)))throw Error('Invalid checkout reference.');
 return {revision:v.revision,checkoutRevision:v.checkoutRevision,draft:v.draft,updatedAt:v.updatedAt};
}

// Tab-local recovery is not permission to post a payment. Restore only a
// supported method and an eligible receiving-account identifier; the live
// account query and checkout validation must still approve the selection.
export function restoreLocalInvoicePayment(value:unknown,manager:boolean):{method:DraftPaymentMethod;accountId:string}{
 const draft=value&&typeof value==='object'?value as Record<string,unknown>:{};
 const methods:DraftPaymentMethod[]=manager?['Credit Account','Cash','Bank Transfer']:['Credit Account','Cash','Credit Card','Debit Card','QR Code','Bank Transfer','Mobile Wallet'];
 const method=methods.includes(draft.paymentMethod as DraftPaymentMethod)?draft.paymentMethod as DraftPaymentMethod:'Credit Account';
 const accountId=manager&&(method==='Cash'||method==='Bank Transfer')&&typeof draft.invoiceAccountId==='string'&&draft.invoiceAccountId.length<=200?draft.invoiceAccountId:'';
 return {method,accountId};
}

// Customer details are read-only directory values. Mode, receipt format and
// the automatic cash default are setup, even when changed together. Keep
// independently entered notes, tender and payment details recoverable.
export function invoiceDraftHasWork(draft:EditableInvoiceDraft):boolean{
 const metadata=Object.entries(draft.wholesaleMeta||{}).some(([key,value])=>
   key!=='billingMode'&&key!=='receiptFormat'&&!!value?.trim());
 return draft.lines.length>0||metadata||!!(
  (!draft.customerId&&(draft.customerName||draft.customerPhone||draft.customerAddress))||
  (draft.discountInput&&draft.discountInput!=='0')||
  (draft.paymentMethod!=='Credit Account'&&draft.paymentMethod!=='Cash')||
  draft.invoiceAccountId||draft.creditDueDate||draft.creditEvidence||draft.chequeSelected||
  draft.multipleChequeAmounts||draft.mixedSelected||draft.mixedCash||draft.mixedBank||
  draft.mixedCashAccount||draft.mixedBankAccount)||
  (draft.chequeRows||[]).some(row=>Object.values(row).some(Boolean));
}
