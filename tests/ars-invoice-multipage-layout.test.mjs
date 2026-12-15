import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { renderArsInvoicePdf } from '../src/utils/arsInvoicePdf.ts';

// PDFKit uses standard Helvetica fonts and hexadecimal text runs for this invoice.
function pageTexts(pdf) {
  return Array.from(pdf.toString('latin1').matchAll(/\bstream\r?\n([\s\S]*?)\r?\nendstream/g), stream => {
    let instructions; try { instructions = inflateSync(Buffer.from(stream[1], 'latin1')).toString('latin1'); } catch { return null; }
    if(!/\bBT\b/.test(instructions)||! /\bTJ\b/.test(instructions))return null;
    return Array.from(instructions.matchAll(/\[([^\]]*)\]\s*TJ/g), row =>
      Array.from(row[1].matchAll(/<([\da-f]+)>/gi), run => Buffer.from(run[1], 'hex').toString('latin1')).join('')
    ).join(' ');
  }).filter(v=>v!==null);
}

for (const count of [4, 48]) {
  test('portrait invoice preserves layout and all saved rows for ' + count + ' items', async () => {
    const items = Array.from({ length: count }, (_, i) => ({
      productId: 'internal-id-' + (i + 100), variantSku: 'SKU-' + (i + 100), productName: 'Steel bolts',
      invoiceDescription: i % 2 ? 'Original box with the full saved description' : undefined,
      quantity: 1, sellingPrice: 100,
    }));
    const pdf = await renderArsInvoicePdf({
      items, invoiceNumber: 'ARS-TEST', date: '2026-11-24T08:00:00Z', customerName: 'Test buyer',
      salesRepName: 'Sales rep', paymentMethod: 'Cash', subtotal: count*100, total: count*100, cashReceived: count*100+500, changeDue: 500,
    }, 'ARS Hardware', { watermarkText:'SHOP STAMP / PAID / AUTHORIZED' }, null);
    assert.match(pdf.toString('latin1'), /\/MediaBox \[0 0 595\.28 841\.89\]/);
    const pages = pageTexts(pdf);
    if (count === 4) assert.equal(pages.length, 1);
    else assert.ok(pages.length > 1);
    pages.forEach((page, i) => {
      for (const label of ['ARS Distributor', 'CUSTOMER INVOICE', 'ARS-TEST', 'Test buyer', 'Sales rep',
        'Powered by RS Nextward', 'Page ' + (i+1) + ' of ' + pages.length]) assert.ok(page.includes(label), label);
      for (const label of ['Prepared By', 'Received By', 'Authorized By']) {
        assert.equal(page.includes(label), i === pages.length-1, label);
      }
      assert.doesNotMatch(page, /SHOP STAMP|Cash Received|Change Due|Amount Paid|Balance Due/);
    });
    const printed = pages.join(' ').replace(/\s+/g, ' ');
    assert.deepEqual(printed.match(/SKU-\d+/g), items.map(item => item.variantSku));
    assert.equal(printed.match(/Original box with the full saved description/g)?.length, count / 2);
    assert.doesNotMatch(printed, /internal-id-/);
  });
}

test('four saved packaging units print beside quantity on one portrait page', async () => {
  const items = [
    { productName: 'Floor tiles · Box of 4 tiles', invoiceDescription: '' },
    { productName: 'Door hinges', invoiceDescription: 'Pair' },
    { productName: 'Cutting discs', invoiceDescription: 'Pack of 10' },
    { productName: 'Bolts', invoiceDescription: 'Pack of 10', variantUnit: 'Case' },
  ].map((item, i) => ({ ...item, productId: String(i), sellingPrice: 10, quantity: 1 }));
  const pdf = await renderArsInvoicePdf({
    items, invoiceNumber: 'UNIT-TEST', date: '2026-11-24', subtotal: 40, total: 40,
  }, 'ARS Hardware', {}, null);
  const pages = pageTexts(pdf);
  assert.equal(pages.length, 1);
  assert.match(pages[0], /U\/M Qty/);
  for (const unit of ['Box', 'Pair', 'Pack', 'Case']) assert.ok(pages[0].includes(unit + ' 1 Rs.'));
});

