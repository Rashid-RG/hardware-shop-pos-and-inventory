// Disposable Windows UI acceptance for the pinned TEST package.
// No installed app code, account, environment file, backup or business data is loaded.
import {chromium} from '../ui/node_modules/playwright-core/index.mjs';
import os from 'node:os';
import {disposableDatabase} from './dell-113-docker.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID,createPublicKey,verify} from 'node:crypto';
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
assert.equal(version,'1.1.3');
if(ci){
 assert.equal(env.GITHUB_ACTIONS,'true');
 assert.equal(env.RUNNER_ENVIRONMENT,'github-hosted');
 assert.equal(project,path.join(fs.realpathSync(env.RUNNER_TEMP),'ars-preview','app'));
}
const serverPath=path.join(project,'dist','server.cjs');
assert.ok(fs.existsSync(serverPath));
assert.ok(!fs.existsSync(path.join(project,'.env.local'))&&!fs.existsSync(path.join(project,'.env')));
const digest=b=>createHash('sha256').update(b).digest('hex');
const local=fs.realpathSync(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'ars-113-preview-')));
const state=path.join(local,'RS Nextward','ARS Distributor'),control=path.join(state,'desktop-control'),runtime=path.join(state,'runtime'),loc={platform:'win32',state,control,runtime};
let browser;
let stage='checking free port 3000',db,conn;
const createClient=()=>new pg.Client({connectionString:conn,connectionTimeoutMillis:5000,query_timeout:15000});
const jwt=randomUUID()+randomUUID();
let pipe='ars-pos-'+randomUUID().replaceAll('-',''),secret=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
const record=path.join(control,'instance.json'),marker=path.join(runtime,'.ars-writer-loss.json');
const write=(p,r)=>{const raw=JSON.stringify(r)+'\n';fs.writeFileSync(p,raw,{flag:'wx'});return digest(raw);};
const email='preview@example.invalid',password=randomUUID(),shopId='shop-main';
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

