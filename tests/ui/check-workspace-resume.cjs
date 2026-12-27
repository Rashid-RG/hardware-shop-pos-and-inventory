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
 const secret='a1'.repeat(32);
 const pause=ms=>new Promise(r=>setTimeout(r,ms));
 let writes=0,saves=0;
 window.fetch=async(url,options={})=>{
  if((options.method||'GET')!=='GET'){writes++;throw Error('Unexpected write');}
  return Response.json(url==='/api/work-recovery/key'?{key:secret}:[]);
 };
 const observe=createResumeJournal(await openVault(secret,localStorage,true),()=>{throw Error('Storage failure');});
 const allowed=['customers','dashboard'];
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
   tab==='customers'?React.createElement(Directory,{viewMode:'customers',customers:[],employees:[],transactions:[],customerCreditPayments:[],
    currentRole:'Super Admin',paymentDraftOwner:'demo',collectionShopId:'shop-main',taxConfig:{activeShopId:'shop-main'},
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
 close(final);document.body.dataset.result='passed';
}
try{
 const code=require('esbuild').buildSync({stdin:{contents:'('+fixture.toString()+')().catch(e=>document.body.dataset.error=e.message)',resolveDir:process.cwd()},loader:{'.svg':'dataurl'},jsx:'automatic',bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 const file=path.join(dir,'index.html');
 fs.writeFileSync(path.join(dir,'app.js'),code);
 fs.writeFileSync(file,'<meta charset="utf-8"><main></main><script src="app.js"></script>');
 const html=execFileSync('google-chrome',['--headless','--disable-gpu','--no-first-run','--user-data-dir='+path.join(dir,'profile'),'--virtual-time-budget=22000','--dump-dom',require('node:url').pathToFileURL(file).href],{timeout:60000,encoding:'utf8',stdio:['ignore','pipe','pipe']});
 assert.match(html,/data-result="passed"/,html.match(/data-error="[^"]+"/)?.[0]||'Workspace test did not finish');
 console.log('Fresh window restored the customer editor, with no repeated submission.');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
