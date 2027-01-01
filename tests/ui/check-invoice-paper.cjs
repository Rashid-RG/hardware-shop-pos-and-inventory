// Real React components with synthetic shops and an isolated browser profile.
const fs=require('node:fs'),path=require('node:path');
const {runRecoveryBrowser}=require('./run-recovery-browser.cjs');
const dir=fs.mkdtempSync(path.resolve('.ars-paper-test-'));
async function fixture(){
 const React=require('react'),{createRoot}=require('react-dom/client');
 const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const wait=async(label,fn)=>{
  for(let i=0;i<150;i++){const ok=await fn();if(ok)return ok;await pause(20);}
  throw Error('Missing '+label+' · '+document.body.innerText.slice(-300));
 };
 const assert=(ok,label)=>{if(!ok)throw Error(label);};
 const input=(el,value)=>{
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);
  el.dispatchEvent(new Event('input',{bubbles:true}));
 };
 const choose=(el,value)=>{el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));};
 const q=selector=>document.querySelector(selector);
 const button=text=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===text&&!b.disabled);

 const {preferredReceipt,useEpsonPaper}=require('./src/components/useEpsonPaper.tsx');
 const Sidebar=require('./src/components/Sidebar.tsx').default;
 const root=createRoot(q('main')),h=React.createElement,stock='ARS-240x270';
 let calls=[],online=true,queue='a'.repeat(64),release;
 const request=async(url,options)=>{
  const paper=JSON.parse(options.body).paper;
  calls.push([url,paper]);
  if(release===true)await new Promise(resolve=>{release=resolve;});
  return online?Response.json({queue,paper}):Response.json({error:'Unavailable'},{status:409});
 };
 function Printer({scope,mode,review}){
  const [format,change]=React.useState(()=>preferredReceipt(scope,mode));
  const printer=useEpsonPaper(scope,request,false,mode,format,review,change);
  return h('section',{'data-scope':scope,'data-mode':mode,'data-direct':printer.target?.paper||'none',
    'data-busy':String(printer.checking)},printer.selector(false),printer.setup);
 }
 const paper=()=>q('select'),direct=()=>q('section').dataset.direct;
 const show=async(mode,review=false,scope='shop')=>{
  root.render(h(Printer,{key:scope+mode,scope,mode,review}));
  await wait(mode,()=>q('section')?.dataset.mode===mode&&q('section').dataset.scope===scope);
  await pause(40);
 };
 await show('retail');
 assert(paper().value==='thermal','Retail default');
 choose(paper(),'thermal58');
 await wait('58 mm',()=>preferredReceipt('shop','retail')==='thermal58');
 await show('wholesale');
 assert(paper().value===stock&&direct()==='none'&&!calls.length,'Trade setup contacted printer');
 await show('wholesale',true);
 await wait('confirmed form',()=>direct()===stock);
 assert(calls.length===1&&calls[0][1]===stock,'Incorrect paper check');
 choose(paper(),'A4');
 await wait('Epson sheet',()=>direct()==='A4');
 await show('retail');
 assert(paper().value==='thermal58'&&direct()==='none','Retail preference lost');
 await show('wholesale');
 assert(paper().value==='A4'&&calls.length===2,'Sheet preference lost');
 queue='b'.repeat(64);
 await show('wholesale',true);
 await wait('changed queue fallback',()=>paper().value==='a4'&&direct()==='none'&&document.body.innerText.includes('queue changed'));
 await show('dealer');
 assert(paper().value===stock,'Dealer should be independent');
 online=false;
 await show('dealer',true);
 await wait('offline preview',()=>paper().value==='a4'&&direct()==='none'&&document.body.innerText.includes('Using A4 preview'));
 await show('retail',false,'other');
 assert(paper().value==='thermal','Cross-shop preference');
 localStorage.setItem('ars:epson:v1:old',JSON.stringify({paper:'A4',queue}));
 await show('dealer',false,'old');
 assert(paper().value==='A4','Existing driver choice lost');
 choose(paper(),'a4');
 await wait('preview only',()=>direct()==='none');
 await show('retail');
 await show('dealer',true,'old');
 assert(paper().value==='a4'&&calls.length===4,'Explicit preview contacted driver');
 online=true;release=true;
 await show('wholesale',true,'slow');
 await wait('driver pending',()=>typeof release==='function');
 await show('retail');
 release();await pause(40);
 assert(paper().value==='thermal58'&&!localStorage.getItem('ars:invoice-paper:v2:slow:wholesale'),'Late driver reply replaced preferences');
 assert(calls.every(([url])=>url==='/api/epson/check'),'Unexpected request');
 let destination='';
 const menu=role=>root.render(h(Sidebar,{key:role,currentRole:role,currentUser:'Test',shopProfiles:[],activeTab:'dashboard',
  activeShopId:'shop',setActiveTab:id=>{destination=id;}}));
 menu('Store Manager');
 const search=()=>q('#ars-module-search');
 input(await wait('module search',search),'outstandings');
 await wait('both modules',()=>document.body.innerText.includes('2 matching modules')&&button('Customer Outstandings')&&button('Bills & Payments'));
 button('Customer Outstandings').click();
 await wait('customer outstandings destination',()=>destination==='customer-outstandings'&&!search().value);
 input(search(),'customer balances');
 await wait('alternate name',()=>button('Customer Outstandings'));
 input(search(),'supplier payments');
 (await wait('supplier payments',()=>button('Bills & Payments'))).click();
 await wait('bills destination',()=>destination==='outstandings'&&!search().value);
 const managerSearch=search();
 menu('Cashier');
 await wait('cashier menu',()=>search()&&search()!==managerSearch);
 input(search(),'outstandings');
 await wait('roles',()=>document.body.innerText.includes('0 matching modules'));
 assert(!button('Bills & Payments')&&!button('Customer Outstandings'),'Restricted routes visible');
 document.body.dataset.result='passed';
}
async function run(){
 const code=require('esbuild').buildSync({stdin:{contents:'('+fixture.toString()+')().catch(e=>document.body.dataset.error=e.message)',resolveDir:process.cwd()},loader:{'.svg':'dataurl'},jsx:'automatic',bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 await runRecoveryBrowser(code,dir);
 console.log('Invoice paper, driver fallback, module search and permissions passed.');
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(dir,{recursive:true,force:true}));
