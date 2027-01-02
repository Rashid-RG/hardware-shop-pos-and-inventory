// Exercise the real review with synthetic credit and cheque history. No real sales.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const dir=fs.mkdtempSync(path.resolve('.ars-review-'));
async function fixture(){
 const React=require('react'),{createRoot}=require('react-dom/client');
 const POS=require('./src/components/POSView.tsx').default;
 const params=new URLSearchParams(location.search);
 const product={shopId:'shop',id:'pipe',name:'Hex bolts 8 mm',sku:'B08',category:'Hardware',sellingPrice:3300,costPrice:2100,quantity:90,status:'Active'};
 const customer={shopId:'shop',id:'shopper',name:'Central Hardware',billingMode:'retail',creditBalance:2300,creditLimit:Number(params.get('limit')||50000)};
 const cart=Array.from({length:Number(params.get('items')||1)},(_,i)=>({product:{...product,id:'bolt'+i},variantUnit:'Box',quantity:1,unitPrice:3300,discount:0}));
 const history={id:'cheque-1',chequeNumber:'100002',issuingBank:'Sample Bank',amount:500,shopId:'shop',customerId:customer.id,status:'Bounced',dueDate:'2026-12-20',receivedDate:'2026-12-17',bounceReason:'Insufficient funds'};
 sessionStorage.setItem('ars:invoice-draft:v1:counter:shop',JSON.stringify({cart,customer,repId:'rep',paymentMethod:'Credit Account',wholesaleMeta:{billingMode:'retail',receiptFormat:'a4'}}));
 let writes=0,active=null,held=null;
 window.fetch=async(url,options={})=>{
   if(url==='/api/invoice-draft'&&options.method==='PUT'){
     const body=JSON.parse(options.body);
     const value=draft=>({state:'saved',revision:crypto.randomUUID(),updatedAt:new Date().toISOString(),draft});
     if(body.move==='hold'){
       if(held||active?.revision!==body.expectedRevision)return Response.json({}, {status:409});
       held=value(active.draft);active=null;return Response.json(held);
     }
     if(body.move==='resume'){
       if(active||held?.revision!==body.expectedRevision)return Response.json({}, {status:409});
       active=value(held.draft);held=null;return Response.json(active);
     }
     active=value(body.draft);return Response.json(active);
   }
   if(options.method&&options.method!=='GET')writes++;
   if(url==='/api/invoice-draft')return Response.json(null);
   if(url==='/api/customer-cheques')return params.has('offline')?Response.json({}, {status:503}):Response.json([history,{...history,id:'other',customerId:'someone-else',chequeNumber:'PRIVATE'}]);
   if(url==='/api/financial-accounts')return Response.json([{id:'cash',name:'Main Cash',kind:'Office Cash',active:true,balance:3000},{id:'bank',name:'Main Bank',kind:'Bank',active:true,balance:10000}]);
   return Response.json([]);
 };
 const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 async function until(read,message){
   for(let i=0;i<150;i++){const value=read();if(value)return value;await pause(20);}
   throw Error(message);
 }
 const wait=selector=>until(()=>document.querySelector(selector),'Missing '+selector);
 function check(ok,label){if(!ok)throw Error(label);}
 createRoot(document.getElementById('root')).render(React.createElement(POS,{
   products:cart.map(l=>l.product),employees:[{id:'rep',name:'Sales desk',shopId:'shop'}],requestedBuyer:params.has('switch')?'second':undefined,
   customers:[customer,{...customer,id:'second',name:'Second Hardware',billingMode:'wholesale'}],cashierName:'Sample operator',currentRole:'Store Manager',
   authToken:'fixture',draftOwner:'counter',onRefreshDb:async()=>{},
   taxConfig:{shopProfiles:[{id:'shop',name:'ARS Distributors',taxRate:0}],activeShopId:'shop',taxRate:0,storeName:'ARS Distributors',currency:'LKR'}
 }));
 if(params.has('switch')){
   const decision=await wait('dialog[open] footer button:last-child');
   check(decision.textContent.includes('Second Hardware'),'Requested customer not shown');
   decision.click();
   const resume=await until(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Resume held invoice'&&!b.disabled),'Held draft unavailable');
   check(held?.draft.customerId===customer.id&&held.draft.lines.length===1&&!active,'Original cart not held');
   check(document.body.innerText.includes('Second Hardware'),'Wrong customer after switch');
   resume.click();
   await until(()=>active?.draft.customerId===customer.id&&!held&&document.body.innerText.includes('Central Hardware'),'Resume did not complete');
   check(active?.draft.customerId===customer.id&&!held&&document.body.innerText.includes('Central Hardware')&&!writes,'Held invoice did not resume');
   document.body.dataset.result='passed';return;
 }
 (await wait('#pos-review-trigger:not(:disabled)')).click();
 const dialog=await wait('#pos-review-dialog');
 if(params.has('offline')){
   await until(()=>dialog.textContent.includes('Cheque history unavailable'),'Missing unavailable-history message');
   await wait('#pos-save-only-trigger:not(:disabled)');
   check(!dialog.querySelector('#pos-save-only-trigger').disabled,'Unavailable history blocked review');
   check(!writes,'Reading history changed data');
   document.body.dataset.result='passed';return;
 }
 const alert=await wait('.review-history');
 await until(()=>dialog.querySelector('.review-credit')?.innerText.includes('5,600.00'),'Credit summary did not load');
 check(!alert.open&&!alert.textContent.includes('PRIVATE'),'History must be closed and scoped');
 check(dialog.querySelector('.review-credit').innerText.includes('5,600.00'),'Past bounce changed credit balance');
 if(params.has('limit')){
   check(dialog.textContent.includes('Credit limit exceeded by'),'Missing credit limit warning');
   check(dialog.querySelector('#pos-save-only-trigger').disabled&&dialog.querySelector('#pos-pay-trigger').disabled,'Limit bypassed');
   check(!writes,'Limit check changed data');
   document.body.dataset.result='passed';return;
 }
 const save=await wait('#pos-save-only-trigger:not(:disabled)');
 await wait('#pos-pay-trigger:not(:disabled)');
 const amount=dialog.querySelector('#pos-cart-discount-input');
 const enterDiscount=async value=>{
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(amount,value);
   amount.dispatchEvent(new Event('input',{bubbles:true}));
   await new Promise(r=>setTimeout(r,40));
 };
 dialog.querySelector('#pos-discount-percent').click();
 await wait('#pos-discount-percent[aria-pressed=true]');
 for(const value of ['101','-1','1.001']){
   await enterDiscount(value);
   check(save.disabled&&dialog.querySelector('#pos-pay-trigger').disabled&&amount.getAttribute('aria-invalid')==='true','invalid discount accepted');
 }
 await enterDiscount('0');await wait('#pos-pay-trigger:not(:disabled)');
 dialog.querySelector('#pos-discount-amount').click();
 await wait('#pos-discount-amount[aria-pressed=true]');
 await enterDiscount('999999');check(save.disabled,'excessive fixed discount accepted');
 await enterDiscount('0');await wait('#pos-pay-trigger:not(:disabled)');
 function checkLayout(){
  for(const panel of dialog.querySelectorAll('.review-bill,.review-payment')){
   check(panel.scrollHeight<=panel.clientHeight+1,'Scrolling in '+panel.className+' at '+innerWidth+'x'+innerHeight+' ('+panel.scrollHeight+' > '+panel.clientHeight+')');
   check(panel.scrollWidth<=panel.clientWidth+1,'Overflow in '+panel.className);
 }
 }
 checkLayout();
 alert.querySelector('summary').click();
 check(alert.open&&alert.innerText.includes('100002')&&!save.disabled,'Viewing cheque must be optional');
 alert.open=false;
 for(const mode of ['cheque','mixed','bank-transfer','cash']){
   dialog.querySelector('#paymethod-'+mode).click();
   await wait('#paymethod-'+mode+'[aria-pressed=true]');
   check(dialog.querySelector('#paymethod-'+mode).getAttribute('aria-pressed')==='true',mode);
   checkLayout();
   check(save.disabled,'Incomplete payment accepted for '+mode);
 }

 const account=await wait('#invoice-financial-account');
 await wait('#invoice-financial-account option[value=cash]');
 check(save.disabled&&!dialog.querySelector('.review-history'),'Paid sale must require a receiving account');
 account.value='cash';account.dispatchEvent(new Event('change',{bubbles:true}));
 await wait('#pos-save-only-trigger:not(:disabled)');
 dialog.querySelector('[aria-label="Close payment review"]').click();
 await until(()=>!document.querySelector('#pos-review-dialog'),'Review did not close');
 check(!document.querySelector('#pos-review-dialog')&&!writes,'Review must not post or print');
 document.body.dataset.result='passed';
}
try{
 const code=require('esbuild').buildSync({stdin:{contents:'('+fixture.toString()+')().catch(e=>document.body.dataset.error=e.message)',resolveDir:process.cwd()},loader:{'.svg':'dataurl'},jsx:'automatic',bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 const file=path.join(dir,'index.html');
 fs.writeFileSync(path.join(dir,'app.js'),code);
 const css=fs.readdirSync('dist/assets').filter(f=>f.endsWith('.css')).map(f=>fs.readFileSync(path.join('dist/assets',f),'utf8')).join(' ');
 fs.writeFileSync(file,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><div id="root"></div><script src="app.js"></script>');
 for(const [size,query] of [['1366,768',''],['1024,640',''],['1366,768','?offline'],['1366,768','?limit=4000'],['1366,768','?switch']]){
  const html=execFileSync('google-chrome',['--headless','--disable-gpu','--no-first-run','--window-size='+size,'--user-data-dir='+path.join(dir,'profile'),'--virtual-time-budget=6000','--dump-dom',require('node:url').pathToFileURL(file).href+query],{timeout:60000,encoding:'utf8',stdio:['ignore','pipe','pipe']});
  assert.ok(html.includes('data-result="passed"'),html.match(/data-error="[^"]*"/)?.[0]||'Invoice review failed');
  console.log('Invoice review passed at '+size+query);
 }
}finally{fs.rmSync(dir,{recursive:true,force:true})}