try{
 console.log('ARS 1.1.3 | Disposable preview only. Never enter real information. Close the preview browser to finish.');
 mark('verifying 1.1.3 archive');
 checkArchive();
 await new Promise((resolve,reject)=>{
  const probe=net.createServer();
  probe.once('error',()=>reject(Error('Port 3000 unavailable. No service was stopped.')));
  probe.listen(3000,'127.0.0.1',()=>probe.close(resolve));
 });
 mark('creating isolated database');
 db=ci?{conn:'postgresql://postgres@127.0.0.1:55438/hardware_pos_ars',systemIdentifier:env.LAB_CLUSTER,cleanup(){}}:await disposableDatabase();
 conn=db.conn;
 for(const p of [control,path.join(runtime,'uploads','products'),path.join(runtime,'uploads','shops'),path.join(runtime,'backups')])fs.mkdirSync(p,{recursive:true});
 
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

 mark('starting the TEST server');
 await open(false);
 await close();
 const admin=createClient();
 try{
  await admin.connect();
  assert.equal((await admin.query('SELECT 1 FROM sales_transactions')).rowCount,0);
  await admin.query("INSERT INTO users(id,email,name,role,password_hash) VALUES($1,$2,'TEST Preview','Super Admin',$3)",[randomUUID(),email,await bcrypt.hash(password,10)]);
 }finally{await admin.end();}

 mark('checking customer-only restart');
 await open();
 const ids=[];
 for (let i=1;i<=3;i++) {
  const c=await request('/api/customers','POST',{name:'TEST customer '+i,creditLimit:100000});
  assert.ok(c.id);
  ids.push(c.id);
 }
 await close();
 await open(false);
 const read=createClient();
 try{
  await read.connect();
  assert.equal((await read.query('SELECT id FROM customers WHERE id=ANY($1) AND credit_balance=0',[ids])).rowCount,3);
  for (const table of ['sales_transactions','customer_credit_payments']) {
   assert.equal((await read.query('SELECT 1 FROM '+table)).rowCount,0);
  }
 }finally{await read.end();}
 mark('opening a private preview window');
 const candidates=[env['ProgramFiles(x86)'],env.ProgramFiles,env.LOCALAPPDATA].filter(Boolean)
  .flatMap(d=>[path.join(d,'Microsoft','Edge','Application','msedge.exe'),path.join(d,'Google','Chrome','Application','chrome.exe')]);
 const executablePath=candidates.find(p=>fs.existsSync(p));
 assert.ok(executablePath,'Edge or Chrome required');
 const origin='http://127.0.0.1:3000';
 browser=await chromium.launch({executablePath,headless:ci,args:['--disable-background-networking','--no-first-run','--start-maximized']});
 const context=await browser.newContext({viewport:null,acceptDownloads:false,serviceWorkers:'block'});
 const page=await context.newPage();
 let simulate=ci,logins=0;
 await context.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin || child.exitCode!==null || child.signalCode!==null)return route.abort();
  if(url.pathname==='/api/auth/login')logins++;
  if(simulate&&url.pathname==='/api/ready')return route.fulfill({status:503,json:{ok:false,status:'degraded',database:'connection-checking'}});
  return route.continue();
 });
 await verifyInstalledRelease(version,child.pid,3000,{businessOnly:true});
 await page.goto(origin,{waitUntil:'domcontentloaded'});
 const emailInput=page.locator('#ars-login-email'),passwordInput=page.locator('#ars-login-password');
 const submit=page.getByRole('button',{name:'Secure Sign In'});
 await emailInput.waitFor();
 if(ci){
  await page.getByText('Reconnecting to your business data',{exact:true}).waitFor();
  assert.ok(await submit.isDisabled());
  assert.equal(await page.getByText('Check connection',{exact:true}).count(),0);
  simulate=false;
  await page.getByText('You can sign in now.',{exact:true}).waitFor();
  assert.ok(await submit.isEnabled());
  assert.equal(logins,0);
  mark('UI automatically recovered without submitting credentials');
 }
 await emailInput.fill(email);
 await passwordInput.fill(password);
 for(const field of [emailInput,passwordInput])await field.evaluate(el=>{el.readOnly=true;});
 await page.evaluate(()=>{
  document.title='TEST ONLY | ARS 1.1.3';
  const tag=document.createElement('div');
  tag.textContent='TEST ONLY   •   Sample data disappears on close';
  tag.style.cssText='position:fixed;z-index:2147483647;right:8px;bottom:4px;background:#172b4d;color:#fff;padding:4px 10px;border-radius:4px;font:12px sans-serif;pointer-events:none';
  document.body.appendChild(tag);
 });
 if(ci){
  const login=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/auth/login');
  await submit.click();
  assert.equal((await login).status(),200);
  await page.waitForFunction(()=>!!JSON.parse(sessionStorage.getItem('hardware_shop_session')||'null')?.token);
  await emailInput.waitFor({state:'hidden'});
  assert.equal(logins,1);
  mark('browser sign-in passed after restart with three sample customers and zero sales and payments');
 }else{
  mark('Use Secure Sign In with the prefilled test account. Close the preview browser to finish.');
  await Promise.race([page.waitForEvent('close',{timeout:0}),exited.then(()=>{throw Error('Preview stopped');})]);
 }
 await browser.close();browser=null;
 await close();
 mark('TEST session closed');
}catch(e){
 console.error('TEST stopped during '+stage+'. No existing service was stopped.');
 if(ci)console.error(e.stack,logs.slice(-1500));
 process.exitCode=1;
}finally{
 if(browser)await browser.close().catch(()=>{});
 if(child && child.exitCode===null && child.signalCode===null){
  child.kill();
  await Promise.race([exited,delay(10000,null,{ref:false})]);
 }
 try{db?.cleanup();}finally{fs.rmSync(local,{recursive:true,force:true,maxRetries:5,retryDelay:300});}
}

function checkArchive(){
 const home=env.LOCALAPPDATA;
 const root=ci?path.join(env.RUNNER_TEMP,'input'):path.join(home,'ARS-1.1.3-Signed-TEST-3651fd157e0f','windows');
 const file=(p,limit)=>{
  const stat=fs.lstatSync(p);
  assert.ok(stat.isFile() && stat.size>0 && stat.size<=limit && fs.realpathSync(p).toLowerCase()===path.resolve(p).toLowerCase());
  return fs.readFileSync(p);
 };
 const raw=file(path.join(root,'manifest.json'),65536);
 const manifest=JSON.parse(raw);
 assert.deepEqual(manifest,{commit:'3651fd157e0f0a8f72dbd4b87ee42477246017ec',notes:'',platform:'windows',product:'ARS Distributor',sha256:'2b45f4234231d9b1fb4cdf0bacde06a5edbed3e8491ef79fc9202a67dd67ae0c',version});
 if(!ci){
  const pub=createPublicKey(file(path.join(home,'RS Nextward','ARS Distributor','release-signing-public.pem'),65536));
  assert.equal(digest(pub.export({type:'spki',format:'der'})),'5585a52128cf936b283116885a9c6f47555827ea1f092e9e82651ef77a0a9fb6');
  assert.ok(verify('sha256',raw,pub,file(path.join(root,'manifest.sig'),16384)));
 }
 assert.equal(digest(file(path.join(root,'release.zip'),50000000)),manifest.sha256);
}
