import type {SalesTransaction} from '../types';
import {reportTime, savedSaleUnit} from '../utils/reporting';
import {savedInvoiceLinePricing} from '../utils/invoiceTotals';
import {issueAmounts,savedCharges,chargeNote} from '../utils/receiptMetrics';
import {packDescription} from '../utils/productPacks';
import {rupees} from '../utils/shopFinder';

const amount = new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});

type SavedLine = SalesTransaction['items'][number];

// Adjacent units may share a heading. Never sort or combine financial lines.
function sameProduct(a:SavedLine|undefined,b:SavedLine) {
  return !!a?.productId && !!a.sellingUnitId && !!b.sellingUnitId &&
    a.productId===b.productId && a.productName===b.productName &&
    a.variantId===b.variantId && a.variantName===b.variantName &&
    a.variantSku===b.variantSku && a.variantBarcode===b.variantBarcode;
}

// All entry points use the saved sale. Rendering must never issue a PDF or a copy.
export function SavedInvoice({tx}:{tx:SalesTransaction}) {
  const bases = new Map<string,string>();
  for(const item of tx.items){
    if(item.productId && item.sellingUnitId && item.baseUnitsPerSaleUnit===1 && item.sellingUnitLabel)
      bases.set(item.productId,item.sellingUnitLabel);
  }
  const paid=issueAmounts(tx);
  const [transport,delivery]=savedCharges(tx);
  const formatted=(value:number|string)=>typeof value==='number'?rupees(value):value;
  return <section aria-label="Saved invoice amounts" className="ars-saved-invoice text-sm text-slate-800">
    <div className="flex flex-wrap items-center justify-between gap-2 py-2">
      <div className="min-w-0">
        <strong className="text-base">{tx.customerName || 'Walk-in'}</strong>
        <p className="text-xs text-slate-600">{reportTime(tx.date)} · {tx.paymentMethod} · {tx.status || 'Recorded'}
          {tx.wholesaleMeta?.billingMode && <span className="capitalize"> · {tx.wholesaleMeta.billingMode}</span>}
        </p>
      </div>
      <div className="text-right text-xs text-slate-600">Original invoice total
        <strong className="block text-lg tabular-nums text-indigo-700">{rupees(tx.total)}</strong>
      </div>
    </div>
    <div className="ars-saved-line ars-saved-head rounded bg-slate-100 text-xs font-semibold text-slate-600" aria-hidden="true">
      <span>Item / unit</span><span>Qty</span><span>Rate (Rs.)</span><span>Amount (Rs.)</span>
    </div>
    <ol aria-label="Invoice items">
      {tx.items.map((item,index)=>{
        const continuation=sameProduct(tx.items[index-1],item);
        const grouped=continuation||sameProduct(tx.items[index+1],item);
        const price = savedInvoiceLinePricing(item,tx.wholesaleMeta?.lineMathVersion);
        const unit = savedSaleUnit(item);
        const factor = item.baseUnitsPerSaleUnit;
        const recorded=tx.wholesaleMeta?.stockUnitLabels?.[item.productId];
        const base=typeof recorded==='string'?recorded:bases.get(item.productId);
        const variant = item.variantName && !item.productName?.endsWith('('+item.variantName+')') ? item.variantName : '';
        return <li key={index} data-grouped={grouped} data-continuation={continuation} className="ars-saved-line border-b border-slate-200 tabular-nums">
          <div>
            <strong className={continuation?'sr-only':'ars-item-name'}>{item.productName}{variant && ' · '+variant}</strong>
            <p className="text-xs text-slate-600">
              <span className="text-sm font-semibold text-indigo-800">{unit || 'Unit not recorded'}</span>
              {item.sellingUnitId && Number.isSafeInteger(factor) && factor>1 && ' · '+packDescription(unit||'pack',factor,base)}
              {!continuation && item.variantSku && ' · '+item.variantSku}
            </p>
            {item.invoiceDescription && <p className="text-xs text-slate-600">{item.invoiceDescription}</p>}
            {price.lineDiscountTotal>0 && <p className="text-xs text-emerald-800">Discount {item.discount>0 && item.discount+'% · '}{rupees(price.lineDiscountTotal)} total</p>}
          </div>
          <span aria-label={'Quantity '+item.quantity}><small>Qty </small>{item.quantity}</span>
          <span aria-label={'Rate '+rupees(item.sellingPrice)}><small>Rate </small>{amount.format(item.sellingPrice)}</span>
          <strong aria-label={'Amount '+rupees(price.lineTotal)}><small>Amount </small>{amount.format(price.lineTotal)}</strong>
        </li>;
      })}
    </ol>
    <div className="grid gap-3 py-3 text-xs tabular-nums sm:grid-cols-2">
      <div>{paid ? <dl className="grid grid-cols-[1fr_auto] gap-1 rounded-lg bg-slate-50 p-2">
        <dt>Received at issue</dt><dd>{rupees(paid.received)}</dd>
        <dt>Outstanding at issue</dt><dd>{rupees(paid.outstandingAtIssue)}</dd>
        {paid.pendingCheques>0 && <><dt className="text-amber-800">Includes pending cheques</dt><dd>{rupees(paid.pendingCheques)}</dd></>}
      </dl>:<p className="rounded-lg bg-slate-50 p-2">Original payment split unavailable. Check the customer account.</p>}
      {paid&&<p className="mt-1 text-slate-600">Later payments and returns are shown separately.</p>}</div>
      <dl className="grid grid-cols-[1fr_auto] content-start gap-1 p-2">
        {Number.isFinite(tx.subtotal) && <><dt>Subtotal</dt><dd>{rupees(tx.subtotal)}</dd></>}
        {tx.discountAmount>0 && <><dt>Invoice discount</dt><dd>−{rupees(tx.discountAmount)}</dd></>}
        {Number.isFinite(tx.tax) && <><dt>Tax (saved amount)</dt><dd>{rupees(tx.tax)}</dd></>}
        <dt className="font-bold">Total</dt><dd className="font-bold">{rupees(tx.total)}</dd>
      </dl>
      {(transport!==0||delivery!==0)&&<div className="rounded-lg border p-2 sm:col-span-2">
        <dl className="grid grid-cols-[1fr_auto] gap-1">
          <dt>Transport</dt><dd>{formatted(transport)}</dd>
          <dt>Delivery</dt><dd>{formatted(delivery)}</dd>
        </dl>
        <p className="mt-1 text-slate-600">{chargeNote}</p>
      </div>}
    </div>
  </section>;
}
