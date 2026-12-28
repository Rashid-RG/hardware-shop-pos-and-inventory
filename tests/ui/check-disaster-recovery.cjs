// Real components and IndexedDB-capable Chrome, isolated fake owners and responses.
const {runRecoveryBrowser}=require('./run-recovery-browser.cjs');
const path=require('node:path'),os=require('node:os'),fs=require('node:fs');
async function fixture(){
 const React=require('react'),{createRoot}=require('react-dom/client');
 const View=require('./src/components/BackupRecoveryView.tsx').default;
 const {recoveryRows}=require('./src/utils/replacementRecovery.mjs');
 const root=createRoot(document.querySelector('main'));
 const delay=()=>new Promise(resolve=>setTimeout(resolve,20));
 const wait=async(title,find)=>{
  for(let i=0;i<450;i++){const item=find();if(item)return item;await delay();}
  throw Error('Missing '+title);
 };
 const shown=t=>document.body.innerText.includes(t);
 const button=t=>[...document.querySelectorAll('button')].find(b=>b.getClientRects().length&&b.textContent.trim().startsWith(t));
 async function click(t){
  const b=await wait(t,()=>button(t)&&!button(t).disabled&&button(t));
  b.click();await delay();
 }
 async function fill(t,value){
  const input=await wait(t,()=>[...document.querySelectorAll('label')].find(n=>n.getClientRects().length&&n.textContent.trim().startsWith(t))?.querySelector('input'));
  if(input.type==='checkbox')input.click();
  else{
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
   input.dispatchEvent(new Event('input',{bubbles:true}));
  }
  await delay();
 }
 let replacing=false,connected=false,phone=false;
 const stem='ars-demo-v2-with-uploads',deviceId=crypto.randomUUID(),id=crypto.randomUUID(),drillId=crypto.randomUUID();
 const capturedAt=new Date().toISOString();
 const restoredCounts=Object.fromEntries(recoveryRows.map(([k])=>[k,'4'])),currentCounts={...restoredCounts,sales_transactions:'9'};
 const writes=[];
 window.fetch=async(path,init={})=>{
  const method=init.method||'GET';
  if(method==='GET'){
   if(path==='/api/backup/local-status')return Response.json({enabled:true,running:false,platform:'windows',mode:'windows-installed'});
   if(path==='/api/backup/cloud-readiness')return Response.json({installed:true,checked:true,ready:!replacing||connected,firstVerified:!replacing,recoveryOnly:connected,setupAllowed:replacing&&!connected});
   if(path==='/api/admin/cloud-account')return Response.json({available:true,registeredRecoveryTest:phone,email:'owner@example.invalid',devices:phone&&replacing?[]:[{deviceId,expiresAt:2000000000}]});
   if(path==='/api/backup/local-history')return Response.json({backups:[]});
   return Response.json({},{status:503});
  }
  writes.push(path);
  const b=JSON.parse(init.body);
  if(phone){
   if(path.endsWith('/inspect')&&b.deviceId===deviceId)return Response.json({phoneActivity:{lastAttempt:1800000000,lastClaim:null}});
   if(path.endsWith('/register-phone')&&b.currentPassword==='fixture'&&b.managedCopyConsent&&/^[A-Z2-7]{32}$/.test(b.seed)&&b.otp==='123456'&&b.deviceId===deviceId)
    return Response.json({enrolled:true,operationalRecoveryAuthorized:false});
   if(path.endsWith('/start')&&!b.enrollmentCode&&b.currentPassword==='fixture')return Response.json({requestId:id,authorizationUrl:'https://example.invalid/'});
   if(path.endsWith('/status')&&b.requestId===id)return Response.json({status:'pending-approval'});
   if(path.endsWith('/recover-registered')&&b.currentPassword==='fixture'&&b.requestId===id&&b.otp==='012345'&&Object.keys(b).length===3){
    connected=true;
    return Response.json({connected:true,recoveryOnly:true,operationalRecoveryAuthorized:false,discovery:{state:'candidate-found',candidate:{stem,capturedAt}}});
   }
   throw Error('Unexpected phone recovery request');
  }
  if(path==='/api/backup/cloud-recovery-check'&&b.currentPassword==='fixture'&&b.mode==='keys'&&b.salt==='b'.repeat(64)&&b.password==='a'.repeat(64)){
   return Response.json({checked:true,mode:'keys',operationalRecoveryAuthorized:false});
  }
  if(path==='/api/admin/cloud-account/connect-recovery'&&b.deviceId===deviceId&&b.confirmation==='CONNECT ORIGINAL READ ONLY'){
   connected=true;
   return Response.json({connected:true,recoveryOnly:true,operationalRecoveryAuthorized:false,
    discovery:{state:'candidate-found',operationalRecoveryAuthorized:false,candidate:{stem,capturedAt,includesUploads:true,verification:'not-tested'}}});
  }
  if(path==='/api/admin/cloud-account/prepare-discovered-recovery'&&b.stem===stem&&b.trustedBackupConfirmed&&b.deviceId===deviceId){
   return Response.json({state:'review-complete',operationalRecoveryAuthorized:false,copy:{id,stem,verifiedAt:capturedAt},
    drill:{drillId,success:true,operationalRecoveryAuthorized:false,isolation:'separate-postgres-instance',target:'Fixture',
     recordCounts:restoredCounts,counts:{products:'4',customers:'4',sales:'4'},includesUploads:true,uploadArchiveChecked:true},
    review:{drillId,stem,copyId:id,state:'preflight-observed',operationalRecoveryAuthorized:false,existingCoreRecords:true,currentCounts,
     restoredCounts,handoffEvidenceReady:false,archiveIncludesUploads:true,blockers:['Fixture requires review.']}});
  }
  throw Error('Unexpected request');
 };
 root.render(React.createElement(View,{authToken:'fixture',key:'original'}));
 await click('Check both saved recovery keys');
 await fill('Original encryption password','a'.repeat(64));
 await fill('Original encryption salt','b'.repeat(64));
 await fill('Administrator password for this check','fixture');
 await click('Verify saved credentials');
 await wait('kit result',()=>shown('Both saved keys match'));
 if([...document.querySelectorAll('input[type=password]')].some(n=>n.value))throw Error('Secret retained');
 replacing=true;
 root.render(React.createElement(View,{authToken:'replacement',key:'new',startRecovery:true}));
 await wait('replacement path',()=>button('Use two recovery keys'));
 await click('Business account & device authorization');
 await click('Connect a replacement computer');
 await fill('Current administrator password','fixture');
 await fill('Your saved recovery code','a'.repeat(43));
 await fill('I will authorize the original Google account');
 await click('Connect original Drive read-only');
 await wait('review',()=>shown('Prepare discovered backup'));
 if(writes.length!==2||!button('Verify and prepare this backup').disabled)throw Error('Missing trust check');
 await fill('Current administrator password','fixture');
 await fill('I recognize this backup');
 await click('Verify and prepare this backup');
 await wait('record comparison',()=>shown('Compare recovered records')&&shown('Fixture requires review.'));
 const row=[...document.querySelectorAll('tr')].find(r=>r.querySelector('th')?.textContent==='Invoices');
 if(!row||[...row.querySelectorAll('td')].map(d=>d.textContent).join(',')!=='4,9')throw Error('Invoice comparison failed');
 if(writes.length!==3||button('Save protected recovery request')||!shown('Further checks are required'))throw Error('Unexpected activation or retry');
 phone=true;connected=false;replacing=false;
 root.render(React.createElement(View,{authToken:'original-phone',key:'enroll'}));
 await wait('enrollment profile',()=>!shown('Compare recovered records'));
 await click('Business account & device authorization');
 await fill('I agree to store an encrypted copy');
 await click('Show authenticator setup key');
 const seed=await wait('phone setup',()=>[...document.querySelectorAll('code')].find(n=>/^[A-Z2-7]{32}$/.test(n.textContent))?.textContent);
 await fill('Current administrator password','fixture');
 await fill('Six-digit authenticator code','123456');
 await click('Confirm phone recovery');
 await wait('confirmation',()=>shown('Phone recovery registered'));
 if(shown(seed))throw Error('Setup seed retained');
 await click('Verify device authorization and check phone activity');
 await wait('phone activity',()=>shown('Last phone recovery attempt'));
 replacing=true;
 root.render(React.createElement(View,{authToken:'replacement-phone',key:'recover',startRecovery:true}));
 await wait('fresh profile',()=>!shown('Last phone recovery attempt')&&button('Use two recovery keys'));
 await click('Business account & device authorization');
 await fill('Current administrator password','fixture');
 await click('Connect Google account');
 await click('Check sign-in status');
 await fill('Six-digit authenticator code','012345');
 await fill('Current administrator password','fixture');
 await click('Find backups with my phone');
 await wait('registered backup discovery',()=>shown('Backup found from'));
 if(writes.length!==8||!connected||[...document.querySelectorAll('input[type=password]')].some(n=>n.value))throw Error('Unexpected write or credential retained');
 // Simulated TEST owner, with six earlier notifications. No network.
 const Panel=require('./src/components/BusinessEmailPanel.tsx').default;
 let enabled=false,choices=0;
 window.fetch=async(path,init={})=>{
  if(path==='/api/admin/business-email'&&(!init.method||init.method==='GET')){
   return Response.json({email:'owner@example.invalid',verified:true,enabled:true,managedStaging:true,
    managedActivated:true,managedSetupId:id,managedDeliverySelected:enabled,ownerProof:{state:'pending'},
    invoiceReview:'approved',ownerNotices:{enabled,held:6},counts:{queued:6}});
  }
  choices++;
  if(path!=='/api/admin/managed-mail-staging/owner-notices'||init.method!=='POST')throw Error('Unexpected request');
  const body=JSON.parse(init.body);
  if(!body.consent||body.currentPassword!=='fixture'||body.enable===enabled||
    body.confirmation!==(enabled?'PAUSE OWNER NOTICES':'ENABLE FUTURE OWNER NOTICES'))throw Error('Unexpected owner confirmation');
  enabled=body.enable;
  return Response.json({enabled});
 };
 root.render(React.createElement(Panel,{authToken:'fixture',key:'notice',initiallyOpen:true}));
 await wait('held history',()=>shown('Held for review · 6'));
 for(const label of ['Enable future notifications','Pause new notifications']){
  const summary=await wait(label,()=>[...document.querySelectorAll('summary')].find(n=>n.textContent.trim()===label));
  if(!summary.parentElement.open)summary.click();
  const section=summary.parentElement,box=section.querySelector('input[type=checkbox]'),pwd=section.querySelector('input[type=password]');
  const submit=section.querySelector('button');
  if(!submit.disabled||pwd.value||box.checked)throw Error('Unexpected notice defaults');
  box.click();
  await delay();
  if(!submit.disabled)throw Error('Owner password required');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(pwd,'fixture');
  pwd.dispatchEvent(new Event('input',{bubbles:true}));
  await click('Confirm owner preference');
  await wait('password cleared',()=>!pwd.value&&!box.checked&&!document.querySelector('button[aria-expanded]')?.disabled);
  if(!shown('Held for review · 6')||!shown('Computer approved'))throw Error('Owner preference changed invoice consent');
 }
 if(choices!==2||enabled)throw Error('Incorrect owner request count');
 document.body.dataset.result='passed';
}
async function run(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ars-replacement-ui-'));
 try{
  const code=require('esbuild').buildSync({stdin:{contents:'('+fixture.toString()+')().catch(e=>document.body.dataset.error=e.message)',resolveDir:process.cwd()},bundle:true,write:false,jsx:'automatic',loader:{'.svg':'dataurl'},define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
  await runRecoveryBrowser(code,dir);
  console.log('Original offline kit check and replacement review passed. No maintenance request or data switch.');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
