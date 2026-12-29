import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {generateKeyPairSync,sign,constants,randomUUID,createHash} from 'node:crypto';
import bcrypt from 'bcryptjs';
import pg from 'pg';
import {assemble as installedAssemble} from './independent-review-tool.mjs';
import {verifyConfiguredSupportApproval as installedVerify} from '../scripts/writer-loss-support-approval.mjs';

test('one Windows operator, independent approval and retained evidence',async t=>{
 assert.equal(process.platform,'win32');
 assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
 assert.equal(process.env.GITHUB_ACTIONS,'true');
 const cluster=fs.realpathSync(process.env.ARS_TEMP_PG);
 assert.equal(path.dirname(cluster).toLowerCase(),fs.realpathSync(process.env.RUNNER_TEMP).toLowerCase());
 assert.match(path.basename(cluster),/^review-[a-f0-9]{32}$/);
 const root=fs.realpathSync(fs.mkdtempSync(path.join(process.cwd(),'.ci-review-')));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:4}));
 const at=(...args)=>path.join(root,...args);
 fs.mkdirSync(at('scripts'));fs.mkdirSync(at('tests'));
 for(const name of fs.readdirSync('scripts').filter(n=>n.endsWith('.mjs')&&n!=='writer-loss-support-trust.mjs')){
  fs.copyFileSync(path.join('scripts',name),at('scripts',name));
 }
 fs.copyFileSync('tests/independent-review-tool.mjs',at('tests','independent-review-tool.mjs'));
 const pair=generateKeyPairSync('rsa',{modulusLength:3072});
 const hash=b=>createHash('sha256').update(b).digest('hex');
 const pub=pair.publicKey.export({type:'spki',format:'pem'});
 const pin=hash(pair.publicKey.export({type:'spki',format:'der'}));
 fs.writeFileSync(at('scripts','writer-loss-support-trust.mjs'),
  'export const supportRecoveryPublicKey='+JSON.stringify(pub)+',supportRecoveryKeyFingerprint='+JSON.stringify(pin)+';', {flag:'wx'});
 const mod=(name,folder='scripts')=>import(pathToFileURL(at(folder,name+'.mjs')).href);
 const auth=await mod('writer-loss-authenticated-review');
 const approval=await mod('writer-loss-support-approval');
 const review=await mod('writer-loss-support-review');
 const tool=await mod('independent-review-tool','tests');
 const url='postgresql://postgres:'+randomUUID()+'@127.0.0.1:5434/hardware_pos_ars';
 const db=new pg.Client({connectionString:url});
 await db.connect();t.after(()=>db.end());
 const data=(await db.query('SHOW data_directory')).rows[0].data_directory;
 assert.equal(fs.realpathSync(data).toLowerCase(),cluster.toLowerCase());
 const expected=(await db.query('SELECT current_database() AS database, system_identifier::text AS "systemIdentifier",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS "databaseOid" FROM pg_control_system()')).rows[0];
 fs.writeFileSync(at('.env.local'),'DATABASE_URL='+url+'\n',{flag:'wx'});
 const account={email:'admin@example.invalid',password:randomUUID()};
 await db.query('CREATE TABLE users(id text primary key,email text,role text,password_hash text,updated_at timestamptz)');
 await db.query("INSERT INTO users VALUES ('a',$1,'Super Admin',$2,now())",[account.email,await bcrypt.hash(account.password,5)]);
 const operator=(await auth.verifySupportOperator(root,expected,account)).operator;
 const incidentDigest='a'.repeat(64),archiveSha256='b'.repeat(64),evidenceDigest='c'.repeat(64),releaseDigest='d'.repeat(64);
 const inventory={'ars-x.dump':archiveSha256,'ars-x.dump.sha256':hash('sum'),'ars-x-uploads.zip':hash('uploads'),'ars-x-uploads.zip.sha256':hash('check')};
 const context={expected,incident:{state:'reconciliation-required',incidentDigest},evidence:{state:'evidence-matched',evidenceDigest},
  backup:{state:'archive-integrity-matched',archiveSha256,incidentDigest,uploadsIncluded:true},inventory,release:{digest:releaseDigest}};
 const req=approval.makeSupportRequest({database:expected,incidentDigest,evidenceDigest,archiveSha256,releaseDigest,
  backupInventoryDigest:approval.supportBackupInventoryDigest(inventory),operator});
 const {verifyDellOperator}=await mod('writer-loss-offline-auth');
 const {dellOwnerLogin}=await mod('dell-owner-login');
 const login=await dellOwnerLogin(account.email,{password:async correction=>correction?account.password:'incorrect'},
  c=>verifyDellOperator(db,expected,{},c,req));
 assert.deepEqual(login.auth.operator,operator);
 assert.equal(login.auth.recoveryAllowed,false);
 await assert.rejects(verifyDellOperator(db,expected,{},account,{...req,operatorRevisionDigest:hash('changed')}),{reviewCode:'ADMIN-REQUEST'});
 const dir=at('writer-loss-evidence',incidentDigest);fs.mkdirSync(dir,{recursive:true});
 const file=path.join(dir,'support-request-'+req.requestId+'.json'),digest=approval.supportRequestDigest(req);
 const raw=JSON.stringify(req)+'\n';
 assert.ok(!raw.includes(account.email)&&!raw.includes(account.password));
 fs.writeFileSync(file,raw);
 const payload=at('review.bin'),sig=at('review.sig'),out=at('response.json');
 assert.throws(()=>tool.prepare(file,hash('different'),'ref',payload));
 tool.prepare(file,digest,'independent test review',payload);
 const detached=bytes=>sign('sha256',bytes,{key:pair.privateKey,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32});
 fs.writeFileSync(sig,detached(fs.readFileSync(payload)));
 assert.throws(()=>installedAssemble(file,digest,payload,sig,out));
 assert.equal(fs.existsSync(out),false);
 assert.equal(tool.assemble(file,digest,payload,sig,out).startupAllowed,false);
 assert.throws(()=>tool.assemble(file,digest,payload,sig,out));
 const response=JSON.parse(fs.readFileSync(out));
 assert.equal(installedVerify(req,response).state,'support-approval-denied');
 assert.equal(approval.verifySupportApproval(req,response,pub,pin,Date.parse(response.expiresAt)).state,'support-approval-denied');
 const verify=(ctx=context,user=account,a=response)=>review.verifyBoundSupportReview(root,ctx,user,a);
 const good=await verify();
 assert.equal(good.state,'support-review-matched');
 assert.equal(good.recoveryAllowed,false);
 for(const ctx of [{...context,release:{digest:hash('other')}},{...context,evidence:{...context.evidence,evidenceDigest:hash('other')}},
  {...context,backup:{...context.backup,archiveSha256:hash('other')}},{...context,inventory:{...inventory,'ars-x.dump':hash('other')}}]){
  assert.equal((await verify(ctx)).state,'support-review-unavailable');
 }
 assert.equal((await verify(context,{...account,password:'incorrect'})).state,'support-review-unavailable');
 assert.equal((await verify(context,account,{...response,reviewReference:'changed'})).state,'support-review-unavailable');
 for(let i=0;i<2;i++)assert.equal((await review.retainSupportApproval(root,context.incident,response,good)).startupAllowed,false);
 await assert.rejects(review.retainSupportClosureReview(root,context,account,response,async()=>true));
 await t.test('held request protects the prepared reference without changing the original incident',async t=>{
  const held=await mod('windows-held-support');
  const local=await import('../scripts/windows-held-support.mjs');
  const authResult=await auth.verifySupportOperator(root,expected,account);
  const reference=hash('simulated packed snapshot');
  const prepared={schema:1,kind:'held-timeout-review-reference',reference,route:'SUPPORT-REVIEW',
    startupAllowed:false,recoveryAllowed:false,approvalGranted:false,automaticReplayAllowed:false};
  const receipt={incidentDigest,archiveSha256,archive:'ars-x-with-uploads.dump',
    state:'fresh-incident-backup-verified',observationOnly:true,liveRestorePerformed:false,
    startupAllowed:false,recoveryAllowed:false,tableSetDigest:hash('tables'),recordedAt:'2025-01-01T00:00:00.000Z'};
  const members=Object.fromEntries(Object.entries(inventory).map(([n,v])=>[n.replace('ars-x','ars-x-with-uploads'),v]));
  const snapshot={prepared,reference,receipt,auth:authResult,incident:context.incident,inventory:members,
   database:expected,release:{version:'1.1.10',provenance:'signed-source-and-local-build',
     activationAllowed:false,digest:releaseDigest,serverDigest:hash('server')}};
  const r=held.prepareHeldSupport(snapshot);
  const owner=held.compareOwnerRequest(snapshot,r.request);
  assert.equal(owner.requestDigest,r.requestDigest);
  for(const field of ['independenceVerified','businessTrafficAllowed','approvalGranted','startupAllowed','recoveryAllowed','automaticReplayAllowed','operationalReady','accountingVerified'])assert.equal(owner[field],false);
  for(const altered of [{evidenceDigest:hash('stale')},{operatorRevisionDigest:hash('other')},{createdAt:'2038-01-01T00:00:00.000Z'}])
    assert.throws(()=>held.compareOwnerRequest(snapshot,{...r.request,...altered}));
  assert.equal(held.checkHeldSupport(snapshot,r.request,owner).state,'held-independent-review-unavailable');
  const serialized=JSON.stringify(r.request);
  assert.ok(!serialized.includes(account.email)&&!serialized.includes(account.password));
  const input=at('held.json'),bytes=at('held.bin'),signature=at('held.sig'),answer=at('held-response.json');
  fs.writeFileSync(input,serialized,{flag:'wx'});
  tool.prepare(input,r.requestDigest,r.reviewReference,bytes);
  fs.writeFileSync(signature,detached(fs.readFileSync(bytes)),{flag:'wx'});
  tool.assemble(input,r.requestDigest,bytes,signature,answer);
  const reply=JSON.parse(fs.readFileSync(answer,'utf8'));
  const match=held.checkHeldSupport(snapshot,r.request,reply);
  assert.equal(match.state,'held-independent-review-matched');
  for(const result of [r,match])for(const field of ['approvalGranted','startupAllowed','recoveryAllowed','automaticReplayAllowed','operationalReady','accountingVerified'])assert.equal(result[field],false);
  await t.test('fresh owner and signed review permit only a bounded writer rehearsal',async()=>{
   const flow=await mod('held-restart-review');
   const calls=[];
   let fault='';
   const options={request:r.request,approval:reply,reference,credential:account,deviceId:randomUUID(),
    broker:{async beginHeldOwnerReview(args){
     calls.push('sign-in');
     assert.equal(args.requestDigest,r.requestDigest);
     return {authorizationUrl:'https://ars-fixture.example/',expiresAt:Math.floor(Date.now()/1000)+360,
      async confirm(){
       calls.push('phone');
       return {ownerVerified:true,requestDigest:r.requestDigest,operationalRecoveryAuthorized:false};
      }};
    }}};
   const blocked={startupAllowed:false,recoveryAllowed:false,approvalGranted:false,automaticReplayAllowed:false,
    operationalReady:false,businessTrafficAllowed:false,accountingVerified:false};
   const inspect=async input=>{
    calls.push(input.action);
    assert.deepEqual(input.request,r.request);
    if(input.action==='compare-owner'){
     assert.equal(input.approval,undefined);
     return {...held.compareOwnerRequest(snapshot,input.request),incidentAt:1700000000};
    }
    assert.equal(input.action,'probe-writer');
    assert.deepEqual(held.checkHeldSupport(snapshot,input.request,input.approval),match);
    return {...blocked,state:'held-writer-probe-complete',writerReclaimed:fault!=='lost',
     startupAllowed:fault==='launch'};
   };
   const begin=(delta={})=>flow.beginRestartReview({...options,...delta},inspect);
   assert.deepEqual(await begin({approval:null}),{...blocked,state:'independent-review-required'});
   await assert.rejects(begin({approval:owner}));
   await assert.rejects(begin({reference:hash('wrong')}));
   await assert.rejects(begin({approval:{...reply,signature:''}}));
   const installed=await import('../scripts/held-restart-review.mjs');
   await assert.rejects(installed.beginRestartReview(options,inspect));
   assert.deepEqual(calls,[]);
   for(fault of ['lost','launch','none']){
    calls.length=0;
    const attempt=await begin();
    const result=attempt.confirm('fixture',account);
    if(fault==='none')assert.deepEqual(await result,{...blocked,state:'held-restart-review-complete',activity:'unsettled-or-unknown'});
    else await assert.rejects(result,/Keep billing paused/);
    await assert.rejects(attempt.confirm('fixture',account));
    assert.deepEqual(calls,['compare-owner','sign-in','phone','compare-owner','probe-writer']);
   }
  });
  const denied='held-independent-review-unavailable';
  assert.equal(local.checkHeldSupport(snapshot,r.request,reply).state,denied,'fixture key has no installed authority');
  assert.equal(held.checkHeldSupport(snapshot,r.request,{...reply,signature:''}).state,denied);
  assert.equal(held.checkHeldSupport(snapshot,r.request,reference).state,denied);
  assert.equal(held.checkHeldSupport(snapshot,held.prepareHeldSupport(snapshot).request,reply).state,denied);
  const changed=hash('changed');
  for(const delta of [{reference:changed,prepared:{...prepared,reference:changed}},
   {prepared:{...prepared,route:'TWO-ADMIN-OPTION'}},{prepared:{...prepared,startupAllowed:true}},
   {auth:{...authResult,credentialsVerified:false}},
   {inventory:{...members,'ars-x-with-uploads-uploads.zip':changed}},
   {release:{...snapshot.release,digest:changed}},{database:{...expected,databaseOid:'0'}},
   {receipt:{...receipt,tableSetDigest:changed}},{incident:{...context.incident,incidentDigest:changed}}]){
    assert.equal(held.checkHeldSupport({...snapshot,...delta},r.request,reply).state,denied);
  }
  await assert.rejects(auth.verifySupportOperator(root,expected,{...account,password:'wrong'}));
  await db.query("UPDATE users SET updated_at=updated_at+interval '1 second'");
  const newAuth=await auth.verifySupportOperator(root,expected,account);
  assert.equal(held.checkHeldSupport({...snapshot,auth:newAuth},r.request,reply).state,denied);
  assert.equal(fs.existsSync(at('.ars-writer-loss-review.json')),false);
 });

 assert.equal((await verify()).state,'support-review-unavailable');
 assert.equal((await db.query('SELECT count(*) AS n FROM users')).rows[0].n,'1');
 assert.equal(fs.existsSync(at('.ars-support-review.json')),false);
});
