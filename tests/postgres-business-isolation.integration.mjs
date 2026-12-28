import {issueTestLicense} from '../owner-tools/issue-pilot-license.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,generateKeyPairSync,sign} from 'node:crypto';
import {execFileSync,spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import pg from 'pg';
import {newBusinessRequest,provisionTestBusiness} from '../scripts/business-provision-test.mjs';
import {licensePayload,verifyBusinessLicense} from '../scripts/business-license.mjs';
import {fetchBusinessCopy,publishBusinessCopy} from '../scripts/business-drive-test.mjs';
import {sealBusinessDump,openBusinessDump} from '../scripts/business-backup-envelope.mjs';

const url=new URL(process.env.DATABASE_URL||'postgres://invalid/invalid');
const container=process.env.RSN_CI_CONTAINER||'';
if(process.env.GITHUB_ACTIONS!=='true'||url.protocol!=='postgresql:'||url.host!=='127.0.0.1:5432'||
   url.pathname!=='/hardware_pos_ci'||url.username!=='postgres'||url.search||url.hash||!(/^[0-9a-f]{12,64}$/.test(container)))
 throw Error('Requires the disposable GitHub PostgreSQL service.');
const hex=n=>randomBytes(n).toString('hex');
const email='same-owner@example.invalid';
const pixel='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const sqlClient=connectionString=>new pg.Client({connectionString,connectionTimeoutMillis:5000});
async function stop(child){
 if(child.exitCode!==null||child.signalCode!==null)return;
 const ended=once(child,'exit');
 child.kill('SIGTERM');
 const timer=setTimeout(()=>child.kill('SIGKILL'),6000);
 try{await ended;}finally{clearTimeout(timer);}
}
async function call(b,path,method='GET',body,token=b.token,status=200){
 const r=await fetch(b.origin+'/api/'+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
   body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(15000)});
 assert.equal(r.status,status,method+' '+path+' returned '+r.status);
 return r.ok?r.json():r.body?.cancel();
}
// Production rejects PORT=0 for these per-business databases. Ask the OS
// for a loopback port in the test only, then pass the explicit port to ARS.
async function freePort(){
 const probe=createServer();
 probe.listen(0,'127.0.0.1');
 await once(probe,'listening');
 const {port}=probe.address();
 await new Promise((resolve,reject)=>probe.close(err=>err?reject(err):resolve()));
 return port;
}
async function launch(b){
 // Only a confirmed bind collision between close and listen permits a retry.
 for(let attempt=1;attempt<=3;attempt++){
  b.port=await freePort();
  if(await startOnPort(b))return;
  await stop(b.child);
 }
 throw Error('Disposable business server could not bind after three attempts (EADDRINUSE).');
}
async function startOnPort(b){
 const child=spawn(process.execPath,['--import','tsx','server.ts'],{env:{
   PATH:process.env.PATH,HOME:b.root,NODE_ENV:'production',ARS_LISTEN_HOST:'127.0.0.1',PORT:String(b.port),
   ARS_RUNTIME_ROOT:b.root,DATABASE_URL:b.connection,JWT_SECRET:b.secret
 },stdio:['ignore','pipe','pipe']});
 b.child=child;
 let output='';
 child.stdout.on('data',data=>{output=(output+data).slice(-16000);});
 // Keep raw diagnostics private. Report only recognized codes and exit state.
 let stderr='',diagnostic='';
 child.stderr.on('data',data=>{
  stderr=(stderr+data).slice(-4096);
  const code=stderr.match(/\b(?:42501|28P01|42P01|42703|42601|ECONNREFUSED|EADDRINUSE|EACCES|ENOENT|ETIMEDOUT|ERR_MODULE_NOT_FOUND)\b/);
  if(code)diagnostic=code[0];
 });
 for(let i=0;i<180;i++){
   const bound=output.match(/Server fully functional on http:\/\/127\.0\.0\.1:(\d+)/);
   if(child.exitCode===null&&child.signalCode===null&&bound){
    assert.equal(Number(bound[1]),b.port);
    b.origin='http://127.0.0.1:'+bound[1];
    return true;
   }
   if(stderr.includes('listen EADDRINUSE: address already in use 127.0.0.1:'+b.port))return false;
   if(child.exitCode!==null||child.signalCode!==null)break;
   await delay(250);
 }
 const reason=child.signalCode??(child.exitCode===null?'45s timeout':'exit '+child.exitCode);
 throw Error('Disposable business server did not start ('+reason+', '+(diagnostic||'no recognized error code')+').');
}
test('two independent businesses: login, customer, branding, file and encrypted restore isolation',{timeout:180000},async()=>{
 const admin=sqlClient(url.href);
 await admin.connect();
 const root=await mkdtemp(join(tmpdir(),'rsn-isolation-'));
 const roles=[],databases=[],instances=[];
 const newDatabase=async(id,owner)=>{
   await admin.query('CREATE DATABASE '+id+' OWNER '+owner+' TEMPLATE template0 ALLOW_CONNECTIONS false');
   databases.push(id);
   await admin.query('REVOKE ALL ON DATABASE '+id+' FROM PUBLIC');
   await admin.query('ALTER DATABASE '+id+' ALLOW_CONNECTIONS true');
 };
 const {publicKey,privateKey}=generateKeyPairSync('ed25519');
 async function create(label,logoUrl){
   const request=newBusinessRequest();
   const grant={...request,serial:hex(16),issuedAt:Date.now(),expiresAt:Date.now()+600000};
   const missing=instances.length===1;
   const license=missing?undefined:{grant,signature:sign(null,licensePayload(grant),privateKey).toString('base64url')};
   const runtime=await provisionTestBusiness({admin,root,id:request.businessId,issuer:publicKey,license,requestOnly:missing,created:{databases,roles}});
   const b={...runtime,key:randomBytes(32),label,logoUrl};
   instances.push(b);
   if(missing)await assert.rejects(readFile(join(b.root,'license-test.json')),{code:'ENOENT'});
   else{
     const saved=JSON.parse(await readFile(join(b.root,'license-test.json'),'utf8'));
     assert.equal(verifyBusinessLicense(saved,b.id,publicKey).serial,grant.serial);
   }
   await writeFile(join(b.root,'uploads','sample.txt'),label);
   await launch(b);
   const account={email,password:'CI-'+hex(20)};
   const business={name:'Sample Trading',address:label,invoicePrefix:'TEST',phone:''};
   const form={...account,confirmPassword:account.password,name:'Sample Owner',business};
   const status=()=>call(b,'auth/setup-status','GET',null,null);
   const initial=await status();
   assert.equal(initial.activation.state,missing?'missing':'verified');
   if(missing){
     await call(b,'auth/setup-admin','POST',form,null,403);
     const other=JSON.parse(await readFile(join(instances[0].root,'license-test.json'),'utf8'));
     await call(b,'auth/setup-license','POST',other,null,422);
     assert.equal((await status()).activation.state,'missing');
     const replacement=issueTestLicense(initial.activation.request,privateKey,1);
     await call(b,'auth/setup-license','POST',replacement,null,200);
     b.renewedUntil=replacement.grant.expiresAt;
   }
   assert.deepEqual((await status()).activation,{state:'verified',expiresAt:b.renewedUntil??grant.expiresAt});
   await call(b,'auth/setup-admin','POST',form,null,201);
   assert.deepEqual(await status(),{setupRequired:false});
   const installed=JSON.parse(await readFile(join(b.root,'license-test.json'),'utf8'));
   assert.equal(verifyBusinessLicense(installed,b.id,publicKey).expiresAt,b.renewedUntil??grant.expiresAt);
   await call(b,'auth/setup-license','POST',installed,null,409);
   b.token=(await call(b,'auth/login','POST',account)).token;
   assert.ok(b.token);
   const subscription='admin/test-subscription';
   const prior=await call(b,subscription);
   assert.equal(prior.serial,installed.grant.serial);
   const extended={...grant,serial:hex(16),expiresAt:Date.now()+7*86400000};
   const record={grant:extended,signature:sign(null,licensePayload(extended),privateKey).toString('base64url')};
   const payload={record,expectedSerial:prior.serial};
   await call(b,subscription+'/apply','POST',payload,null,401);
   assert.equal((await call(b,subscription+'/preview','POST',payload)).state,'preview');
   assert.deepEqual(await call(b,subscription),prior);
   assert.equal((await call(b,subscription+'/apply','POST',payload)).serial,extended.serial);
   await call(b,subscription+'/apply','POST',payload,b.token,422);
   assert.equal((await call(b,subscription)).expiresAt,extended.expiresAt);
   const settings=await call(b,'settings');
   await call(b,'settings','PUT',{shopProfiles:settings.shopProfiles.map(p=>({...p,logoUrl})),logoUrl});
   await call(b,'customers','POST',{name:label});
   return b;
 }
 try{
   const a=await create('North Customer',pixel);
   const b=await create('South Customer','');
   assert.notEqual(a.origin,b.origin);
   for(const [own,other] of [[a,b],[b,a]]){
     const link=new URL(own.connection);link.pathname='/'+other.id;
     const denied=sqlClient(link.href);
     try{await assert.rejects(denied.connect(),{code:'42501'});}finally{await denied.end();}
     await call(own,'db','GET',null,other.token,401);
     await call(own,'customers','POST',{name:'Wrong business'},other.token,401);
     const data=await call(own,'db');
     assert.deepEqual(data.customers.map(c=>c.name),[own.label]);
     assert.equal(data.settings.shopProfiles[0].logoUrl,own.logoUrl);
     assert.equal(await (await fetch(own.origin+'/uploads/sample.txt')).text(),own.label);
   }
   // Only random, newly created CI databases are ever used as restore targets.
   const target='rsn_restore_'+hex(16);
   await newDatabase(target,'postgres');
   const docker=(args,input)=>execFileSync('docker',['exec','-i',container,...args],{input,maxBuffer:64*1024*1024,timeout:30000});
   const dump=docker(['pg_dump','-U','postgres','-Fc','--no-owner','--no-acl',a.id]);
   const file=join(a.root,'backups','sample.enc');
   await writeFile(file,sealBusinessDump(a.id,a.key,dump),{flag:'wx',mode:0o600});
   const archive=await readFile(file);
   await assert.rejects(readFile(join(b.root,'backups','sample.enc')),{code:'ENOENT'});
   assert.throws(()=>openBusinessDump(b.id,b.key,archive));
   // A shared storage test double, not a live Drive account. Restore only
   // from the authenticated, downloaded bytes rather than the original dump.
   const objects=new Map();
   const transport={verifyOwner:async()=>true,write:async(k,data)=>objects.set(k,Buffer.from(data)),read:async k=>objects.get(k)};
   const {digest}=await publishBusinessCopy({id:a.id,key:a.key,archive,transport});
   await assert.rejects(fetchBusinessCopy({id:b.id,key:b.key,digest,transport}));
   const downloaded=await fetchBusinessCopy({id:a.id,key:a.key,digest,transport});
   docker(['pg_restore','-U','postgres','--single-transaction','--no-owner','--no-acl','-d',target],downloaded);
   for(const [db,expected] of [[target,a],[b.id,b]]){
     const link=new URL(url);link.pathname='/'+db;
     const probe=sqlClient(link.href);
     try{
       await probe.connect();
       assert.deepEqual((await probe.query('SELECT name FROM customers')).rows,[{name:expected.label}]);
       const row=(await probe.query("SELECT shop_profiles FROM store_settings WHERE id='default'")).rows[0];
       assert.equal(row.shop_profiles[0].logoUrl,expected.logoUrl);
     }finally{await probe.end();}
   }
 }finally{
   try{
     for(const b of instances)if(b.child)await stop(b.child);
     for(const id of databases)await admin.query('DROP DATABASE '+id+' WITH (FORCE)');
     for(const role of roles)await admin.query('DROP ROLE '+role);
   }finally{await admin.end();await rm(root,{recursive:true,force:true});}
 }
});
