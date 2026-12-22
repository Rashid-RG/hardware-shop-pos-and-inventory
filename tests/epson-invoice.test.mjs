import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validEpsonPaper,validEpsonQueue,runEpson,epsonMessage} from '../backend/epsonInvoice.mjs';
const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('Epson accepts only two paper presets and an exact driver identity',()=>{
  for(const v of ['A4','ARS-240x270'])assert.equal(validEpsonPaper(v),true);
  for(const v of ['A3',null,'ARS-270x240',{},'A4;print','240x270'])assert.equal(validEpsonPaper(v),false);
  for(const v of [null,[],{},'LPT1:','a'.repeat(63),'a'.repeat(65)])assert.equal(validEpsonQueue(v),false);
  assert.equal(validEpsonQueue('b'.repeat(64)),true);
  assert.throws(()=>runEpson('Letter'));
  assert.throws(()=>runEpson('A4','untrusted',Buffer.from('%PDF-')));
  assert.throws(()=>runEpson('A4','e'.repeat(64),Buffer.from('invalid')));
  assert.match(epsonMessage('paper'),/Nothing was sent/);
});
test('local audited invoice only, no web PDF upload, global settings change or implicit retry',()=>{
  const server=source('server.ts'),view=source('src/components/POSView.tsx');
  const route=server.split("app.post('/api/transactions/:id/print'")[1].split("app.get('/api/transactions/:id/print-logs'")[0];
  assert.match(route,/desktopInvoicePrinting\(req\)/);
  assert.match(route,/t.shopId===activeShopId&&t.id===req.params.id/);
  assert.match(route,/await client.query\('COMMIT'\)[\s\S]*await buildInvoicePdfBuffer\(sale,[\s\S]*await runEpson\(epson.paper,epson.queue,pdf\)/);
  assert.match(route,/shop\.invoiceCompanyMeta,shop,epson\.paper==='A4'\);/);
  assert.match(server,/if\(useA4Sheet\)return renderArsInvoicePdf\(invoice,[^\n]+contact, 'A4'\);/);
  assert.doesNotMatch(route,/req.body\??\.pdf/);
  assert.equal(route.match(/await runEpson/g)?.length,1);
  assert.match(view,/if\(!direct\)await printReceiptInvoice\(txWithQr/);
  assert.match(view,/if\(!direct\)await printReceiptInvoice\(receiptModel/);
  assert.match(view,/epson:direct\?epson.target:undefined/);
  const helper=source('backend/epsonInvoice.mjs');
  assert.doesNotMatch(helper,/\b(?:SetPrinter|SetDefaultPrinter|AddForm|SetPrintConfiguration)\s*\(/);
  assert.match(helper,/if\(Match\(width,height,GetDeviceCaps/);
  assert.match(helper,/if\(\$data.queue -and \$key -ne \$data.queue\)/);
});
