// Exercise the customer editor with synthetic records and an in-memory save.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const dir=fs.mkdtempSync(path.resolve('.ars-customer-'));
async function fixture(){
 const React=require('react'),{createRoot}=require('react-dom/client');
 const Directory=require('./src/components/CustomerEmployeeView.tsx').default;
 const root=createRoot(document.querySelector('main'));
 const employees=[{id:'staff1',name:'Demo rep',role:'Cashier',email:null,shopId:'shop-main'}];
 let calls=0;
 function Demo({viewMode}){
  const [customers,setCustomers]=React.useState([]);
  return React.createElement(Directory,{viewMode,customers,employees,transactions:[],customerCreditPayments:[],
   currentRole:'Super Admin',paymentDraftOwner:'demo',collectionShopId:'shop-main',taxConfig:{activeShopId:'shop-main'},
   onAddCustomer:async data=>{
    calls++;
    await new Promise(r=>setTimeout(r,20));
    setCustomers([{...data,id:'new-shop',shopId:'shop-main',purchaseCount:0}]);
   }});
 }
 const wait=async selector=>{
  for(let i=0;i<60;i++){
   const el=document.querySelector(selector);
   if(el)return el;
   await new Promise(r=>setTimeout(r,20));
  }
  throw Error('Missing '+selector);
 };
 function fill(el,value){
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);
  el.dispatchEvent(new Event('input',{bubbles:true}));
 }
 root.render(React.createElement(Demo,{viewMode:'customers'}));
 (await wait('#btn-register-customer')).click();
 fill(await wait('#input-cust-name'),'Example Hardware');
 await new Promise(r=>setTimeout(r,40));
 (await wait('#btn-cust-onboard-submit')).click();
 const card=await wait('#customer-card-new-shop');
 if(calls!==1||!card.textContent.includes('Example Hardware')||document.querySelector('#ars-add-customer-editor')||
    document.querySelector('#relationship-search-input').value!=='Example Hardware')throw Error('Registration did not return to matching customer');
 root.render(React.createElement(Demo,{key:'staff',viewMode:'employees'}));
 await wait('#employee-card-staff1');
 fill(document.querySelector('#relationship-search-input'),'unmatched');
 await new Promise(r=>setTimeout(r,60));
 if(document.querySelector('#employee-card-staff1')||!document.querySelector('#relationship-search-input'))throw Error('Staff search failed');
 for(const query of ['Sales Representative','Cashier']){
  fill(document.querySelector('#relationship-search-input'),query);
  await new Promise(r=>setTimeout(r,60));
  if(!document.querySelector('#employee-card-staff1')?.textContent.includes('Sales Representative'))throw Error('Staff role search failed');
 }
 document.body.dataset.result='passed';
}
try{
 const code=require('esbuild').buildSync({stdin:{contents:'('+fixture.toString()+')().catch(e=>document.body.dataset.error=e.message)',resolveDir:process.cwd()},loader:{".svg":"dataurl"},jsx:"automatic",bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 const file=path.join(dir,'index.html');
 fs.writeFileSync(path.join(dir,'app.js'),code);
 fs.writeFileSync(file,'<meta charset="utf-8"><main></main><script src="app.js"></script>');
 const html=execFileSync('google-chrome',['--headless','--disable-gpu','--no-first-run','--user-data-dir='+path.join(dir,'profile'),'--virtual-time-budget=6000','--dump-dom',require('node:url').pathToFileURL(file).href],{timeout:60000,encoding:'utf8',stdio:['ignore','pipe','pipe']});
 assert.match(html,/data-result="passed"/);
 console.log('Customer registration browser checks passed');
}finally{fs.rmSync(dir,{recursive:true,force:true})}
