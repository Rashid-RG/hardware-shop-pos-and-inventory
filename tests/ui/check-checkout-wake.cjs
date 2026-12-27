// Real billing component with a synthetic tab-local checkout and no real API.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
async function fixture(){
 const React=require('react'),{createRoot}=require('react-dom/client');
 const POS=require('./src/components/POSView.tsx').default;
 const key='ars:invoice-draft:v1:cashier:shop';
 const requestId=crypto.randomUUID();
 const requestBody=JSON.stringify({requestId,customerId:'fixture'});
 sessionStorage.setItem(key,JSON.stringify({pending:true,requestBody,cart:[],printAfterSave:true}));
 const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const button=text=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===text);
 const wait=async (what,condition)=>{
  for(let i=0;i<300;i++){if(condition())return;await delay(20);}
  throw Error(what);
 };
 let writes=0,reads=0,refreshed=0,invalid=0;
 window.fetch=async(url,options={})=>{
  if((options.method||'GET')!=='GET'){writes++;throw Error('Unexpected write');}
  if(url==='/api/invoice-draft')return Response.json(null);
  if(url!=='/api/transactions/checkout-outcome')throw Error('Unexpected lookup');
  const headers=new Headers(options.headers);
  if(headers.get('X-Shop-Id')!=='shop'||headers.get('X-ARS-Request-Id')!==requestId||
     headers.get('Authorization')!=='Bearer test'||!(/^[a-f0-9]{64}$/).test(headers.get('X-ARS-Request-Hash'))||
     options.cache!=='no-store'||options.body!==undefined)invalid++;
  reads++;
  return Response.json({state:'saved',id:reads===1?'tx-other':'tx-'+requestId,invoiceNumber:reads===1?'WRONG':'TEST-116'});
 };
 const root=createRoot(document.querySelector('main'));
 const render=billingPaused=>root.render(React.createElement(POS,{
  billingPaused,products:[],customers:[],employees:[],currentRole:'Cashier',cashierName:'TEST',
  authToken:'test',draftOwner:'cashier',onRefreshDb:()=>{refreshed++;},
  taxConfig:{activeShopId:'shop',taxRate:0,currency:'LKR',storeName:'Demo',invoicePrefix:'TEST'}
 }));
 render(true);
 await wait('Paused invoice missing',()=>document.body.innerText.includes('Waiting for the connection'));
 if(reads||writes)throw Error('Activity while paused');
 render(false);
 const check='Check saved invoice again',next='Continue to next invoice';
 await wait('Missing read-only recheck',()=>button(check));
 if(document.body.innerText.includes('WRONG')||button(next)||reads!==1||
    JSON.parse(sessionStorage.getItem(key)).requestBody!==requestBody)throw Error('Mismatched invoice accepted');
 button(check).click();
 await wait('No exact invoice confirmation',()=>button(next)&&document.body.innerText.includes('TEST-116'));
 if(button('Retry exact invoice')||!sessionStorage.getItem(key))throw Error('Confirmed sale still retriable or prematurely cleared');
 button(next).click();
 await wait('Protected draft not retired',()=>!button(next)&&!sessionStorage.getItem(key));
 await delay(500);
 if(writes||invalid||reads!==2||refreshed!==1)throw Error('Unexpected request or repeated checkout');
 root.unmount();
 // Cold restart has no sessionStorage. Reopen only the exact prepared
 // invoice after a successful retirement. Then simulate losing the reply
 // in an already-open tab with exactly the same editor fields.
 const product={id:'p',name:'Bolt',sku:'B',category:'Hardware',shopId:'shop',sellingPrice:120,costPrice:80,quantity:12};
 const customer={id:'c',name:'Fixture buyer',shopId:'shop',creditLimit:5000,creditBalance:0,phone:'',address:''};
 const rep={id:'r',name:'Fixture agent',shopId:'shop'};
 const emptyCheque={chequeNumber:'',issuingBank:'',drawerName:'',dueDate:'',note:'',amount:''};
 const draft={schema:1,lines:[{productId:'p',quantity:2,discount:0,catalogUnitPrice:120}],customerId:'c',salesRepId:'r',
   customerName:customer.name,customerPhone:'',customerAddress:'',discountMode:'amount',discountInput:'0',paymentMethod:'Credit Account',
   invoiceAccountId:'',creditDueDate:'',creditEvidence:'',wholesaleMeta:{transportCharges:'',deliveryCharges:'',warrantyInformation:'',
     dispatchMethod:'',vehicleNumber:'',deliveryNoteNumber:'',batchNumber:'',supplierReference:'',deliveryStatus:''},
   chequeSelected:false,chequeRows:[emptyCheque],multipleChequeAmounts:false,mixedSelected:false,mixedCash:'',mixedBank:'',mixedCashAccount:'',mixedBankAccount:''};
 for(const warm of [false,true]){
  const ref=crypto.randomUUID(),rotated=crypto.randomUUID(),stored={draft,checkoutRevision:ref,revision:ref,updatedAt:new Date().toISOString()};
  const pending=JSON.stringify({requestId:ref,draftRevision:ref,recoveryVersion:1});
  if(warm)sessionStorage.setItem(key,JSON.stringify({...JSON.parse(sessionStorage.getItem(key)),pending:true,requestBody:pending}));
  let resolutions=0,unexpected=0;
  window.fetch=async (url,options={})=>{
   if(url==='/api/invoice-draft'&&(options.method||'GET')==='GET')return Response.json(stored);
   if(url==='/api/transactions/checkout-outcome'&&options.method==='GET'&&warm)return Response.json({state:'unconfirmed'});
   if(url==='/api/invoice-draft/resolve'&&options.method==='POST'&&JSON.parse(options.body).requestId===ref){
    resolutions++;
    return Response.json({...stored,state:'not-saved',revision:rotated});
   }
   unexpected++;throw Error('Unexpected request');
  };
  const page=createRoot(document.querySelector('main'));
  page.render(React.createElement(POS,{billingPaused:false,products:[product],customers:[customer],employees:[rep],currentRole:'Cashier',cashierName:'TEST',
   authToken:'test',draftOwner:'cashier',onRefreshDb:()=>{},taxConfig:{activeShopId:'shop',taxRate:0,currency:'LKR',storeName:'Demo',invoicePrefix:'TEST'}}));
  await wait(warm?'Pending invoice did not resume':'Cold draft did not reopen',()=>{
   const current=JSON.parse(sessionStorage.getItem(key));
   return current?.pending===false&&current?.cart?.[0]?.quantity===2&&current.customer?.id==='c'&&current.repId==='r';
  });
  await delay(600);
  if(resolutions!==1||unexpected||button('Retry exact invoice')||button('Continue saved draft'))throw Error('Unexpected invoice activity '+warm+' '+resolutions+' '+unexpected);
  page.unmount();
 }
 // A business editor mounted while disconnected keeps its in-memory edit.
 // Only the credentialed read for the encrypted working copy may run on wake.
 const {WorkRecovery,useWorkCopy}=require('./src/components/WorkRecovery.tsx');
 const {openVault}=require('./src/utils/workRecovery.mjs');
 const secret='a7'.repeat(32);
 let lookups=0,other=0;
 window.fetch=async(url,init={})=>{
  if(url!=='/api/work-recovery/key'||(init.method||'GET')!=='GET'||
    init.headers?.['X-Shop-Id']!=='shop'||init.headers?.Authorization!=='Bearer test'){
    other++;throw Error('Unexpected transport');
  }
  return ++lookups===1?Response.json({},{status:503}):Response.json({key:secret});
 };
 const Editor=({qty})=>{
  useWorkCopy('Stock',true,{qty});
  return React.createElement('output',null,'Stock edit '+qty);
 };
 const desktop=createRoot(document.querySelector('main'));
 const stock=(qty,billingPaused)=>desktop.render(React.createElement(WorkRecovery,{
  billingPaused,token:'test',shop:'shop',navigation:{tab:'products',enabled:true,allowed:['products'],select:()=>{throw Error('Unexpected navigation');}}
 },React.createElement(Editor,{qty})));
 stock(1,true);
 await wait('No initial storage failure',()=>document.body.innerText.includes('Stock edit 1')&&button('Retry'));
 stock(4,true);
 await wait('Local edit missing',()=>document.body.innerText.includes('Stock edit 4'));
 stock(4,false);
 await wait('Working copy did not recover',()=>document.body.innerText.includes('Review recent entries (1)'));
 const entries=await (await openVault(secret,localStorage)).list();
 if(entries.length!==1||entries[0].fields.qty!==4||other||lookups!==2)throw Error('Unexpected editor recovery');
 desktop.unmount();
 document.body.dataset.result='passed';
}
const dir=fs.mkdtempSync(path.resolve('.ars-checkout-wake-'));
try{
 const code=require('esbuild').buildSync({stdin:{contents:'('+fixture.toString()+')().catch(e=>document.body.dataset.error=e.message)',resolveDir:process.cwd()},loader:{'.svg':'dataurl'},jsx:'automatic',bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 const file=path.join(dir,'index.html');
 fs.writeFileSync(path.join(dir,'fixture.js'),code);
 fs.writeFileSync(file,'<meta charset="utf-8"><main></main><script src="fixture.js"></script>');
 const html=execFileSync('google-chrome',['--headless','--disable-gpu','--no-first-run','--disable-background-networking','--user-data-dir='+path.join(dir,'profile'),'--virtual-time-budget=30000','--dump-dom',require('node:url').pathToFileURL(file).href],{timeout:60000,encoding:'utf8',stdio:['ignore','pipe','pipe']});
 assert.match(html,/data-result="passed"/,html.match(/data-error="[^"]+"/)?.[0]||'Checkout fixture did not finish');
 console.log('Pending checkout paused, rejected a different receipt and confirmed the exact sale without posting or printing.');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
