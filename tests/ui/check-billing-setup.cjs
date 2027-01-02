// Real React components with synthetic shops and an isolated browser profile.
const fs=require('node:fs'),path=require('node:path');
const {runRecoveryBrowser}=require('./run-recovery-browser.cjs');
const dir=fs.mkdtempSync(path.resolve('.ars-setup-test-'));
async function fixture(){
 const React=require('react'),{createRoot}=require('react-dom/client');
 const POS=require('./src/components/POSView.tsx').default;
 const Products=require('./src/components/ProductManagementView.tsx').default;
 const Partner=require('./src/components/PartnerCapitalView.tsx').default;
 const {WorkRecovery}=require('./src/components/WorkRecovery.tsx');
 const {openVault}=require('./src/utils/workRecovery.mjs');
 const {desktopCloseBridge}=require('./src/utils/desktopCloseBridge.mjs');
 const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const wait=async(label,fn)=>{
  for(let i=0;i<150;i++){const ok=await fn();if(ok)return ok;await pause(20);}
  throw Error('Missing '+label+' · '+document.body.innerText.slice(-300));
 };
 const assert=(ok,label)=>{if(!ok)throw Error(label);};
 const input=(el,value)=>{
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);
  el.dispatchEvent(new Event('input',{bubbles:true}));
 };
 const choose=(el,value)=>{el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));};
 const q=selector=>document.querySelector(selector);
 const button=text=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===text&&!b.disabled);
 const key='ars:invoice-draft:v1:counter:shop',secret='ab'.repeat(32);
 const product={id:'p',shopId:'shop',name:'Hardware',category:'Tools',sku:'TEST',barcode:'1234',costPrice:200,
  sellingPrice:300,quantity:100,reorderLevel:2,status:'Active',brand:'Test',description:'',warranty:'',variants:[],sharedStockUnits:{baseUnit:'Piece',units:[
    {id:'piece',label:'Piece',baseUnits:1,sellingPrice:300,wholesalePrice:275},
    {id:'box',label:'Box',baseUnits:12,sellingPrice:3500,wholesalePrice:3200}]}};
 const props={products:[product],currentRole:'Super Admin',authToken:'sample',cashierName:'Test',draftOwner:'counter',
  customers:[{id:'buyer',shopId:'shop',name:'Test Buyer',billingMode:'wholesale',phone:'123',email:'',address:'Road',purchaseCount:0}],
  employees:[{id:'rep',shopId:'shop',name:'Rep'}],taxConfig:{activeShopId:'shop',taxRate:0,storeName:'Test',currency:'LKR'}};
 let saved=null,puts=0,unwanted=0,shortcut='';
 window.fetch=async(url,options={})=>{
  if(url==='/api/work-recovery/key')return Response.json({key:secret});
  if(url==='/api/ars/partners')return Response.json({partners:[],entries:[]});
  if(url==='/api/invoice-draft'){
   if(options.method==='PUT'){
    puts++;
    const draft=JSON.parse(options.body).draft;
    saved={state:'saved',draft,revision:crypto.randomUUID(),updatedAt:new Date().toISOString()};
   }
   return Response.json(saved);
  }
  if(options.method&&options.method!=='GET')unwanted++;
  return Response.json([]);
 };
 const root=createRoot(q('main'),{onUncaughtError:e=>document.body.dataset.error=e.stack.slice(0,600)}),h=React.createElement,bridge=desktopCloseBridge();
 const mode=async tier=>{
  const b=await wait(tier,()=>Array.from(document.querySelectorAll('[aria-label="Billing prices"] button')).find(b=>b.textContent.includes(tier)&&!b.disabled));
  b.click();await wait('selected '+tier,()=>b.getAttribute('aria-pressed')==='true');
 };
 const mount=id=>root.render(h(POS,{...props,key:id,onSetPrice:(item,mode)=>{if(bridge.prepareNavigation())shortcut=item+mode;}}));
 const clean=async()=>{
  await pause(500);
  assert(!sessionStorage.getItem(key)&&!puts,'Empty selection wrote an invoice');
  assert(bridge.inspectNavigation()==='clean'&&bridge.prepareNavigation(),'Unexpected save prompt');
 };
 const checkWholesale=async()=>{
  await wait('default wholesale prices',()=>q('[aria-label="Billing prices"] [aria-pressed=true]')?.textContent.includes('wholesale'));
  const card=q('#pos-product-p').textContent;
  assert(card.includes('8 boxes + 4 pieces (100 pieces)'),'Wrong opening balance');
  assert(card.includes('275.00')&&card.includes('3,200.00'),'Wrong wholesale piece or box price');
  await clean();
 };
 root.render(h(POS,{...props,key:'cashier',currentRole:'Cashier'}));
 await wait('cashier prices',()=>q('#pos-product-p')?.textContent.includes('300.00'));
 assert(!q('[aria-label="Billing prices"] [aria-pressed=true]'),'Unauthorized trade tier');
 await clean();
 root.render(h(POS,{...props,key:'preferred',requestedBuyer:'buyer',customers:[{...props.customers[0],billingMode:'retail'}]}));
 await wait('saved retail preference',()=>q('[aria-label="Billing prices"] [aria-pressed=true]')?.textContent.includes('retail'));
 await clean();
 mount('new');
 await checkWholesale();
 await mode('retail');
 q('#pos-new-invoice').click();
 (await wait('new customer dialog',()=>q('[aria-label="Close invoice setup"]'))).click();
 await checkWholesale();
 for(const name of ['retail','wholesale','dealer']){
  await mode(name);await clean();
  assert(q('[aria-label="Receipt format"]').value===(name==='retail'?'thermal':'ARS-240x270'),'Wrong default for '+name);
 }
 assert(document.body.innerText.includes('Dealer price not configured'),'Missing dealer label');
 (await wait('price shortcut',()=>button('Set price'))).click();
 assert(shortcut==='pdealer','Wrong price target');
 shortcut='';
 (q('#pos-product-p button[aria-label="Add Hardware"]')||q('#pos-product-p')).click();
 const missing=await wait('dealer dialog',()=>q('dialog[aria-label="Choose selling units"]'));
 assert(missing.querySelectorAll('input:disabled').length===2,'Missing rates accepted quantities');
 missing.querySelector('[aria-label="Set Dealer price for Hardware"]').click();
 await wait('price shortcut after picker closes',()=>shortcut==='pdealer');
 await mode('retail');
 choose(q('[aria-label="Receipt format"]'),'a4');
 q('#pos-open-representative').click();
 choose(await wait('rep',()=>q('#pos-sales-representative')),'rep');
 (await wait('rep confirmation',()=>q('#pos-setup-confirm:not(:disabled)'))).click();
 await wait('rep close',()=>!q('#pos-setup-confirm'));
 q('#pos-open-customer').click();
 choose(await wait('buyer',()=>q('#pos-customer-select')),'buyer');
 (await wait('buyer confirmation',()=>q('#pos-setup-confirm:not(:disabled)'))).click();
 await wait('customer price',()=>q('[aria-label="Billing prices"] [aria-pressed=true]')?.textContent.includes('wholesale'));
 await clean();
 (await wait('add',()=>q('#pos-product-p button[aria-label="Add Hardware"]')||q('#pos-product-p'))).click();
 const dialog=await wait('units',()=>q('dialog[aria-label="Choose selling units"]'));
 const fields=dialog.querySelectorAll('input[type=number]');
 input(fields[0],'1');input(fields[1],'2');
 (await wait('combined price',()=>dialog.textContent.includes('3,750.00')&&dialog.querySelector('button[type=submit]:not(:disabled)'))).click();
 await wait('one real autosave',()=>puts===1&&bridge.inspectNavigation()==='clean');
 assert(q('#pos-product-p').textContent.includes('7 boxes + 2 pieces (86 pieces)'),'Mixed quantities not deducted');
 assert(!q('#pos-cart-scroller').innerText.includes('Custom'),'Configured wholesale rates marked custom');
 assert(saved.draft.lines.length===2&&saved.draft.lines.every(l=>l.priceTier==='wholesale'),'Incorrect rates');
 assert(saved.draft.lines.reduce((n,l)=>n+l.quantity*l.baseUnitsPerSaleUnit,0)===14,'Wrong stock demand');
 await mode('retail');
 await wait('saved retail paper',()=>q('[aria-label="Receipt format"]').value==='a4');
 await wait('reprice',()=>puts===2&&bridge.inspectNavigation()==='clean');
 assert(q('#pos-total-price').textContent.includes('4,100.00')&&bridge.prepareNavigation(),'Retail override or leave failed');
 mount('existing');
 await wait('older saved copy',()=>document.body.innerText.includes('Continue saved draft'));
 await mode('dealer');await pause(500);
 assert(puts===2&&bridge.prepareNavigation()&&!sessionStorage.getItem(key),'Existing copy replaced or blocked exit');
 root.render(h(Products,{...props,priceTarget:{id:'p',mode:'dealer',shop:'shop'}}));
 await wait('active prices',()=>q('[aria-label="Piece dealer price"]'));
 assert(document.querySelectorAll('.ars-price-table input').length===6,'Missing shared unit rates');
 input(q('[aria-label="Box dealer price"]'),'2900');
 await wait('gross profit',()=>document.body.innerText.includes('500.00 · 17.24%'));
 input(q('[aria-label="Piece dealer price"]'),'225');
 await wait('piece margin',()=>document.body.innerText.includes('25.00 · 11.11%'));
 await wait('dealer box premium',()=>document.body.innerText.includes('Dealer box costs Rs. 200.00 more than 12 pieces'));
 let registered;
 root.render(h(Products,{...props,key:'new',onAddProduct:async row=>{registered=row;}}));
 (await wait('add product',()=>!q('[aria-label="Packaging units"]')&&q('#btn-add-product'))).click();
 const stockUnit=await wait('stock unit',()=>Array.from(document.querySelectorAll('#ars-product-tab-quick select')).find(s=>s.textContent.includes('Carton')));
 input(q('#input-prod-name'),'Steel bolts');input(q('#input-prod-category'),'Hardware');
 input(q('#input-prod-cost'),'2500');input(q('#input-prod-qty'),'100');
 choose(stockUnit,'Piece');
 (await wait('box option',()=>button('Box'))).click();
 await wait('selected box',()=>button('Box').getAttribute('aria-pressed')==='true');
 assert(q('[aria-label="Add product progress"]').children.length===2,'Piece and box need two steps');
 assert(q('#input-prod-cost').value==='2500'&&q('#input-prod-qty').value==='100','Opening entries lost');
 const size=await wait('size',()=>q('[aria-label="Pieces per box"]'));
 assert(!size.checkValidity(),'Missing box size accepted');
 input(size,'12');
 await wait('piece conversion',()=>document.body.innerText.includes('8 boxes + 4 pieces'));
 input(q('#input-prod-qty'),'4');input(q('[aria-label="Opening stock (Box)"]'),'8');
 await wait('equivalent stock value',()=>document.body.innerText.includes('250,000.00'));
 await pause(50);q('#btn-submit-prod').click();
 await wait('wholesale and retail',()=>document.querySelectorAll('.ars-price-table input[data-price]').length===4);
 assert(q('.ars-price-table input[data-price]').dataset.price==='wholesale','Wholesale first');
 q('.ars-price-table button[aria-expanded=false]').click();
 await wait('new price table',()=>document.querySelectorAll('.ars-price-table input[data-price]').length===6);
 for(const [label,value] of [['Piece wholesale',3000],['Piece retail',3500],['Box wholesale',36010],['Box retail',39600]]){
   input(q('[aria-label="'+label+' price"]'),String(value));
 }
 await wait('box premium',()=>document.body.innerText.includes('Wholesale box costs Rs. 10.00 more than 12 pieces'));
 assert(!q('#btn-submit-prod').disabled,'Advisory warning must allow saving');
 input(q('[aria-label="Box wholesale price"]'),'34800');
 await wait('no premium',()=>!document.body.innerText.includes('Wholesale box costs'));
 q('#btn-submit-prod').click();
 await wait('saved box product',()=>registered);
 assert(registered.quantity===100&&registered.costPrice===2500&&registered.sharedStockUnits.units[1].wholesalePrice===34800,'Incorrect saved pack');
 const vault=await openVault(secret,localStorage);
 root.render(h(WorkRecovery,{token:'test',shop:'shop',navigation:{enabled:false,tab:'partners',allowed:['partners'],select:()=>{}}},
  h(Partner,{authToken:'test',owner:'counter',shopId:'shop'})));
 for(const section of ['Ownership','Capital & profit','Audit & history','Overview','Ownership']){
   (await wait(section,()=>button(section))).click();await pause(80);
 }
 (await wait('partner editor',()=>button('Add partner'))).click();
 const name=await wait('partner name',()=>q('[aria-label="Partner name"]'));
 await pause(400);assert((await vault.list()).length===0,'Partner browsing created a copy');
 input(name,'Example Partner');
 await wait('partner recovery',async()=>(await vault.list()).some(row=>row.fields.name==='Example Partner'));
 assert(!unwanted&&product.quantity===100,'Unexpected write or stock change');
 document.body.dataset.result='passed';
}
async function run(){
 const code=require('esbuild').buildSync({stdin:{contents:'('+fixture.toString()+')().catch(e=>document.body.dataset.error=e.message)',resolveDir:process.cwd()},loader:{'.svg':'dataurl'},jsx:'automatic',bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 await runRecoveryBrowser(code,dir);
 console.log('Billing setup, price tables, mixed quantities and partner navigation passed.');
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(dir,{recursive:true,force:true}));
