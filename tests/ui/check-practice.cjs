// A separate offline HTML file built only by the TEST UI job. No production
// route, login, database, cloud access or shared storage. Uses actual editors.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process'),{pathToFileURL}=require('node:url');
function practice(){
 const el=id=>document.getElementById(id);
 function memory(){
  const map=new Map();
  return {get length(){return map.size;},key:i=>[...map.keys()][i]??null,getItem:k=>map.get(String(k))??null,
    setItem:(k,v)=>map.set(String(k),String(v)),removeItem:k=>map.delete(String(k)),clear:()=>map.clear()};
 }
 // Replace storage before loading any ERP module. Abort if the browser does not allow isolation.
 let local=memory(),session=memory();
 for(const [name,get] of [['localStorage',()=>local],['sessionStorage',()=>session]]){
  Object.defineProperty(window,name,{get,configurable:false});
  if(window[name]!==get())throw Error('Isolated storage unavailable');
 }
 const key=Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join('');
 let mutations=0;
 window.fetch=async(url,options={})=>{
  if((options.method||'GET').toUpperCase()!=='GET'){mutations++;throw Error('Practice is offline');}
  if(url==='/api/auth/setup-status')return Response.json({setupRequired:true});
  if(url==='/api/work-recovery/key')return Response.json({key});
  return Response.json({});
 };
 const React=require('react'),{createRoot}=require('react-dom/client');
 const App=require('./src/App.tsx').default;
 const Directory=require('./src/components/CustomerEmployeeView.tsx').default;
 const {WorkRecovery}=require('./src/components/WorkRecovery.tsx');
 const {createResumeJournal}=require('./src/utils/workspaceResume.mjs');
 const {openVault}=require('./src/utils/workRecovery.mjs');
 const allowed=['customers','dashboard'];
 let examples=[],root,screen='setup',generation=0;
 function info(text){el('info').textContent=text;}
 function Customers({start}){
  const [tab,select]=React.useState(start);
  const [list,setList]=React.useState(examples);
  return React.createElement(WorkRecovery,{token:'practice',shop:'shop-main',navigation:{tab,select,allowed,enabled:true}},
   tab==='customers'?React.createElement(Directory,{viewMode:'customers',customers:list,employees:[],transactions:[],customerCreditPayments:[],
    currentRole:'Super Admin',paymentDraftOwner:'practice',collectionShopId:'shop-main',taxConfig:{activeShopId:'shop-main'},
    onAddCustomer:async data=>{
     examples=[{...data,id:'practice-'+(examples.length+1),shopId:'shop-main',purchaseCount:0},...examples];
     setList(examples);info(examples.length+' practice customer(s) · Memory only');
    }}):React.createElement('button',{onClick:()=>select('customers')},'Open Customers'));
 }
 function show(next,reopen=false){
  screen=next;
  root?.unmount();
  root=createRoot(el('workspace'));
  el('workspace').className=next==='setup'?'':'customers';
  el('example').hidden=next!=='setup';el('reopen').hidden=next!=='customers';
  for(const name of ['setup','customers'])el(name).setAttribute('aria-pressed',String(name===next));
  info(next==='setup'?'Preview only · No account will be created':'Use fictional names only · Close this tab to clear');
  root.render(next==='setup'?React.createElement(App):React.createElement(Customers,{start:reopen?'dashboard':'customers'}));
  window.scrollTo(0,0);
 }
 function clear(){
  generation++;
  root?.unmount();root=null;
  examples=[];local.clear();session.clear();local=memory();session=memory();
  show('setup');
  info('Practice data cleared · 0 customers');
 }
 // The registration screen is a preview. Never accept credentials or submit an account.
 function protect(){
  for(const field of document.querySelectorAll('[id^="ars-setup-"]:is(input),.setup-login,#ars-setup-name,.setup-body:has(#ars-setup-name) button[type="submit"]')){
   if(!field.disabled)field.disabled=true;
  }
  for(const form of document.forms)if(form.autocomplete!=='off')form.autocomplete='off';
 }
 new MutationObserver(protect).observe(el('workspace'),{subtree:true,childList:true});
 document.addEventListener('submit',e=>{
  e.preventDefault();
  if(screen==='setup'&&el('ars-setup-name'))e.stopImmediatePropagation();
 },true);
 el('setup').onclick=()=>show('setup');
 el('customers').onclick=()=>show('customers');
 el('clear').onclick=clear;
 el('example').onclick=()=>{
  const name=document.querySelector('input[autocomplete="organization"]');
  if(!name){info('Return to Start a new business to fill the example.');return;}
  fill(name,'Hilltop Hardware');
  fill(document.querySelector('input[autocomplete="email"]'),'shop@example.invalid');
  fill(el('setup-phone'),'0110000000');
  fill(document.querySelector('input[autocomplete="street-address"]'),'10 Sample Road');
 };
 const pause=n=>new Promise(r=>setTimeout(r,n));
 el('reopen').onclick=async()=>{
  const stamp=generation;
  const input=el('input-cust-name');
  if(!input?.value.trim()){info('Open Add Customer Shop and type a sample name first.');return;}
  try{
   const observer=createResumeJournal(await openVault(key,local,true),()=>{});
   for(let i=0;i<100;i++){
    const saved=await observer.read(allowed);
    if(stamp!==generation||input!==el('input-cust-name'))return;
    if(saved?.form?.customer?.custName===input.value){
     show('customers',true);info('Reopened the editor · No registration submitted');return;
    }
    await pause(25);
   }
  }catch{}
  if(stamp===generation)info('Draft not ready. Leave the editor open and retry.');
 };
 window.addEventListener('pagehide',()=>{generation++;root?.unmount();root=null;examples=[];local.clear();session.clear();});
 window.addEventListener('pageshow',event=>{if(event.persisted)clear();});
 function fill(el,value){
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);
  el.dispatchEvent(new Event('input',{bubbles:true}));
 }
 async function wait(label,condition){
  for(let i=0;i<180;i++){const value=condition();if(value)return value;await pause(25);}
  throw Error(label);
 }
 async function verify(){
  const form=await wait('setup',()=>document.querySelector('.setup-sheet'));
  const fit=label=>{
   const button=document.querySelector('.setup-next');
   if(document.documentElement.scrollWidth>innerWidth+1)throw Error('horizontal overflow');
   if(innerWidth>=800&&(button.getBoundingClientRect().bottom>innerHeight+1||
     document.documentElement.scrollHeight>innerHeight+1))throw Error(label+' scroll '+document.documentElement.scrollHeight+' / '+innerHeight+' toolbar '+el('tools').offsetHeight+' form '+form.offsetHeight);
  };
  fit('empty');el('example').click();
  await wait('preview',()=>document.querySelector('.setup-letterhead')?.textContent.includes('Hilltop Hardware'));
  fit('filled');
  form.querySelector('.setup-next').click();
  await wait('owner',()=>el('ars-setup-password')?.disabled);fit('owner');
  form.querySelector('.setup-back').click();
  await wait('business retained',()=>form.querySelector('input[autocomplete="organization"]')?.value==='Hilltop Hardware');
  form.querySelectorAll('[name=setup-mode]')[1].click();
  await wait('recovery',()=>!el('setup-logo-upload'));fit('recovery');
  el('customers').click();
  (await wait('open customers',()=>el('btn-register-customer'))).click();
  fill(await wait('draft',()=>el('input-cust-name')),'Practice shop');
  const old=el('input-cust-name');
  el('reopen').click();
  await wait('resume',()=>el('input-cust-name')!==old&&el('input-cust-name')?.value==='Practice shop');
  if(examples.length)throw Error('Draft submitted early');
  el('btn-cust-onboard-submit').click();
  await wait('saved',()=>el('customer-card-practice-1'));
  if(examples.length!==1||mutations)throw Error('Unexpected save count');
  el('clear').click();
  await wait('clear',()=>document.querySelector('.setup-sheet'));
  if(examples.length||local.length||session.length||mutations||document.querySelector('input[autocomplete="organization"]').value)throw Error('Residual data');
  el('customers').click();
  await wait('empty directory',()=>el('btn-register-customer'));
  if(el('customer-card-practice-1')||el('input-cust-name')||mutations)throw Error('Customer or draft survived cleanup');
  document.body.dataset.result='passed';
 }
 show('setup');
 if(location.hash==='#sample')wait('setup',()=>document.querySelector('.setup-sheet')).then(()=>el('example').click());
 if(location.hash==='#verify')verify().catch(e=>document.body.dataset.problem=e.message);
}
const dir=fs.mkdtempSync(path.resolve('.ars-practice-'));
try{
 const code=require('esbuild').buildSync({stdin:{contents:'('+practice.toString()+')()',resolveDir:process.cwd()},
  loader:{'.svg':'dataurl'},jsx:'automatic',bundle:true,minify:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 const assets='dist/assets',file=path.resolve('ui-review/ARS-Practice.html');
 fs.mkdirSync('ui-review',{recursive:true});
 const css=fs.readFileSync(path.join(assets,fs.readdirSync(assets).find(f=>/^index-.*css$/.test(f))),'utf8').replace(/@import "[^"]*";/g,'');
 assert(!css.includes('fonts.googleapis.com')&&!css.includes('@import')&&css.includes('.setup-sheet{'));
 const page=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline';img-src data: blob:;connect-src 'none';form-action 'none';base-uri 'none';object-src 'none'">
 <title>RS Nextward ERP | Offline practice</title><style>${css}
 body{margin:0;background:#eff3f8}#tools{display:flex;position:relative;z-index:200000;align-items:center;gap:7px;flex-wrap:wrap;background:#fff;padding:7px 14px;border-bottom:1px solid #c5d4e4;font:13px system-ui;color:#19314f}
 #tools strong{letter-spacing:.06em;font-size:11px;background:#ffedb5;padding:5px 8px;border-radius:5px}
 #tools button{padding:6px 10px;border:1px solid #c5d4e4;border-radius:6px;font-weight:600;cursor:pointer}
 #tools button[aria-pressed=true]{background:#1b3455;color:white}#tools #clear{color:#99303c;margin-left:auto}
 #tools #info{font-size:12px}#workspace.customers{padding:14px}
 #workspace .ars-onboarding{min-height:calc(100dvh - var(--tools-height,48px))}
 #tools:has(+ #workspace.customers){position:sticky;top:0}
 #workspace{min-width:0}body:has(#customer-modal-backdrop) #customer-modal-backdrop{top:var(--tools-height,48px)}
 #tools [hidden]{display:none}#workspace .setup-login{opacity:.85}
 @media(min-width:800px) and (max-height:740px){
   #workspace .ars-onboarding{--space:12px;--field:36px;padding:9px}
   #workspace .setup-paper-lines{display:none}
   #workspace .setup-branding{gap:8px;padding:12px}
   #workspace .setup-paper{padding:10px}
 }
 @media(min-width:800px) and (max-height:625px){
   #workspace .ars-onboarding{--space:9px;--field:34px;padding:6px}
   #workspace .setup-options small{display:none}
   #workspace .setup-fields{row-gap:6px}
   #workspace .setup-options label{min-height:40px}
   #workspace .setup-actions{padding-top:8px}
   #workspace .setup-artwork p{font-size:11px}
   #tools{padding-block:4px}
 }
 @media(max-width:960px){#tools #info{flex-basis:100%;order:4}#tools{padding:5px 8px;gap:4px}#tools button{padding:4px 6px;font-size:12px}}
 @media(max-width:520px){#tools{position:relative!important}}
 </style><body><div id="tools"><strong>OFFLINE TEST</strong><button id="setup">Setup</button><button id="customers">Customers</button>
 <button id="example">Fill example</button><button id="reopen" hidden>Simulate reopen</button><span id="info" role="status"></span><button id="clear">Clear test data</button></div>
 <div id="workspace"></div>
 <script>document.currentScript.remove();const tools=document.getElementById('tools');function sizeTools(){document.documentElement.style.setProperty('--tools-height',tools.offsetHeight+'px')}sizeTools();new ResizeObserver(sizeTools).observe(tools);</script>
 <script>document.currentScript.remove();${code.replace(/<\/script/gi,'<\\/script')}</script></body></html>`;
 fs.writeFileSync(file,page);
 const url=pathToFileURL(file).href;
 const chrome=(w,h,...opts)=>execFileSync('google-chrome',['--headless','--disable-gpu','--no-first-run','--hide-scrollbars','--user-data-dir='+path.join(dir,'profile'),'--virtual-time-budget=24000','--window-size='+w+','+h,...opts],{timeout:60000,maxBuffer:16000000,encoding:'utf8',stdio:['ignore','pipe','pipe']});
 chrome(1280,650,'--screenshot='+path.resolve('ui-review/practice-sample.png'),url+'#sample');
 const tests=[[1280,650],[1024,576],[1366,710],[390,844]];
 for(const [w,h] of tests){
  // --window-size includes the browser frame on some Linux runners.
  // Measure it first so the actual ERP viewport is the requested height.
  const probe=path.join(dir,'bounds.html');
  fs.writeFileSync(probe,'<!doctype html><body><script>document.body.dataset.height=innerHeight</script>');
  const measured=chrome(w,h,'--dump-dom',pathToFileURL(probe).href);
  const frame=h-Number(measured.match(/data-height="(\d+)"/)?.[1]);
  assert(Number.isInteger(frame)&&frame>=0&&frame<180);
  const html=chrome(w,h+frame,'--dump-dom',url+'#verify');
  assert.match(html,/data-result="passed"/,w+'x'+h+' '+(html.match(/data-problem="[^"]+"/)?.[0]||'Practice did not finish'));
  console.log(w,h,'Setup, recovery, preview, draft reopen, registration and practice cleanup passed.');
 }
}finally{fs.rmSync(dir,{recursive:true,force:true});}