for (const count of [4,48]) {
  test('agreed credit due date prints on every A4 page without adding pages', async () => {
    const tx={invoiceNumber:'TERMS-TEST',date:'2026-11-24T08:00:00Z',customerName:'Test buyer',paymentMethod:'Credit Account',subtotal:count*100,total:count*100,items:Array.from({length:count},(_,i)=>({productId:'SKU-'+i,productName:'Steel bolts',quantity:1,sellingPrice:100}))};
    const meta={copyType:'Reprinted Invoice',printSequence:2,watermarkText:'REPRINTED'};
    const plain=pageTexts(await renderArsInvoicePdf(tx,'ARS Distributor',meta,null));
    const agreed=pageTexts(await renderArsInvoicePdf({...tx,creditDueDate:'2026-12-25'},'ARS Distributor',meta,null));
    assert.equal(agreed.length,plain.length);
    for(const page of agreed){assert.match(page,/Due Date/);assert.match(page,/25\/12\/2026/);}
    for(const page of plain)assert.doesNotMatch(page,/Due Date/);
    const paid=pageTexts(await renderArsInvoicePdf({...tx,paymentMethod:'Cash',creditDueDate:'2026-12-25'},'ARS Distributor',meta,null));
    for(const page of paid)assert.doesNotMatch(page,/Due Date/);
  });
}

test('23 short hardware lines fit one A4 page with readable contact numbers and saved SKU codes', async()=>{
 const items=Array.from({length:23},(_,i)=>({productId:'internal-'+i,variantSku:'HW-'+(1000+i),productName:'Hardware item '+(i+1),invoiceDescription:'Standard hardware',sellingUnitLabel:i%2?'Box':'Piece',quantity:1,sellingPrice:100}));
 const pages=pageTexts(await renderArsInvoicePdf({items,invoiceNumber:'ARS-INV-26-10010',date:'2026-11-25T08:00:00Z',customerName:'Trade customer',salesRepName:'Sales rep',paymentMethod:'Credit Account',subtotal:2300,total:2300},'ARS Distributors',{},null,undefined,{address:'5/4, Behind the Court, Galgamuwa',phone:'0777 373316, 0777 721284, 0770 271439'}));
 assert.equal(pages.length,1);
 const body=pages.join(' ').replace(/\s+/g,' ');
 assert.deepEqual(body.match(/HW-\d+/g),items.map(i=>i.variantSku));
 for(const label of ['0777 373316','0777 721284','0770 271439','ARS-INV-26-10010','Balance Due','Prepared By','Received By','Authorized By'])assert.ok(body.includes(label),label);
 assert.doesNotMatch(body,/internal-/);
});

for(const count of [21,48]){
 test('240 x 270 mm continuous form preserves all rows and complete footer for '+count+' items',async()=>{
  const items=Array.from({length:count},(_,i)=>({productId:'internal-'+i,variantSku:'CF-'+(1000+i),productName:'Hardware item '+(i+1),invoiceDescription:'Standard hardware',sellingUnitLabel:i%2?'Box':'Piece',quantity:1,sellingPrice:100}));
  const pdf=await renderArsInvoicePdf({items,invoiceNumber:'CF-TEST',date:'2026-11-25T08:00:00Z',customerName:'Trade customer',salesRepName:'Sales rep',paymentMethod:'Credit Account',subtotal:count*100,total:count*100},'ARS Distributors',{},null,undefined,{address:'Galgamuwa',phone:'0777 373316, 0777 721284, 0770 271439'},'ARS-240x270');
  const media=Array.from(pdf.toString('latin1').matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g));
  const pages=pageTexts(pdf);
  assert.equal(media.length,pages.length);
  assert.match(pdf.toString('latin1'),/\/Subtype \/Image/);
  assert.doesNotMatch(pages.join(' '),/Smart systems for business/);
  for(const box of media){
   assert.ok(Math.abs(Number(box[1])-240*72/25.4)<0.01);
   assert.ok(Math.abs(Number(box[2])-270*72/25.4)<0.01);
  }
  if(count===21)assert.equal(pages.length,1);else assert.ok(pages.length>1);
  assert.deepEqual(pages.join(' ').match(/CF-\d+/g),items.map(i=>i.variantSku));
  pages.forEach((page,i)=>{
   for(const label of ['Powered by RS Nextward','Page '+(i+1)+' of '+pages.length])assert.ok(page.includes(label),label);
   assert.equal(page.includes('Prepared By'),i===pages.length-1);
  });
 });
}


