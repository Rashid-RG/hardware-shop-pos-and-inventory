import test from 'node:test';
import assert from 'node:assert/strict';
import {renderArsInvoicePdf} from '../src/utils/arsInvoicePdf.ts';
import {runEpson} from '../backend/epsonInvoice.mjs';

for(const [paper,w,h] of [['ARS-240x270',240,270],['A4',210,297]]){
  test('Actual ARS invoice pages and non-printing Windows renderer · '+paper,async()=>{
    const invoice={date:'2026-12-22',invoiceNumber:'TEST-052',paymentMethod:'Cash',subtotal:5000,total:5000,
      items:Array.from({length:50},()=>({productName:'Test',variantSku:'T',quantity:1,sellingPrice:100}))};
    const pdf=await renderArsInvoicePdf(invoice,'ARS TEST',{copyType:'Original Copy',printSequence:1,watermarkText:'ORIGINAL COPY'},null,undefined,undefined,paper);
    const boxes=[...pdf.toString('latin1').matchAll(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/g)];
    assert.ok(boxes.length>1);
    for(const [,width,height] of boxes){
      assert.ok(Math.abs(width*25.4/72-w)<0.02);
      assert.ok(Math.abs(height*25.4/72-h)<0.02);
    }
    if(process.platform==='win32'){
      // Diagnostic uses a synthetic queue and memory images. No printer is opened.
      const result=await runEpson(paper,'',pdf,true);
      assert.equal(result.ok,true,JSON.stringify(result));
      assert.equal(result.sent,false);
    }
  });
}
