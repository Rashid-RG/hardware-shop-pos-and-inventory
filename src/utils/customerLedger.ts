import { reportDay } from './reporting.ts';
import {readCheckoutPaymentSummary} from './mixedCheckout.ts';
import type {CustomerReturnHistory} from './customerReturnHistory.ts';
import type { Customer, CustomerCreditPayment, SalesTransaction } from '../types';

export type CustomerLedgerEntry = {
  id: string;
  kind: 'Credit invoice' | 'Credit repayment' | 'Credit refund' | 'Historical opening' | 'Sales return' | 'Collection refunded';
  date: string;
  reference: string;
  details: string;
  debit: number;
  credit: number;
  balance: number;
};

export type CustomerLedger = {
  openingBalance: number;
  closingBalance: number;
  recordedChange: number;
  hasOpeningDifference: boolean;
  entries: CustomerLedgerEntry[];
};

export const toCents = (value: number): number => {
  if (!Number.isFinite(value)) throw new Error('Invalid customer financial amount.');
  return Math.round(value * 100);
};
const fromCents = (value: number) => value / 100;

export type HistoricalOpening = { id:string; shopId:string; customerId:string; billNumber:string; activationDay:string; openingAmount:number };

type PendingEntry = Omit<CustomerLedgerEntry, 'balance'>;

/**
 * Reconstruct known credit movements and anchor them to the authoritative
 * customer credit_balance. An unexplained starting difference is displayed,
 * NEVER silently labelled zero or treated as a new invoice/repayment.
 * Dates on imported credit repayments may only have day precision.
 */
export function buildCustomerLedger(
  customer: Customer,
  invoices: SalesTransaction[],
  payments: CustomerCreditPayment[],
  historicalOpenings: HistoricalOpening[] = [],
  returnHistory?: CustomerReturnHistory,
): CustomerLedger {
  const events: PendingEntry[] = [];
  const safeDate = (value: string | undefined) => String(value || '');
  const seenOpenings=new Set<string>();
  for(const opening of historicalOpenings){
    if(opening.shopId!==customer.shopId||opening.customerId!==customer.id)continue;
    const cents=toCents(opening.openingAmount);
    if(cents<=0||seenOpenings.has(opening.id)||!/^\d{4}-\d{2}-\d{2}$/.test(opening.activationDay))throw Error('Invalid or duplicate historical opening.');
    seenOpenings.add(opening.id);
    events.push({id:'historical:'+opening.id,kind:'Historical opening',date:opening.activationDay,reference:opening.billNumber,details:'Verified opening debt activated',debit:fromCents(cents),credit:0});
  }
  for (const invoice of invoices) {
    if (invoice.customerId !== customer.id || invoice.shopId !== customer.shopId) continue;
    if (invoice.paymentMethod !== 'Credit Account') continue;
    const cents = toCents(Number(invoice.total));
    if (cents < 0) throw new Error('Credit invoice cannot be negative.');
    events.push({
      id: 'invoice:' + invoice.id,
      kind: 'Credit invoice',
      date: safeDate(invoice.date),
      reference: invoice.invoiceNumber,
      details: 'Credit sale',
      debit: fromCents(cents), credit: 0,
    });
    if (invoice.status === 'Refunded') {
      if (!invoice.refundedAt) {
        throw new Error('Refund date missing for credit invoice ' + invoice.invoiceNumber);
      }
      const summary=readCheckoutPaymentSummary(invoice.wholesaleMeta?.checkoutPaymentSummary,invoice.total);
      const immediate=summary?toCents(summary.cash)+toCents(summary.bankTransfer):0;
      const linked=payments.filter(p=>p.shopId===customer.shopId&&p.customerId===customer.id&&p.invoiceId===invoice.id);
      const verifiedImmediate=linked.filter(p=>['checkout-payment-'+invoice.id+'-0','checkout-payment-'+invoice.id+'-1'].includes(p.id)).reduce((n,p)=>n+toCents(p.amount),0);
      const collected=linked.reduce((n,p)=>n+toCents(p.amount),0);
      if((immediate&&verifiedImmediate!==immediate)||collected>cents||linked.some(p=>(!['Cash','Bank Transfer'].includes(p.paymentMethod)&&!(p.paymentMethod==='Cheque'&&p.id.startsWith('cpay-cheque-')))||toCents(p.amount)<=0||reportDay(p.date)>reportDay(invoice.refundedAt!)))throw Error('Refund payment history requires reconciliation.');
      if(returnHistory){
        const recorded=returnHistory.refunds.filter(r=>r.shopId===customer.shopId&&r.customerId===customer.id&&r.invoiceId===invoice.id);
        if(recorded.length!==linked.length||linked.some(p=>!recorded.some(r=>r.paymentId===p.id&&toCents(r.amount)===toCents(p.amount)&&r.date===reportDay(invoice.refundedAt!))))throw Error('Refund movement history requires reconciliation.');
        for(const r of recorded)events.push({id:'collection-refund:'+r.id,kind:'Collection refunded',date:r.date,reference:invoice.invoiceNumber,details:'Previously received funds returned',debit: r.amount,credit:0});
      }
      events.push({
        id: 'refund:' + invoice.id,
        kind: 'Credit refund',
        date: safeDate(invoice.refundedAt),
        reference: invoice.invoiceNumber,
        details: (collected?'Remaining credit cancelled; verified collections refunded':'Credit invoice refunded') + (invoice.refundReason ? ': ' + invoice.refundReason : ''),
        debit: 0, credit: fromCents(returnHistory?cents:cents-collected),
      });
    }
  }
  if(returnHistory){
    for(const r of returnHistory.returns){
      if(r.shopId!==customer.shopId||r.customerId!==customer.id)continue;
      const invoice=invoices.find(i=>i.id===r.invoiceId&&i.shopId===r.shopId&&i.customerId===r.customerId);
      if(!invoice||invoice.status!=='Completed'||invoice.paymentMethod!=='Credit Account'||reportDay(invoice.date)>r.date)throw Error('Sales return history requires reconciliation.');
      const prior=returnHistory.returns.filter(x=>x.shopId===r.shopId&&x.customerId===r.customerId&&x.invoiceId===r.invoiceId).reduce((sum,x)=>sum+toCents(x.receivableReduction),0);
      const paid=payments.filter(p=>p.shopId===r.shopId&&p.customerId===r.customerId&&p.invoiceId===r.invoiceId).reduce((sum,p)=>sum+toCents(p.amount),0);
      if(!Number.isSafeInteger(prior)||!Number.isSafeInteger(paid)||prior<0||paid<0||prior+paid>toCents(invoice.total))throw Error('Sales return history exceeds invoice receivable.');
      if(r.receivableReduction>0)events.push({id:'sales-return:'+r.id,kind:'Sales return',date:r.date,reference:invoice.invoiceNumber,details:r.reason,debit:0,credit:r.receivableReduction});
    }
  }
  for (const payment of payments) {
    if (payment.customerId !== customer.id || payment.shopId !== customer.shopId) continue;
    const cents = toCents(Number(payment.amount));
    if (cents <= 0) throw new Error('Credit repayment must be positive.');
    events.push({
      id: 'payment:' + payment.id,
      kind: 'Credit repayment',
      date: safeDate(payment.date),
      reference: payment.receiptSnapshot?.invoiceNumber || payment.paymentMethod,
      details: payment.note || 'Customer credit repayment',
      debit: 0, credit: fromCents(cents),
    });
  }

  // Stable sorting is necessary when older payment records have only a date.
  // Identical-day order is for presentation; it does not establish timestamps.
  const priority: Record<PendingEntry['kind'], number> = {
    'Historical opening': 0, 'Credit invoice': 1, 'Credit repayment': 2, 'Sales return': 3, 'Collection refunded': 4, 'Credit refund': 5,
  };
  events.sort((a, b) =>
    reportDay(a.date).localeCompare(reportDay(b.date))
    || priority[a.kind] - priority[b.kind]
    || a.id.localeCompare(b.id));
  const closingCents = toCents(Number(customer.creditBalance || 0));
  const changeCents = events.reduce((sum, item) =>
    sum + toCents(item.debit) - toCents(item.credit), 0);
  const openingCents = closingCents - changeCents;
  let running = openingCents;
  const entries = events.map((entry) => {
    running += toCents(entry.debit) - toCents(entry.credit);
    return { ...entry, balance: fromCents(running) };
  });
  if (running !== closingCents) throw new Error('Customer ledger did not reconcile.');
  return {
    openingBalance: fromCents(openingCents),
    closingBalance: fromCents(closingCents),
    recordedChange: fromCents(changeCents),
    hasOpeningDifference: openingCents !== 0,
    entries,
  };
}

