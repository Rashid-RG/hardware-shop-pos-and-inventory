// Render the real component with fictional responses. No server or credentials.
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const {execFileSync}=require('node:child_process');
const dir=fs.mkdtempSync(path.resolve('.ars-backup-'));
async function preview(){
 const React=require('react'),{createRoot}=require('react-dom/client');
 const View=require('./src/components/BackupRecoveryView.tsx').default;
 const {reportDay}=require('./src/utils/reporting.ts');
 const mode=location.hash.slice(1),now=new Date(),stamp=now.toISOString(),gb=1024**3;
 const connected=mode!=='disconnected',warn=mode==='warning',locked=mode==='locked';
 const responses={
  'local-status':{enabled:true,running:false,mode:'windows-installed',platform:'win32'},
  'daily-local-status':{enabled:true,phase:'verified',verifiedAt:stamp,day:reportDay(now),includesUploads:true},
  'storage-health':{availableBytes:(warn?5:80)*gb,totalBytes:250*gb,archiveCount:3,databaseArchiveBytes:gb,warning:warn,detail:{totalSetBytes:2*gb,incompleteCount:0,capacity:{allowed:!warn},retention:{held:locked,protectedCount:3,reviewCount:0,reviewBytes:0}}},
  'local-history':{backups:[]},
  'cloud-readiness':{installed:true,checked:true,setupAllowed:true,configured:connected,ready:connected,scheduled:connected,scheduleAvailable:true,schedulePolicy:'rolling-daily',recoveryOnly:false,firstVerified:connected,ownerEmail:'example-owner@example.invalid'},
  'drive-status':{phase:warn?'upload-failed':connected?'verified':'never',nextDailyAt:new Date(+now+86400000).toISOString()},
  'drive-health':{health:warn?'upload-failed':connected?'verified':'never-run',lastVerifiedAt:connected?stamp:null,verificationOverdue:warn,lockPresent:locked}
 };
 const mutations=[];
 window.fetch=async(url,opts={})=>{
  if(opts.method&&opts.method!=='GET')mutations.push(url);
  return Response.json(responses[url.split('/').pop()]||{});
 };
 createRoot(document.querySelector('main')).render(React.createElement(View,{authToken:'test'}));
 const wait=()=>new Promise(resolve=>setTimeout(resolve,50));
 const check=(ok,label)=>{if(!ok)throw Error(mode+' '+label);};
 const find=(name,selector='button')=>[...document.querySelectorAll(selector)].find(el=>el.textContent.trim()===name);
 for(let i=0;i<45&&!document.body.innerText.includes('80.0 GB free')&&!document.body.innerText.includes('5.0 GB free');i++)await wait();
 await wait();
 check(document.body.innerText.includes('GB free'),'storage status');
 const local=find('Back up now'),drive=find(connected?'Encrypted backup now':'Connect Google Drive');
 check(local&&drive&&!local.disabled&&drive.disabled===locked,'backup controls');
 const a=local.getBoundingClientRect(),b=drive.getBoundingClientRect();
 if(document.querySelector('main').clientWidth>=650){
  check(Math.abs(a.top-b.top)<45&&b.left>a.right,'side by side actions');
  check(Math.max(a.bottom,b.bottom)<=innerHeight,'actions below fold');
 }
 check(document.documentElement.scrollWidth<=innerWidth+1,'horizontal overflow');
 if(warn)check(document.body.innerText.includes('Low disk space')&&document.body.innerText.includes('Encrypted upload or verification failed'),'failure alerts');
 if(locked)check(document.body.innerText.includes('retained lock'),'missing lock warning');
 if(mode==='checks'){
  const settings=find('Schedule and connection settings','summary');
  check(settings&&!settings.parentNode.open,'settings expanded');
  settings.click();await wait();
  check(find('Disable daily cloud backup').getClientRects().length,'schedule settings hidden');
  settings.click();
  for(const [name,expected] of [['Backup history','Local backup history'],['Recovery test','Recovery test wizard'],['Advanced setup','Database computer'],['Backup now','Local database backup']]){
   find(name).click();await wait();check(document.body.innerText.includes(expected),name);
  }
 }
 check(!mutations.length,'unexpected write');
 document.body.dataset.result='passed';
}
try{
 const assets='dist/assets';
 const css=fs.readFileSync(path.join(assets,fs.readdirSync(assets).find(f=>/^index-.*css$/.test(f))),'utf8').replace(/@import "[^"]*";/g,'');
 require('esbuild').buildSync({stdin:{contents:'('+preview.toString()+')().catch(e=>document.body.dataset.error=e.message)',resolveDir:process.cwd()},bundle:true,outfile:path.join(dir,'app.js'),define:{'process.env.NODE_ENV':'"production"'}});
 fs.mkdirSync('ui-review',{recursive:true});
 const file=path.join(dir,'index.html');
 fs.writeFileSync(file,'<!doctype html><meta charset="utf-8"><style>'+css+'body{background:#eff3f8;padding:12px}header{padding:8px 0 16px;color:#182a45;font-size:19px;font-weight:700}</style><header>Backup &amp; Recovery</header><main></main><script src="app.js"></script>');
 for(const [mode,w,h] of [['connected',1060,620],['warning',760,600],['disconnected',890,530],['locked',760,600],['checks',390,844]]){
  const target=pathToFileURL(file).href+'#'+mode;
  const args=['--headless','--disable-gpu','--no-first-run','--user-data-dir='+path.join(dir,'profile'),'--window-size='+w+','+h,'--virtual-time-budget=4500'];
  const run=cmd=>execFileSync('google-chrome',[...args,cmd,target],{timeout:60000,maxBuffer:4*1024*1024,encoding:'utf8',stdio:['ignore','pipe','pipe']});
  const html=run('--dump-dom');
  if(!html.includes('data-result="passed"'))throw Error(mode+' '+(html.match(/data-error="([^"]*)"/)?.[1]||'screen did not render'));
  if(mode!=='checks')run('--screenshot='+path.resolve('ui-review','backup-'+mode+'.png'));
  console.log('Backup layout checked',mode,w,h);
 }
}finally{fs.rmSync(dir,{recursive:true,force:true});}
