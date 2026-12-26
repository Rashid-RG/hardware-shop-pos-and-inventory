// Manual Windows sleep acceptance test for the unmodified 1.1.2 server.
// All registry-like records below are fixtures in a fresh temporary directory.
import {createLabFeed} from './dell-112-update-feed.mjs';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline/promises';
import {disposableDatabase} from './dell-112-docker.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';

import pg from 'pg';
import bcrypt from 'bcryptjs';
import {verifyInstalledRelease} from '../scripts/verify-installed-release-readiness.mjs';
import {inspectDesktopRestartCheckpoint,checkpointName,readDesktopEvidence} from '../scripts/windows-desktop-session-checkpoint.mjs';
import {reviewDesktopRestartUnderProtection} from '../scripts/windows-desktop-restart-protection.mjs';
import net from 'node:net';

const env=process.env, ci=process.argv[2]==='--ci';
assert.equal(process.platform,'win32');
assert.equal(process.argv.length,ci?3:2);
const project=fs.realpathSync(path.dirname(fileURLToPath(new URL('../package.json',import.meta.url))));
const version=JSON.parse(fs.readFileSync(path.join(project,'package.json'),'utf8')).version;
assert.equal(version,'1.1.2');
if(ci){
 assert.equal(env.GITHUB_ACTIONS,'true');
 assert.equal(env.RUNNER_ENVIRONMENT,'github-hosted');
 assert.equal(project,path.join(fs.realpathSync(env.RUNNER_TEMP),'ars-wake-bundle','app'));
}
const serverPath=path.join(project,'dist','server.cjs');
assert.ok(fs.existsSync(serverPath));
assert.ok(!fs.existsSync(path.join(project,'.env.local'))&&!fs.existsSync(path.join(project,'.env')));
const digest=b=>createHash('sha256').update(b).digest('hex');
const local=fs.realpathSync(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'ars-112-lab-')));
const state=path.join(local,'RS Nextward','ARS Distributor'),control=path.join(state,'desktop-control'),runtime=path.join(state,'runtime'),loc={platform:'win32',state,control,runtime};
let feed;
let stage='checking free port 3000',db,conn;
const createClient=()=>new pg.Client({connectionString:conn,connectionTimeoutMillis:5000,query_timeout:15000});
// Report observed event pairs independently of billing success. Time between
// prompts can include awake time. A requested sleep state alone is insufficient.
function powerEvents(start){
 const ps=path.join(env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const command=`
 $ErrorActionPreference='Stop'
 $begin=[DateTimeOffset]::FromUnixTimeMilliseconds(${start}).LocalDateTime
 Get-WinEvent -FilterHashtable @{LogName='System';ProviderName='Microsoft-Windows-Kernel-Power';Id=42,107,506,507;StartTime=$begin} |
  Sort-Object TimeCreated,RecordId | ForEach-Object {
   $event=$_
   $xml=[xml]$event.ToXml()
   $effective=$xml.Event.EventData.Data | Where-Object {$_.Name -eq 'EffectiveState'} | Select-Object -First 1
   [PSCustomObject]@{id=$event.Id;effective=[string]$effective.'#text'} | ConvertTo-Json -Compress
  }`;
 try{
  const events=execFileSync(ps,['-NoProfile','-NonInteractive','-Command',command],{timeout:20000,stdio:['ignore','pipe','pipe'],encoding:'utf8'}).trim().split(/\r?\n/).map(line=>JSON.parse(line));
  const paired=(entry,exit,effective)=>events.some((e,i)=>e.id===entry && (!effective||e.effective===effective) && events.slice(i+1).some(x=>x.id===exit));
  if(paired(42,107,'5'))return 'hibernate state and resume observed';
  if(paired(42,107))return 'sleep and resume observed | hibernate unconfirmed';
  if(paired(506,507))return 'standby pair observed | hibernate unconfirmed';
 }catch{}
 return 'power transition unconfirmed';
}
const jwt=randomUUID()+randomUUID();
let pipe='ars-pos-'+randomUUID().replaceAll('-',''),secret=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
const record=path.join(control,'instance.json'),marker=path.join(runtime,'.ars-writer-loss.json');
const write=(p,r)=>{const raw=JSON.stringify(r)+'\n';fs.writeFileSync(p,raw,{flag:'wx'});return digest(raw);};
const email='live-recovery-'+randomUUID()+'@example.invalid',password=randomUUID(),shopId='shop-main';
let child,exited,logs='',token;
const until=async(check,message,ms=120000)=>{
 const deadline=Date.now()+ms;
 while(Date.now()<deadline){
  if(child&&(child.exitCode!==null||child.signalCode!==null))throw Error('Lab server exited');
  if(fs.existsSync(marker))throw Error('Lab server recorded a recovery hold');
  if(await check())return;
  await delay(250);
 }
 throw Error(message);
};
async function request(endpoint,method='GET',body,expected=200){
 assert.ok(child.exitCode===null && child.signalCode===null);
 await verifyInstalledRelease(version,child.pid,3000,{businessOnly:true});
 const headers={'Content-Type':'application/json'};
 if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('http://127.0.0.1:3000'+endpoint+(endpoint.includes('?')?'&':'?')+'shopId='+shopId,{method,headers,redirect:'error',body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(45000)});
 const raw=await r.text();assert.equal(r.status,expected,endpoint+' returned '+r.status);return JSON.parse(raw);
}

const mark=message=>{stage=message;console.log('LAB | '+stage);};
let passed=false;
try{
 console.log('ARS 1.1.2 disposable Windows test. Keep this window open. No installation.');
 await new Promise((resolve,reject)=>{
  const probe=net.createServer();
  probe.once('error',()=>reject(Error('Port 3000 unavailable. No service was stopped.')));
  probe.listen(3000,'127.0.0.1',()=>probe.close(resolve));
 });
 mark('creating isolated database');
 db=ci?{conn:'postgresql://postgres@127.0.0.1:55438/hardware_pos_ars',systemIdentifier:env.LAB_CLUSTER,cleanup(){}}:await disposableDatabase();
 conn=db.conn;
 for(const p of [control,path.join(runtime,'uploads','products'),path.join(runtime,'uploads','shops'),path.join(runtime,'backups')])fs.mkdirSync(p,{recursive:true});
 const target=randomUUID();
 const seed=createClient();let database;
 try{
  await seed.connect();
  database=(await seed.query("SELECT current_database() AS database,system_identifier::text AS \"systemIdentifier\",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_control_system()")).rows[0];
  assert.equal(database.database,'hardware_pos_ars');
  assert.match(db.systemIdentifier,/^\d+$/);
  assert.equal(database.systemIdentifier,db.systemIdentifier);
  assert.equal((await seed.query("SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace")).rowCount,0);
 }finally{await seed.end();}
 // Standard Windows registration shape required by the checkpoint validator.
 // The actual connection always uses the new cluster's private endpoint.
 const databaseBindingDigest=write(path.join(control,'database-binding.json'),{schema:1,activationAllowed:false,...database,port:5433,volume:'ars-windows-pilot_pilot_pgdata',project:'ars-windows-pilot',context:'ci-only',endpoint:'npipe://ci-only'});
 const desktopSid='S-1-5-21-123';
 const installationIdentityDigest=write(path.join(state,'installation-identity.json'),{schema:1,kind:'windows-installation-identity-observation',installation:project,desktopSid,runtimeExcluded:true,applicationRemovalAllowed:false,databaseDeletionAllowed:false});
 write(path.join(state,'runtime-registration.json'),{schema:1,kind:'windows-fresh-runtime-registration',project,runtime,desktopSid,originalConfigurationRetained:true,activationAllowed:false,databaseBindingDigest,installationIdentityDigest});
 fs.writeFileSync(path.join(runtime,'.env.local'),'DATABASE_URL='+conn+'\nJWT_SECRET='+jwt+'\n',{flag:'wx'});
 const base=Object.fromEntries(Object.entries(env).filter(([k])=>/^(SYSTEMROOT|WINDIR|SYSTEMDRIVE|PATH|COMSPEC|PATHEXT|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMDATA|GITHUB_ACTIONS|RUNNER_ENVIRONMENT|RUNNER_OS)$/i.test(k)));
 const launchOptions={cwd:project,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...base,TEMP:local,TMP:local,HOME:local,USERPROFILE:local,LOCALAPPDATA:local,APPDATA:local,ARS_RUNTIME_ROOT:runtime,NODE_ENV:'production',PORT:'3000',ARS_LISTEN_HOST:'127.0.0.1',DATABASE_URL:conn,JWT_SECRET:jwt,ARS_DESKTOP_SHUTDOWN_PIPE:'\\\\.\\pipe\\'+pipe,ARS_DESKTOP_SHUTDOWN_SECRET:secret}};
 const launch=()=>{
  child=spawn(process.execPath,[serverPath],launchOptions);
  exited=new Promise((resolve,reject)=>{child.once('exit',resolve);child.once('error',reject);});
  for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{logs=(logs+b).slice(-16000);});
 };
 async function open(login=true){
 pipe='ars-pos-'+randomUUID().replaceAll('-','');
 secret=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
 launchOptions.env.ARS_DESKTOP_SHUTDOWN_PIPE='\\\\.\\pipe\\'+pipe;
 launchOptions.env.ARS_DESKTOP_SHUTDOWN_SECRET=secret;
 launch();
 write(record,{schema:1,project,pid:child.pid,pipe,startedUtc:'638000000000000000',protectedSecret:'ci-only'});

 await until(async()=>{try{await verifyInstalledRelease(version,child.pid,3000,{businessOnly:true});return true;}catch{return false;}},'Initial fixture readiness unavailable');
 if(login){token=(await request('/api/auth/login','POST',{email,password,shopId})).token;assert.ok(token);}
 await until(()=>{try{return inspectDesktopRestartCheckpoint(loc,project,version).phase==='idle';}catch{return false;}},'Idle checkpoint unavailable');
 }
 const idle=async()=>{
  await until(async()=>{
   try{
    await verifyInstalledRelease(version,child.pid,3000,{businessOnly:true});
    return inspectDesktopRestartCheckpoint(loc,project,version).phase==='idle';
   }catch{return false;}
  },'Wake failed to return to idle',120000);
  assert.equal(fs.existsSync(marker),false);
 };
 async function close(){
  if(token)await request('/api/auth/logout','POST');token=undefined;
  await idle();
  const result=await new Promise((resolve,reject)=>{
   const socket=net.createConnection(launchOptions.env.ARS_DESKTOP_SHUTDOWN_PIPE);
   let data='';
   socket.on('error',reject);
   socket.setTimeout(8000,()=>socket.destroy(Error('Close timed out')));
   socket.on('connect',()=>socket.write(secret+'\n'));
   socket.on('data',chunk=>{data+=chunk;});
   socket.on('end',()=>resolve(data));
  });
  assert.equal(result,'SHUTDOWN_REQUESTED\n');
  assert.equal(await Promise.race([exited,delay(30000,-1,{ref:false})]),0);
  assert.equal(JSON.parse(readDesktopEvidence(path.join(control,checkpointName(pipe))).raw).phase,'drained');
  assert.equal((await reviewDesktopRestartUnderProtection(createClient(),loc,project,version)).phase,'drained');
  assert.equal(fs.existsSync(marker),false);
  fs.renameSync(record,path.join(control,'closed-instance-'+pipe+'.json'));
 }

 mark('starting fresh 1.1.2 server');
 await open(false);
 await close();
 const admin=createClient();
 try{
  await admin.connect();
  assert.equal((await admin.query('SELECT 1 FROM sales_transactions')).rowCount,0);
  await admin.query("INSERT INTO users(id,email,name,role,password_hash) VALUES($1,$2,'Disposable tester','Super Admin',$3)",[randomUUID(),email,await bcrypt.hash(password,10)]);
 }finally{await admin.end();}
 mark('starting local-only signed update test');
 feed=await createLabFeed(local,state);
 launchOptions.env.NODE_EXTRA_CA_CERTS=feed.cert;
 await open();
 const update=()=>request('/api/desktop-update/details');
 const progress=await update();
 assert.equal(progress.automaticPreparation,true);
 await until(async()=>{
  const status=await update();
  if(['failed','stage-failed','build-failed'].includes(status.download.phase))throw Error('Unexpected early failure');
  return status.version===feed.version && status.download.phase==='downloading' && status.download.receivedBytes>0;
 },'No automatic download observed',55000);
 mark('automatic download in progress | saving a sale');
 const suffix=randomUUID(),product=await request('/api/products','POST',{name:'Disposable product '+suffix,sku:'LR-'+suffix,barcode:'LR-'+suffix,category:'Hardware',costPrice:50,sellingPrice:100,quantity:10,reorderLevel:2});
 const customer=await request('/api/customers','POST',{name:'Disposable customer '+suffix,creditLimit:100000});
 const rep=await request('/api/employees','POST',{name:'Disposable rep '+suffix,role:'Cashier',salary:0},201);
 const invoice={requestId:target,cartItems:[{product:{id:product.id,name:product.name},quantity:2,discount:0}],customerId:customer.id,salesRepId:rep.id,paymentMethod:'Credit Account',discountAmount:0};

 const prior=await request('/api/transactions','POST',invoice);
 assert.ok(prior.id);
 assert.equal(Number(prior.total),200);
 async function verifySales(ids){
  const reader=createClient();
  try{
   await reader.connect();
   assert.equal((await reader.query('SELECT system_identifier::text AS id FROM pg_control_system()')).rows[0].id,db.systemIdentifier);
   assert.equal(Number((await reader.query('SELECT quantity FROM products WHERE id=$1',[product.id])).rows[0].quantity),10-2*ids.length);
   assert.equal(Number((await reader.query('SELECT credit_balance FROM customers WHERE id=$1',[customer.id])).rows[0].credit_balance),200*ids.length);
   assert.deepEqual((await reader.query('SELECT id FROM sales_transactions')).rows.map(x=>x.id).sort(),ids.slice().sort());
  }finally{await reader.end();}
 }
 await verifySales([prior.id]);
 await idle();
 mark('first sale verified | interrupting the lab transfer');
 const initialPid=child.pid;
 feed.interrupt();
 await until(async()=> (await update()).download.phase==='failed','No interrupted transfer reported',30000);
 assert.deepEqual(fs.readdirSync(path.join(state,'update-downloads')),[]);
 await idle();
 mark('partial files cleared | checking billing before retry');
 const second=await request('/api/transactions','POST',{...invoice,requestId:randomUUID()});
 assert.ok(second.id && second.id!==prior.id);
 assert.equal(Number(second.total),200);
 await verifySales([prior.id,second.id]);
 await idle();
 mark('second sale verified | retrying download only');
 await request('/api/desktop-update/download','POST',{version:feed.version},202);
 await until(async()=>{
  const {download}=await update();
  if(download.phase==='failed')throw Error('Download retry failed');
  if(download.phase!=='verified')return false;
  assert.equal(download.version,feed.version);
  const bundle=fs.realpathSync(download.bundleFolder);
  assert.equal(path.dirname(path.dirname(bundle)),path.join(state,'update-downloads'));
  assert.equal(digest(fs.readFileSync(path.join(bundle,'release.zip'))),feed.sha256);
  return true;
 },'Retry did not reach verified status',30000);
 assert.equal(child.pid,initialPid);
 for(const dir of ['staged-releases','prepared-releases'])assert.equal(fs.existsSync(path.join(state,dir,feed.version)),false);
 await feed.close();
 feed=undefined;
 delete launchOptions.env.NODE_EXTRA_CA_CERTS;
 await idle();
 mark('UPDATE TEST PASS | same server | retry verified | nothing installed');
 mark('2 invoices | stock 6 | credit 400');
 const start=Date.now();
 if(ci){
  console.log('CI only | short idle interval, no physical sleep');
  await delay(3000);
 }else{
  const dialog=createInterface({input:process.stdin,output:process.stdout});
  try{
   await dialog.question('READY FOR SLEEP | Choose Hibernate if available, or leave in Sleep overnight. After waking, press Enter here once. ');
  }finally{dialog.close();}
 }
 if(!ci)console.log('Windows | '+powerEvents(start)+' | elapsed seconds '+Math.round((Date.now()-start)/1000));
 mark('checking the same server after idle or sleep');
 await idle();
 assert.equal(child.pid,initialPid);
 token=undefined;
 token=(await request('/api/auth/login','POST',{email,password,shopId})).token;
 assert.ok(token);
 await verifySales([prior.id,second.id]);
 assert.equal((await request('/api/transactions','POST',invoice)).id,prior.id);
 await verifySales([prior.id,second.id]);
 mark('retry matched the original invoice | billing a third sale');
 const next=await request('/api/transactions','POST',{...invoice,requestId:randomUUID()});
 assert.ok(next.id && next.id!==prior.id && next.id!==second.id);
 assert.equal(Number(next.total),200);
 await verifySales([prior.id,second.id,next.id]);
 mark('closing lab server through the desktop shutdown pipe');
 await close();
 mark('reopening lab server and verifying three sales');
 await open();
 await verifySales([prior.id,second.id,next.id]);
 await close();
 passed=true;
}catch(e){
 console.error('LAB STOPPED | '+stage+' | '+(e.code||e.name));
 if(fs.existsSync(marker))console.error('Lab recovery marker recorded');
 if(child?.exitCode!=null)console.error('Lab server exit code '+child.exitCode);
 if(ci)console.error(e.stack,logs.slice(-2000));
 process.exitCode=1;
}finally{
 if(child && child.exitCode===null && child.signalCode===null){
  child.kill();
  await Promise.race([exited,delay(10000,null,{ref:false})]);
 }
 try{try{await feed?.close();}finally{db?.cleanup();}}finally{fs.rmSync(local,{recursive:true,force:true,maxRetries:5,retryDelay:300});}
}
if(passed)console.log('PASS | 3 lab invoices | stock 4 | credit 600 | close and reopen verified | lab finished');
