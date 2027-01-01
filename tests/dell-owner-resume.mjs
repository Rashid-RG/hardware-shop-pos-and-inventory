import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {registeredFixture} from './registered-recovery-fixture.mjs';
import {makeSupportRequest,supportRequestDigest} from '../scripts/writer-loss-support-approval.mjs';
import {caseSelector,staging,checkDellAccountTools} from '../scripts/dell-owner-case.mjs';
import {startDellDecision} from '../scripts/dell-owner-decision.mjs';
import * as installed from '../scripts/windows-held-review-request.mjs';
const hex='a'.repeat(64);
function request(){
 return makeSupportRequest({incidentDigest:hex,archiveSha256:hex,releaseDigest:hex,evidenceDigest:hex,
  backupInventoryDigest:hex,database:{database:'hardware_pos_ars',systemIdentifier:'43',databaseOid:'55'},
  operator:{id:'operator',revisionDigest:hex}});
}
const proof=r=>({state:'held-owner-request-matched',requestDigest:supportRequestDigest(r),
 startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false,businessTrafficAllowed:false,
 accountingVerified:false,independenceVerified:false,approvalGranted:false,operationalReady:false});

test('offline selector agrees with the real TEST broker and can authorize exactly one local use',async t=>{
 let now=Math.floor(Date.now()/30000)*30000;
 t.mock.method(Date,'now',()=>now);
 const f=await registeredFixture(t);
 await f.enroll({password:'a'.repeat(64),salt:'b'.repeat(64),driveAccountId:'fixture-drive'});
 const incidentAt=now/1000+90;
 now+=180000;
 const r={...request(),createdAt:new Date(now).toISOString()};
 now+=180000;
 const original={...f.first.records.get('device-'+f.deviceId),origin:staging};
 const local={request:r,deviceId:f.deviceId,email:f.expectedEmail,...caseSelector(r,incidentAt,original)};
 assert.throws(()=>caseSelector(r,incidentAt,{...original,origin:'https://example.org'}));
 assert.throws(()=>caseSelector(r,incidentAt,{...original,expiresAt:original.expiresAt+100}));
 f.env.HELD_OWNER_TEST='true';
 f.env.DELL_RESUME_TEST=local.selector;
 const ui={review:async()=>true,signIn:authorizationUrl=>f.first.complete({authorizationUrl}),phone:()=>f.otp()};
 const confirm=await startDellDecision(f.first.client,local,{email:f.expectedEmail},proof(r),{},ui);
 let checks=0;
 assert.equal(await confirm(async()=>++checks<=2,valid=>{valid();return 'ok';}),'ok');
 assert.equal(checks,2);
 await assert.rejects(confirm(async()=>true,()=>assert.fail()));
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM registered_recovery_claims').get().n,1);
});
for(const fault of ['cancel','changed-before','changed-after','identity-only','different-case','expired','extra-field']){
 test('no local action on '+fault,async()=>{
  const r=request(),local={request:r,email:'test@example.invalid',requestDigest:supportRequestDigest(r)};
  const expiresAt=Math.floor(Date.now()/1000)+80;
  let calls=0,checks=0;
  const broker={async beginDellResume(){
   return {expiresAt,async confirm(){
    calls++;
    const reply={action:'reconcile-dell-test-credit-v1',requestDigest:local.requestDigest,expiresAt};
    if(fault==='identity-only')return {ownerVerified:true};
    if(fault==='expired')reply.expiresAt-=100;
    if(fault==='extra-field')reply.token='unexpected';
    if(fault==='different-case')reply.requestDigest=hex;
    return reply;
   }};
  }};
  const flow=startDellDecision(broker,local,local,proof(r),{},
   {review:()=>fault!=='cancel',signIn:()=>{},phone:()=>'123456'});
  if(fault==='cancel')return assert.rejects(flow,{reviewCode:'CANCELLED'});
  const decide=await flow;
  let consumed=false;
  await assert.rejects(decide(async()=>fault!==(++checks===1?'changed-before':'changed-after'),()=>{consumed=true;}));
  assert.equal(consumed,false);
  assert.equal(calls,fault==='changed-before'?0:1);
 });
}
test('inspection actions cannot select the owner archive',async()=>{
 assert.equal(installed.ownerArchive,undefined);
 await assert.rejects(installed.inspectInstalledHeldReview({action:'dell-resume'}),{reviewCode:'ACTION'});
});

