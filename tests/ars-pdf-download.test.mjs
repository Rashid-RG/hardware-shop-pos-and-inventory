import test from 'node:test';
import assert from 'node:assert/strict';
import {readArsPdf} from '../src/utils/verifiedPdf.ts';
import {renderArsPaymentReceiptPdf} from '../src/utils/arsPaymentReceiptPdf.ts';

const reply=(body,type='application/pdf',status=200)=>new Response(body,{status,headers:{'Content-Type':type}});
test('receipt download keeps the exact bytes of a complete ARS document',async()=>{
 const pdf=await renderArsPaymentReceiptPdf({id:'TEST',customerName:'Sample',date:'2026-11-30',paymentMethod:'Cash',amount:9800,recordedBy:'Test'},'ARS Distributors',null);
 const result=await readArsPdf(reply(pdf,'application/pdf; charset=binary'));
 assert.deepEqual(Buffer.from(await result.arrayBuffer()),pdf);
});
test('wrong type, partial, empty, truncated and error downloads never reach print preview',async()=>{
 const sample='%PDF-1.4\n%%EOF\n';
 for(const response of [reply(sample,'text/html'),reply(sample,'application/pdf-error'),reply(sample,'application/pdf',206),reply(sample,'application/pdf',503),reply(''),reply('<html>Login</html>'),reply('%PDF-1.4\ntruncated'),reply(sample+'error')]){
  await assert.rejects(readArsPdf(response),/PDF/);
 }
});
