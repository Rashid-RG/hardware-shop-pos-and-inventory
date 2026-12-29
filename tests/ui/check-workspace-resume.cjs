// Fresh React roots, the real encrypted browser vault and synthetic shop data.
// No ERP server, sign-in credentials, real customer records or external traffic.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {runRecoveryBrowser}=require('./run-recovery-browser.cjs');
const dir=fs.mkdtempSync(path.resolve('.ars-resume-'));
async function fixture(){
 const React=require('react'),{createRoot}=require('react-dom/client');
 const {WorkRecovery}=require('./src/components/WorkRecovery.tsx');
 const Directory=require('./src/components/CustomerEmployeeView.tsx').default;
 const {openVault}=require('./src/utils/workRecovery.mjs');
 const {createResumeJournal}=require('./src/utils/workspaceResume.mjs');
 const Products=require('./src/components/ProductManagementView.tsx').default;
 const Planner=require('./src/components/ImportCostPlanner.tsx').default;
 const item={id:'p1',shopId:'shop-main',name:'Demo part',sku:'PT-100',barcode:'100231',brand:'Example',category:'Tools',costPrice:25,sellingPrice:30,quantity:5,reorderLevel:1,warranty:'',description:'Test',status:'Active',variants:[]};
 let productsSaved=0;
 const secret='a1'.repeat(32);
 const pause=ms=>new Promise(r=>setTimeout(r,ms));
 let writes=0,saves=0;
 let offline=false,finishLate,delayRate=false;
 window.fetch=async(url,options={})=>{
  if((options.method||'GET')!=='GET'){writes++;throw Error('Unexpected write');}
  if(url.startsWith('/api/ars/import-rate/')){
   if(offline)throw Error('Offline');
   const base=url.split('/').pop();
   if(delayRate)await new Promise(resolve=>{finishLate=resolve;});
   return Response.json({base,quote:'LKR',rate:base==='USD'?300:42.1,date:'2026-01-02'});
  }
  return Response.json(url==='/api/work-recovery/key'?{key:secret}:[]);
 };
 const observe=createResumeJournal(await openVault(secret,localStorage,true),()=>{throw Error('Storage failure');});
 const allowed=['customers','dashboard','employees','products','imports'];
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
   tab==='imports'?React.createElement(Planner,{authToken:'fixture',shopId:'shop-main'}):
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
 close(productRestart);
 await observe.save('imports');
 const planner=launch('dashboard');
 const currency=()=>document.querySelector('select');
 const sku=()=>document.querySelector('[aria-label="SKU"]');
 const choose=async value=>{
  const select=await wait('import currency',currency);
  select.value=value;
  select.dispatchEvent(new Event('change',{bubbles:true}));
  await wait('remembered currency '+value,async()=>(await observe.read(allowed))?.form?.currency===value);
  await wait('settled workspace',()=>!document.body.innerText.includes('Saving recovery changes'));
 };
 const rate=()=>document.querySelector('input[type="number"]');
 await wait('automatic yuan rate',()=>rate()?.value==='42.1'&&document.body.innerText.includes('2026-01-02'));
 await choose('LKR');
 if(rate().value!=='1'||!rate().readOnly)throw Error('LKR must always use 1');
 await choose('USD');
 await wait('automatic dollar rate',()=>rate().value==='300');
 if((await active()).length||document.body.innerText.includes('Unfinished entries'))throw Error('Currency alone created a draft');
 fill(sku(),'TEST-1');
 await wait('first item saved',async()=>(await active())[0]?.fields.lines?.[0].sku==='TEST-1'&&(await observe.read(allowed))?.focus);
 await choose('LKR');
 await wait('updated estimate',async()=>(await active())[0]?.fields.currency==='LKR');
 close(planner);
 // A currency-only draft from a previous version must not inflate the count.
 const blank={currency:'LKR',exchangeRateLkr:1,freightLkr:0,dutiesLkr:0,clearanceLkr:0,otherLkr:0,
  lines:[{sku:'',description:'',quantity:1,unitForeign:0}]};
 await drafts.put('edit-old-empty','Import estimate',blank);
 const reopened=launch('dashboard');
 await wait('estimate restored',()=>sku()?.value==='TEST-1'&&currency()?.value==='LKR');
 await wait('only real estimate counted',()=>document.body.innerText.includes('Unfinished entries (1)'));
 fill(sku(),'');
 await wait('cleared estimate retired',async()=>(await active()).length===1&&!document.body.innerText.includes('Unfinished entries'));
 if((await active())[0].slot!=='edit-old-empty'||writes)throw Error('Unexpected deletion or submission');
 offline=true;
 await choose('USD');
 await wait('offline manual entry',()=>rate().value===''&&document.body.innerText.includes('Rate unavailable'));
 fill(rate(),'311.2');
 await wait('manual rate saved',async()=>(await observe.read(allowed))?.form?.exchangeRateLkr===311.2&&(await active()).length===2);
 close(reopened);
 offline=false;
 const manual=launch('dashboard');
 await wait('manual rate restored',()=>rate()?.value==='311.2'&&currency()?.value==='USD');
 delayRate=true;
 await choose('CNY');
 await wait('in-flight rate',()=>finishLate);
 const switched=await observe.read(allowed);
 if(switched?.focus || switched?.form?.currency!=='CNY' || switched.form.exchangeRateLkr!==0)
  throw Error('Previous manual rate remained attached after switching currency');
 fill(rate(),'43');
 finishLate();
 await pause(150);
 if(rate().value!=='43'||writes)throw Error('Late quote replaced a manual rate or triggered a write');
 close(manual);document.body.dataset.result='passed';
}
async function run(){
 const code=require('esbuild').buildSync({stdin:{contents:'('+fixture.toString()+')().catch(e=>document.body.dataset.error=e.message)',resolveDir:process.cwd()},loader:{'.svg':'dataurl'},jsx:'automatic',bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 await runRecoveryBrowser(code,dir);
 console.log('Customer, credit limit, staff and product edits survived restart and cleared after confirmation.');
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(dir,{recursive:true,force:true}));