test('continuous invoice uses calibrated higher header while retaining top clearance and complete footer',async()=>{
 const tx={invoiceNumber:'TOP-CLEARANCE',date:'2026-11-30T12:00:00Z',customerName:'Trade customer',paymentMethod:'Credit Account',subtotal:100,total:100,items:[{productId:'one',variantSku:'ONE',productName:'Steel bolts',quantity:1,sellingPrice:100}]};
 const args=[tx,'ARS Distributors',{},null,undefined,{address:'Galgamuwa',phone:'076 013 0922'}];
 const firstTitleY=pdf=>{
  for(const stream of pdf.toString('latin1').matchAll(/\bstream\r?\n([\s\S]*?)\r?\nendstream/g)){
   let instructions;try{instructions=inflateSync(Buffer.from(stream[1],'latin1')).toString('latin1');}catch{continue;}
   for(const run of instructions.matchAll(/1 0 0 1 ([\d.]+) ([\d.]+) Tm\s*(?:\/[^\r\n]+ Tf\s*)?\[([^\]]*)\]\s*TJ/g)){
    const label=Array.from(run[3].matchAll(/<([\da-f]+)>/gi),part=>Buffer.from(part[1],'hex').toString('latin1')).join('');
    if(label==='CUSTOMER INVOICE')return Number(run[2]);
   }
  }
  throw Error('Title text coordinate not found');
 };
 const a4=await renderArsInvoicePdf(...args,'A4');
 const continuous=await renderArsInvoicePdf(...args,'ARS-240x270');
 const a4Top=841.89-firstTitleY(a4),continuousTop=270*72/25.4-firstTitleY(continuous);
 // Exactly 6 mm of additional top inset, not the previous 12 mm.
 // The first title's baseline must still be safely away from the paper edge.
 assert.ok(Math.abs(continuousTop-a4Top-6*72/25.4)<0.1);
 assert.ok(continuousTop*25.4/72>=14 && continuousTop*25.4/72<=17);
 assert.equal(pageTexts(continuous).length,1);
 for(const label of ['TOP-CLEARANCE','Prepared By','Powered by RS Nextward','Page 1 of 1'])assert.ok(pageTexts(continuous)[0].includes(label),label);
});

