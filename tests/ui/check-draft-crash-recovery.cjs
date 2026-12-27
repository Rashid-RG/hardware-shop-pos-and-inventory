// Abrupt browser termination, not a React unmount or graceful browser exit.
// Every phase uses fictional records, a temporary browser profile and loopback.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const http=require('node:http'),{spawn}=require('node:child_process');
const dir=fs.mkdtempSync(path.resolve('.ars-crash-recovery-'));
async function fixture(){
 const report=window.fetch.bind(window);
 const phase=new URLSearchParams(location.search).get('phase');
 const React=require('react'),{createRoot}=require('react-dom/client');
 const {WorkRecovery}=require('./src/components/WorkRecovery.tsx');
 const Directory=require('./src/components/CustomerEmployeeView.tsx').default;
 const {openVault}=require('./src/utils/workRecovery.mjs');
 const secret='a7'.repeat(32),legacySecret='b8'.repeat(32),allowed=['dashboard','customers'];
 const entry='Fictional Hardware',address='Fictional street';
 let writes=0,saves=0;
 const wait=async(label,check)=>{
  for(let n=0;n<500;n++){
   const value=await check();if(value)return value;
   await new Promise(r=>setTimeout(r,20));
  }
  throw Error(label);
 };
 const fail=error=>report('/report',{method:'POST',body:JSON.stringify({phase,error:String(error?.message||error)})});
 try{
  // Seed a pre-upgrade encrypted record via a Storage adapter, not plaintext.
  // A stale compatibility mirror must not resurrect it once durably removed.
  if(phase==='edit'){
   const values=new Map();
   const oldStorage={get length(){return values.size;},key:i=>[...values.keys()][i],
    getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
   const old=await openVault(legacySecret,oldStorage);
   await old.put('edit-migration','Customer',{name:'Legacy fixture'});
   const [[name,record]]=values;localStorage.setItem(name,record);
   const migrated=await openVault(legacySecret,localStorage);
   if((await migrated.list())[0]?.fields.name!=='Legacy fixture')throw Error('Legacy migration missing');
   await migrated.remove('edit-migration');
   localStorage.setItem(name,record); // model an old, unflushed compatibility mirror
   if((await (await openVault(legacySecret,localStorage)).list()).length)throw Error('Stale mirror reimported');
  }else{
   const migrated=await openVault(legacySecret,localStorage);
   if((await migrated.list()).length)throw Error('Migrated deletion resurrected');
  }
  window.fetch=async(url,options={})=>{
   if((options.method||'GET')!=='GET'){writes++;throw Error('Unexpected business API write');}
   return Response.json(url==='/api/work-recovery/key'?{key:secret}:[]);
  };
  function Shell(){
   const [tab,select]=React.useState(phase==='edit'?'customers':'dashboard');
   return React.createElement(WorkRecovery,{shop:'fixture',token:'fixture',navigation:{tab,select,allowed,enabled:true}},
    tab==='customers'?React.createElement(Directory,{viewMode:'customers',customers:[],employees:[],transactions:[],customerCreditPayments:[],
     currentRole:'Super Admin',paymentDraftOwner:'fixture',collectionShopId:'fixture',taxConfig:{activeShopId:'fixture'},
     onAddCustomer:async()=>{saves++;}}):React.createElement('div',null,'Dashboard'));
  }
  const root=createRoot(document.querySelector('main'));root.render(React.createElement(Shell));
  const el=id=>document.getElementById(id),input=()=>el('input-cust-name');
  const fill=(node,value)=>{
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(node,value);
   node.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const clean=()=>!document.body.innerText.includes('Saving recovery changes…');
  if(phase==='edit'){
   (await wait('customer directory',()=>el('btn-register-customer'))).click();
   fill(await wait('customer name',input),entry);
   fill(el('input-cust-address'),address);
   await wait('visible durable draft acknowledgement',()=>document.body.innerText.includes('Unfinished entries (1)')&&clean());
  }else if(phase==='complete'){
   await wait('form restored after forced stop',()=>input()?.value===entry&&el('input-cust-address')?.value===address);
   if(saves||writes)throw Error('Draft replayed before explicit save');
   el('btn-cust-onboard-submit').click();
   await wait('visible durable retirement acknowledgement',()=>saves===1&&!input()&&clean()&&!document.body.innerText.includes('Unfinished entries'));
  }else if(phase==='verify'){
   await wait('directory after second forced stop',()=>el('btn-register-customer'));
   if(input()||document.body.innerText.includes('Unfinished entries'))throw Error('Completed form returned');
   const vault=await openVault(secret,localStorage);
   if((await vault.list()).some(row=>row.slot.startsWith('edit-')))throw Error('Completed draft still present');
  }else throw Error('Unknown phase');
  if(writes||saves!==(phase==='complete'?1:0))throw Error('Unexpected or duplicate submission');
  if(document.body.innerText.includes('Draft recovery unavailable'))throw Error('Recovery reported unavailable');
  // Report immediately after the operator-visible acknowledgement; the parent
  // SIGKILLs the entire browser process group without waiting for normal flush.
  await report('/report',{method:'POST',body:JSON.stringify({phase,passed:true})});
 }catch(error){await fail(error);}
}
async function run(){
 const code=require('esbuild').buildSync({stdin:{contents:'('+fixture.toString()+')().catch(console.error)',resolveDir:process.cwd()},loader:{'.svg':'dataurl'},jsx:'automatic',bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 let receiver;
 const server=http.createServer((req,res)=>{
  if(req.method==='POST'&&req.url==='/report'){
   let body='';req.on('data',part=>{body+=part;});
   req.on('end',()=>{try{receiver?.(JSON.parse(body));}catch(error){receiver?.({error:error.message});}res.end('ok');});
  }else if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(code);}
  else {res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset="utf-8"><main></main><script src="/app.js"></script>');}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  const origin='http://127.0.0.1:'+server.address().port;
  for(const phase of ['edit','complete','verify']){
   const browser=spawn(process.env.ARS_CHROME||'google-chrome',['--headless','--disable-gpu','--disable-background-networking','--no-first-run','--no-default-browser-check','--user-data-dir='+path.join(dir,'profile'),origin+'/?phase='+phase],{detached:true,stdio:['ignore','ignore','pipe']});
   let stderr='';browser.stderr.on('data',chunk=>{stderr=(stderr+chunk).slice(-3000);});
   const killed=new Promise(resolve=>{browser.once('exit',resolve);browser.once('error',resolve);});
   try{
    const result=await new Promise((resolve,reject)=>{
     const timer=setTimeout(()=>reject(Error(phase+' timed out: '+stderr)),60000);
     receiver=value=>{clearTimeout(timer);resolve(value);};
     browser.once('exit',()=>{clearTimeout(timer);reject(Error(phase+' browser exited before report: '+stderr));});
     browser.once('error',error=>{clearTimeout(timer);reject(error);});
    });
    assert.equal(result.phase,phase,result.error);
    assert.equal(result.passed,true,result.error);
   }finally{
    receiver=undefined;
    // Negative PID is the isolated browser's own process group (Linux CI).
    if(browser.pid)try{process.kill(-browser.pid,'SIGKILL');}catch(error){if(error.code!=='ESRCH')throw error;}
    await killed;
   }
   console.log('Forced shutdown recovery: '+phase+' passed');
  }
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(dir,{recursive:true,force:true}));
