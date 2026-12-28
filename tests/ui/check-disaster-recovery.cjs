// Real components and IndexedDB-capable Chrome, isolated fake owners and responses.
const {runRecoveryBrowser}=require('./run-recovery-browser.cjs');
const path=require('node:path'),os=require('node:os'),fs=require('node:fs');
async function fixture(){
 const readQR=require('jsqr');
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
 let replacing=false,connected=false,phone=false,enrolled=false,offline=false,lists=0;
 const stem='ars-demo-v2-with-uploads',deviceId=crypto.randomUUID(),id=crypto.randomUUID(),drillId=crypto.randomUUID();
 const capturedAt=new Date().toISOString();
 const restoredCounts=Object.fromEntries(recoveryRows.map(([k])=>[k,'4'])),currentCounts={...restoredCounts,sales_transactions:'9'};
 const writes=[];
 window.fetch=async(path,init={})=>{
  const method=init.method||'GET';
  if(method==='GET'){
   if(path==='/api/backup/local-status')return Response.json({enabled:true,running:false,platform:'windows',mode:'windows-installed'});
   if(path==='/api/backup/cloud-readiness')return Response.json({installed:true,checked:true,ready:!replacing||connected,configured:!replacing||connected,firstVerified:!replacing,recoveryOnly:connected,setupAllowed:replacing&&!connected});
   if(path==='/api/admin/cloud-account')return Response.json({available:true,registeredRecoveryTest:phone,email:'owner@example.invalid',devices:phone&&replacing?[]:[{deviceId,expiresAt:2000000000}]});
   if(path==='/api/backup/cloud-recovery-sets'){
    lists++;return Response.json({sets:[stem],entries:[{stem,capturedAt,includesUploads:true}],latest:{stem,capturedAt,includesUploads:true}});
   }
   if(path==='/api/backup/drive-health')return Response.json({health:'verified',verificationOverdue:false,lastVerifiedAt:capturedAt,lockPresent:false,requiresReview:false});
   if(path==='/api/backup/local-history')return Response.json({backups:[]});
   return Response.json({},{status:503});
  }
  writes.push(path);
  const b=JSON.parse(init.body);
  if(phone){
   if(path.endsWith('/inspect')&&b.deviceId===deviceId&&Object.keys(b).length===1){
    if(offline)return Response.json({error:'Device check offline.'},{status:503});
    return Response.json({deviceId,expiresAt:2000000000,envelopeExists:false,...(enrolled?{phoneActivity:{lastAttempt:null,lastClaim:null}}:{})});
   }
   if(path.endsWith('/register-phone')&&b.currentPassword==='fixture'&&b.managedCopyConsent&&/^[A-Z2-7]{32}$/.test(b.seed)&&b.otp==='123456'&&b.deviceId===deviceId)
    {enrolled=true;return Response.json({enrolled:true,operationalRecoveryAuthorized:false});}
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
 await click('Advanced settings');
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
 await wait('enrollment profile',()=>!shown('Compare recovered records')&&button('This computer')?.textContent.includes('Authorized'));
 if(button('Phone recovery')?.textContent.includes('Registered'))throw Error('Missing phone evidence');
 await click('Phone recovery');
 await click('Set up phone recovery');
 if(!button('Show QR code').disabled)throw Error('Missing consent');
 await fill('I agree to store an encrypted copy');
 await click('Show QR code');
 const qr=await wait('local QR',()=>document.querySelector('canvas[aria-label="Private authenticator setup QR code"]'));
 if(qr.hidden||qr.width<160||shown('otpauth://')||qr.parentElement.querySelector('code'))throw Error('Incorrect QR display, hidden=' + qr.hidden + ' width=' + qr.width);
 await fill('Current administrator password','fixture');
 await click('Cancel setup');
 if(qr.isConnected||qr.width!==0||shown('Current administrator password'))throw Error('Setup survived cancel');
 await click('Set up phone recovery');
 if(!button('Show QR code').disabled)throw Error('Consent survived cancel');
 await fill('I agree to store an encrypted copy');
 await click('Show QR code');
 await click('Enter the key manually');
 const seed=await wait('phone setup',()=>[...document.querySelectorAll('code')].find(n=>/^[A-Z2-7]{32}$/.test(n.textContent))?.textContent);
 const canvas=document.querySelector('canvas[aria-label="Private authenticator setup QR code"]');
 const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height);
 const decoded=readQR(pixels.data,pixels.width,pixels.height);
 const expected='otpauth://totp/ARS%20TEST:Recovery%20'+deviceId.slice(0,8)+'?secret='+seed+'&issuer=ARS%20TEST&algorithm=SHA1&digits=6&period=30';
 if(decoded?.data!==expected)throw Error('Setup QR does not match the manual option');
 await fill('Current administrator password','fixture');
 await fill('Six-digit authenticator code','123456');
 await click('Confirm phone recovery');
 await wait('confirmation',()=>shown('Phone recovery registered'));
 if(shown(seed)||document.querySelector('canvas')||button('Set up phone recovery')||shown('Current administrator password'))throw Error('Setup retained');
 await click('Business account & device authorization');
 await click('Business account & device authorization');
 await wait('automatic check',()=>shown('Phone recovery registered'));
 if(button('Set up phone recovery')||shown('New computer request ID')||shown('Current administrator password'))throw Error('Repeated setup');
 await click('Advanced settings');
 await fill('Current administrator password','fixture');
 await click('Hide advanced settings');
 await click('Advanced settings');
 if([...document.querySelectorAll('input[type=password]')].some(n=>n.value))throw Error('Advanced password retained');
 await click('Hide advanced settings');
 offline=true;
 await click('Refresh account status');
 await wait('unavailable check',()=>shown('Device check offline.'));
 if(shown('Phone recovery registered')||button('Set up phone recovery'))throw Error('Stale device state');
 offline=false;
 await click('Verify device authorization and check phone activity');
 await wait('phone activity',()=>shown('Last phone recovery attempt'));
 await click('Review backups for testing');
 await wait('list only',()=>shown('Newest dated backup')&&lists===1);
 if(writes.length!==9)throw Error('Unexpected account operation');
 replacing=true;
 root.render(React.createElement(View,{authToken:'replacement-phone',key:'recover',startRecovery:true}));
 await wait('fresh profile',()=>!shown('Last phone recovery attempt')&&button('Use two recovery keys'));
 await click('Business account & device authorization');
 await fill('Current administrator password','fixture');
 await click('Connect Google account');
 await wait('sign-in link',()=>shown('Open Google sign-in'));
 window.dispatchEvent(new Event('focus'));
 await wait('automatic status',()=>shown('Google identity verified'));
 if(shown('Device approval code'))throw Error('Competing credential prompts');
 await click('Authorize this computer instead');
 if(!shown('Device approval code')||shown('Six-digit authenticator code'))throw Error('Confusing device authorization');
 await click('Use my registered phone');
 await fill('Six-digit authenticator code','012345');
 await fill('Current administrator password','fixture');
 await click('Find backups with my phone');
 await wait('registered backup discovery',()=>shown('Backup found from'));
 await wait('replacement list',()=>lists===2&&shown('Newest dated backup'));
 await click('← Back to overview');
 await wait('read-only overview',()=>shown('Recovery only')&&button('View backups'));
 if(button('Back up now')||button('Retry upload')||button('Connect Google Drive'))throw Error('Unsafe recovery-only action');
 const expectedActions=['cloud-recovery-check','connect-recovery','prepare-discovered-recovery','inspect','inspect','register-phone','inspect','inspect','inspect','start','status','recover-registered'];
 if(writes.map(p=>p.split('/').pop()).join()!==expectedActions.join()||!connected||[...document.querySelectorAll('input[type=password]')].some(n=>n.value))throw Error('Unexpected write or credential retained');
 // Exercise the actual polling and credential-clearing UI against a stub broker.
 const {CloudAccountPanel}=require('./src/components/CloudAccountPanel.tsx');
 const requestId=crypto.randomUUID(),timer=window.setTimeout;
 let paired=false,checks=0;
 const steps=[];
 window.setTimeout=(fn,ms,...args)=>timer(fn,ms===20000?300:ms,...args);
 window.fetch=async(path,init)=>{
  if(path==='/api/admin/cloud-account')return Response.json({available:true,registeredRecoveryTest:true,
    deviceSetup:!paired,email:'first@example.invalid',devices:paired?[{deviceId,expiresAt:2000000000}]:[]});
  const action=path.split('/').pop(),b=JSON.parse(init.body);
  steps.push(action);
  if(action==='setup'&&b.currentPassword==='fixture'&&b.confirmSetup===true&&Object.keys(b).length===2)
   return Response.json({requestId,authorizationUrl:'https://fixture.invalid/sign-in',expiresAt:Math.floor(Date.now()/1000)+600});
  if(action==='inspect'&&paired&&b.deviceId===deviceId&&Object.keys(b).length===1)
   return Response.json({deviceId,expiresAt:2000000000,envelopeExists:false});
  if(Object.keys(b).length!==1||b.requestId!==requestId)throw Error('Unexpected credential submission');
  if(action==='status')return Response.json({status:++checks===1?'under-review':'approved'});
  if(action==='complete-setup'&&checks===2&&!paired){
   paired=true;return Response.json({deviceId,operationalRecoveryAuthorized:false});
  }
  throw Error('Unexpected account action');
 };
 root.render(React.createElement(CloudAccountPanel,{authToken:'pair',key:'pair',autoOpen:true}));
 await fill('Set up a new business account');
 await fill('Current administrator password','fixture');
 await click('Request computer approval');
 await wait('pending review',()=>shown('Waiting for independent approval'));
 if(!shown(requestId)||document.querySelector('input[type=password]')||button('Use my registered phone'))throw Error('Unexpected setup input');
 await wait('automatic finish',()=>shown('Computer authorized.')&&button('Set up phone recovery'));
 window.setTimeout=timer;
 if(steps.join()!=='setup,status,status,complete-setup,inspect'||shown(requestId)||document.querySelector('input[type=password]'))
  throw Error('Unexpected pairing sequence');
 document.body.dataset.result='passed';
}
async function run(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ars-replacement-ui-'));
 try{
  const code=require('esbuild').buildSync({stdin:{contents:'('+fixture.toString()+')().catch(e=>document.body.dataset.error=e.message)',resolveDir:process.cwd()},bundle:true,write:false,jsx:'automatic',loader:{'.svg':'dataurl'},define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
  await runRecoveryBrowser(code,dir);
  console.log('Offline kit, setup QR, registration, approved computer setup, status retry and replacement review passed. No maintenance request or data switch.');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
