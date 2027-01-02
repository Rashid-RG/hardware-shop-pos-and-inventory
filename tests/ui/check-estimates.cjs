// Local fixtures only. Exercise the real calculator, quotation and reporting screens.
const fs=require('node:fs'),path=require('node:path');
const {runRecoveryBrowser}=require('./run-recovery-browser.cjs');
async function fixture(){
 const React=require('react'),{createRoot}=require('react-dom/client');
 const Calc=require('./src/components/CalculatorsView.tsx').default;
 const Quote=require('./src/components/QuotationView.tsx').default;
 const Reports=require('./src/components/ReportsView.tsx').default;
 const {reportDay}=require('./src/utils/reporting.ts');
 const root=createRoot(document.querySelector('main'));
 const delay=()=>new Promise(r=>setTimeout(r,35));
 const check=(ok,msg)=>{if(!ok)throw Error(msg)};
 const get=s=>document.querySelector(s);
 async function wait(fn,label){
   for(let i=0;i<100;i++){const v=fn();if(v)return v;await delay()}
   throw Error('Missing '+label);
 }
 const field=s=>wait(()=>get(s),s);
 const byText=text=>wait(()=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes(text)),text);
 async function set(s,value){
   const el=await field(s),select=el.tagName==='SELECT';
   Object.getOwnPropertyDescriptor(select?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(el,String(value));
   el.dispatchEvent(new Event(select?'change':'input',{bubbles:true}));await delay();
 }
 const product={id:'t',shopId:'s',name:'Tile',sku:'T',quantity:1044,costPrice:50,sellingPrice:120,saleRules:{bulkFrom:1056,bulkPercent:10},sharedStockUnits:{
   baseUnit:'Piece',units:[{id:'p',label:'Piece',baseUnits:1,sellingPrice:120,wholesalePrice:100},
    {id:'b',label:'Box',baseUnits:12,sellingPrice:1300,wholesalePrice:1100}]}};
 const props={products:[product],customers:[],employees:[],quotations:[],cashierName:'Test',canSelectPriceTier:true,
   taxConfig:{activeShopId:'s',storeName:'Demo',currency:'LKR',taxRate:0,shopProfiles:[{id:'s',name:'Demo',taxRate:18}]}};
 let draft,pdf,blob,unexpected=[];
 window.fetch=async(url,opts={})=>{
   if(url==='/api/reports/render-pdf'){pdf=JSON.parse(opts.body);return Response.json({error:'End of preview'},{status:400});}
   if(opts.method&&opts.method!=='GET')unexpected.push(url);
   return Response.json([]);
 };
 root.render(React.createElement(Calc,{...props,onQuote:d=>draft=d}));
 await set('[aria-label="Stock product"]','t');
 await set('[aria-label="Estimate pricing"]','wholesale');
 await set('#ars-calc-room-length-ft',36);await set('#ars-calc-room-width-ft',29);
 await set('#ars-calc-tile-size-presets','1x1');await set('#ars-calc-waste-factor',0);
 const summary=get('[aria-label="Tile order estimate"]');
 check(summary.innerText.includes('87 boxes')&&summary.innerText.includes('95,700.00')&&summary.innerText.includes('0 pieces short'),'box quantity, stock and rate');
 check(summary.scrollWidth<=summary.clientWidth+1,'tile overflow');
 check(get('#ars-calc-tiles-per-box').readOnly&&get('#ars-calc-tiles-per-box').value==='12','pack size');
 await set('[aria-label="Estimate selling unit"]','p');
 check(summary.innerText.includes('1044 pieces')&&summary.innerText.includes('104,400.00'),'piece rate');
 await set('[aria-label="Estimate selling unit"]','b');
 (await byText('Add to quotation')).click();await delay();
 check(draft?.item?.quantity===87&&draft.item.sellingUnitId==='b','draft unit');
 (await byText('Business & Inventory')).click();
 await set('#ars-calc-base-price',1000);
 check(document.body.innerText.includes('1080.00'),'invoice total');
 await set('[aria-label="Discount type"]','item');
 check(document.body.innerText.includes('1062.00'),'item total');
 await set('#ars-calc-margin',100);await set('#ars-calc-discount',101);
 check(!/Infinity|NaN|Rs\.\-/.test(document.body.innerText)&&document.querySelectorAll('[role=alert]').length>=2,'invalid percentage handling');
 root.render(React.createElement(Quote,{...props,initialDraft:draft}));
 const dialog=await field('[aria-label="New quotation"]');
 check(get('[aria-label="Quotation U/M"]').value==='b'&&get('[aria-label="Quotation price tier"]').value==='wholesale','quotation units and pricing');
 check(dialog.innerText.includes('95700.00')&&dialog.innerText.includes('112926.00'),'quotation subtotal and tax');
 check(dialog.scrollWidth<=dialog.clientWidth+1,'quote overflow');
 const remove=get('[aria-label="Remove Tile line 1"]'),rect=remove.getBoundingClientRect();
 check(rect.left>=0&&rect.right<=innerWidth&&rect.width>0&&!remove.disabled,'remove line clipped');
 const qty='[aria-label="Tile quantity, line 1"]',pct='[aria-label="Tile discount percent, line 1"]';
 const submit=await byText('Save Quotation');
 await set(qty,1.5);check(submit.disabled&&dialog.innerText.includes('whole quantity'),'fractional quote');
 await set(qty,88);check(!submit.disabled&&dialog.innerText.includes('87120.00')&&dialog.innerText.includes('Bulk 10%'),'auto discount');
 await set(qty,87);check(dialog.innerText.includes('95700.00'),'removed auto discount');
 await set(pct,101);check(submit.disabled&&dialog.innerText.includes('0 to 100%'),'invalid quotation discount');
 await set(pct,0);await set('[aria-label="Invoice discount in rupees"]',96000);check(submit.disabled,'invoice over discount');
 await set('[aria-label="Invoice discount in rupees"]',100);check(!submit.disabled&&dialog.innerText.includes('112826.00'),'corrected total');
 remove.click();await delay();check(submit.disabled&&!get(qty),'remove line');
 const tx={id:'test',invoiceNumber:'B-01',shopId:'s',customerId:'cust',customerName:'Sample',date:reportDay(new Date()),paymentMethod:'Credit Account',
  subtotal:1000,tax:180,discountAmount:100,total:1080,status:'Completed',items:[{...draft.item,quantity:1,sellingPrice:1000}],
  wholesaleMeta:{lineMathVersion:1,stockUnitLabels:{t:'Piece'},transportCharges:21,deliveryCharges:32,checkoutPaymentSummary:{
   cash:100,bankTransfer:150,pendingCheques:500,otherCredit:330,outstandingAtIssue:830}}};
 sessionStorage.setItem('hardware_shop_session',JSON.stringify({token:'fixture'}));
 URL.createObjectURL=value=>{blob=value;return 'blob:test'};HTMLAnchorElement.prototype.click=()=>{};
 for(const financial of [true,false]){
   root.render(React.createElement(Reports,{...props,key:String(financial),financial,transactions:[tx],customerCreditPayments:[],manualExpenses:[]}));
   await delay();
   (await field('[aria-label="View invoice B-01"]')).click();
   const view=await field('.ars-saved-invoice');
   for(const part of ['1 Box = 12 Pieces','21.00','32.00','250.00','500.00','830.00','1,080.00'])check(view.innerText.includes(part),'invoice '+part);
   check(view.scrollWidth<=view.clientWidth+1,'invoice overflow');
   (await byText('Done')).click();await delay();
   if(financial){
     await set('[aria-label="Filter reports by customer"]','cust');
     check(!/Operating estimate|Total Expenses/.test(document.body.textContent),'shop-wide figures shown');
   }
   pdf=null;blob=null;
   (await field('[aria-label="Download PDF"]')).click();
   await wait(()=>pdf,'PDF report data');await delay();
   check(pdf.period.length<=300&&pdf.headers.length<=16&&pdf.rows[0].length===pdf.headers.length,'PDF limits');
   check(pdf.headers.some(h=>/profit/i.test(h))===financial,'report permissions');
   for(const [title,value] of [['Transport (LKR)',21],['Delivery (LKR)',32]]){
     const i=pdf.headers.indexOf(title);
     check(pdf.moneyColumns.includes(i)&&pdf.rows[0][i]===value,'report '+title);
   }
   (await field('[aria-label="CSV"]')).click();
   const csv=await (await wait(()=>blob,'CSV')).text();
   check(csv.includes('Transport (LKR)')&&csv.includes('"21","32","1080"') ,'CSV amounts');
   if(financial){
     (await byText('Product Performance')).click();await delay();
     pdf=null;(await field('[aria-label="Download PDF"]')).click();
     await wait(()=>pdf,'Product report');await delay();
     const cell=key=>pdf.rows[0][pdf.headers.indexOf(key)];
     check(cell('Stock unit')==='Piece'&&cell('Stock qty')===12,'saved stock label and pack quantity');
     check(cell('Estimated profit (LKR)')===400,'catalog cost per piece');
     check(pdf.moneyColumns.map(i=>pdf.headers[i]).join('|')==='Line sales (LKR)|Estimated profit (LKR)','product currency columns');
   }
 }
 check(!unexpected.length,'Unexpected writes');
 window.parent.document.body.dataset.result='passed';
}
// Wait for a real result. Dumping the DOM on a virtual clock can finish
// before Blob.text() resolves. The frame also avoids Chrome's minimum window width.
function viewport(width,height,css,code){
 const frame=document.createElement('iframe');
 frame.width=String(width);frame.height=String(height);frame.style.border='none';
 document.body.append(frame);
 const doc=frame.contentDocument;
 doc.open();doc.write('<!doctype html><meta charset="utf-8"><main></main>');doc.close();
 const style=doc.createElement('style');style.textContent=css;doc.head.append(style);
 const result=document.body.dataset;
 if(frame.contentWindow.innerWidth!==width||frame.contentWindow.innerHeight!==height){
   result.error='Wrong estimate viewport';return;
 }
 frame.contentWindow.addEventListener('error',event=>{result.error=event.message||'Frame error';});
 const script=doc.createElement('script');script.textContent=code;doc.head.append(script);
}
const dir=fs.mkdtempSync(path.resolve(".ars-estimate-"));
async function run(){
 const code=require('esbuild').buildSync({stdin:{contents:'('+fixture.toString()+')().catch(e=>window.parent.document.body.dataset.error=e.message)',resolveDir:process.cwd()},loader:{'.svg':'dataurl'},jsx:'automatic',bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 const css=fs.readdirSync('dist/assets').filter(f=>f.endsWith('.css')).map(f=>fs.readFileSync(path.join('dist/assets',f),'utf8')).join(' ');
 for(const [width,height] of [[1366,768],[1024,640],[390,844]]){
  const args=JSON.stringify([width,height,css,code]);
  const size=width+'x'+height;
  try{await runRecoveryBrowser('('+viewport.toString()+')(...'+args+')',dir);}
  catch(error){throw Error('Estimate and report at '+size+' - '+error.message,{cause:error});}
  console.log('Estimate and report passed at '+size);
 }
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(dir,{recursive:true,force:true}));
