import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('../src/components/'+name+'.tsx',import.meta.url),'utf8');
const reports=read('ReportsView'),customers=read('CustomerEmployeeView');
test('invoice details preserve historical unit information and do not infer units from current catalogue',()=>{
 for(const source of [reports,customers]){
  assert.match(source,/savedSaleUnit\(item\)\|\|'Not recorded'/);
  assert.match(source,/item.sellingUnitId&&Number.isSafeInteger\(item.baseUnitsPerSaleUnit\)&&Number\(item.baseUnitsPerSaleUnit\)>0/);
  assert.match(source,/item.baseUnitsPerSaleUnit\} base units \/ U\/M/);
  assert.match(source,/selectedInvoice.refundedAt\?reportDay\(selectedInvoice.refundedAt\):'Not recorded'/);
  assert.match(source,/selectedInvoice.refundReason/);
 }
});
test('report invoice linked collections use exact shop customer and invoice across loaded dates',()=>{
 const source=reports.slice(reports.indexOf('const invoicePayments='),reports.indexOf('const filteredExpenses ='));
 assert.match(source,/selectedInvoice&&selectedInvoice.customerId\?customerCreditPayments.filter\(p=>p.shopId===selectedInvoice.shopId&&p.customerId===selectedInvoice.customerId&&p.invoiceId===selectedInvoice.id\)/);
 assert.doesNotMatch(source,/inReportPeriod|fromDate|toDate/);
 assert.match(reports,/Gross linked collections in loaded records across all dates/);
 assert.match(reports,/Not a net amount received or current receivable balance/);
});
test('report side panel has safe close actions and retains read-only boundaries',()=>{
 const start=reports.indexOf('<SidePanelFrame aria-label="Saved sales invoice details"'),end=reports.indexOf('</SidePanelFrame>',start);
 assert.ok(start>=0&&end>start);
 const panel=reports.slice(start,end);
 assert.match(panel,/selectedInvoice.items.map/);
 assert.match(panel,/amount\(item.sellingPrice\)/);
 assert.match(panel,/amount\(selectedInvoice.total\)/);
 assert.match(panel,/invoicePayments.map/);
 assert.match(panel,/shrink-0 flex flex-wrap justify-between/);
 assert.match(panel,/onClick=\{\(\)=>setInvoiceSelection\(null\)\}/);
 assert.doesNotMatch(panel,/\bfetch\(|onRefund|onEdit|onPrint|handleCheckout/);
 assert.match(reports,/event.preventDefault\(\);setInvoiceSelection\(null\)/);
 assert.match(customers,/selectedCollectionSummary.uncertain/);
 assert.match(customers,/<MixedInvoiceRefundPanel/);
});
