// Real billing component with a synthetic tab-local checkout and no real API.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
async function fixture(){
 const React=require('react'),{createRoot}=require('react-dom/client');
 const POS=require('./src/components/POSView.tsx').default;
 const key='ars:invoice-draft:v1:cashier:shop';
 const requestId=crypto.randomUUID();
 const requestBody=JSON.stringify({requestId,customerId:'fixture'});
 sessionStorage.setItem(key,JSON.stringify({pending:true,requestBody,cart:[],printAfterSave:true}));
 const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const button=text=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===text);
 const wait=async (what,condition)=>{
  for(let i=0;i<300;i++){if(condition())return;await delay(20);}
  throw Error(what);
 };
 let writes=0,reads=0,refreshed=0,invalid=0;
 window.fetch=async(url,options={})=>{
  if((options.method||'GET')!=='GET'){writes++;throw Error('Unexpected write');}
  if(url==='/api/invoice-draft')return Response.json(null);
  if(url!=='/api/transactions/checkout-outcome')throw Error('Unexpected lookup');
  const headers=new Headers(options.headers);
  if(headers.get('X-Shop-Id')!=='shop'||headers.get('X-ARS-Request-Id')!==requestId||
     headers.get('Authorization')!=='Bearer test'||!(/^[a-f0-9]{64}$/).test(headers.get('X-ARS-Request-Hash'))||
     options.cache!=='no-store'||options.body!==undefined)invalid++;
  reads++;
  return Response.json({state:'saved',id:reads===1?'tx-other':'tx-'+requestId,invoiceNumber:reads===1?'WRONG':'TEST-116'});
 };
 const root=createRoot(document.querySelector('main'));
 const render=billingPaused=>root.render(React.createElement(POS,{
  billingPaused,products:[],customers:[],employees:[],currentRole:'Cashier',cashierName:'TEST',
  authToken:'test',draftOwner:'cashier',onRefreshDb:()=>{refreshed++;},
  taxConfig:{activeShopId:'shop',taxRate:0,currency:'LKR',storeName:'Demo',invoicePrefix:'TEST'}
 }));
 render(true);
 await wait('Paused invoice missing',()=>document.body.innerText.includes('Waiting for the connection'));
 if(reads||writes)throw Error('Activity while paused');
 render(false);
 const check='Check saved invoice again',next='Continue to next invoice';
 await wait('Missing read-only recheck',()=>button(check));
 if(document.body.innerText.includes('WRONG')||button(next)||reads!==1||
    JSON.parse(sessionStorage.getItem(key)).requestBody!==requestBody)throw Error('Mismatched invoice accepted');
 button(check).click();
 await wait('No exact invoice confirmation',()=>button(next)&&document.body.innerText.includes('TEST-116'));
 if(button('Retry exact invoice')||!sessionStorage.getItem(key))throw Error('Confirmed sale still retriable or prematurely cleared');
 button(next).click();
 await wait('Protected draft not retired',()=>!button(next)&&!sessionStorage.getItem(key));
 await delay(500);
 if(writes||invalid||reads!==2||refreshed!==1)throw Error('Unexpected request or repeated checkout');
 root.unmount();
 document.body.dataset.result='passed';
}
const dir=fs.mkdtempSync(path.resolve('.ars-checkout-wake-'));
try{
 const code=require('esbuild').buildSync({stdin:{contents:'('+fixture.toString()+')().catch(e=>document.body.dataset.error=e.message)',resolveDir:process.cwd()},loader:{'.svg':'dataurl'},jsx:'automatic',bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 const file=path.join(dir,'index.html');
 fs.writeFileSync(path.join(dir,'fixture.js'),code);
 fs.writeFileSync(file,'<meta charset="utf-8"><main></main><script src="fixture.js"></script>');
 const html=execFileSync('google-chrome',['--headless','--disable-gpu','--no-first-run','--disable-background-networking','--user-data-dir='+path.join(dir,'profile'),'--virtual-time-budget=30000','--dump-dom',require('node:url').pathToFileURL(file).href],{timeout:60000,encoding:'utf8',stdio:['ignore','pipe','pipe']});
 assert.match(html,/data-result="passed"/,html.match(/data-error="[^"]+"/)?.[0]||'Checkout fixture did not finish');
 console.log('Pending checkout paused, rejected a different receipt and confirmed the exact sale without posting or printing.');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
