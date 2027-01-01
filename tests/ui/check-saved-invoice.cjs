// Exercise product setup, billing and Find invoice without a database, mail or a printer.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');

async function fixture(){
 const React=require('react'),{createRoot}=require('react-dom/client');
 const Product=require('./src/components/ProductManagementView.tsx').default;
 const POS=require('./src/components/POSView.tsx').default;
 const {ShopFinder}=require('./src/components/ShopFinder.tsx');
 const root=createRoot(document.querySelector('main'));
 const delay=()=>new Promise(r=>setTimeout(r,25));
 const check=(result,msg)=>{if(!result)throw Error(msg)};
 async function wait(read,what){
   for(let i=0;i<120;i++){const v=read();if(v)return v;await delay()}
   throw Error('Missing '+what);
 }
 const get=selector=>wait(()=>document.querySelector(selector),selector);
 const button=label=>wait(()=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===label),label);
 async function input(el,value){
   check(el,'Missing field for '+value);
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,String(value));
   el.dispatchEvent(new Event('input',{bubbles:true}));await delay();
 }
 const customer={shopId:'shop',id:'c',name:'Sample buyer',billingMode:'retail',creditBalance:0,creditLimit:50000};
 const props={products:[],currentRole:'Store Manager',authToken:'fixture',
   taxConfig:{shopProfiles:[{id:'shop',name:'ARS Distributors',taxRate:0}],activeShopId:'shop',taxRate:0,storeName:'ARS Distributors',currency:'LKR'}};
 let product,tx,sales=0,unexpected=[];
 window.open=()=>{unexpected.push('popup');return null};
 window.print=()=>unexpected.push('print');
 window.fetch=async(url,options={})=>{
   const method=options.method||'GET';
   if(url==='/api/invoice-draft'&&method==='PUT'){
     const {draft,prepareCheckout}=JSON.parse(options.body),revision=crypto.randomUUID();
     return Response.json({state:'saved',draft,revision,checkoutRevision:prepareCheckout?revision:undefined,updatedAt:new Date().toISOString()});
   }
   if(url==='/api/invoice-draft')return Response.json(null);
   if(url==='/api/transactions'&&method==='POST'){
     sales++;
     const body=JSON.parse(options.body);
     const items=body.cartItems.map(row=>{
       const u=product.sharedStockUnits.units.find(u=>u.id===row.sellingUnitId);
       return {productId:product.id,productName:product.name,variantSku:product.sku,sellingUnitId:u.id,
         sellingUnitLabel:u.label,baseUnitsPerSaleUnit:u.baseUnits,quantity:row.quantity,sellingPrice:u.sellingPrice,discount:0};
     });
     tx={shopId:'shop',id:'tx-'+body.requestId,invoiceNumber:'TEST-01',date:'2027-01-01',status:'Completed',customerName:customer.name,
       customerId:customer.id,paymentMethod:'Credit Account',subtotal:body.reviewedTotal,total:body.reviewedTotal,tax:0,discountAmount:0,
       items,wholesaleMeta:{lineMathVersion:1,receiptFormat:'a4',billingMode:'retail'}};
     return Response.json(tx);
   }
   if(url==='/api/qr/generate-invoice')return Response.json({});
   if(method!=='GET'||/\/pdf|\/email|\/print($|\?)/.test(url))unexpected.push(method+' '+url);
   return Response.json([]);
 };
 // A simple item needs no pack or optional price. Required fields must remain reachable.
 let simple;
 root.render(React.createElement(Product,{...props,key:'single',onAddProduct:async p=>simple=p}));
 (await get('#btn-add-product')).click();
 await input(await get('#input-prod-name'),'Cable tie');
 await input(await get('#input-prod-category'),'Hardware');
 const sku=await get('#input-prod-sku');
 const codes=sku.closest('details');
 check(!codes.open&&codes.querySelector('summary').innerText.includes(sku.value),'Generated codes visible');
 await input(await get('#input-prod-qty'),6);
 await input(await get('#input-prod-sell'),10);
 const single=await get('#ars-product-editor');
 const autoCode=sku.value;
 await input(sku,'');
 single.requestSubmit();await delay();
 check(!simple&&codes.open,'Missing code revealed before saving');
 await input(sku,autoCode);
 single.requestSubmit();
 await wait(()=>simple&&!document.querySelector('#ars-product-editor'),'saved simple product');
 check(simple.quantity===6&&simple.sellingPrice===10&&!simple.sharedStockUnits,'Single unit changed');
 root.render(React.createElement(Product,{...props,key:'packs',onAddProduct:async p=>product={...p,id:'p',shopId:'shop'}}));
 await delay();
 (await get('#btn-add-product')).click();
 await input(await get('#input-prod-name'),'Steel bolts');
 await input(await get('#input-prod-category'),'Hardware');
 const selector=[...document.querySelectorAll('#ars-product-tab-quick select')].find(e=>e.textContent.includes('Carton'));
 check(selector,'Stock units');
 selector.value='Pair';selector.dispatchEvent(new Event('change',{bubbles:true}));
 (await button('Dozen')).click();await delay();
 check(document.body.innerText.includes('12 pairs'),'Dozen of pairs');
 (await button('Dozen')).click();await delay();
 selector.value='Piece';selector.dispatchEvent(new Event('change',{bubbles:true}));
 for(const label of ['Pair','Box','Dozen','Carton']){(await button(label)).click();await delay()}
 const fields=prefix=>[...document.querySelectorAll('label')].find(el=>el.textContent.startsWith(prefix))?.querySelector('input');
 const prices=await get('#ars-product-tab-quick .ars-price-table');
 const row=unit=>prices.querySelector('[aria-label="'+unit+' retail price"]').closest('.ars-price-row');
 const toggler=prices.querySelector('[aria-expanded]');
 const fit=el=>check(el.scrollWidth<=el.clientWidth+1,'Too wide '+el.className);
 check(selector.value==='Piece'&&document.querySelectorAll('.ars-stock-setup button[aria-pressed=true] svg').length===4,'Selected selling units');
 check(!prices.querySelector('[data-price=dealer]')&&toggler.getAttribute('aria-expanded')==='false','Extra rates initially hidden');
 for(const [label,value] of [['Pair',2],['Dozen',12]]){
   check(row(label).innerText.includes(value+' pieces')&&row(label).innerText.includes('Automatic'),'Automatic '+label);
   check(row(label).querySelectorAll('input').length===2,'Automatic size cannot be edited');
 }
 check(!fields('Pieces per box').checkValidity()&&!fields('pieces per carton').checkValidity(),'Explicit pack sizes');
 await input(fields('Pieces per box'),8);await input(fields('pieces per carton'),96);
 toggler.click();await delay();
 check(toggler.getAttribute('aria-expanded')==='true','Optional prices expanded');
 await input(await get('[aria-label="Carton dealer price"]'),7450);
 for(const el of [prices,...prices.querySelectorAll('.ars-price-row')])fit(el);
 for(const label of prices.querySelectorAll('label'))for(const part of label.querySelectorAll('.whitespace-nowrap'))
   check(part.getBoundingClientRect().height<=20,'Unit word split');
 toggler.click();await delay();
 check(!prices.querySelector('[data-price=dealer]'),'Optional prices collapse');
 toggler.click();await delay();
 check(prices.querySelector('[aria-label="Carton dealer price"]').value==='7450','Restore typed price');
 toggler.click();await delay();
 await input(fields('Opening stock (Carton)'),2);await input(await get('#input-prod-qty'),3);
 await input(await get('#input-prod-cost'),50);
 for(const [label,rate] of Object.entries({Piece:100,Pair:180,Box:700,Dozen:950,Carton:8000}))
   await input(await get('[aria-label="'+label+' retail price"]'),rate);
 check(document.body.innerText.includes('195 pieces'),'Opening stock summary');
 for(const el of [prices,...prices.querySelectorAll('.ars-price-row')])fit(el);
 for(const label of prices.querySelectorAll('label'))for(const part of label.querySelectorAll('.whitespace-nowrap'))
   check(part.getBoundingClientRect().height<=20,'Unit word split');
 document.querySelector('#ars-product-editor').requestSubmit();
 await wait(()=>product,'product');
 check(product.quantity===195&&product.sharedStockUnits.units.length===5,'Opening stock');
 check(product.sharedStockUnits.units.find(u=>u.label==='Carton').dealerPrice===7450,'Collapsed price kept on save');
 sessionStorage.setItem('ars:invoice-draft:v1:counter:shop',JSON.stringify({cart:[],customer,repId:'rep',paymentMethod:'Credit Account',wholesaleMeta:{billingMode:'retail',receiptFormat:'a4'}}));
 root.render(React.createElement(POS,{...props,products:[product],customers:[customer],employees:[{id:'rep',name:'Desk',shopId:'shop'}],
   cashierName:'Sample',draftOwner:'counter',onRefreshDb:async()=>{}}));
 (await button('Add')).click();
 await get('dialog[open] input[type=number]');
 const picker=await get('dialog[aria-label="Choose selling units"]');
 const submit=picker.querySelector('button[type=submit]');
 check(submit.disabled,'No accidental quantity');
 picker.querySelector('[aria-label="Set Carton quantity to 2"]').click();await delay();
 check(picker.innerText.includes('Remaining 3 pieces')&&picker.querySelectorAll('[data-selected=true]').length===1,'Carton only');
 await input(fields('Quantity (Box)'),1);
 check(submit.disabled&&picker.innerText.includes('Not enough stock'),'Block overselling');
 picker.querySelector('[aria-label="Clear Box"]').click();await delay();
 await input(fields('Quantity (Piece)'),3);
 check(!submit.disabled&&picker.innerText.includes('Remaining 0 pieces'),'Exact stock');
 picker.querySelector('[aria-label="Clear Carton"]').click();await delay();
 for(const u of product.sharedStockUnits.units)await input(fields('Quantity ('+u.label+')'),1);
 check(document.body.innerText.includes('119 pieces')&&document.body.innerText.includes('76 pieces'),'Mixed stock deduction');
 check(picker.querySelectorAll('[data-selected=true]').length===5,'Selected quantities');
 fit(picker);fit(submit);
 check(submit.getBoundingClientRect().bottom<=innerHeight,'Confirm button visible');
 (await get('dialog[open] button[type=submit]:not(:disabled)')).click();
 (await get('#pos-review-trigger:not(:disabled)')).click();
 (await get('#pos-save-only-trigger:not(:disabled)')).click();
 const receipt=await get('#receipt-modal-backdrop');
 const checkView=(panel,total)=>{
   const view=panel.querySelector('.ars-saved-invoice');
   check(view&&!panel.querySelector('iframe,embed,object'),'Embedded viewer');
   for(const value of ['Piece','Pair','Box','Dozen','Carton',total])check(view.innerText.includes(value),value);
   for(const el of [panel,view,...view.querySelectorAll('li')])check(el.scrollWidth<=el.clientWidth+1,'Horizontal overflow '+el.className);
   const scrolling=[...panel.querySelectorAll('*')].filter(el=>el.clientHeight&&el.scrollHeight>el.clientHeight+2&&/auto|scroll/.test(getComputedStyle(el).overflowY));
   check(scrolling.length<=1,'Nested scroll');
 };
 checkView(receipt,'9,930.00');
 check(receipt.querySelectorAll('.ars-item-name').length===1&&receipt.querySelectorAll('[data-continuation=true]').length===4,'One heading and five separate rates');
 (await button('Print / PDF options')).click();await delay();
 check(document.activeElement.id==='receipt-copy-type','Print options not reachable');
 (await get('[aria-label="Close receipt preview"]')).click();
 const long={...tx,subtotal:tx.total*8,total:tx.total*8,items:Array.from({length:40},(_,i)=>({...tx.items[i%5],invoiceDescription:'X'.repeat(250),productName:'A'.repeat(160)}))};
 root.render(React.createElement(ShopFinder,{shop:'shop',shopName:'Demo',mode:'invoices',token:'fixture',allowed:['reports'],
   names:{},customers:[customer],transactions:[long],products:[],close:()=>{}}));
 (await get('[data-hit]')).click();
 await get('dialog .ars-saved-invoice');
 const finder=document.querySelector('dialog.ars-finder');
 checkView(finder,'79,440.00');
 check(finder.querySelectorAll('li').length===40,'Missing lines');
 await delay();
 check(sales===1&&!unexpected.length,'Unexpected activity '+sales+' '+unexpected.join(','));
 document.body.dataset.result='passed';
}
const dir=fs.mkdtempSync(path.resolve(".ars-saved-"));
try{
 const code=require('esbuild').buildSync({stdin:{contents:'('+fixture.toString()+')().catch(e=>document.body.dataset.error=e.message)',resolveDir:process.cwd()},loader:{'.svg':'dataurl'},jsx:'automatic',bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 const file=path.join(dir,'index.html');
 fs.writeFileSync(path.join(dir,'app.js'),code);
 const css=fs.readdirSync('dist/assets').filter(f=>f.endsWith('.css')).map(f=>fs.readFileSync(path.join('dist/assets',f),'utf8')).join(' ');
 fs.writeFileSync(file,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main></main><script src="app.js"></script>');
 for(const size of ['1366,768','1024,640','480,720']){
  const html=execFileSync('google-chrome',['--headless','--disable-gpu','--no-first-run','--window-size='+size,'--user-data-dir='+path.join(dir,'profile'),'--virtual-time-budget=12000','--dump-dom',require('node:url').pathToFileURL(file).href],{timeout:60000,encoding:'utf8',stdio:['ignore','pipe','pipe']});
  assert.ok(html.includes('data-result="passed"'),html.match(/data-error="[^"]*"/)?.[0]||'Saved invoice failed');
  console.log('Saved invoice passed at '+size);
 }
}finally{fs.rmSync(dir,{recursive:true,force:true})}