for(const count of [4,20,23,30,50]){
 test('continuous invoice repeats full header and fixed footer for '+count+' lines',async()=>{
  const items=Array.from({length:count},(_,i)=>({productId:'internal-'+i,variantSku:'FX-'+(1000+i),productName:'Steel bolts',invoiceDescription:'Standard hardware',sellingUnitLabel:i%2?'Box':'Piece',quantity:1,sellingPrice:100,discount:i%2?10:0}));
  const pdf=await renderArsInvoicePdf({invoiceNumber:'FIXED-HEADER-TEST',date:'2026-11-25T08:00:00Z',customerName:'Test Trade Customer',customerAddress:'Test Customer Address',customerPhone:'077 123 4567',salesRepName:'Test Sales Rep',paymentMethod:'Credit Account',creditDueDate:'2026-12-25',subtotal:count*95,total:count*95,items},'ARS Distributors',{},null,{companyLegalName:'ARS Distributors'},{address:'Test Company Address',phone:'076 013 0922'},'ARS-240x270');
  const pages=pageTexts(pdf);
  assert.ok(pages.length>=1);
  if(count===4)assert.equal(pages.length,1);
  if(count===50)assert.ok(pages.length>1);
  const all=pages.join(' ');
  assert.deepEqual(all.match(/FX-\d+/g),items.map(i=>i.variantSku));
  pages.forEach((page,index)=>{
   for(const label of ['ARS Distributors','CUSTOMER INVOICE','FIXED-HEADER-TEST','Test Company Address','076 013 0922','Test Trade Customer','Test Customer Address','077 123 4567','Test Sales Rep','Due Date','25/12/2026','Powered by RS Nextward','Page '+(index+1)+' of '+pages.length])assert.ok(page.includes(label),label);
   assert.equal(page.includes('Prepared By'),index===pages.length-1);
   assert.equal(page.includes('Balance Due'),index===pages.length-1);
  });
  const streams=Array.from(pdf.toString('latin1').matchAll(/\bstream\r?\n([\s\S]*?)\r?\nendstream/g),entry=>{try{return inflateSync(Buffer.from(entry[1],'latin1')).toString('latin1');}catch{return '';}}).filter(s=>/\bBT\b/.test(s)&&/\bTJ\b/.test(s));
  function coordinates(label,selectedStreams=streams){
   return selectedStreams.map(stream=>{
    for(const run of stream.matchAll(/1 0 0 1 ([-\d.]+) ([-\d.]+) Tm\s*(?:\/[^\r\n]+ Tf\s*)?\[([^\]]*)\]\s*TJ/g)){
     const value=Array.from(run[3].matchAll(/<([\da-f]+)>/gi),part=>Buffer.from(part[1],'hex').toString('latin1')).join('');
     if(value===label)return [Number(run[1]),Number(run[2])];
    }
    throw Error('Missing fixed coordinate: '+label);
   });
  }
  for(const label of ['CUSTOMER INVOICE','Powered by RS Nextward']){
   const points=coordinates(label);
   assert.equal(points.length,pages.length);
   for(const point of points)assert.deepEqual(point,points[0],label+' must remain fixed on each page');
  }
  // PDF text matrices measure upward from the bottom of the physical page.
  const toMm=pt=>pt*25.4/72;
  const brandY=toMm(coordinates('Powered by RS Nextward')[0][1]);
  // Helvetica baseline is stable across short, full and multipage bills.
  assert.ok(brandY>=17.5&&brandY<=18.5,'Brand credit must occupy the fixed lower footer');
  const titleTop=270-toMm(coordinates('CUSTOMER INVOICE')[0][1]);
  assert.ok(titleTop>=14&&titleTop<=17,'Header must occupy the higher fixed top position');
  for(let i=0;i<streams.length;i++){
   const pageY=toMm(coordinates('Page '+(i+1)+' of '+pages.length,[streams[i]])[0][1]);
   assert.ok(pageY>=5&&pageY<=6.5,'Page number baseline must retain at least 5 mm bottom clearance');
  }
  for(const label of ['Prepared By','Received By','Authorized By']){
   const signatureY=toMm(coordinates(label,[streams.at(-1)])[0][1]);
   assert.ok(signatureY>=32.5&&signatureY<=34.5,label+' must occupy the fixed lower final-page signature area');
  }
 });
}

test('mixed-payment continuous invoice preserves original allocation on reprints and all rows',async()=>{
 const items=Array.from({length:50},(_,i)=>({productId:'internal-'+i,variantSku:'MP-'+(1000+i),productName:'Steel bolts',sellingUnitLabel:'Piece',quantity:1,sellingPrice:2000}));
 const tx={invoiceNumber:'MIXED-TEST',date:'2026-12-02T08:00:00Z',customerName:'Trade buyer',salesRepName:'Sales rep',paymentMethod:'Credit Account',paymentStatus:'PARTIALLY PAID',subtotal:100000,total:100000,items,wholesaleMeta:{checkoutPaymentSummary:{cash:20000,bankTransfer:10000,pendingCheques:50000,otherCredit:20000,outstandingAtIssue:70000}}};
 const render=invoice=>renderArsInvoicePdf(invoice,'ARS Distributors',{copyType:'Original Copy',printSequence:1,watermarkText:'ORIGINAL COPY'},null,undefined,undefined,'ARS-240x270');
 const pages=pageTexts(await render(tx));
 const later=pageTexts(await render({...tx,paymentStatus:'PAID'}));
 assert.ok(pages.length>1);
 assert.deepEqual(pages.join(' ').match(/MP-\d+/g),items.map(i=>i.variantSku));
 const labels=['Cash at Issue','Bank at Issue','Pending Cheques','Other Credit','Due at Issue'];
 pages.forEach((page,index)=>{
  assert.ok(page.includes('CUSTOMER INVOICE'));
  assert.ok(page.includes('Powered by RS Nextward'));
  assert.ok(page.includes('Page '+(index+1)+' of '+pages.length));
  for(const label of labels)assert.equal(page.includes(label),index===pages.length-1,label);
 });
 const final=pages.at(-1).replace(/\s+/g,' '),reprint=later.at(-1).replace(/\s+/g,' ');
 for(const value of ['Cash at Issue Rs. 20,000.00','Bank at Issue Rs. 10,000.00','Pending Cheques Rs. 50,000.00','Other Credit Rs. 20,000.00','Due at Issue Rs. 70,000.00']){assert.ok(final.includes(value),value);assert.ok(reprint.includes(value),value);}
});

