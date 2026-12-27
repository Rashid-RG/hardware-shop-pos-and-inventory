// Separate Chrome processes share a temporary profile, never a React root or a session.
// The first sign-in displays a setup guide while the recovery key is obtained.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const dir=fs.mkdtempSync(path.resolve('.ars-first-login-'));
async function fixture(){
 const React=require('react'),{createRoot}=require('react-dom/client');
 const {WorkRecovery}=require('./src/components/WorkRecovery.tsx');
 const Directory=React.lazy(()=>import('./src/components/CustomerEmployeeView.tsx'));
 const {openVault}=require('./src/utils/workRecovery.mjs');
 const {createResumeJournal}=require('./src/utils/workspaceResume.mjs');
 const phase=location.hash.slice(1),secret='c4'.repeat(32);
 const pause=ms=>new Promise(r=>setTimeout(r,ms));
 const allowed=['dashboard','customers','backup-recovery'];
 const observer=createResumeJournal(await openVault(secret,localStorage,true),()=>{throw Error('Storage failure');});
 const history=await openVault(secret,localStorage);
 let writes=0,saves=0,unblock;
 const gate=new Promise(r=>{unblock=r;});
 window.fetch=async(url,options={})=>{
  if((options.method||'GET')!=='GET'){writes++;throw Error('Unexpected request');}
  if(phase==='slow'&&url==='/api/work-recovery/key')await gate;
  return Response.json(url==='/api/work-recovery/key'?{key:secret}:[]);
 };
 const wait=async(label,check)=>{
  for(let n=0;n<250;n++){
   const value=await check();if(value)return value;
   await pause(20);
  }
  throw Error(label);
 };
 const el=id=>document.getElementById(id);
 const input=()=>el('input-cust-name');
 const entry='Fixture Hardware';
 function Shell(){
  const [tab,select]=React.useState(phase==='recovery'?'backup-recovery':'dashboard');
  const [guide,showGuide]=React.useState(phase==='first'||phase==='recovery');
  const screen=tab==='customers'?React.createElement(Directory,{viewMode:'customers',customers:[],employees:[],transactions:[],customerCreditPayments:[],
   currentRole:'Super Admin',paymentDraftOwner:'fixture',collectionShopId:'shop-main',taxConfig:{activeShopId:'shop-main'},
   onAddCustomer:async()=>{saves++;await pause(30);}}):
   React.createElement('button',{id:'directory',onClick:()=>select('customers')},tab);
  return React.createElement(React.Fragment,null,
   React.createElement(WorkRecovery,{shop:'shop-main',token:'fixture-'+phase,navigation:{tab,select,allowed,enabled:!guide}},
    React.createElement(React.Suspense,{fallback:'Loading'},screen)),
   guide&&React.createElement('button',{id:'finish',onClick:()=>showGuide(false)},'Finish later'));
 }
 const fill=(input,value)=>{
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
  input.dispatchEvent(new Event('input',{bubbles:true}));
 };
 if(sessionStorage.length)throw Error('Old session data present');
 if(phase==='first'||phase==='slow')await observer.save('customers',{customer:{custName:'Older entry'}});
 const root=createRoot(document.querySelector('main'));
 root.render(React.createElement(Shell));
 if(['first','slow','recovery'].includes(phase)){
  await wait('startup screen',()=>el('directory'));
  if(phase!=='slow'&&document.body.textContent.includes('Recovery ready'))throw Error('Idle recovery status should be hidden');
  if(phase==='recovery'){
   if(el('directory').textContent!=='backup-recovery'||input())throw Error('Recovery navigation stolen');
  }else{
   if(phase==='first')el('finish').click();
   await pause(40);
   if(!el('directory')||input())throw Error('Guide resumed an old form');
   el('directory').click();
   (await wait('customer button',()=>el('btn-register-customer'))).click();
   fill(await wait('new form',input),entry);
   fill(el('input-cust-address'),'Fictional street');
   if(phase==='slow')unblock();
   await wait('history copy',async()=>(await history.list()).some(x=>x.fields.custName===entry));
   await wait('foreground after guide',async()=>(await observer.read(allowed))?.form?.customer?.custAddress==='Fictional street');
   if(input()?.value!==entry)throw Error('Late navigation replaced active edits');
  }
 }else if(phase==='resume'||phase==='submit'){
  await wait('automatic customer form',()=>input()?.value===entry&&el('input-cust-address')?.value==='Fictional street');
  await wait('restored form retained',async()=>(await observer.read(allowed))?.form?.customer?.custName===entry);
  if(phase==='submit'){
   el('btn-cust-onboard-submit').click();
   await wait('one save only',()=>!input()&&saves===1);
   await wait('retired',async()=>(await observer.read(allowed))?.form===null);
  }
 }else if(phase==='completed'){
  await wait('customer directory',()=>el('btn-register-customer'));await pause(60);
  if(input()||(await history.list()).length)throw Error('Completed customer still in recovery');
 }else throw Error('Unknown phase');
 if(writes||saves!==(phase==='submit'?1:0))throw Error('Unexpected submission');
 document.body.dataset.result='passed';
}
try{
 const code=require('esbuild').buildSync({stdin:{contents:'('+fixture.toString()+')().catch(e=>document.body.dataset.error=e.message)',resolveDir:process.cwd()},loader:{'.svg':'dataurl'},jsx:'automatic',bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 const file=path.join(dir,'index.html');
 fs.writeFileSync(path.join(dir,'app.js'),code);
 fs.writeFileSync(file,'<!doctype html><meta charset="utf-8"><main></main><script src="app.js"></script>');
 for(const phase of ['first','recovery','resume','submit','completed','slow','resume']){
  const html=execFileSync('google-chrome',['--headless','--disable-gpu','--no-first-run','--user-data-dir='+path.join(dir,'profile'),'--virtual-time-budget=20000','--dump-dom',require('node:url').pathToFileURL(file).href+'#'+phase],{timeout:60000,encoding:'utf8',stdio:['ignore','pipe','pipe']});
  assert.ok(html.includes('data-result="passed"'),phase+' '+(html.match(/data-error="[^"]+"/)?.[0]||'did not finish'));
  console.log('First-login resume check passed: '+phase);
 }
}finally{fs.rmSync(dir,{recursive:true,force:true});}
