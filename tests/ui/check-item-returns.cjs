// Isolated browser test. Only synthetic data and an in-memory return register.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const dir=fs.mkdtempSync(path.resolve('.ars-return-'));
async function fixture(){
 const React=require('react'),{createRoot}=require('react-dom/client');
 const {ItemReturns}=require('./src/components/ItemReturns.tsx');
 const invoice={id:'inv1',invoiceNumber:'TEST-42',customerName:'Sample',shopId:'shop',status:'Completed',date:'2026-12-31',paymentMethod:'Credit Account',total:200};
 const calls=[],history=[];
 window.fetch=async(url,init)=>{
   if(url==='/api/item-returns/inv1')return Response.json({invoice:invoice.invoiceNumber,posted:true,status:invoice.status,
     lines:[{lineIndex:0,name:'Hammer',unit:'Box',stockUnit:'Piece',sold:1,factor:12,returned:history.length?12:10}],history});
   const body=JSON.parse(init.body);
   if(body.items.length!==1||body.items[0].baseQuantity!==2||body.items[0].damaged!==1)throw Error('Incorrect inspection');
   calls.push(url);
   if(url.endsWith('/review'))return Response.json({review:'review',summary:{total:'200',debtReduction:'150',outstandingAfter:'0',payout:'50',
    accounts:[{accountId:'cash',name:'Test till',amount:'50'}],lines:[{name:'Hammer',amount:'200',restock:1,damaged:1}]}});
   if(!body.confirmed||body.review!=='review')throw Error('No approval');
   history.push({id:body.id,day:invoice.date,reason:body.reason,total:200,damaged:1,refund:50,reduction:150});
   return Response.json({id:body.id});
 };
 const wait=async(f,label)=>{
   for(let i=0;i<100;i++){const el=f();if(el)return el;await new Promise(r=>setTimeout(r,20))}
   throw Error('Missing '+label);
 };
 const button=text=>wait(()=>[...document.querySelectorAll('button')].find(b=>b.textContent===text),text);
 createRoot(document.querySelector('main')).render(React.createElement(ItemReturns,{single:true,invoices:[invoice],token:'test',shopId:'shop',onRefresh(){}}));
 (await button('Return items')).click();
 const dialog=await wait(()=>document.querySelector('dialog[open]'),'modal');
 await wait(()=>dialog.querySelector('input[type=number]'),'item');
 if(!dialog.textContent.includes('1 Box = 12 Pieces')||!dialog.textContent.includes('Available to return 2 Pieces'))throw Error('Return unit mismatch');
 const [good,bad,reason]=dialog.querySelectorAll('input');
 const edit=async(input,v)=>{
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,v);
   input.dispatchEvent(new Event('input',{bubbles:true}));await new Promise(r=>setTimeout(r,25));
 };
 await edit(reason,'Split return');await edit(good,'2');await edit(bad,'1');
 if(!(await button('Review return')).disabled)throw Error('Excess quantity');
 await edit(good,'1');(await button('Review return')).click();
 const save=await button('Record return');
 if(!save.disabled||!dialog.textContent.includes('Test till')||!dialog.textContent.includes('2026-12-31')||!dialog.textContent.includes('TEST-42'))throw Error('Review missing');
 dialog.querySelector('input[type=checkbox]').click();
 await wait(()=>!save.disabled,'confirmation');
 save.click();save.click();
 await wait(()=>dialog.textContent.includes('All units have been returned'),'updated history');
 if(calls.join(',')!=='/api/item-returns/inv1/review,/api/item-returns/inv1/record')throw Error('Duplicate submission');
 document.body.dataset.result='passed';
}
try{
 const code=require('esbuild').buildSync({stdin:{contents:'('+fixture.toString()+')().catch(e=>document.body.dataset.error=e.message)',resolveDir:process.cwd()},loader:{".svg":"dataurl"},jsx:"automatic",bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 const file=path.join(dir,'index.html');
 fs.writeFileSync(path.join(dir,'app.js'),code);
 const css=fs.readdirSync('dist/assets').filter(f=>f.endsWith('.css')).map(f=>fs.readFileSync(path.join('dist/assets',f),'utf8')).join(' ');
 fs.writeFileSync(file,'<!doctype html><meta charset="utf-8"><style>'+css+'</style><main></main><script src="app.js"></script>');
 const html=execFileSync('google-chrome',['--headless','--disable-gpu','--no-first-run','--user-data-dir='+path.join(dir,'profile'),'--virtual-time-budget=6000','--dump-dom',require('node:url').pathToFileURL(file).href],{timeout:60000,encoding:'utf8',stdio:['ignore','pipe','pipe']});
 assert.ok(html.includes('data-result="passed"'),html.match(/data-error="[^"]*"/)?.[0]||"Return fixture failed");
 console.log('Return review and confirmation passed');
}finally{fs.rmSync(dir,{recursive:true,force:true})}