// Load the private archive routine for a disposable test only. The installed
// module exports no archive operation and takes no test path or capability.
const source=new URL('../scripts/windows-held-review-request.mjs',import.meta.url);
const testModule=new URL('test-'+randomUUID()+'.mjs',source);
writeFileSync(testModule,readFileSync(source,'utf8')+'\nexport {ownerArchive};\n',{flag:'wx'});
let archive;
try{archive=(await import(testModule.href)).ownerArchive;}finally{rmSync(testModule);}
function fixture(t,version='1.1.10'){
 const root=realpathSync(mkdtempSync(join(tmpdir(),'ars-dell-isolated-')));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const runtime=join(root,'runtime'),control=join(root,'control');
 mkdirSync(runtime);mkdirSync(control);
 const write=(root,name,s)=>{
  writeFileSync(join(root,name),s);
  return createHash('sha256').update(s).digest('hex');
 };
 const binding={version,configurationDigest:write(runtime,'.env.local','test'),databaseBindingDigest:write(control,'database-binding.json','{}'),
  selectionDigest:write(control,'installed-selected-release.json','{}'),operationalReceiptDigest:write(control,'installed-operational-release.json','{}'),releaseDigest:hex};
 const id='b'.repeat(32),checkpoint='session-checkpoint-'+id+'.json';
 const marker='.ars-writer-loss.json',drain='.ars-writer-drain.json';
 const sha=write(runtime,marker,'{"incident":true}');
 const digests=[sha,write(runtime,'writer-loss-observation-'+sha+'.json','{}'),write(runtime,drain,'{}'),
  write(control,'instance.json',JSON.stringify({pipe:'ars-pos-'+id})),write(control,checkpoint,'{"phase":"busy"}'),
  write(control,checkpoint+'.reserve','{"phase":"busy"}'),write(control,'session-diagnostic-'+id+'-writer-cause.json','{}')];
 return {control,runtime,marker,drain,checkpoint,dir:join(runtime,(version==='1.1.20'?'windows-owner-review-':'dell-owner-review-')+sha),
  start:(requestDigest=hex)=>archive({control,runtime},{evidence:{binding,digests},receipt:{tableSetDigest:hex}},requestDigest,hex)};
}
for(const fault of ['none','before','after-instance','after-drain','lost-time','changed','intent','tamper']){
 test('original loss marker blocks an interrupted owner archive: '+fault,async t=>{
  const f=fixture(t);
  const run=f.start();
  let count=0;
  const result=run(()=>{if(fault==='lost-time'&&count===3)throw Error('expired');},async archived=>{
   count++;
   assert.equal(archived,count>1);
   if(['before','after-instance','after-drain'][count-1]===fault)throw Error('lost');
   if(fault==='changed')writeFileSync(join(f.control,f.checkpoint),'{}');
   if(fault==='intent')writeFileSync(join(f.control,'commit-intent-new.json'),'{}');
   if(fault==='tamper')writeFileSync(join(f.dir,'original-1.json'),'{"changed":true}');
  });
  if(fault!=='none'){
   await assert.rejects(result);
   assert.equal(existsSync(join(f.runtime,f.marker)),true);
   assert.throws(f.start);
   return;
  }
  assert.equal((await result).operationalReady,false);
  for(const name of [f.marker,f.drain,'instance.json'])assert.ok(existsSync(join(f.dir,name)));
  assert.equal(existsSync(join(f.runtime,f.marker)),false);
  assert.equal(existsSync(join(f.control,'instance.json')),false);
  assert.equal(readFileSync(join(f.control,f.checkpoint),'utf8'),'{"phase":"busy"}');
  assert.throws(f.start);
 });
}


