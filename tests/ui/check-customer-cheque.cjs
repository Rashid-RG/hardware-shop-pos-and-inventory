// Isolated browser test. Only synthetic data and an in-memory cheque register.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const dir=fs.mkdtempSync(path.resolve('.ars-cheque-'));
async function fixture(){
 const React=require('react'),{createRoot}=require('react-dom/client');
 const Directory=require('./src/components/CustomerEmployeeView.tsx').default;
 const customer={id:'customer',shopId:'shop',name:'Sample Trading',creditBalance:3300,creditLimit:5000,purchaseCount:1,phone:'',email:'',address:''};
 const invoice={id:'sale',shopId:'shop',customerId:customer.id,invoiceNumber:'INV-001',date:'2026-01-01',status:'Completed',paymentMethod:'Credit Account',paymentStatus:'UNPAID',total:3300,items:[]};
 const calls=[],rows=[];
 const wait=async(f,label)=>{
   for(let i=0;i<100;i++){
     const el=f();if(el)return el;
     await new Promise(r=>setTimeout(r,25));
   }
   throw Error('Missing '+label);
 };
 const find=s=>wait(()=>document.querySelector(s),s);
 const button=async(label,scope=document)=>wait(()=>[...scope.querySelectorAll('button')].find(b=>b.textContent.trim()===label&&!b.disabled&&!b.closest('[hidden]')),label);
 window.fetch=async(url,options={})=>{
   if(options.method==='POST'){
     const data=JSON.parse(options.body);
     calls.push([url,data]);
     const row={...data,id:'cheque-'+data.requestId,shopId:'shop',status:'Received'};
     rows.push(row);return Response.json(row);
   }
   if(url==='/api/customer-return-history')return Response.json({shopId:'shop',returns:[],refunds:[]});
   if(url==='/api/customer-cheques')return Response.json(rows);
   if(url.startsWith('/api/receivable-aging'))return Response.json({customers:[{id:customer.id,recorded_balance:3300,requires_review:false,pending_cheques:rows.length*1000}],invoices:[]});
   return Response.json([]);
 };
 createRoot(document.querySelector('main')).render(React.createElement(Directory,{
   currentRole:'Super Admin',paymentDraftOwner:'demo',collectionShopId:'shop',collectionAuthToken:'fixture',
   customers:[customer],employees:[],transactions:[invoice],customerCreditPayments:[],viewMode:'customers',
   taxConfig:{activeShopId:'shop'},onAddCreditPayment:async()=>{calls.push(['payment']);throw Error('Unexpected payment');}
 }));
 (await button('View')).click();
 (await button('Invoices & payments')).click();
 const panel=await find('#ars-customer-workspace');
 (await button('Pay',panel)).click();
 const input=await find('#collection-amount');
 const fill=(el,value)=>{
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);
   el.dispatchEvent(new Event('input',{bubbles:true}));
 };
 fill(input,'1000');
 const method=await find('#collection-method');
 method.value='Cheque';method.dispatchEvent(new Event('change',{bubbles:true}));
 await wait(()=>document.querySelector('[data-ars-editor] h2')?.textContent==='Register customer cheque','cheque editor');
 const form=document.querySelector('[data-ars-editor] form');
 const [c,i]=form.querySelectorAll('select');
 if(c.value!==customer.id||i.value!==invoice.id||form.querySelector('input[type=number]').value!=='1000'||calls.length)throw Error('Unsafe handoff');
 const field=label=>[...form.querySelectorAll('label')].find(el=>el.textContent.includes(label)).querySelector('input');
 fill(field('Cheque number'),'00123');fill(field('Issuing bank'),'Sample Bank');
 (await button('Save cheque',form)).click();
 await wait(()=>!document.querySelector('[data-ars-editor]'),'confirmation');
 if(calls.length!==1||calls[0][0]!=='/api/customer-cheques'||calls[0][1].amount!==1000||calls[0][1].invoiceId!=='sale')throw Error('Expected one cheque and zero payments');
 (await button('Overview',panel)).click();
 await wait(()=>panel.textContent.includes('#00123')&&panel.textContent.includes('2,300.00'),'updated coverage');
 (await button('Payment history',panel)).click();
 await button('Register cheque',panel);
 document.body.dataset.result='passed';
}
try{
 const code=require('esbuild').buildSync({stdin:{contents:'('+fixture.toString()+')().catch(e=>document.body.dataset.error=e.message)',resolveDir:process.cwd()},loader:{".svg":"dataurl"},jsx:"automatic",bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 const file=path.join(dir,'index.html');
 fs.writeFileSync(path.join(dir,'app.js'),code);
 fs.writeFileSync(file,'<meta charset="utf-8"><main></main><script src="app.js"></script>');
 const html=execFileSync('google-chrome',['--headless','--disable-gpu','--no-first-run','--user-data-dir='+path.join(dir,'profile'),'--virtual-time-budget=6000','--dump-dom',require('node:url').pathToFileURL(file).href],{timeout:60000,encoding:'utf8',stdio:['ignore','pipe','pipe']});
 assert.ok(html.includes('data-result="passed"'),html.match(/data-error="[^"]*"/)?.[0]||"Cheque fixture failed");
 console.log('Customer cheque handoff browser checks passed');
}finally{fs.rmSync(dir,{recursive:true,force:true})}
