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
  'storage-health':{availableBytes:(warn?5:80)*gb,totalBytes:250*gb,archiveCount:3,databaseArchiveBytes:gb,warning:warn,detail:{totalSetBytes:2*gb,incompleteCount:0,capacity:{allowed:!warn,requiredBytes:6*gb},retention:{held:locked,protectedCount:3,reviewCount:0,reviewBytes:0}}},
  'local-history':{backups:[]},
  'cloud-readiness':{installed:true,checked:true,setupAllowed:true,configured:connected,ready:connected,scheduled:connected,scheduleAvailable:true,schedulePolicy:'rolling-daily',recoveryOnly:false,firstVerified:connected,ownerEmail:'example-owner@example.invalid'},
  'drive-status':{phase:warn?'upload-failed':connected?'verified':'never',nextDailyAt:new Date(+now+86400000).toISOString()},
  'drive-health':{health:warn?'upload-failed':connected?'verified':'never-run',lastVerifiedAt:connected?stamp:null,verificationOverdue:warn,lockPresent:locked}
 };
 const deviceId='3b050ce5-975d-4ebf-8b30-c2a8924b5539';
 let expiresAt=Math.floor(+now/1000)+(mode==='expiring'?5:30)*86400;
 responses['cloud-account']={available:true,registeredRecoveryTest:true,devices:[{deviceId,expiresAt}]};
 const mutations=[];
 const stem='ars-fixture-with-uploads',archive=stem+'.dump',id='1b050ce5-975d-4ebf-8b30-c2a8924b5539',drillId='2b050ce5-975d-4ebf-8b30-c2a8924b5539';
 if(mode==='source'){
  responses['local-history'].backups=[{name:archive,bytes:500,complete:true,includesUploads:true,createdAt:stamp}];
  responses['cloud-recovery-sets']={sets:[stem],latest:{stem,capturedAt:stamp,includesUploads:true}};
 }
 const flow=mode==='action';
 const stale=mode==='stale';
 if(stale)responses['drive-health'].lastVerifiedAt=new Date(+now-48*3600000).toISOString();
 window.fetch=async(url,opts={})=>{
  if(url==='/api/admin/cloud-account/inspect'&&opts.method==='POST'&&opts.body===JSON.stringify({deviceId})){
   if(stale)return Response.json({deviceId:'other',expiresAt,envelopeExists:false,phoneActivity:{lastAttempt:null,lastClaim:null}});
   if(mode==='disconnected')return Response.json({},{status:503});
   return Response.json({deviceId,expiresAt,envelopeExists:false,...(warn?{}:{phoneActivity:{lastAttempt:null,lastClaim:null}})});
  }
  if(opts.method&&opts.method!=='GET')mutations.push(url);
  if(mode==='source'&&url==='/api/backup/cloud-recovery-prepare'&&opts.method==='POST'){
   const request=JSON.parse(opts.body);
   if(request.stem!==stem||request.trustedBackupConfirmed!==true||request.confirmation!=='PREPARE TRUSTED RECOVERY COPY')throw Error('Wrong backup');
   const {recoveryRows}=require('./src/utils/replacementRecovery.mjs');
   const restoredCounts=Object.fromEntries(recoveryRows.map(([key])=>[key,'1']));
   const packaging={status:'structural-check-passed'};
   return Response.json({state:'review-complete',operationalRecoveryAuthorized:false,copy:{stem,id,verifiedAt:stamp},
    drill:{success:true,stem,copyId:id,drillId,operationalRecoveryAuthorized:false,isolation:'separate-postgres-instance',
      target:'Fixture',packaging,businessIntegrity:{packaging,accounting:packaging},counts:{products:'1',customers:'1',sales:'1'},
      recordCounts:restoredCounts,includesUploads:true,uploadArchiveChecked:true},
    review:{state:'preflight-observed',stem,copyId:id,drillId,operationalRecoveryAuthorized:false,existingCoreRecords:true,
      currentCounts:{...restoredCounts,sales_transactions:'2'},restoredCounts,handoffEvidenceReady:false,archiveIncludesUploads:true,blockers:[]}});
  }
  if(flow&&url==='/api/backup/cloud-run'&&opts.method==='POST'){
   return mutations.length===1?Response.json({error:'Drive unavailable for test'},{status:503}):Response.json({success:true});
  }
  return Response.json(responses[url.split('/').pop()]||{});
 };
 createRoot(document.querySelector('main')).render(React.createElement(View,{authToken:'test'}));
 const wait=()=>new Promise(resolve=>setTimeout(resolve,50));
 const check=(ok,label)=>{if(!ok)throw Error(mode+' '+label);};
 const find=(name,selector='button')=>[...document.querySelectorAll(selector)].find(el=>el.textContent.trim()===name);
 for(let i=0;i<45&&!document.body.innerText.includes('80.0 GB free')&&!document.body.innerText.includes('5.0 GB free');i++)await wait();
 await wait();
 check(document.body.innerText.includes('GB free'),'storage status');
 const area=document.querySelector('[aria-label="Backup and recovery summary"]');
 const primary=area.querySelector('div.bg-gradient-to-r button');
 const test=find('Test recovery'),recover=find('Recover my business');
 check(test&&recover&&primary&&primary.disabled===locked,'main actions');
 check(primary.textContent.trim()===(warn?'Retry upload':connected?'Back up now':'Connect Google Drive'),'primary action');
 const row=name=>[...area.querySelectorAll('button')].find(b=>b.textContent.startsWith(name)).textContent;
 check(row('Phone recovery').endsWith(warn||!connected||stale?'Unconfirmed':'Registered'),'phone status');
 if(mode==='wake'){
  window.dispatchEvent(new Event('ars-system-suspend'));
  await wait();
  check(row('This computer').endsWith('Unconfirmed')&&row('Phone recovery').endsWith('Unconfirmed'),'suspended status');
  window.dispatchEvent(new Event('ars-system-resume'));
  await wait();
  check(!row('This computer').endsWith('Authorized'),'premature wake status');
  window.dispatchEvent(new Event('ars-recovery-connected'));
  for(let i=0;i<30&&!row('This computer').endsWith('Authorized');i++)await wait();
  check(row('Phone recovery').endsWith('Registered')&&mutations.length===0,'wake status and no recovery writes');
 }
 if(mode==='expiring'){
  check(row('This computer').includes('Expires '),'missing expiry warning');
  expiresAt+=25*86400;
  responses['cloud-account'].devices[0].expiresAt=expiresAt;
  window.dispatchEvent(new Event('ars-device-renewed'));
  for(let i=0;i<30&&!row('This computer').endsWith('Authorized');i++)await wait();
  check(mutations.length===0,'unexpected write after renewal');
 }
 check(row('This computer').endsWith(connected&&!stale?'Authorized':'Unconfirmed'),'device status');
 check(row('Local backup').endsWith('Verified')&&row('Daily backup').endsWith(connected?'Enabled':'Off'),'local and daily');
 check(area.innerText.includes('Backup verified')===(connected&&!warn&&!locked&&!stale),'verification state');
 if(document.querySelector('main').clientWidth>=650){
  check(recover.getBoundingClientRect().bottom<=innerHeight,'recovery below fold');
  check(area.querySelector('section').getBoundingClientRect().right<test.getBoundingClientRect().left,'cards overlap');
  if(mode==='disconnected'){
   // Chrome may use part of the requested window height for its frame.
   const bottom=recover.getBoundingClientRect().bottom;
   check(bottom<=440,'recovery outside short viewport');
   const guide=find('Using a phone authenticator?','summary');
   guide.click();
   check(guide.parentElement.open&&recover.getBoundingClientRect().bottom<=bottom,'phone guide moved recovery');
   guide.click();
  }
 }
 check(document.documentElement.scrollWidth<=innerWidth+1,'horizontal overflow');
 if(warn)check(document.body.innerText.includes('Low disk space')&&document.body.innerText.includes('Encrypted upload or verification failed'),'failure alerts');
 if(locked)check(document.body.innerText.includes('retained lock'),'missing lock warning');
 if(mode==='checks'){
  find('Advanced settings').click();await wait();
  const local=find('Back up now'),drive=find('Encrypted backup now');
  check(local&&drive&&!local.disabled&&!drive.disabled,'separate local and cloud actions');
  const settings=find('Schedule and connection settings','summary');
  check(settings&&!settings.parentNode.open,'settings expanded');
  settings.click();await wait();
  check(find('Disable daily cloud backup').getClientRects().length,'schedule settings hidden');
  settings.click();
  for(const [name,expected] of [['Backup history','Local backup history'],['Recovery test','Recovery test wizard'],['Advanced setup','Database computer'],['Backup settings','Local database backup']]){
   find(name).click();await wait();check(document.body.innerText.includes(expected),name);
  }
  find('← Back to overview').click();await wait();
  find('Recover my business').click();await wait();
  check(document.body.innerText.includes('Recover an existing business'),'replacement guidance');
  find('← Back to overview').click();await wait();
  find('Test recovery').click();await wait();
  check(document.body.innerText.includes('Recovery test wizard')&&!document.body.innerText.includes('Recover an existing business'),'isolated test navigation');
 }
 check(!mutations.length,'unexpected write');
 if(mode==='source'){
  test.click();
  const guided='Test this Google Drive backup';
  for(let i=0;i<20&&!find(guided);i++)await wait();
  check(find(guided)&&find('Download newest copy only'),'distinct cloud actions');
  const local=[...document.querySelectorAll('select')].find(s=>s.querySelector('option')?.textContent==='Select a local backup');
  local.value=archive;local.dispatchEvent(new Event('change',{bubbles:true}));await wait();
  check(document.body.innerText.includes('does not test a Google Drive download'),'local source warning');
  find(guided).click();await wait();
  document.querySelector('dialog button').click();await wait();
  check(!mutations.length&&local.value===archive,'cancel preserves selection');
  find(guided).click();await wait();
  find('Confirm and run isolated test').click();
  for(let i=0;i<20&&!find('Choose another backup');i++)await wait();
  check(document.body.innerText.includes('Google Drive download · Isolated recovery test passed')&&
    document.body.innerText.includes('Counts differ for Invoices')&&!local.isConnected,'confirmed Drive result');
  check(mutations.length===1&&mutations[0]==='/api/backup/cloud-recovery-prepare','guided request only');
  find('Choose another backup').click();await wait();
  check(!document.body.innerText.includes('Counts differ')&&!document.body.innerText.includes('Isolated recovery test passed'),'source reset');
 }
 if(flow){
  primary.click();
  for(let i=0;i<30&&(!area.innerText.includes('Drive unavailable for test')||primary.textContent.trim()!=='Back up now');i++)await wait();
  check(area.innerText.includes('Drive unavailable for test')&&!area.innerText.includes('Backup verified'),'upload failure visible');
  primary.click();
  for(let i=0;i<30&&!area.innerText.includes('Encrypted upload and remote verification completed.');i++)await wait();
  check(area.innerText.includes('Encrypted upload and remote verification completed.')&&!area.innerText.includes('Drive unavailable for test'),'retry feedback');
  check(mutations.length===2&&mutations.every(path=>path==='/api/backup/cloud-run'),'one upload per click');
 }
 document.body.dataset.result='passed';
}
try{
 const assets='dist/assets';
 const css=fs.readFileSync(path.join(assets,fs.readdirSync(assets).find(f=>/^index-.*css$/.test(f))),'utf8').replace(/@import "[^"]*";/g,'');
 require('esbuild').buildSync({stdin:{contents:'('+preview.toString()+')().catch(e=>document.body.dataset.error=e.message)',resolveDir:process.cwd()},bundle:true,outfile:path.join(dir,'app.js'),define:{'process.env.NODE_ENV':'"production"'}});
 fs.mkdirSync('ui-review',{recursive:true});
 const file=path.join(dir,'index.html');
 fs.writeFileSync(file,'<!doctype html><meta charset="utf-8"><style>'+css+'body{background:#eff3f8;padding:12px}header{padding:8px 0 16px;color:#182a45;font-size:19px;font-weight:700}</style><main></main><script src="app.js"></script>');
 for(const [mode,w,h] of [['connected',1060,620],['warning',760,600],['disconnected',890,530],['locked',760,600],['checks',390,844],['source',900,700],['action',950,600],['stale',800,600],['expiring',800,600],['wake',800,600]]){
  const target=pathToFileURL(file).href+'#'+mode;
  const args=['--headless','--disable-gpu','--no-first-run','--user-data-dir='+path.join(dir,'profile'),'--window-size='+w+','+h,'--virtual-time-budget=4500'];
  const run=cmd=>execFileSync('google-chrome',[...args,cmd,target],{timeout:60000,maxBuffer:4*1024*1024,encoding:'utf8',stdio:['ignore','pipe','pipe']});
  const html=run('--dump-dom');
  if(!html.includes('data-result="passed"'))throw Error(mode+' '+(html.match(/data-error="([^"]*)"/)?.[1]||'screen did not render'));
  if(mode!=='checks')run('--screenshot='+path.resolve('ui-review','backup-'+mode+'.png'));
  console.log('Backup layout checked',mode,w,h);
 }
}finally{fs.rmSync(dir,{recursive:true,force:true});}
