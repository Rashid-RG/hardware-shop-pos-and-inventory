// Fresh React roots, the real encrypted browser vault and synthetic shop data.
// No ERP server, sign-in credentials, real customer records or external traffic.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const dir=fs.mkdtempSync(path.resolve('.ars-resume-'));
async function fixture(){
 const React=require('react'),{createRoot}=require('react-dom/client');
 const {WorkRecovery}=require('./src/components/WorkRecovery.tsx');
 const Directory=require('./src/components/CustomerEmployeeView.tsx').default;
 const {openVault}=require('./src/utils/workRecovery.mjs');
 const {createResumeJournal}=require('./src/utils/workspaceResume.mjs');
 const Products=require('./src/components/ProductManagementView.tsx').default;
 const item={id:'p1',shopId:'shop-main',name:'Demo part',sku:'PT-100',barcode:'100231',brand:'Example',category:'Tools',costPrice:25,sellingPrice:30,quantity:5,reorderLevel:1,warranty:'',description:'Test',status:'Active',variants:[]};
 let productsSaved=0;
 const secret='a1'.repeat(32);
 const pause=ms=>new Promise(r=>setTimeout(r,ms));
 let writes=0,saves=0;
 window.fetch=async(url,options={})=>{
  if((options.method||'GET')!=='GET'){writes++;throw Error('Unexpected write');}
  return Response.json(url==='/api/work-recovery/key'?{key:secret}:[]);
 };
 const observe=createResumeJournal(await openVault(secret,localStorage,true),()=>{throw Error('Storage failure');});
 const allowed=['customers','dashboard','employees','products'];
 const records=['one','two'].map(id=>({id,name:'Demo '+id,shopId:'shop-main',purchaseCount:0,phone:'',email:'',address:'',creditLimit:0,creditBalance:0}));
 let staffSaves=0,limitCalls=0;
 const fill=(input,value)=>{
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
  input.dispatchEvent(new Event('input',{bubbles:true}));
 };
 const drafts=await openVault(secret,localStorage);
 await drafts.put('legacy','Customer',{custName:'Unknown status'});
 const active=async()=> (await drafts.list()).filter(r=>r.slot.startsWith('edit-'));
 const wait=async(label,check)=>{
  for(let n=0;n<160;n++){
   const value=await check();
   if(value)return value;
   await pause(20);
  }
  throw Error(label);
 };
 function Shell({start}){
  const [tab,select]=React.useState(start);
  return React.createElement(WorkRecovery,{shop:'shop-main',token:'fixture',navigation:{tab,select,allowed,enabled:true}},
   tab==='products'?React.createElement(Products,{currentRole:'Super Admin',authToken:'fixture',products:[item],
    onEditProduct:async(id,data)=>{if(id!==item.id||data.name!=='Updated part'||data.expectedStockQuantity!==5)throw Error('Product changed');productsSaved++;}}):
   tab!=='dashboard'?React.createElement(Directory,{viewMode:tab,customers:records,employees:[],transactions:[],customerCreditPayments:[],
    currentRole:'Super Admin',paymentDraftOwner:'demo',collectionShopId:'shop-main',taxConfig:{activeShopId:'shop-main'},
    onSetCreditLimit:async()=>{if(++limitCalls===1)throw Error('Rejected by fixture');},
    onAddEmployee:async()=>{staffSaves++;await pause(30);},
    onAddCustomer:async()=>{saves++;await pause(30);}}):React.createElement('div',null,'Dashboard'));
 }
 const launch=start=>{
  const root=createRoot(document.querySelector('main'));
  root.render(React.createElement(Shell,{start}));return root;
 };
 const close=root=>{root.unmount();sessionStorage.clear();};
 const input=()=>document.querySelector('#input-cust-name');
 const register=()=>document.querySelector('#btn-register-customer');
 const original=launch('customers');
 (await wait('open customers',register)).click();
 const name=await wait('new customer',input);
 Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(name,'Demo hardware shop');
 name.dispatchEvent(new Event('input',{bubbles:true}));
 await wait('encrypted customer draft',async()=>(await observe.read(allowed))?.form?.customer?.custName==='Demo hardware shop');
 await wait('one active entry',async()=>(await active()).length===1&&document.body.innerText.includes('Unfinished entries (1)'));
 close(original);
 const resumed=launch('dashboard');
 await wait('automatic return to editor',()=>input()?.value==='Demo hardware shop');
 if(saves||writes)throw Error('Reopening submitted data');
 fill(input(),'Changed');
 await wait('changed again',async()=>(await active())[0]?.fields.custName==='Changed');
 fill(input(),'Demo hardware shop');
 await wait('reverted edit is still unfinished',async()=>(await active())[0]?.fields.custName==='Demo hardware shop');
 document.querySelector('#btn-cust-onboard-submit').click();
 await wait('single explicit submission',()=>saves===1&&!input());
 await wait('submitted form retired',async()=>(await observe.read(allowed))?.form===null);
 await wait('completed draft removed',async()=>!(await active()).length&&!document.body.innerText.includes('Unfinished entries'));
 if((await drafts.list()).length!==1)throw Error('Older unknown copy incorrectly erased');
 close(resumed);
 const final=launch('dashboard');
 await wait('return to directory',register);
 await pause(60);
 if(input()||saves!==1||writes)throw Error('Repeated completed work');
 const credit=id=>document.querySelector('[aria-label="Credit limit for Demo '+id+'"]');
 const save=id=>document.querySelector('[aria-label="Save Limit for Demo '+id+'"]').click();
 fill(await wait('limit field',()=>credit('one')),'100');
 fill(credit('two'),'250');
 await wait('two edits in one entry',async()=>(await active())[0]?.fields.creditEdit?.two==='250'&&(await observe.read(allowed))?.focus);
 close(final);
 const limits=launch('dashboard');
 await wait('credit edits restored',()=>credit('one')?.value==='100'&&credit('two')?.value==='250');
 save('one');
 await wait('failed submitted once',()=>limitCalls===1);
 if((await active())[0]?.fields.creditEdit?.one!=='100')throw Error('Failed save erased limit');
 save('one');
 await wait('only second remains',async()=>{
  const pending=(await active())[0]?.fields.creditEdit;
  return limitCalls===2&&pending?.two==='250'&&!('one' in pending);
 });
 save('two');
 await wait('last limit removed',async()=>limitCalls===3&&!(await active()).length);
 close(limits);
 await observe.save('employees');
 const staff=launch('dashboard');
 (await wait('staff button',()=>document.querySelector('#btn-onboard-employee'))).click();
 const employee=()=>document.querySelector('#input-emp-name');
 fill(await wait('employee input',employee),'Demo Employee');
 await wait('staff encrypted',async()=>(await active())[0]?.title==='Staff'&&(await observe.read(allowed))?.form?.staff?.empName==='Demo Employee');
 close(staff);
 const staffRestart=launch('dashboard');
 await wait('employee restored',()=>employee()?.value==='Demo Employee');
 if(staffSaves||writes)throw Error('Staff save was replayed');
 document.querySelector('#btn-emp-onboard-submit').click();
 await wait('staff saved once',async()=>staffSaves===1&&!employee()&&!(await active()).length);
 close(staffRestart);
 await observe.save('products');
 const products=launch('dashboard');
 (await wait('edit product',()=>document.querySelector('#btn-edit-prod-p1'))).click();
 const product=()=>document.querySelector('#input-prod-name');
 fill(await wait('product input',product),'Updated part');
 await wait('product encrypted',async()=>(await active())[0]?.title==='Product'&&(await observe.read(allowed))?.form?.name==='Updated part');
 close(products);
 const productRestart=launch('dashboard');
 await wait('existing product restored',()=>product()?.value==='Updated part');
 if(productsSaved||writes)throw Error('Product save replayed');
 document.querySelector('#btn-submit-prod').click();
 await wait('product saved once',async()=>productsSaved===1&&!product()&&!(await active()).length);
 close(productRestart);document.body.dataset.result='passed';
}
try{
 const code=require('esbuild').buildSync({stdin:{contents:'('+fixture.toString()+')().catch(e=>document.body.dataset.error=e.message)',resolveDir:process.cwd()},loader:{'.svg':'dataurl'},jsx:'automatic',bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 const file=path.join(dir,'index.html');
 fs.writeFileSync(path.join(dir,'app.js'),code);
 fs.writeFileSync(file,'<meta charset="utf-8"><main></main><script src="app.js"></script>');
 const html=execFileSync('google-chrome',['--headless','--disable-gpu','--no-first-run','--user-data-dir='+path.join(dir,'profile'),'--virtual-time-budget=22000','--dump-dom',require('node:url').pathToFileURL(file).href],{timeout:60000,encoding:'utf8',stdio:['ignore','pipe','pipe']});
 assert.match(html,/data-result="passed"/,html.match(/data-error="[^"]+"/)?.[0]||'Workspace test did not finish');
 console.log('Customer, credit limit, staff and product edits survived restart and cleared after confirmation.');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
