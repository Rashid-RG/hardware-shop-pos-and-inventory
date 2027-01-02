// Exercise the real billing screen against a synthetic draft without a database.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const dir=fs.mkdtempSync(path.resolve('.ars-billing-'));
async function fixture(){
 const React=require('react'),{createRoot}=require('react-dom/client');
 const {FinderContext,ShopFinder}=require('./src/components/ShopFinder.tsx');
 const POS=require('./src/components/POSView.tsx').default;
 const key='ars:invoice-draft:v1:counter:shop';
 const product={shopId:'shop',id:'pipe',name:'Sample pipe',sku:'PVC',category:'Pipes',barcode:'456789',
  sellingPrice:1000,wholesalePrice:900,dealerPrice:850,costPrice:700,quantity:30,status:'Active',brand:'Sample'};
 const cart=[{product,quantity:10,unitPrice:1000,discount:0}];
 sessionStorage.setItem(key,JSON.stringify({cart,paymentMethod:'Cash'}));
 let posted=false,printed=false;
 window.fetch=async(url,options={})=>{
   if(url==='/api/transactions')posted=true;
   if(url.endsWith('/print'))printed=true;
   if(url==='/api/invoice-draft'&&!options.method)return Response.json(null);
   if(url==='/api/invoice-draft'&&options.method==='PUT')return Response.json({state:'saved',revision:crypto.randomUUID(),updatedAt:new Date().toISOString(),draft:JSON.parse(options.body).draft});
   return Response.json([]);
 };
 const wait=async(predicate,description)=>{
   for(let i=0;i<80;i++){
     const value=predicate();if(value)return value;
     await new Promise(resolve=>setTimeout(resolve,20));
   }
   throw Error('Missing '+description);
 };
 function Counter(){
  const [mode,setMode]=React.useState(null);
  const sale={id:'sale',shopId:'shop',invoiceNumber:'DEMO-42',date:'2026-12-30',status:'Completed',total:3750,customerName:'Synthetic buyer',paymentMethod:'Credit Account',
   items:[{productName:'Bolt',sellingUnitLabel:'Box',quantity:1,sellingPrice:3200,discount:0},{productName:'Bolt',sellingUnitLabel:'Piece',quantity:2,sellingPrice:275,discount:0}]};
  return React.createElement(FinderContext.Provider,{value:setMode},
   mode&&React.createElement(ShopFinder,{token:'fixture',shop:'shop',shopName:'Demo',mode,close:()=>setMode(null),
    products:[],customers:[],transactions:[sale,{...sale,id:'other',shopId:'other',invoiceNumber:'WRONG-SHOP'}],allowed:['reports'],names:{}}),
   React.createElement(POS,{
   products:[product],employees:[],customers:[],cashierName:'Test operator',currentRole:'Store Manager',
   authToken:'fixture',draftOwner:'counter',onRefreshDb:async()=>{},
   taxConfig:{shopProfiles:[{id:'shop',name:'ARS Distributors',taxRate:0}],activeShopId:'shop',taxRate:0,storeName:'ARS Distributors',currency:'LKR'}
 }));
 }
 createRoot(document.querySelector('main')).render(React.createElement(Counter));
 await wait(()=>document.querySelector('#pos-total-price')?.textContent.includes('10,000.00'),'restored legacy cart');
 if(document.querySelector('[aria-label="Billing prices"] [aria-pressed=true]'))throw Error('Legacy draft repriced on open');
 for(const [mode,rate,format] of [['wholesale',900,'a4'],['dealer',850,'a4'],['retail',1000,'thermal']]){
   const button=await wait(()=>Array.from(document.querySelectorAll('[aria-label="Billing prices"] button')).find(b=>!b.disabled&&b.textContent.includes(mode)),mode);
   button.click();
   await wait(()=>button.getAttribute('aria-pressed')==='true'&&JSON.parse(sessionStorage.getItem(key)||'{}').wholesaleMeta?.billingMode===mode,mode+' selection');
   const draft=JSON.parse(sessionStorage.getItem(key));
   const line=draft.cart[0];
   if(draft.cart.length!==1||line.quantity!==10||line.product.id!=='pipe'||(line.customUnitPrice??line.unitPrice)!==rate||draft.wholesaleMeta.receiptFormat!==format)
     throw Error('Incorrect draft after '+mode);
   if(!document.querySelector('#pos-total-price').textContent.includes((rate*10).toLocaleString('en-US',{minimumFractionDigits:2})))throw Error('Incorrect '+mode+' total');
 }
 const before=JSON.parse(sessionStorage.getItem(key));
 (await wait(()=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Find invoice'),'invoice history')).click();
 const result=await wait(()=>document.querySelector('dialog[open] [data-hit]'),'saved invoice');
 if(document.querySelectorAll('dialog [data-hit]').length!==1||!result.textContent.includes('DEMO-42'))throw Error('Wrong shop');
 result.click();
 await wait(()=>document.querySelector('dialog')?.textContent.includes('3,750.00'),'saved mixed unit total');
 if(!document.querySelector('dialog').textContent.includes('Piece')||!document.querySelector('dialog').textContent.includes('Box'))throw Error('Missing units');
 document.querySelector('[aria-label="Close search"]').click();
 await wait(()=>!document.querySelector('dialog[open]'),'return to bill');
 const after=JSON.parse(sessionStorage.getItem(key));
 if(printed||posted||JSON.stringify(before.cart)!==JSON.stringify(after.cart)||after.wholesaleMeta.billingMode!=='retail')throw Error('Lookup changed the bill');
 (await wait(()=>document.querySelector('#pos-review-trigger:not(:disabled)'),'review button')).click();
 await wait(()=>document.querySelector('#pos-review-backdrop')?.textContent.includes('Walk-in Customer'),'retail payment review');
 if(posted||product.quantity!==30)throw Error('Mode selection created a sale or changed stock');
 document.body.dataset.result='passed';
}
try{
 const code=require('esbuild').buildSync({stdin:{contents:'('+fixture.toString()+')().catch(e=>document.body.dataset.error=e.message)',resolveDir:process.cwd()},loader:{".svg":"dataurl"},jsx:"automatic",bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 const file=path.join(dir,'index.html');
 fs.writeFileSync(path.join(dir,'app.js'),code);
 const css=fs.readdirSync('dist/assets').filter(f=>f.endsWith('.css')).map(f=>fs.readFileSync(path.join('dist/assets',f),'utf8')).join(' ');
 fs.writeFileSync(file,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main></main><script src="app.js"></script>');
 const html=execFileSync('google-chrome',['--headless','--disable-gpu','--no-first-run','--user-data-dir='+path.join(dir,'profile'),'--virtual-time-budget=6000','--dump-dom',require('node:url').pathToFileURL(file).href],{timeout:60000,encoding:'utf8',stdio:['ignore','pipe','pipe']});
 assert.ok(html.includes('data-result="passed"'),html.match(/data-error="[^"]*"/)?.[0]||"Billing fixture failed");
 console.log('Billing mode switches and walk-in review passed');
}finally{fs.rmSync(dir,{recursive:true,force:true})}