export function filterCustomerLedger(
  ledger: CustomerLedger,
  options: { from?: string; to?: string; search?: string; kind?: 'all' | CustomerLedgerEntry['kind'] },
) {
  const search = (options.search || '').trim().toLowerCase();
  const entries = ledger.entries.filter((entry) => {
    const date = reportDay(entry.date);
    return (!options.from || date >= options.from)
      && (!options.to || date <= options.to)
      && (!options.kind || options.kind === 'all' || entry.kind === options.kind)
      && (!search || [entry.reference, entry.details, entry.kind]
        .some((value) => value.toLowerCase().includes(search)));
  });
  const filteredDebit = entries.reduce((sum, entry) => sum + toCents(entry.debit), 0);
  const filteredCredit = entries.reduce((sum, entry) => sum + toCents(entry.credit), 0);
  // Full-ledger balances are intentionally preserved even when filtering rows.
  // Summing only matching rows must never be represented as a true closing balance.
  return {
    entries,
    filteredDebit: fromCents(filteredDebit),
    filteredCredit: fromCents(filteredCredit),
    isFiltered: Boolean(options.from || options.to || search || (options.kind && options.kind !== 'all')),
  };
}

/** Date-window balances use every movement, independently of search/type filters. */
export function customerStatementPeriod(ledger:CustomerLedger,from='',to=''){
 const valid=(v:string)=>!v||(/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v);
 if(!valid(from)||!valid(to)||(from&&to&&from>to))throw Error('Select a valid statement date range.');
 let opening=toCents(ledger.openingBalance),debit=0,credit=0;
 for(const row of ledger.entries){
 const day=reportDay(row.date);
 if(!day||!valid(day))throw Error('A recorded credit movement has an invalid date.');
 const d=toCents(row.debit),c=toCents(row.credit);
 if(from&&day<from){opening+=d-c;continue;}
 if(to&&day>to)continue;
 debit+=d;credit+=c;
 }
 const closing=opening+debit-credit;
 if(![opening,debit,credit,closing].every(Number.isSafeInteger))throw Error('Statement exceeds supported amount range.');
 return {opening:opening/100,debit:debit/100,credit:credit/100,closing:closing/100,hasOpeningDifference:ledger.hasOpeningDifference};
}
