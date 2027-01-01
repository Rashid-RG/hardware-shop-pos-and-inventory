// Isolated presentation fixtures. No server, OAuth, saved session or real data.
// Only the ephemeral in-memory test bundle has injected component state.
const fs=require('node:fs'), path=require('node:path');
const {execFileSync}=require('node:child_process');
const es=require('esbuild');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const dir=fs.mkdtempSync(path.resolve('.ars-layout-'));
const bundle=path.join(dir,'fixture.cjs');
(async()=>{try {
let src=fs.readFileSync('src/App.tsx','utf8')
.replace('const [activation,setActivation]=useState<Activation|null>(null)',"const [activation,setActivation]=useState<Activation|null>(globalThis.scenario==='license' ? {state:'missing',request:{businessId:'rsn_biz_'+'a'.repeat(32),issuerFingerprint:'1'.repeat(64)}} : globalThis.scenario==='license-ready'?{state:'verified',expiresAt:1893456000000}:null)")
.replace(/lazy\(\(\) => import\(('.*?')\)\)/g,'require($1).default')
.replace("useState<AppTab>('dashboard')","useState<AppTab>(globalThis.page)")
.replace("useState<AuthUser | null>(null)","useState<AuthUser | null>(globalThis.viewer)")
.replace("const workspaceReady = !!hydrationScope && hydratedScope === hydrationScope;","const workspaceReady = true;")
.replace("const [setupRequired, setSetupRequired] = useState(false)","const [setupRequired, setSetupRequired] = useState(globalThis.page==='registration')")
.replace("const [ownerStep,setOwnerStep]=useState(false)","const [ownerStep,setOwnerStep]=useState(globalThis.scenario==='owner-account')")
.replace("const [recoverOwner,setRecoverOwner]=useState(false)","const [recoverOwner,setRecoverOwner]=useState(globalThis.scenario==='restore-business')")
.replace("useState<Product[]>([])", "useState<Product[]>(globalThis.scenario==='inventory'?globalThis.stockSample:[])")
.replace("useState<Customer[]>([])", "useState<Customer[]>(globalThis.sample)")
.replace("useState('unknown');","useState(globalThis.scenario==='offline'?'offline':'ready');")
.replace('const [isForgotModalOpen, setIsForgotModalOpen] = useState(false)',"const [isForgotModalOpen,setIsForgotModalOpen]=useState(globalThis.scenario==='recovery')")
.replace("const [loginError, setLoginError] = useState('');","const [loginError,setLoginError]=useState(globalThis.scenario==='invalid'?'Check your email and password.':'');")
.replace("useState<string>('');","useState<string>('fixture');")
.replaceAll("'ARS Distributors'", "(globalThis.scenario==='other-business'?'Hilltop Hardware':'ARS Distributors')")
.replace('const workspaceNames:', 'export const workspaceNames:')
.replaceAll('import.meta.env.DEV','false');
await es.build({plugins:[{name:'fixtures',setup(build){
 build.onLoad({filter:/components\/.*\.tsx$/},({path})=>{
 const contents=fs.readFileSync(path,'utf8')
 .replace('const [data,setData]=useState<Snapshot|null>(null);','const [data,setData]=useState<Snapshot|null>(globalThis.page==="customer-outstandings"?globalThis.aging:null);')
 .replace("[selected,setSelected]=useListState<string>('CustomerBalances/selected',''),[section,setSection]", "[selected,setSelected]=useState(globalThis.scenario==='bill-register'?globalThis.billSample.customers[0].id:''),[section,setSection]")
 .replace("useState<Snapshot|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true)","useState(globalThis.scenario==='bill-register'?globalThis.billSample:null),[error,setError]=useState(''),[loading,setLoading]=useState(globalThis.scenario!=='bill-register')")
 .replace(/const \[(isCustOpen|isEmpOpen|isFormOpen|isCategoryModalOpen|isAdjustOpen|isSupOpen|isPOOpen|isReviewOpen|registerOpen|isExpOpen|isLedgerFocused),([^\]]+)\]\s*=\s*useState\(false\)/g,(_,state,setter)=>'const ['+state+','+setter+']=useState(globalThis.scenario==="'+state+'")')
 .replace('const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null)',"const [selectedCustomerId, setSelectedCustomerId]=useState(globalThis.scenario==='file'?'DEMO-001':null)");
 return {contents,loader:'tsx'};
 });
}}],stdin:{contents:src,resolveDir:process.cwd()+'/src',loader:'tsx'},bundle:true,platform:'node',format:'cjs',packages:'external',jsx:'automatic',loader:{'.svg':'dataurl'},outfile:bundle,logLevel:'error'});
global.localStorage=global.sessionStorage={getItem:()=>null};
require('react-dom').createPortal=child=>child;global.document={body:{}};const app=require(bundle);
global.window={location:{hostname:'localhost',origin:'http://localhost'},innerWidth:1366,matchMedia:()=>({matches:false})};
global.sample=['Hilltop Hardware','Metro Tools','Harbour Supplies','North Road Traders'].map((name,i)=>({id:'DEMO-00'+i,name,phone:'000 000 0000',email:'demo'+i+'@example.invalid',address:'Sample street',loyaltyBalance:i*5,purchaseCount:i*4,creditLimit:50000,creditBalance:i*4400,shopId:'shop-main'}));
const customers=global.sample.slice(1).map((c,i)=>({id:c.id,name:c.name,recorded_balance:c.creditBalance,pending_cheques:i===1?500:0,requires_review:false,difference:0,unallocated_payments:0}));
const invoices=customers.map((a,i)=>({customer_id:a.id,invoice_number:'DEMO-'+i,id:'bill-'+i,overdue_days:12+i*30,bucket:['1–30','31–60','61–90'][i],outstanding:a.recorded_balance,source:'Sale',pending_cheques:a.pending_cheques}));
global.aging={asOf:'2026-12-15',customers,invoices,pendingCheques:500,recordedReceivable:26400,buckets:['Not overdue','1–30','31–60','61–90','90+','No due date','Review'].map(bucket=>({bucket}))};
const first=customers[0],amount=first.recorded_balance;
global.billSample={...global.aging,customers:[first],pendingCheques:0,needsReview:0,recordedReceivable:amount,invoiceOutstanding:amount,
 buckets:global.aging.buckets.map(b=>({...b,amount:b.bucket===invoices[0].bucket?amount:0})),
 invoices:[{...invoices[0],customer_name:first.name,invoice_day:'2026-11-30',due_date:'2026-12-03',paid:0,return_reduction:0,total:amount}]};
global.stockSample=[
 {id:'demo-pack',name:'Steel anchor bolts',sku:'ARS-6A85B987-DEMO',location:'Aisle 1, Level 1',category:'Hardware',quantity:1077,reorderLevel:24,
  sharedStockUnits:{baseUnit:'Piece',units:[{id:'box',label:'Box',baseUnits:12}]}},
 {id:'demo-long',name:'Hardware '+('X'.repeat(72)),sku:'SKU'+'1'.repeat(60),location:'Rack'+'A'.repeat(40),category:'Hardware',quantity:1,reorderLevel:10}
];
const stockOnly=process.argv.includes('--stock-only');
const screens={};
const extra=[
 ['customer-outstandings','bill-register','Customer bills'],
 ['registration','license','Activate TEST license'],['registration','license-ready','Verified license'],
 ['registration','owner-account','Owner account'],['registration','restore-business','Restore an existing business'],
 ['dashboard','other-business','Hilltop Hardware · Sample business'],
 ['login','recovery','Account recovery'],['login','invalid','Login error'],['pos','offline','Offline billing'],
 ['pos','isReviewOpen','Invoice review'],['customers','isCustOpen','Add customer'],['customers','file','Customer file'],['staff','isEmpOpen','Add staff'],['products','isFormOpen','Product editor'],['products','isCategoryModalOpen','Categories'],['inventory','isAdjustOpen','Stock adjustment'],['inventory','isLedgerFocused','Stock ledger'],['purchases','isSupOpen','Add supplier'],['purchases','isPOOpen','Purchase order'],['shipments','registerOpen','Incoming shipment'],['accounting','isExpOpen','Expense editor']];
for(const [page,scenario,name] of [...Object.entries({...app.workspaceNames,login:'Login',registration:'Business setup'}).map(([page,title])=>[page,page,title]),...extra]){
 if(stockOnly&&scenario!=='inventory')continue;
 global.scenario=scenario;
 global.page=page;global.viewer=['login','registration'].includes(page)?null:{name:'Demo Owner',role:page==='my-collections'?'Cashier':'Super Admin',email:'sample@example.invalid'};
 try{
 const html=renderToStaticMarkup(React.createElement(app.default));
 if(!html.includes('ars-workspace-title')&&global.viewer)throw Error('missing header');
 if(html.includes('template data-msg')||html.includes('<!--$!-->'))throw Error('render error');
 if(screens[page]?.html===html||html.includes('<script'))throw Error('Invalid fixture: '+scenario);
 screens[scenario]={name,html};
 }catch(e){throw new Error(scenario+': '+e.message);}
}
 if(stockOnly&&!screens.inventory)throw Error('Missing stock screen');
 if(!stockOnly){
 if(!screens['customer-outstandings']?.html.includes('Receive payment'))throw Error('Missing customer balances sample');
 for(const id of ['login','registration','owner-account','restore-business','recovery','other-business']){
  if(!screens[id].html.includes('RS Nextward ERP')||/ARS Distributors|ARS official logo/i.test(screens[id].html))throw Error('Unexpected branding: '+id);
 }
 if(!screens['other-business'].html.includes('Hilltop Hardware')||!screens.dashboard.html.includes('ARS official logo'))throw Error('Active customer brand not rendered');
 if(!screens.license.html.includes('Download license request')||!screens.license.html.includes('Choose license file')||screens.license.html.includes('ars-setup-password')||!screens['license-ready'].html.includes('TEST license verified'))throw Error('Activation screens are missing');
 if(!screens.registration.html.includes('Invoice header preview')||screens['restore-business'].html.includes('setup-logo-upload'))throw Error('Incorrect business branding controls');
 if(!screens.registration.html.includes('Business name')||!screens['owner-account'].html.includes('ars-setup-password')||screens['restore-business'].html.includes('Invoice prefix'))throw Error('Wrong setup step');
 }
 const pages=Object.fromEntries(Object.entries(screens).map(([k,v])=>[k,v.html]));
 if(!stockOnly&&(!pages.recovery.includes('forgot-password-title')||!pages.offline.includes('Connection temporarily unavailable')))throw Error('Missing recovery or offline state');
 const assets='dist/assets';
 const css=fs.readFileSync(path.join(assets,fs.readdirSync(assets).find(s=>/^index-.*css$/.test(s))),'utf8').replace(/@import "[^"]*";/g,'');
 if(css.includes('fonts.googleapis.com')||!css.includes('.flex{display:flex}'))throw Error('Unexpected stylesheet prefix: '+css.slice(0,80));
 console.log('Synthetic screens:',Object.keys(pages).length);
 if(!process.argv.includes('--render-only')){
  fs.mkdirSync('ui-review',{recursive:true});
  for(const [id,w,h] of stockOnly?[['inventory',1280,720],['inventory',1024,768],['inventory',390,844]]:[['registration',1280,650],['registration',1024,530],['owner-account',1024,576]]){
   const preview=path.join(dir,'setup.html');
   fs.writeFileSync(preview,`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';img-src data:;style-src 'unsafe-inline'"><style>${css}</style><body>${pages[id]}`);
   execFileSync('google-chrome',['--headless','--disable-gpu','--no-first-run','--user-data-dir='+path.join(dir,'profile'),'--virtual-time-budget=1000','--window-size='+w+','+h,'--screenshot='+path.resolve('ui-review',id+'-'+w+'x'+h+'.png'),require('node:url').pathToFileURL(preview).href],{timeout:60000,stdio:'ignore'});
  }
 }
 if(process.argv.includes('--render-only'))process.exitCode=0;
 else for(const [w,h] of [[1366,768],[1920,1080],[1024,768],[390,844]]){
  const file=path.join(dir,'audit.html');
  const json=JSON.stringify({pages,css}).replaceAll('<','\\u003c');
  fs.writeFileSync(file,`<!doctype html><meta charset=utf-8><meta http-equiv="Content-Security-Policy" content="default-src 'none';frame-src 'self' about:;img-src data:;style-src 'unsafe-inline';script-src 'unsafe-inline';form-action 'none'"><body><script>
   const {pages,css}=${json};
   const problems=[],report=[];
   for(const [id,html] of Object.entries(pages)){
    const fr=document.createElement('iframe');fr.width=${w};fr.height=${h};fr.style.border='none';document.body.append(fr);
    const d=fr.contentDocument;d.open();d.write('<!doctype html><style>'+css+' *{animation:none!important;transition:none!important}</style><body>'+html);d.close();
    const main=d.querySelector('main')||d.documentElement;
    if(['registration','owner-account','restore-business'].includes(id)&&${w}>=1024){
     const submit=d.querySelector('.setup-next');
     if(!submit||submit.getBoundingClientRect().bottom>${h}||d.documentElement.scrollHeight>${h}+1)problems.push(id+': setup must fit the laptop viewport');
    }
    if(id==='inventory'){
     const rows=[...d.querySelectorAll('.ars-stock-row')];
     if(rows.length!==2||!rows[0].innerText.includes('89 Box equivalents + 9 Piece'))problems.push('Missing packed stock fixture');
     for(const row of rows){
      const parts=[...row.children].map(el=>el.getBoundingClientRect());
      const rect=row.getBoundingClientRect();
      if(row.scrollWidth>row.clientWidth+1||row.querySelectorAll('button').length!==2||
         parts.some((a,i)=>a.width<1||a.left<rect.left||a.right>rect.right||
           parts.slice(i+1).some(b=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top))){
       problems.push('Stock row overlap or missing actions '+row.id);
      }
     }
    }
    if(id==='bill-register'){
     const row=d.querySelector('.ars-register tbody tr');
     if(!row?.innerText.includes('DEMO-0'))problems.push('Sample bill missing');
     else if(${w}>=1024&&row.getBoundingClientRect().bottom>${h}-48)problems.push('First bill too low');
     if(!d.querySelector('.ars-export:not([open]) summary'))problems.push('Expected compact exports');
    }
    if(id==='customer-outstandings'){
     const amounts=[...d.querySelectorAll('[data-customer-balance]')];
     const edges=amounts.map(el=>el.getBoundingClientRect().right);
     if(edges.length!==3||Math.max(...edges)-Math.min(...edges)>1)problems.push(id+': balances misaligned '+edges.join(','));
    }
    if(d.querySelector('#sidebar-container')&&fr.contentWindow.getComputedStyle(d.querySelector('#sidebar-container')).display!=='flex')problems.push(id+': stylesheet missing');
    if(!d.body.innerText.trim()||main.clientWidth<1)problems.push(id+': blank');
    if(d.documentElement.scrollWidth>d.documentElement.clientWidth+2||main.scrollWidth>main.clientWidth+2){
     const offenders=[...main.querySelectorAll('*')].filter(el=>el.getBoundingClientRect().right>${w}+2&&!el.closest('.overflow-auto,.overflow-x-auto,.overflow-hidden')).slice(0,3);
     report.push(id+': horizontal scroll '+(main.scrollWidth-main.clientWidth)+' '+offenders.map(el=>el.tagName+' '+String(el.className).slice(0,50)).join(';'));
    }
    for(const b of d.querySelectorAll('button')){
     if(!b.getClientRects().length||fr.contentWindow.getComputedStyle(b).visibility!=='visible')continue;
     if(!b.innerText.trim()&&!b.title&&!b.getAttribute('aria-label')&&!b.getAttribute('aria-labelledby'))problems.push(id+': missing button name '+b.outerHTML.slice(0,100));
    }
    for(const menu of d.querySelectorAll('details.ars-export')){
     const actions=[...menu.querySelectorAll('button')];
     const names=actions.map(b=>b.getAttribute('aria-label'));
     if(menu.open||names.join('|')!=='Advanced Excel|Download PDF|Print preview|CSV')problems.push(id+': export names missing');
     menu.open=true;
     if(actions.some((b,i)=>b.textContent.trim()!==names[i]))problems.push(id+': export label mismatch');
     menu.open=false;
    }
    fr.remove();
   }
   const canvas=document.createElement('canvas');canvas.width=84;canvas.height=42;
   const pen=canvas.getContext('2d');pen.fillStyle='#182a45';pen.fillRect(2,2,60,24);
   document.body.textContent='ARS-AUDIT:'+JSON.stringify({problems,report,logo:canvas.toDataURL('image/png')});
  </script>`);
  const out=execFileSync('google-chrome',['--headless','--disable-gpu','--no-first-run','--user-data-dir='+path.join(dir,'profile'),'--dump-dom',require('node:url').pathToFileURL(file).href],{timeout:60000,maxBuffer:8000000,encoding:'utf8',stdio:['ignore','pipe','pipe']});
  const result=JSON.parse(out.split('<body>ARS-AUDIT:')[1].split('</body>')[0]);
  const {setupLogo}=await import('../../backend/setupLogo.mjs');
  if(!result.logo||setupLogo(result.logo)!==result.logo)throw Error('Setup rejected browser artwork');
  delete result.logo;
  console.log(w,h,result);
  if(result.problems.length||result.report.length)process.exitCode=1;
  if(stockOnly)continue;
  // Only synthetic, static markup is photographed. No server or sign-in.
  const columns=w<600?5:3, cell=w<600?240:480;
  const ratio=cell/w, row=Math.ceil(h*ratio)+30;
  fs.writeFileSync(file,`<!doctype html><meta charset=utf-8><meta http-equiv="Content-Security-Policy" content="default-src 'none';frame-src 'self' about:;img-src data:;style-src 'unsafe-inline';script-src 'unsafe-inline';form-action 'none'">
   <style>body{margin:0;display:grid;grid-template-columns:repeat(${columns},${cell}px);background:#162944;color:white;font:14px system-ui}section{overflow:hidden;height:${row}px}b{display:block;line-height:30px;padding-left:10px}iframe{border:0;display:block;transform-origin:top left;transform:scale(${ratio});width:${w}px;height:${h}px;background:white}</style><body><script>
   const {pages,css}=${json};
   for(const [id,html] of Object.entries(pages)){
    const section=document.createElement('section'),title=document.createElement('b'),fr=document.createElement('iframe');
    title.textContent=id;document.body.append(section);section.append(title,fr);
    const d=fr.contentDocument;d.open();d.write('<!doctype html><style>'+css+' *{animation:none!important;transition:none!important}</style><body>'+html);d.close();
   }
  </script>`);
  fs.mkdirSync('ui-review',{recursive:true});
  execFileSync('google-chrome',['--headless','--disable-gpu','--no-first-run','--hide-scrollbars','--user-data-dir='+path.join(dir,'profile'),'--virtual-time-budget=4000','--window-size='+columns*cell+','+row*Math.ceil(Object.keys(pages).length/columns),'--screenshot='+path.resolve('ui-review',w+'x'+h+'.png'),require('node:url').pathToFileURL(file).href],{timeout:60000,stdio:'ignore'});
 }
}finally{fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
