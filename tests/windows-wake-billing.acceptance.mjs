// Compiled Windows server with an event-loop stall in a disposable test
// bundle. Keep billing code, authorization and recovery policy unchanged.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {build} from 'esbuild';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import {verifyInstalledRelease} from '../scripts/verify-installed-release-readiness.mjs';
import {inspectDesktopRestartCheckpoint,checkpointName,readDesktopEvidence} from '../scripts/windows-desktop-session-checkpoint.mjs';
import {reviewStoppedCheckout,reviewDesktopRestartUnderProtection} from '../scripts/windows-desktop-restart-protection.mjs';
import net from 'node:net';
import * as productionPolicy from '../scripts/writer-loss-closure-policy.mjs';

const env=process.env;
assert.equal(process.platform,'win32');
assert.equal(env.GITHUB_ACTIONS,'true');assert.equal(env.RUNNER_ENVIRONMENT,'github-hosted');assert.equal(env.RUNNER_OS,'Windows');
assert.equal(process.argv.length,4);

for(const flag of ['writerLossClosureEnabled','interruptedReadinessLaunchEnabled','interruptedOperationalReleaseEnabled'])assert.equal(productionPolicy[flag],false);
assert.equal(productionPolicy.liveIdleOperationalPublicationEnabled,true);
const root=fs.realpathSync(process.argv[3]),app=fs.realpathSync(process.argv[2]),temp=fs.realpathSync(env.RUNNER_TEMP);
assert.equal(path.dirname(root).toLowerCase(),temp.toLowerCase());
assert.match(path.basename(root),/^ars-native-smoke-[a-f0-9]{32}$/);
assert.equal(path.relative(root,app),'app');
const source=fs.realpathSync(fileURLToPath(new URL('../',import.meta.url)));
const policyPath=path.join(source,'scripts','writer-loss-closure-policy.mjs');
const digest=b=>createHash('sha256').update(b).digest('hex');
const fileDigest=p=>digest(fs.readFileSync(p));
const original=path.join(app,'dist','server.cjs'),originalDigest=fileDigest(original),policyDigest=fileDigest(policyPath);
const conn='postgresql://restore_admin@127.0.0.1:55433/hardware_pos_ars';
const createClient=(connectionString=conn)=>new pg.Client({connectionString,connectionTimeoutMillis:5000,query_timeout:15000});
const local=path.join(root,'live-publication-'+randomUUID());
const state=path.join(local,'RS Nextward','ARS Distributor'),control=path.join(state,'desktop-control'),runtime=path.join(state,'runtime'),loc={platform:'win32',state,control,runtime};
const project=path.join(app,'ci-live-publication-'+randomUUID()),dist=path.join(project,'dist'),serverPath=path.join(dist,'server.cjs');
const jwt=randomUUID()+randomUUID();
let pipe='ars-pos-'+randomUUID().replaceAll('-',''),secret=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
const record=path.join(control,'instance.json'),marker=path.join(runtime,'.ars-writer-loss.json');
const write=(p,r)=>{const raw=JSON.stringify(r)+'\n';fs.writeFileSync(p,raw,{flag:'wx'});return digest(raw);};
const email='live-recovery-'+randomUUID()+'@example.invalid',password=randomUUID(),shopId='shop-main';
let child,exited,logs='',token;
const until=async(check,message,ms=120000)=>{
 const deadline=Date.now()+ms;
 while(Date.now()<deadline){
  if(child&&(child.exitCode!==null||child.signalCode!==null))throw Error('Fixture exited: '+logs);
  if(await check())return;
  await delay(250);
 }
 throw Error(message+': '+logs);
};
async function request(endpoint,method='GET',body,expected=200,extraHeaders={}){
 const headers={...extraHeaders,'Content-Type':'application/json'};
 if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('http://127.0.0.1:3000'+endpoint+(endpoint.includes('?')?'&':'?')+'shopId='+shopId,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(45000)});
 const raw=await r.text();assert.equal(r.status,expected,endpoint+' '+raw.slice(0,200));return JSON.parse(raw);
}
try{
 for(const p of [dist,control,path.join(runtime,'uploads','products'),path.join(runtime,'uploads','shops'),path.join(runtime,'backups')])fs.mkdirSync(p,{recursive:true});
 fs.copyFileSync(path.join(app,'package.json'),path.join(project,'package.json'));
 fs.copyFileSync(path.join(app,'dist','index.html'),path.join(dist,'index.html'));
 const target=randomUUID();
 const beforeCommit=path.join(root,'before-commit-'+target),afterCommit=path.join(root,'after-commit-'+target);
 const dropReply=path.join(root,'drop-reply-'+target);
 const crashFile=path.join(root,'crash-idle-'+target);
 const stallFile=path.join(root,'stall-commit-'+target);
 const pauseFile=path.join(root,'paused-'+target),resumeFile=path.join(root,'continue-'+target);
 // Freeze one real ownership reply for nine seconds while an admitted
 // checkout is outstanding. No clock, SQL result or lock is fabricated.
 const stall={name:'windows-wake-stall',setup(b){
  // The runner-only bundle exits with real fsynced evidence. No fixture
  // outcomes, invented xids or synthesized checkpoints are accepted.
  b.onLoad({filter:/windows-desktop-commit-evidence\.mjs$/},args=>{
   assert.equal(path.resolve(args.path).toLowerCase(),path.join(source,'scripts','windows-desktop-commit-evidence.mjs').toLowerCase());
   const original=fs.readFileSync(args.path,'utf8');
   const contents=original.replace('let acknowledged=false;',`if((checkout||operation)&&fs.existsSync(${JSON.stringify(beforeCommit)}))process.exit(92);let acknowledged=false;`)
    .replace('if(acknowledged)throw',`if((checkout||operation)&&fs.existsSync(${JSON.stringify(afterCommit)}))process.exit(93);if(acknowledged)throw`);
   assert.notEqual(contents,original);
   return {loader:'js',resolveDir:path.dirname(args.path),contents};
  });
  b.onLoad({filter:/[/\\]server\.ts$/},args=>{
   assert.equal(path.resolve(args.path).toLowerCase(),path.join(source,'server.ts').toLowerCase());
   const original=fs.readFileSync(args.path,'utf8').replace(/\r\n/g,'\n');
   const admit='    mutationAdmission.admitted(res);\n    next();';
   const reply='        const affirmative=result.rows.length===1&&result.rows[0]?.owned===true;';
   const state='const registeredDesktopNeedsWriterCheck=';
   const commitRead='const first=await lease.query<{owned:boolean}>(ownershipProbe);';
   const afterSale='    if(result.replayed){\n      const saved=await loadStateFromNormalized();';
   for(const key of [admit,reply,state,commitRead,afterSale])assert.equal(original.split(key).length,2,key);
   // Only in this temporary bundle. Throw on a fresh timer turn after
   // the same server that processed both invoices has become idle.
   const injection=`
    const crashProbe=setInterval(()=>{
      if(!fs.existsSync(${JSON.stringify(crashFile)})||!desktopCheckpoint?.peekSettledCheckpoint()||
         !singleWriterLease||singleFlightWriterRead.pending(singleWriterLease)||writerHeartbeatRetrying||
         backgroundMutationActive||pendingMutationRequests||manualBackupRunning||idleProjectionRunning||
         pool.waitingCount||pool.totalCount!==pool.idleCount)return;
      clearInterval(crashProbe);
      throw Error('CI idle exception after completed work');
    },100);
   `;
   const contents=original.replace(state,injection+'let delayOneReply=false;\n'+state)
    .replace(afterSale,`if(fs.existsSync(${JSON.stringify(dropReply)})){
      fs.unlinkSync(${JSON.stringify(dropReply)});
      res.destroy();
      await new Promise(done=>setTimeout(done,300));
    }\n${afterSale}`)
    .replace(commitRead,`${commitRead}
      if(request?.open&&fs.existsSync(${JSON.stringify(stallFile)})){
        if(first.rows[0]?.owned!==true)throw Error('Expected a real ownership result');
        fs.unlinkSync(${JSON.stringify(stallFile)});
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,9000);
      }`)
    .replace(reply,`if(delayOneReply){
      delayOneReply=false;
      if(result.rows[0]?.owned!==true)throw Error('Expected the same PostgreSQL lock');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,9000);
     }\n${reply}`)
    .replace(admit,`    mutationAdmission.admitted(res);
    if(req.body?.requestId===${JSON.stringify(target)}&&!fs.existsSync(${JSON.stringify(pauseFile)})){
      return (async()=>{
       await singleFlightWriterRead.waitForPending(singleWriterLease);
       delayOneReply=true;
       const ok=await verifyWriterRead(singleWriterLease);
       if(ok||delayOneReply||!writerHeartbeatRetrying||interruptedWriteRequiresReview)
         throw Error('Expected temporary pause during checkout');
       fs.writeFileSync(${JSON.stringify(pauseFile)},'waiting',{flag:'wx'});
       for(let i=0;i<300&&!fs.existsSync(${JSON.stringify(resumeFile)});i++)
         await new Promise(resolve=>setTimeout(resolve,50));
       if(!fs.existsSync(${JSON.stringify(resumeFile)}))throw Error('No pause acknowledgement');
       next();
      })();
    }
    next();`);
   return {loader:'ts',resolveDir:source,contents};
  });
 }};
 await build({absWorkingDir:source,entryPoints:['server.ts'],bundle:true,platform:'node',format:'cjs',packages:'external',plugins:[stall],outfile:serverPath,logLevel:'warning'});
 assert.notEqual(fileDigest(serverPath),originalDigest);
 const seed=createClient();let database;
 try{
  await seed.connect();
  database=(await seed.query("SELECT current_database() AS database,system_identifier::text AS \"systemIdentifier\",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_control_system()")).rows[0];
  assert.equal(database.database,'hardware_pos_ars');
  assert.equal(Number((await seed.query("SELECT quantity FROM products WHERE id='writer-loss-ci-product'")).rows[0].quantity),8);
  await seed.query("INSERT INTO users(id,email,name,role,password_hash) VALUES($1,$2,'Live recovery CI administrator','Super Admin',$3)",[randomUUID(),email,await bcrypt.hash(password,10)]);
 }finally{await seed.end();}
 const databaseBindingDigest=write(path.join(control,'database-binding.json'),{schema:1,activationAllowed:false,...database,port:5433,volume:'ars-windows-pilot_pilot_pgdata',project:'ars-windows-pilot',context:'ci-only',endpoint:'npipe://ci-only'});
 const desktopSid='S-1-5-21-123';
 const installationIdentityDigest=write(path.join(state,'installation-identity.json'),{schema:1,kind:'windows-installation-identity-observation',installation:project,desktopSid,runtimeExcluded:true,applicationRemovalAllowed:false,databaseDeletionAllowed:false});
 write(path.join(state,'runtime-registration.json'),{schema:1,kind:'windows-fresh-runtime-registration',project,runtime,desktopSid,originalConfigurationRetained:true,activationAllowed:false,databaseBindingDigest,installationIdentityDigest});
 fs.writeFileSync(path.join(runtime,'.env.local'),'DATABASE_URL='+conn+'\nJWT_SECRET='+jwt+'\n',{flag:'wx'});
 const base=Object.fromEntries(Object.entries(env).filter(([k])=>/^(SYSTEMROOT|WINDIR|SYSTEMDRIVE|PATH|TEMP|TMP|USERPROFILE|HOME|COMSPEC|PATHEXT|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMDATA|GITHUB_ACTIONS|RUNNER_ENVIRONMENT|RUNNER_OS)$/i.test(k)));
 const launchOptions={cwd:project,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...base,LOCALAPPDATA:local,APPDATA:local,ARS_RUNTIME_ROOT:runtime,NODE_ENV:'production',PORT:'3000',ARS_LISTEN_HOST:'127.0.0.1',DATABASE_URL:conn,JWT_SECRET:jwt,ARS_DESKTOP_SHUTDOWN_PIPE:'\\\\.\\pipe\\'+pipe,ARS_DESKTOP_SHUTDOWN_SECRET:secret}};
 const launch=()=>{
  child=spawn(process.execPath,[serverPath],launchOptions);
  exited=new Promise((resolve,reject)=>{child.once('exit',resolve);child.once('error',reject);});
  for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{logs=(logs+b).slice(-16000);});
 };
 async function open(){
 launch();
 write(record,{schema:1,project,pid:child.pid,pipe,startedUtc:'638000000000000000',protectedSecret:'ci-only'});

 await until(async()=>{try{await verifyInstalledRelease(version,child.pid,3000,{businessOnly:true});return true;}catch{return false;}},'Initial fixture readiness unavailable');
 token=(await request('/api/auth/login','POST',{email,password,shopId})).token;assert.ok(token);
 await until(()=>{try{return inspectDesktopRestartCheckpoint(loc,project,version).phase==='idle';}catch{return false;}},'Idle checkpoint unavailable');
 }
 const version=JSON.parse(fs.readFileSync(path.join(project,'package.json'),'utf8')).version;
 await open();
 const suffix=randomUUID(),product=await request('/api/products','POST',{name:'Live recovery product '+suffix,sku:'LR-'+suffix,barcode:'LR-'+suffix,category:'Hardware',costPrice:50,sellingPrice:100,wholesalePrice:80,quantity:10,reorderLevel:2});
 const customer=await request('/api/customers','POST',{name:'Live recovery customer '+suffix,creditLimit:100000});
 const rep=await request('/api/employees','POST',{name:'Live recovery rep '+suffix,role:'Cashier',salary:0},201);
 const invoice={requestId:target,cartItems:[{product:{id:product.id,name:product.name},quantity:2,discount:0}],customerId:customer.id,salesRepId:rep.id,paymentMethod:'Credit Account',discountAmount:0};
 const pending=request('/api/transactions','POST',invoice);
 pending.catch(()=>{});
 await until(()=>fs.existsSync(pauseFile),'No temporary checkout pause',30000);
 assert.equal(fs.existsSync(marker),false);
 const ready=await fetch('http://127.0.0.1:3000/api/ready',{signal:AbortSignal.timeout(5000)});
 assert.equal(ready.status,503);
 assert.equal((await ready.json()).database,'connection-checking');
 const refused=await request('/api/transactions','POST',{...invoice,requestId:randomUUID()},503);
 assert.equal(refused.code,'DATABASE_CONNECTION_CHECKING');
 fs.writeFileSync(resumeFile,'continue',{flag:'wx'});
 const prior=await pending;assert.ok(prior.id);
 const idle=async()=>{
  await until(async()=>{
   try{
    await verifyInstalledRelease(version,child.pid,3000,{businessOnly:true});
    return inspectDesktopRestartCheckpoint(loc,project,version).phase==='idle';
   }catch{return false;}
  },'Wake failed to return to idle',30000);
  assert.equal(fs.existsSync(marker),false);
 };
 await idle();
 assert.equal((await request('/api/transactions','POST',invoice)).id,prior.id);
 const receiptHeaders={'X-ARS-Request-Id':target,'X-ARS-Request-Hash':createHash('sha256').update(JSON.stringify(invoice)).digest('hex')};
 const receipt=()=>request('/api/transactions/checkout-outcome','GET',undefined,200,receiptHeaders);
 assert.deepEqual(await receipt(),{state:'saved',id:prior.id,invoiceNumber:prior.invoiceNumber});
 receiptHeaders['X-ARS-Request-Hash']='0'.repeat(64);
 assert.deepEqual(await receipt(),{state:'unconfirmed'});
 const shop={'X-Shop-Id':shopId};
 const draft={schema:1,lines:[{productId:product.id,quantity:2,discount:0}],customerId:customer.id,salesRepId:rep.id,discountMode:'amount',discountInput:'0',paymentMethod:'Credit Account'};
 const prepare=expectedRevision=>request('/api/invoice-draft','PUT',{draft,expectedRevision,prepareCheckout:true},200,shop);
 const prepared=await prepare(null);
 assert.equal(prepared.checkoutRevision,prepared.revision);
 const resolve=id=>request('/api/invoice-draft/resolve','POST',{requestId:id},200,shop);
 const restored=await resolve(prepared.revision);
 assert.equal(restored.state,'not-saved');assert.notEqual(restored.revision,prepared.revision);
 assert.deepEqual(restored.draft,draft);assert.deepEqual(await resolve(prepared.revision),restored);
 const guarded=id=>({...invoice,requestId:id,draftRevision:id,recoveryVersion:1});
 await request('/api/transactions','POST',guarded(prepared.revision),409,shop);
 assert.equal((await request('/api/invoice-draft','GET',undefined,200,shop)).revision,restored.revision);
 const second=await prepare(restored.revision);
 fs.writeFileSync(stallFile,'delay one real foreground lock reply',{flag:'wx'});
 const next=await request('/api/transactions','POST',guarded(second.revision),200,shop);
 // A reply can arrive before the post-wake ownership check settles. Match
 // the UI, which waits for a fresh ready response before checking outcomes.
 await idle();
 assert.equal((await resolve(second.revision)).state,'unconfirmed');
 assert.equal(await request('/api/invoice-draft','GET',undefined,200,shop),null);
 assert.equal((await request('/api/transactions','POST',guarded(second.revision),200,shop)).id,next.id);
 assert.equal(fs.existsSync(stallFile),false,'foreground pause must run');
 await idle();
 assert.notEqual(next.id,prior.id);
 async function balances(){
  const reader=createClient();
  try{
   await reader.connect();
   assert.equal(Number((await reader.query('SELECT quantity FROM products WHERE id=$1',[product.id])).rows[0].quantity),6);
   assert.equal(Number((await reader.query('SELECT credit_balance FROM customers WHERE id=$1',[customer.id])).rows[0].credit_balance),Number(prior.total)+Number(next.total));
   const rows=await reader.query('SELECT id FROM sales_transactions WHERE customer_id=$1',[customer.id]);
   assert.deepEqual(rows.rows.map(x=>x.id).sort(),[prior.id,next.id].sort());
  }finally{await reader.end();}
 }
 async function close(){
  await request('/api/auth/logout','POST');token=undefined;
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
  assert.equal(await Promise.race([exited,delay(30000,-1,{ref:false})]),0,logs);
  assert.equal(JSON.parse(readDesktopEvidence(path.join(control,checkpointName(pipe))).raw).phase,'drained');
  assert.equal((await reviewDesktopRestartUnderProtection(createClient(),loc,project,version)).phase,'drained');
  assert.equal(fs.existsSync(marker),false);
  fs.renameSync(record,path.join(control,'closed-instance-'+pipe+'.json'));
 }
 await balances();
 await idle();
 fs.writeFileSync(crashFile,'trigger',{flag:'wx'});
 assert.equal(await Promise.race([exited,delay(30000,-1,{ref:false})]),74,logs);
 fs.unlinkSync(crashFile);
 assert.equal(fs.existsSync(marker),false);
 const observed=JSON.parse(readDesktopEvidence(path.join(control,'session-diagnostic-'+pipe.slice(8)+'-uncaught-exception.json')).raw);
 assert.equal(observed.phase,'idle');
 assert.equal(observed.active,0);
 assert.equal(observed.fault,false);
 const saved=readDesktopEvidence(path.join(control,checkpointName(pipe)));
 assert.equal(saved.digest,observed.checkpointDigest);
 assert.equal((await reviewDesktopRestartUnderProtection(createClient(),loc,project,version)).phase,'idle');
 // The primary disappeared after a verified idle process exit. Keep the
 // original for comparison and re-run the full PostgreSQL exclusion review.
 const primary=path.join(control,checkpointName(pipe));
 fs.renameSync(primary,primary+'.fixture-original');
 const redundant=await reviewDesktopRestartUnderProtection(createClient(),loc,project,version);
 assert.equal(redundant.checkpointName,checkpointName(pipe)+'.reserve');
 assert.equal(redundant.checkpointDigest,saved.digest);
 assert.equal(redundant.phase,'idle');
 console.log('Missing primary recovered from exact settled reserve under exclusive database review.');
 fs.renameSync(record,path.join(control,'idle-verified-instance-'+pipe+'.json'));
 token=undefined;
 pipe='ars-pos-'+randomUUID().replaceAll('-','');
 secret=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
 launchOptions.env.ARS_DESKTOP_SHUTDOWN_PIPE='\\\\.\\pipe\\'+pipe;
 launchOptions.env.ARS_DESKTOP_SHUTDOWN_SECRET=secret;
 await open();
 await balances();
 assert.equal((await request('/api/transactions','POST',invoice)).id,prior.id);
 await balances();
 console.log('Idle exception exited 74 and passed protected PostgreSQL restart, balances and duplicate checks.');
 await close();
 pipe='ars-pos-'+randomUUID().replaceAll('-','');
 secret=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
 launchOptions.env.ARS_DESKTOP_SHUTDOWN_PIPE='\\\\.\\pipe\\'+pipe;
 launchOptions.env.ARS_DESKTOP_SHUTDOWN_SECRET=secret;
 await open();
 await balances();
 assert.equal((await request('/api/transactions','POST',invoice)).id,prior.id);
 await balances();
 // Kill before COMMIT and immediately after an acknowledged COMMIT,
 // then perform the actual protected restart review on the stopped session.
 for(const [trigger,exitCode,expected] of [[beforeCommit,92,'aborted'],[afterCommit,93,'committed']]){
  const name='Recovery '+expected+' '+randomUUID();
  await idle();
  fs.writeFileSync(trigger,'exit',{flag:'wx'});
  const failed=request('/api/financial-accounts','POST',{name,kind:'Office Cash'},201,shop).then(()=>false,()=>true);
  assert.equal(await Promise.race([exited,delay(30000,-1,{ref:false})]),exitCode,logs);
  assert.equal(await failed,true);fs.unlinkSync(trigger);
  const cp=readDesktopEvidence(path.join(control,checkpointName(pipe)));
  const operation=JSON.parse(cp.raw).operation;
  assert.equal(operation.route,'POST /financial-accounts');
  assert.ok(operation.xid);
  assert.equal(fs.readdirSync(control).filter(n=>n.startsWith('commit-intent-')).length,1);
  assert.throws(()=>inspectDesktopRestartCheckpoint(loc,project,version),{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
  const verified=await reviewStoppedCheckout(createClient(),loc,project,version,fileDigest(path.join(runtime,'.env.local')));
  assert.equal(verified.previousPhase,'busy');assert.equal(verified.operationDisposition,expected);
  assert.equal(verified.checkpointDigest,cp.digest);assert.equal(verified.automaticReplayAllowed,false);
  assert.equal(fs.readdirSync(control).filter(n=>n.startsWith('commit-intent-')).length,0);
  fs.renameSync(record,path.join(control,'operation-verified-instance-'+pipe+'.json'));
  token=undefined;pipe='ars-pos-'+randomUUID().replaceAll('-','');secret=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
  launchOptions.env.ARS_DESKTOP_SHUTDOWN_PIPE='\\\\.\\pipe\\'+pipe;
  launchOptions.env.ARS_DESKTOP_SHUTDOWN_SECRET=secret;
  await open();
  const accounts=await request('/api/financial-accounts','GET',undefined,200,shop);
  assert.equal((accounts.accounts||accounts).filter(a=>a.name===name).length,expected==='committed'?1:0);
  await balances();
  console.log('Protected account crash verified:',expected);
 }
 let revision=null;
 for(const [trigger,exitCode,expected] of [[beforeCommit,92,'draft'],[afterCommit,93,'posted']]){
  const active=await prepare(revision);
  await idle();
  fs.writeFileSync(trigger,'exit',{flag:'wx'});
  const failed=request('/api/transactions','POST',guarded(active.revision),200,shop).then(()=>false,()=>true);
  assert.equal(await Promise.race([exited,delay(30000,-1,{ref:false})]),exitCode,logs);
  assert.equal(await failed,true);fs.unlinkSync(trigger);
  const cp=readDesktopEvidence(path.join(control,checkpointName(pipe)));
  assert.equal(JSON.parse(cp.raw).checkout.id,active.revision);
  assert.equal(fs.readdirSync(control).filter(n=>n.startsWith('commit-intent-')).length,1);
  assert.throws(()=>inspectDesktopRestartCheckpoint(loc,project,version),{code:'ARS-DESKTOP-CHECKPOINT-BUSY'});
  const verified=await reviewStoppedCheckout(createClient(),loc,project,version,fileDigest(path.join(runtime,'.env.local')));
  assert.equal(verified.previousPhase,'busy');assert.equal(verified.checkoutDisposition,expected);
  assert.equal(verified.checkpointDigest,cp.digest);assert.equal(verified.automaticReplayAllowed,false);
  assert.equal(fs.readdirSync(control).filter(n=>n.startsWith('commit-intent-')).length,0);
  fs.renameSync(record,path.join(control,'checkout-verified-instance-'+pipe+'.json'));
  token=undefined;pipe='ars-pos-'+randomUUID().replaceAll('-','');secret=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
  launchOptions.env.ARS_DESKTOP_SHUTDOWN_PIPE='\\\\.\\pipe\\'+pipe;
  launchOptions.env.ARS_DESKTOP_SHUTDOWN_SECRET=secret;
  await open();
  const state=await resolve(active.revision);
  if(expected==='draft'){
   assert.equal(state.state,'not-saved');assert.deepEqual(state.draft,draft);
   revision=state.revision;
   await balances();
  }else{
   assert.equal(state.state,'unconfirmed');
   const headers={'X-ARS-Request-Id':active.revision,'X-ARS-Request-Hash':createHash('sha256').update(JSON.stringify(guarded(active.revision))).digest('hex')};
   const saved=await request('/api/transactions/checkout-outcome','GET',undefined,200,headers);
   assert.equal(saved.state,'saved');assert.equal(saved.id,'tx-'+active.revision);
   const db=createClient();
   try{
    await db.connect();
    assert.equal(Number((await db.query('SELECT quantity FROM products WHERE id=$1',[product.id])).rows[0].quantity),4);
    assert.equal(Number((await db.query('SELECT count(*) FROM sales_transactions WHERE customer_id=$1',[customer.id])).rows[0].count),3);
    assert.equal(Number((await db.query('SELECT credit_balance FROM customers WHERE id=$1',[customer.id])).rows[0].credit_balance),Number(prior.total)*3);
   }finally{await db.end();}
  }
  console.log('Protected checkout crash verified:',expected);
 }
 const lost=await prepare(null);
 await idle();
 fs.writeFileSync(dropReply,'disconnect',{flag:'wx'});
 await assert.rejects(request('/api/transactions','POST',guarded(lost.revision),200,shop),/fetch failed|socket|terminated/i);
 assert.equal(fs.existsSync(dropReply),false);
 await idle();
 const lostHeaders={'X-ARS-Request-Id':lost.revision,'X-ARS-Request-Hash':createHash('sha256').update(JSON.stringify(guarded(lost.revision))).digest('hex')};
 const recovered=await request('/api/transactions/checkout-outcome','GET',undefined,200,lostHeaders);
 assert.equal(recovered.state,'saved');assert.equal(recovered.id,'tx-'+lost.revision);
 assert.equal((await request('/api/transactions','POST',guarded(lost.revision),200,shop)).id,recovered.id);
 const check=createClient();
 try{
  await check.connect();
  assert.equal(Number((await check.query('SELECT quantity FROM products WHERE id=$1',[product.id])).rows[0].quantity),2);
  assert.equal(Number((await check.query('SELECT count(*) FROM sales_transactions WHERE customer_id=$1',[customer.id])).rows[0].count),4);
  assert.equal(Number((await check.query('SELECT credit_balance FROM customers WHERE id=$1',[customer.id])).rows[0].credit_balance),Number(prior.total)*4);
 }finally{await check.end();}
 console.log('Interrupted HTTP response after real COMMIT recovered once with exact receipt, stock and credit.');
 await close();
 console.log('Windows wake billing passed: delayed writer during checkout, temporary refusal, two invoices, duplicate prevention, stock and credit, two clean closes and one reopen.');
}finally{
 if(child){if(child.exitCode===null&&child.signalCode===null)child.kill();await exited;}
 assert.equal(fileDigest(original),originalDigest);
 assert.equal(fileDigest(policyPath),policyDigest);
 fs.rmSync(project,{recursive:true,force:true});
}
