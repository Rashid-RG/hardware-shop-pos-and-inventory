// Full desktop shell and built styles, with synthetic records and no live ERP.
const fs=require('node:fs'),path=require('node:path');
const {runRecoveryBrowser}=require('./run-recovery-browser.cjs');
const dir=fs.mkdtempSync(path.resolve('.ars-reconnect-'));
async function fixture(){
 const React=require('react'),{createRoot}=require('react-dom/client');
 const App=require('./src/App.tsx').default;
 const user={id:'a',email:'demo@example.invalid',role:'Super Admin',name:'Demo',allowedShopIds:['a']};
 sessionStorage.setItem('hardware_shop_session',JSON.stringify({token:'fixture',user}));
 sessionStorage.setItem('ars_active_workspace',JSON.stringify({owner:user.email,tab:'customers'}));
 let state='ready',version=1,writes=0,reads=0;
 window.fetch=async(url,opts={})=>{
  if((opts.method||'GET')!=='GET'){writes++;throw Error('Unexpected write');}
  if(url==='/api/ready')return state==='ready'?
   Response.json({ok:true,status:'ready',database:'reachable',sourceOfTruth:'normalized',businessTrafficAllowed:true,operationalReady:true,processId:15,buildVersion:'fixture'}):
   Response.json({ok:false,status:'degraded',database:state},{status:503});
  if(url==='/api/db'){
   ++reads;
   const snapshot={_meta:{sourceOfTruth:'normalized',activeShopId:'a'},settings:{storeName:'Demo',shopProfiles:[{id:'a',name:'Test shop'}],activeShopId:'a'},
    products:[],suppliers:[],employees:[],transactions:[],purchaseOrders:[],stockLogs:[],activityLogs:[],manualExpenses:[],supplierPayments:[],quotations:[],cashShifts:[],customerCreditPayments:[],invoicePrintLogs:[],
    customers:[{id:'1',shopId:'a',name:'Example company '+version,phone:'',email:'',address:'',creditBalance:0,creditLimit:0,purchaseCount:0}]};
   if(version===0)delete snapshot.products;
   return Response.json(snapshot);
  }
  if(url==='/api/auth/setup-status')return Response.json({setupRequired:false});
  if(url==='/api/work-recovery/key')return Response.json({key:'a7'.repeat(32)});
  return Response.json({});
 };
 const wait=async(label,check)=>{
  for(let i=0;i<300;i++){if(check())return;await new Promise(r=>setTimeout(r,20));}
  throw Error(label);
 };
 const host=document.querySelector('main');
 host.id='root';
 const root=createRoot(host);
 root.render(React.createElement(App));
 const byId=id=>document.getElementById(id);
 const button=()=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Recover my shop');
 const click=()=>{
  const b=button(),box=b.getBoundingClientRect();
  if(!b.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)))throw Error('Editor obscures reconnect');
  b.click();
 };
 await wait('customer registration',()=>byId('btn-register-customer'));
 byId('btn-register-customer').click();
 await wait('customer form',()=>byId('input-cust-name'));
 const input=byId('input-cust-name');
 Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Unsaved customer');
 input.dispatchEvent(new Event('input',{bubbles:true}));
 state='unavailable';
 window.dispatchEvent(new Event('ars-system-resume'));
 await wait('one click recovery',button);
 state='ready';version=0;click();
 await wait('missing records must block',()=>document.body.textContent.includes('verify the latest shop records'));
 if(!input.closest('[inert]')||!document.body.textContent.includes('Example company 1'))throw Error('Missing records replaced the current workspace');
 version=2;click();
 await wait('latest records',()=>document.body.textContent.includes('Example company 2')&&!input.closest('[inert]'));
 if(input!==byId('input-cust-name')||input.value!=='Unsaved customer')throw Error('Lost draft');
 state='recovery-required';
 window.dispatchEvent(new Event('ars-system-resume'));
 await wait('held review',()=>document.body.textContent.includes('Billing paused for review'));
 if(button()||!input.closest('[inert]')||writes||reads!==3)throw Error('Unexpected request or unsafe held state');
 root.unmount();
 document.body.dataset.result='passed';
}
async function run(){
 const css=fs.readdirSync('dist/assets').filter(name=>name.endsWith('.css')).map(name=>fs.readFileSync('dist/assets/'+name,'utf8')).join('\n');
 if(!css)throw Error('Build styles first');
 const src='const style=document.createElement("style");style.textContent='+JSON.stringify(css)+';document.head.append(style);('+fixture.toString()+')().catch(e=>document.body.dataset.error=e.message)';
 const code=require('esbuild').buildSync({stdin:{contents:src,resolveDir:process.cwd()},loader:{'.svg':'dataurl'},jsx:'automatic',bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 await runRecoveryBrowser(code,dir);
 console.log('Verified one-click same-shop reconnect, incomplete data, open customer draft and held review.');
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(dir,{recursive:true,force:true}));