test('Dell 1.1.10 accepts both verified credential readers and rejects any other reader or ACL',t=>{
 const project=realpathSync(mkdtempSync(join(tmpdir(),'ars-dell-credentials-')));
 t.after(()=>rmSync(project,{recursive:true,force:true}));
 const dir=join(project,'scripts');
 mkdirSync(dir);
 const account='windows-account-credential.ps1',acl='windows-cloud-credential-acl.ps1';
 const source=name=>readFileSync(new URL('../scripts/'+name,import.meta.url),'latin1').replace(/\r\n/g,'\n');
 const put=(name,data)=>writeFileSync(join(dir,name),data,'latin1');
 const later=source(account),earlier=later.replace('|device|lease|recovery|','|device|recovery|');
 assert.notEqual(earlier,later);
 for(const end of ['\n','\r\n']){
  const original=source(acl).replaceAll('\n',end);
  for(const variant of [earlier,later]){
   const reader=variant.replaceAll('\n',end);
   put(acl,original);
   put(account,reader);
   assert.doesNotThrow(()=>checkDellAccountTools(project));
   put(account,reader+' ');
   assert.throws(()=>checkDellAccountTools(project),{reviewCode:'ACCOUNT-READER'});
   put(account,reader);
   put(acl,original+' ');
   assert.throws(()=>checkDellAccountTools(project),{reviewCode:'ACCOUNT-ACL'});
  }
 }
});

import {startOwner112Decision} from '../scripts/dell-owner-decision.mjs';
import {owner112Device} from '../cloud/account-broker/held-challenge.mjs';
test('1.1.20 disposable owner review uses a fresh Google login and phone and retains all seven originals',async t=>{
 let now=Math.floor(Date.now()/30000)*30000;
 t.mock.method(Date,'now',()=>now);
 const f=await registeredFixture(t),disk=fixture(t,'1.1.20');
 await f.enroll({password:'a'.repeat(64),salt:'b'.repeat(64),driveAccountId:'fixture-drive'});
 f.env.HELD_OWNER_TEST='true';
 f.env.OWNER_112_TEST_DEVICE=await owner112Device(f.deviceId,now/1000);
 const incidentAt=now/1000+90,caseAt=incidentAt+90;
 now+=360000;
 const r=request(),local={request:r,deviceId:f.deviceId,email:f.expectedEmail,requestDigest:supportRequestDigest(r),caseAt,incidentAt};
 const ui={review:async()=>true,signIn:authorizationUrl=>f.first.complete({authorizationUrl}),phone:()=>f.otp()};
 const decision=await startOwner112Decision(f.first.client,local,{email:f.expectedEmail},proof(r),{},ui);
 let checks=0;
 const result=await decision(async()=>++checks<=2,current=>disk.start(local.requestDigest)(current,async()=>{}));
 assert.deepEqual(result,{state:'windows-owner-112-archived',operationalReady:false,automaticReplayAllowed:false});
 assert.equal(checks,2);
 for(let i=0;i<7;i++)assert.ok(existsSync(join(disk.dir,'original-'+i+'.json')));
 const retained=JSON.parse(readFileSync(join(disk.dir,'decision.json'),'utf8'));
 assert.equal(retained.action,'reconcile-windows-test-112');
 assert.equal(retained.requestDigest,local.requestDigest);
 await assert.rejects(decision(async()=>true,assert.fail));
});
test('1.1.20 refuses the previous Dell decision and identity-only responses',async()=>{
 for(const action of ['reconcile-dell-test-credit-v1','owner-identity-observed']){
  const r=request(),local={request:r,email:'test@example.invalid',requestDigest:supportRequestDigest(r),caseAt:Math.floor(Date.now()/1000)-120};
  const expiresAt=Math.floor(Date.now()/1000)+80;
  const broker={beginOwner112:async()=>({expiresAt,confirm:async()=>({action,expiresAt,requestDigest:local.requestDigest})})};
  const ui={review:async()=>true,signIn:async()=>{},phone:async()=>'000000'};
  const confirm=await startOwner112Decision(broker,local,{email:local.email},proof(r),{},ui);
  await assert.rejects(confirm(async()=>true,assert.fail),{reviewCode:'DECISION'});
 }
});
