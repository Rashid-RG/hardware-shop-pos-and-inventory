import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('only the billing invoice route selects ARS continuous paper; all other PDF documents use A4',()=>{
 const server=source('server.ts');
 assert.equal((server.match(/'ARS-240x270'/g)||[]).length,1);
 assert.match(server,/invoiceCompanyMeta, contact, 'ARS-240x270'/);
 for(const file of ['src/utils/arsPaymentReceiptPdf.ts','src/utils/arsHandoverVoucherPdf.ts','src/utils/arsDisbursementVoucherPdf.ts','backend/monthlyPayrollPdf.ts','backend/payslip.ts']){
  assert.match(source(file),/size:\s*'A4'/,file);
  assert.doesNotMatch(source(file),/ARS-240x270/,file);
 }
 assert.match(source('src/utils/businessReportPdf.ts'),/size:'A4',layout:'landscape'/);
 for(const file of ['src/utils/deliveryNote.ts','src/utils/grnDocument.ts','src/utils/quotationDocument.ts']){
  assert.match(source(file),/@page\{size:A4 portrait/,file);
  assert.doesNotMatch(source(file),/ARS-240x270/,file);
 }
 assert.match(source('src/utils/businessReport.ts'),/@page\{size:A4 landscape/);
});
test('customer report filter is branch-scoped and applies to both displayed records and exports',()=>{
 const s=source('src/components/ReportsView.tsx');
 assert.match(s,/Filter reports by customer/);
 assert.match(s,/!selectedCustomer\|\|t.customerId===selectedCustomer/);
 assert.match(s,/!selectedCustomer\|\|p.customerId===selectedCustomer/);
 assert.match(s,/t.shopId===taxConfig.activeShopId/);
 assert.match(s,/p.shopId===taxConfig.activeShopId/);
 assert.match(s,/rows:collections.map/);
 assert.match(s,/rows:filteredTx.map/);
 assert.equal((s.match(/show:financial&&!selectedCustomer/g)||[]).length,2);
 assert.match(s,/filter\(kpi=>kpi.show\)/);
});
