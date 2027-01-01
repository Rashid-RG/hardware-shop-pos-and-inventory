// Exercise the real panel in Chrome with in-memory responses only.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const dir=fs.mkdtempSync(path.resolve('.ars-email-'));
async function fixture(){
 const React=require('react'),{createRoot}=require('react-dom/client');
 const {default:Panel,beginRegistrationEmailVerification}=require('./src/components/BusinessEmailPanel.tsx');
 const root=createRoot(document.querySelector('main'));
 const calls=[];
 const base={email:'owner@example.invalid',verified:false,enabled:false,transportConfigured:false};
 let status=base;
 window.fetch=async(url,opts)=>{
  if(url==='/api/admin/business-email'&&(!opts.method||opts.method==='GET'))return Response.json(status);
  const action=url.split('/').pop();
  if(url==='/api/admin/business-email/prepare-test'){
   const data=JSON.parse(opts.body);
   if(!data.signup||!data.consent||data.currentPassword!=='example')throw Error('Missing initial password or consent');
   calls.push('prepare');
   status={...status,managedStaging:true,managedActivationAvailable:true,managedSetupId:'fixture'};
   return Response.json({prepared:true});
  }
  if(!url.startsWith('/api/admin/managed-mail-staging/')){calls.push('unexpected');throw Error('Unexpected route')}
  calls.push(action);
  const data=JSON.parse(opts.body);
  if(status.managedSignup&&action==='confirm'){
   if('currentPassword' in data||data.code!=='123456'||data.challengeId!=='sample')throw Error('Unexpected confirmation');
   return Response.json({state:'verified-staging'});
  }
  if(data.currentPassword!=='example')throw Error('Missing password');
  if(action==='enroll'&&data.consent&&data.invitation==='fixture')return Response.json({state:'enrolled-staging'});
  if(action==='request'&&data.consent)return Response.json({state:'accepted',challengeId:'sample'});
  if(action==='confirm'&&data.challengeId==='sample')return Response.json({state:data.code==='123456'?'verified-staging':'not-confirmed'});
  if(action==='inspect')return Response.json({state:'verified-staging'});
  if(action==='activate'&&data.ownerTestDelivery===true&&data.confirmation==='ACTIVATE NEW MANAGED NOTIFICATIONS'){
   status={...status,managedActivated:true,managedDeliverySelected:true,verified:true,enabled:true};
   return Response.json({state:'activated-staging'});
  }
  throw Error('Invalid request');
 };
 const wait=()=>new Promise(resolve=>setTimeout(resolve,30));
 const check=(condition,msg)=>{if(!condition)throw Error(msg)};
 const has=s=>document.querySelector('main').textContent.includes(s);
 const button=s=>[...document.querySelectorAll('button')].find(b=>b.textContent===s);
 const fill=(selector,value)=>{
  const el=document.querySelector(selector);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);
  el.dispatchEvent(new Event('input',{bubbles:true}));
 };
 async function mount(key){
  root.render(React.createElement(Panel,{key,authToken:'fixture',initiallyOpen:true}));
  for(let i=0;i<40&&!has(base.email);i++)await wait();
  await wait();
 }
 async function submit(label){
  fill('[autocomplete=current-password]','example');await wait();
  check(button(label)&&!button(label).disabled,label);
  button(label).click();await wait();
  for(let i=0;i<30&&document.querySelector('button[aria-expanded]')?.disabled;i++)await wait();
 }
 await mount('off');
 check(has('Disconnected')&&!has('SMTP')&&!document.querySelector('input'),'unconfigured');
 status={...base,managedStaging:true,managedEnrollmentAvailable:true,managedSetupId:'fixture-id'};
 await beginRegistrationEmailVerification('fixture',base.email,'example');
 await mount('managed');
 check(has('Invitation required')&&!has('SMTP')&&!calls.length,'managed setup');
 fill('[autocomplete=off]','fixture');
 fill('[autocomplete=current-password]','example');await wait();
 const connect='Connect and send verification code';
 check(button(connect).disabled&&has('fixture-id')&&has('send one verification code'),'informed consent required');
 document.querySelector('[type=checkbox]').click();await wait();
 await submit(connect);
 check(calls.join()==='enroll,request'&&has('Pending verification')&&!document.querySelector('[autocomplete=off]'),'one enrollment and one code request');
 check(document.querySelector('[autocomplete=one-time-code]')&&!document.querySelector('[autocomplete=current-password]').value,'password cleared before OTP');
 fill('[autocomplete=one-time-code]','111111');await submit('Verify email');
 check(has('Verification not confirmed'),'incorrect code');
 fill('[autocomplete=one-time-code]','123456');await submit('Verify email');
 check(has('Verified in TEST')&&has('Automatic delivery remains disabled')&&calls.join()==='enroll,request,confirm,confirm','no activation');
 check(!button('Activate staging notifications'),'default stays disabled');
 status={...status,managedSetupId:undefined,ownerTestAvailable:true,managedActivationAvailable:true};
 await mount('upgraded');
 check(has('Already verified on this PC?')&&!document.querySelector('[autocomplete=off]')&&!button('Send verification code (OTP)'),'returning verified owner');
 await submit('Check previously completed verification');
 const activate='Activate staging notifications';
 check(button(activate).disabled&&calls.at(-1)==='inspect','inspect only');
 fill('[autocomplete=current-password]','example');await wait();
 check(button(activate).disabled,'password alone');
 document.querySelector('[type=checkbox]').click();await wait();
 check(!button(activate).disabled,'fresh authorization');
 button(activate).click();
 for(let i=0;i<30&&!has('Connected in TEST');i++)await wait();
 check(has('Connected in TEST')&&calls.join()==='enroll,request,confirm,confirm,inspect,activate','single activation without another OTP');
 status={...base,managedStaging:true,managedEnrollmentAvailable:true};
 await mount('resume');
 button('Already connected? Continue verification').click();await wait();
 check(!document.querySelector('[type=checkbox]').checked&&button('Send verification code (OTP)').disabled,'resume requires new consent');
 document.querySelector('[type=checkbox]').click();await wait();
 await submit('Send verification code (OTP)');
 check(calls.join()==='enroll,request,confirm,confirm,inspect,activate,request','resume requests only one code without replaying invitation');
 button('Request another code').click();await wait();
 check(!document.querySelector('[type=checkbox]').checked&&!document.querySelector('[autocomplete=current-password]').value,'resend requires fresh consent and password');
 calls.length=0;
 status={...base,managedSignup:true};
 await mount('signup');
 check(has('Ready to verify')&&!has('invitation')&&!has('SMTP')&&!calls.length,'no setup file or invitation');
 check(button('Send verification code').disabled,'signup requires consent');
 document.querySelector('[type=checkbox]').click();await wait();
 await submit('Send verification code');
 check(calls.join()==='prepare,request'&&!document.querySelector('[autocomplete=current-password]'),'single signup request');
 fill('[autocomplete=one-time-code]','123456');await wait();
 button('Verify email').click();
 for(let i=0;i<100&&!has('Verified in TEST');i++)await wait();
 check(calls.join()==='prepare,request,confirm'&&has('Verified in TEST')&&button('Enable verified owner').disabled,'verify with OTP alone, activation requires consent');
 status={...base,transportConfigured:true,verified:true,deliveryProtected:true};
 await mount('local');
 check(has('Connected')&&has('Email verified'),'existing connection');
 document.body.dataset.result='passed';
}
try{
 const code=require('esbuild').buildSync({stdin:{contents:'('+fixture.toString()+')().catch(e=>document.body.dataset.error=e.message)',resolveDir:process.cwd()},bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text;
 const file=path.join(dir,'index.html');
 fs.writeFileSync(path.join(dir,'app.js'),code);
 fs.writeFileSync(file,'<meta charset="utf-8"><main></main><script src="app.js"></script>');
 const html=execFileSync('google-chrome',['--headless','--disable-gpu','--no-first-run','--user-data-dir='+path.join(dir,'profile'),'--virtual-time-budget=6000','--dump-dom',require('node:url').pathToFileURL(file).href],{timeout:60000,encoding:'utf8',stdio:['ignore','pipe','pipe']});
 assert.match(html,/data-result="passed"/);
 console.log('Business email browser checks passed');
}finally{fs.rmSync(dir,{recursive:true,force:true})}