test('continuous discount invoice prints all saved line amounts and fixed discount on final page',async()=>{
 const items=Array.from({length:48},(_,i)=>({productId:'d-'+i,variantSku:'DISC-'+(1000+i),productName:'Steel bolts',sellingUnitLabel:i%2?'Box':'Piece',quantity:2,sellingPrice:125,discount:10,discountAmount:5}));
 const tx={invoiceNumber:'DISCOUNT-TEST',date:'2026-12-02T08:00:00Z',customerName:'Trade customer',paymentMethod:'Cash',subtotal:10560,discountAmount:560,total:10000,items,wholesaleMeta:{invoiceDiscountMode:'amount'}};
 const pages=pageTexts(await renderArsInvoicePdf(tx,'ARS Distributors',{},null,undefined,undefined,'ARS-240x270'));
 assert.ok(pages.length>1);
 assert.deepEqual(pages.join(' ').match(/DISC-\d+/g),items.map(i=>i.variantSku));
 for(const [i,page] of pages.entries()){
  assert.ok(page.includes('Powered by RS Nextward'));
  assert.ok(page.includes('Page '+(i+1)+' of '+pages.length));
  assert.equal(page.includes('Discount (Fixed)'),i===pages.length-1);
 }
 const body=pages.join(' ').replace(/\s+/g,' ');
 assert.equal(body.match(/Rs\. 30\.00/g)?.length,48);
 assert.equal(body.match(/Rs\. 220\.00/g)?.length,48);
 assert.match(pages.at(-1),/Rs\. 10,000\.00/);
});
test('oversized invoice header is rejected instead of emitting unintended blank pages',async()=>{
 const tx={invoiceNumber:'OVERLONG',date:'2026-12-02',customerName:'Trade customer',customerAddress:'Long address '.repeat(1500),paymentMethod:'Cash',subtotal:100,total:100,items:[{productId:'a',variantSku:'A',productName:'Steel bolts',quantity:1,sellingPrice:100}]};
 await assert.rejects(renderArsInvoicePdf(tx,'ARS Distributors',{},null,undefined,undefined,'ARS-240x270'),/printable area/);
});

test('printed bill includes public email, address and three complete formatted phones',async()=>{
 const tx={items:[{productId:'sample',variantSku:'HW-100',productName:'Hardware',quantity:1,sellingPrice:100}],invoiceNumber:'TEST-100',date:'2026-11-25T08:00:00Z',customerName:'Counter sale',paymentMethod:'Cash',subtotal:100,total:100};
 for(const form of [undefined,'ARS-240x270']){
  const pages=pageTexts(await renderArsInvoicePdf(tx,'Sample Shop',{},null,{supportEmail:'sales@example.invalid'},{address:'Sample Road',phone:'0110000000, 0770000000, +94710000000'},form));
  for(const value of ['sales@example.invalid','Sample Road','011 000 0000','077 000 0000','+94 71 000 0000'])
    assert.ok(pages[0].replace(/\s+/g,' ').includes(value),value);
 }
});
