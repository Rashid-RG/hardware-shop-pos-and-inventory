// Positive same-process idle recovery acceptance, on an isolated Windows
// runner only. The production policy and production executable stay untouched.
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
import {assertNoUnsettledIdlePublication} from '../scripts/idle-operational-publication.mjs';
import * as productionPolicy from '../scripts/writer-loss-closure-policy.mjs';

const env=process.env;
assert.equal(process.platform,'win32');
assert.equal(env.GITHUB_ACTIONS,'true');assert.equal(env.RUNNER_ENVIRONMENT,'github-hosted');assert.equal(env.RUNNER_OS,'Windows');
assert.ok(process.argv.length===4||process.argv.length===5&&['--full-outage-observation','--full-outage-recovery'].includes(process.argv[4]));
const restore=process.argv[4]==='--full-outage-recovery';
const fullOutage=restore||process.argv[4]==='--full-outage-observation';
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
const jwt=randomUUID()+randomUUID(),pipe='ars-pos-'+randomUUID().replaceAll('-',''),secret=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
const record=path.join(control,'instance.json'),checkpoint=path.join(control,checkpointName(pipe)),marker=path.join(runtime,'.ars-writer-loss.json');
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
async function request(endpoint,method='GET',body,expected=200){
 const headers={'Content-Type':'application/json'};
 if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('http://127.0.0.1:3000'+endpoint+(endpoint.includes('?')?'&':'?')+'shopId='+shopId,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 const raw=await r.text();assert.equal(r.status,expected,endpoint+' '+raw.slice(0,200));return JSON.parse(raw);
}
const pair=async(admin)=>{
 const locks=await admin.query("SELECT l.pid,l.objid::int AS id,l.mode,a.backend_start::text AS started FROM pg_locks l JOIN pg_database d ON d.oid=l.database JOIN pg_stat_activity a ON a.pid=l.pid WHERE d.datname='hardware_pos_ars' AND l.locktype='advisory' AND l.classid=1642958133::oid AND l.objid IN (1,2,3) AND l.objsubid=2 AND l.granted");
 const writer=locks.rows.find(r=>r.id===1&&r.mode==='ExclusiveLock');
 const guardian=locks.rows.find(r=>r.id===2&&r.mode==='ShareLock');
 const clients=await admin.query("SELECT pid FROM pg_stat_activity WHERE datname='hardware_pos_ars' AND backend_type='client backend'");
 return writer&&guardian&&writer.pid!==guardian.pid&&locks.rows.length===2&&clients.rows.length===2&&clients.rows.every(r=>r.pid===writer.pid||r.pid===guardian.pid)?{writer,guardian}:null;
};
async function recover(version,round){
 const admin=createClient(conn.replace('/hardware_pos_ars','/postgres'));let before;
 try{
  await admin.connect();
  await until(async()=>{
   try{if(inspectDesktopRestartCheckpoint(loc,project,version).phase!=='idle')return false;}catch{return false;}
   before=await pair(admin);return !!before;
  },'Settled writer and independent guardian unavailable');
  assert.equal((await admin.query('SELECT pg_terminate_backend($1::integer) AS terminated',[before.writer.pid])).rows[0].terminated,true);
 }finally{await admin.end();}
 // Actual production implementation, not a synthetic replacement or an
 // edited checkpoint. Wait for a new completed settlement for this round.
 let archive;
 await until(async()=>{
  const dirs=fs.readdirSync(runtime).filter(n=>/^idle-publication-[a-f0-9]{64}$/.test(n));
  if(dirs.length!==round||dirs.some(n=>!fs.existsSync(path.join(runtime,n,'publication-settled.json'))))return false;
  archive=dirs.find(n=>!seen.has(n));
  if(!archive||fs.existsSync(marker)||fs.existsSync(path.join(runtime,'.ars-writer-recovery-pending.json')))return false;
  try{await verifyInstalledRelease(version,child.pid,3000,{businessOnly:true});return true;}catch{return false;}
 },'Live operational publication did not settle');
 seen.add(archive);
 assert.equal(assertNoUnsettledIdlePublication(runtime),true);
 const archivedIncident=JSON.parse(fs.readFileSync(path.join(runtime,archive,'incident.json'),'utf8'));
 assert.equal(archivedIncident.pid,child.pid);
 assert.equal(archivedIncident.reason,'writer-lease-lost');
 const settled=JSON.parse(fs.readFileSync(path.join(runtime,archive,'publication-settled.json'),'utf8'));
 assert.equal(settled.phase,'idle');
 assert.equal(settled.automaticReplayAllowed,false);
 assert.equal(readDesktopEvidence(checkpoint).digest,settled.checkpointDigest);
 const observer=createClient(conn.replace('/hardware_pos_ars','/postgres'));let after;
 try{
  await observer.connect();
  await until(async()=>{after=await pair(observer);return !!after;},'Replacement protection sessions unavailable');
  assert.notEqual(after.writer.pid,before.writer.pid);
  assert.notEqual(after.guardian.pid,before.guardian.pid);
 }finally{await observer.end();}
 console.log('Live writer replacement round '+round+' completed in the same process, with retained archive and fresh guardian.');
}
const seen=new Set();
try{
 for(const p of [dist,control,path.join(runtime,'uploads','products'),path.join(runtime,'uploads','shops'),path.join(runtime,'backups')])fs.mkdirSync(p,{recursive:true});
 fs.copyFileSync(path.join(app,'package.json'),path.join(project,'package.json'));
 fs.copyFileSync(path.join(app,'dist','index.html'),path.join(dist,'index.html'));
 const policy={name:'disposable-live-idle-policy',setup(b){
  // Instrument ONLY the isolated compiled executable. On the third recovery
  // crash after the actual idle checkpoint is flushed, but before settlement.
  // The earlier two rounds must exercise the unchanged implementation.
  b.onLoad({filter:/[/\\]server\.ts$/},args=>{
   if(path.resolve(args.path).toLowerCase()!==path.join(source,'server.ts').toLowerCase())return;
   const original=fs.readFileSync(args.path,'utf8').replace(".catch(()=>console.warn('Protected outage observation unavailable; recovery hold retained.'))",".catch(error=>console.warn('Fixture outage review failed',error))");
   const boundary='    checkpoint.finishProtectedIdlePublication(rearmed,assertSettled);';
   assert.equal(original.split(boundary).length,2);
   const injection="    if(fs.readdirSync(runtimePaths.root).filter(n=>/^idle-publication-[a-f0-9]{64}$/.test(n)).length===3)process.exit(91);";
   return {loader:'ts',resolveDir:source,contents:original.replace(boundary,()=>boundary+'\n'+injection)};
  });
  b.onLoad({filter:/writer-loss-closure-policy\.mjs$/},args=>{
   if(path.resolve(args.path).toLowerCase()!==policyPath.toLowerCase())throw Error('Unexpected policy module.');
   return {loader:'js',contents:[
    'const fixture=process.platform==="win32"&&process.env.GITHUB_ACTIONS==="true"&&process.env.RUNNER_ENVIRONMENT==="github-hosted"&&process.env.RUNNER_OS==="Windows"&&process.env.DATABASE_URL==='+JSON.stringify(conn)+'&&process.env.ARS_RUNTIME_ROOT==='+JSON.stringify(runtime)+';',
    'export const writerLossClosureEnabled=false;',
    'export const writerLossClosureBlocker="Production closure remains locked";',
    'export const interruptedReadinessLaunchEnabled=false;',
    'export const interruptedOperationalReleaseEnabled=false;',
    'export const liveFullOutageWriterTransferEnabled=fixture&&'+JSON.stringify(restore)+';',
    'export const allowLiveFullOutageWriterTransfer=root=>liveFullOutageWriterTransferEnabled&&root==='+JSON.stringify(runtime)+';',
    'export const liveIdleOperationalPublicationEnabled=fixture;',
    'export const allowLiveIdleOperationalPublication = root => fixture && root === '+JSON.stringify(runtime)+';'
   ].join('\n')};
  });
 }};
 await build({absWorkingDir:source,entryPoints:['server.ts'],bundle:true,platform:'node',format:'cjs',packages:'external',plugins:[policy],outfile:serverPath,logLevel:'warning'});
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
 launch();
 write(record,{schema:1,project,pid:child.pid,pipe,startedUtc:'638000000000000000',protectedSecret:'ci-only'});
 const version=JSON.parse(fs.readFileSync(path.join(project,'package.json'),'utf8')).version;
 await until(async()=>{try{await verifyInstalledRelease(version,child.pid,3000,{businessOnly:true});return true;}catch{return false;}},'Initial fixture readiness unavailable');
 token=(await request('/api/auth/login','POST',{email,password,shopId})).token;assert.ok(token);
 const suffix=randomUUID(),product=await request('/api/products','POST',{name:'Live recovery product '+suffix,sku:'LR-'+suffix,barcode:'LR-'+suffix,category:'Hardware',costPrice:50,sellingPrice:100,wholesalePrice:80,quantity:10,reorderLevel:2});
 const customer=await request('/api/customers','POST',{name:'Live recovery customer '+suffix,creditLimit:100000});
 const rep=await request('/api/employees','POST',{name:'Live recovery rep '+suffix,role:'Cashier',salary:0},201);
 const invoice={requestId:randomUUID(),cartItems:[{product:{id:product.id,name:product.name},quantity:2,discount:0}],customerId:customer.id,salesRepId:rep.id,paymentMethod:'Credit Account',discountAmount:0};
 const prior=await request('/api/transactions','POST',invoice);assert.ok(prior.id);
 if(fullOutage){
  // A genuinely retained baseline from the running compiled server, before
  // terminating both sessions. The administrative connection is external
  // to the shop database, and no fixture baseline is synthesized.
  const observer=createClient(conn.replace('/hardware_pos_ars','/postgres'));
  let original,baseline;
  try{
   await observer.connect();
   await until(async()=>{
    try{
     const settled=readDesktopEvidence(checkpoint),record=JSON.parse(settled.raw);
     if(record.phase!=='idle')return false;
     const saved=readDesktopEvidence(path.join(control,'idle-projection-'+pipe.slice(8)+'.json'),8192);
     const candidate=JSON.parse(saved.raw);
     if(candidate.checkpointDigest!==settled.digest||candidate.pid!==child.pid||candidate.sequence!==record.sequence||!candidate.tableEvidence||!candidate.catalogEvidence)return false;
     original=await pair(observer);
     if(!original)return false;
     baseline={...candidate,digest:saved.digest};
     return true;
    }catch{return false;}
   },'Actual settled pre-outage baseline unavailable',180000);
   // Terminate the guardian first so no surviving-witness path can adopt a
   // new writer. The writer loss must enter the separate outage review.
   assert.equal((await observer.query('SELECT pg_terminate_backend($1::integer) AS terminated',[original.guardian.pid])).rows[0].terminated,true);
   assert.equal((await observer.query('SELECT pg_terminate_backend($1::integer) AS terminated',[original.writer.pid])).rows[0].terminated,true);
  }finally{await observer.end();}
  if(restore){
   const admin=createClient(conn.replace('/hardware_pos_ars','/postgres'));
   try{
    await admin.connect();
    await until(async()=>{
     if(logs.includes('Fixture outage review failed'))throw Error(logs.slice(-2500));
     if(fs.existsSync(marker)||fs.existsSync(path.join(runtime,'.ars-writer-recovery-pending.json')))return false;
     const archive=fs.readdirSync(runtime).find(n=>/^idle-publication-[a-f0-9]{64}$/.test(n));
     if(!archive||!fs.existsSync(path.join(runtime,archive,'publication-settled.json')))return false;
     const replacement=await pair(admin);
     if(!replacement||[replacement.writer.pid,replacement.guardian.pid].some(p=>[original.writer.pid,original.guardian.pid].includes(p)))return false;
     try{await verifyInstalledRelease(version,child.pid,3000,{businessOnly:true});return true;}catch{return false;}
    },'Automatic full-outage recovery unavailable',90000);
    assert.equal(assertNoUnsettledIdlePublication(runtime),true);
    assert.equal(inspectDesktopRestartCheckpoint(loc,project,version).phase,'idle');
   }finally{await admin.end();}
   // The original operator session must survive an ordinary reconnect.
   assert.ok(token);
   assert.equal((await request('/api/transactions','POST',invoice)).id,prior.id);
   const next=await request('/api/transactions','POST',{...invoice,requestId:randomUUID()});
   assert.notEqual(next.id,prior.id);
   const reader=createClient();
   try{
    await reader.connect();
    assert.equal(Number((await reader.query('SELECT quantity FROM products WHERE id=$1',[product.id])).rows[0].quantity),6);
    assert.equal(Number((await reader.query('SELECT credit_balance FROM customers WHERE id=$1',[customer.id])).rows[0].credit_balance),Number(prior.total)+Number(next.total));
    assert.equal(Number((await reader.query('SELECT count(*) FROM sales_transactions WHERE id IN ($1,$2)',[prior.id,next.id])).rows[0].count),2);
   }finally{await reader.end();}
   console.log('Both Windows sessions replaced with original billing intact, replay deduplicated and new sale verified.');
   const edit={...product,quantity:9,expectedStockQuantity:6,reason:'Verified post-outage adjustment'};
   assert.equal((await request('/api/products/'+product.id,'PUT',edit)).quantity,9);
   await request('/api/products/'+product.id,'PUT',edit,409);
   assert.equal((await request('/api/customers/'+customer.id+'/credit','PUT',{creditLimit:110000})).creditLimit,110000);
   const supplier=await request('/api/suppliers','POST',{name:'Reconnected supplier '+suffix});
   const verify=createClient();
   try{
    await verify.connect();
    assert.equal(Number((await verify.query('SELECT quantity FROM products WHERE id=$1',[product.id])).rows[0].quantity),9);
    const edits=await verify.query("SELECT quantity FROM stock_logs WHERE product_id=$1 AND type='Stock Adjust'",[product.id]);
    assert.equal(edits.rowCount,1);assert.equal(Number(edits.rows[0].quantity),3);
    assert.equal(Number((await verify.query('SELECT credit_limit FROM customers WHERE id=$1',[customer.id])).rows[0].credit_limit),110000);
    assert.equal((await verify.query('SELECT id FROM suppliers WHERE id=$1 AND shop_id=$2',[supplier.id,shopId])).rowCount,1);
   }finally{await verify.end();}
   console.log('Original operator resumed stock editing, customer credit settings and supplier entry without restarting.');
  }else{
  let observed,lastReady;
  await until(async()=>{
   try{
    const r=await fetch('http://127.0.0.1:3000/api/ready',{signal:AbortSignal.timeout(5000)});
    const body=await r.json();
    const next={status:r.status,database:body.database,review:body.automaticOutageReviewInProgress===true,observed:body.returnedDatabaseObservedAfterIdleOutage===true};
    if(JSON.stringify(next)!==JSON.stringify(lastReady)){lastReady=next;console.log('Full-outage readiness:',JSON.stringify(next));}
    if(r.status!==503||body.database!=='recovery-required'||body.returnedDatabaseObservedAfterIdleOutage!==true)return false;
    const name=fs.readdirSync(runtime).find(n=>/^full-outage-observation-[a-f0-9]{64}-[a-f0-9-]{36}\.json$/.test(n));
    if(!name)return false;
    observed=JSON.parse(readDesktopEvidence(path.join(runtime,name)).raw);
    return true;
   }catch{return false;}
  },'Native full outage protected observation did not complete',180000);
  assert.equal(observed.projectionBaselineDigest,baseline.digest);
  assert.equal(observed.preOutageProjectionMatched,true);
  assert.equal(observed.publicTableBaselineStatus,'matched');
  assert.equal(observed.catalogBaselineStatus,'matched');
  assert.equal(observed.continuousWitnessVerified,false);
  for(const k of ['startupAllowed','recoveryAllowed','operationalReady','businessTrafficAllowed','automaticReplayAllowed','accountingVerified'])assert.equal(observed[k],false);
  assert.equal(fs.existsSync(marker),true);
  assert.equal(fs.readdirSync(runtime).filter(n=>/^idle-publication-/.test(n)).length,0);
  assert.throws(()=>inspectDesktopRestartCheckpoint(loc,project,version),/publication|recovery|incident/i);
  const reader=createClient();
  try{
   await reader.connect();
   assert.equal(Number((await reader.query('SELECT quantity FROM products WHERE id=$1',[product.id])).rows[0].quantity),8);
   assert.equal(Number((await reader.query('SELECT count(*) FROM sales_transactions WHERE id=$1',[prior.id])).rows[0].count),1);
  }finally{await reader.end();}
  console.log('Actual compiled Windows full outage review matched a real pre-outage baseline; original invoice, stock and recovery hold retained.');
  }
 }else{
 await recover(version,1);
 // Previous login may be reconstructed from durable session state. Sign
 // in explicitly rather than assuming an in-memory token survived.
 token=(await request('/api/auth/login','POST',{email,password,shopId})).token;assert.ok(token);
 assert.equal((await request('/api/transactions','POST',invoice)).id,prior.id);
 const next=await request('/api/transactions','POST',{...invoice,requestId:randomUUID()});
 assert.notEqual(next.id,prior.id);
 await recover(version,2);
 token=(await request('/api/auth/login','POST',{email,password,shopId})).token;assert.ok(token);
 const reader=createClient();
 try{
  await reader.connect();
  assert.equal(Number((await reader.query('SELECT quantity FROM products WHERE id=$1',[product.id])).rows[0].quantity),6);
  assert.equal(Number((await reader.query('SELECT credit_balance FROM customers WHERE id=$1',[customer.id])).rows[0].credit_balance),Number(prior.total)+Number(next.total));
  assert.equal(Number((await reader.query('SELECT count(*) FROM sales_transactions WHERE id IN ($1,$2)',[prior.id,next.id])).rows[0].count),2);
  assert.equal(Number((await reader.query("SELECT quantity FROM products WHERE id='writer-loss-ci-product'")).rows[0].quantity),8);
 }finally{await reader.end();}
 await request('/api/auth/logout','POST');token=undefined;
 console.log('Two actual same-process live recovery publications, subsequent billing, duplicate rejection, customer credit and stock preservation passed in disposable build.');
 // Actual process interruption at the narrowest remaining release boundary.
 const crashAdmin=createClient(conn.replace('/hardware_pos_ars','/postgres'));
 try{
  await crashAdmin.connect();
  let original;
  await until(async()=>{
   try{if(inspectDesktopRestartCheckpoint(loc,project,version).phase!=='idle')return false;}catch{return false;}
   original=await pair(crashAdmin);return !!original;
  },'Third settled session unavailable');
  assert.equal((await crashAdmin.query('SELECT pg_terminate_backend($1::integer) AS terminated',[original.writer.pid])).rows[0].terminated,true);
 }finally{await crashAdmin.end();}
 const crashCode=await Promise.race([exited,delay(120000,undefined,{ref:false}).then(()=>{throw Error('Publication interruption did not reach injected boundary: '+logs);})]);
 assert.equal(crashCode,91,'Unexpected failure before exact publication boundary: '+logs);
 const interrupted=fs.readdirSync(runtime).filter(n=>/^idle-publication-[a-f0-9]{64}$/.test(n)&&!seen.has(n));
 assert.equal(interrupted.length,1);
 const archive=path.join(runtime,interrupted[0]);
 assert.equal(JSON.parse(fs.readFileSync(checkpoint,'utf8')).phase,'idle');
 assert.equal(fs.existsSync(marker),false);
 assert.equal(fs.existsSync(path.join(runtime,'.ars-writer-recovery-pending.json')),false);
 assert.equal(fs.existsSync(path.join(archive,'publication-completed.json')),true);
 assert.equal(fs.existsSync(path.join(archive,'publication-settled.json')),false);
 assert.throws(()=>assertNoUnsettledIdlePublication(runtime),/Startup blocked/);
 assert.throws(()=>inspectDesktopRestartCheckpoint(loc,project,version),/publication|recovery|incident/i);
 const retained=[checkpoint,record,...fs.readdirSync(archive).map(n=>path.join(archive,n))];
 const hashes=retained.map(fileDigest);
 // Direct executable startup must also fail; the existing desktop record
 // is retained unchanged, never replaced with the new child PID.
 logs='';launch();
 const blocked=await Promise.race([exited,delay(30000,undefined,{ref:false}).then(()=>{throw Error('Interrupted publication did not block restart: '+logs);})]);
 assert.equal(blocked,1);
 assert.match(logs,/Unresolved idle publication evidence/);
 assert.deepEqual(retained.map(fileDigest),hashes);
 assert.equal(fs.existsSync(path.join(archive,'publication-settled.json')),false);
 const afterCrash=createClient();
 try{
  await afterCrash.connect();
  assert.equal(Number((await afterCrash.query('SELECT quantity FROM products WHERE id=$1',[product.id])).rows[0].quantity),6);
  assert.equal(Number((await afterCrash.query('SELECT credit_balance FROM customers WHERE id=$1',[customer.id])).rows[0].credit_balance),Number(prior.total)+Number(next.total));
  assert.equal(Number((await afterCrash.query('SELECT count(*) FROM sales_transactions WHERE id IN ($1,$2)',[prior.id,next.id])).rows[0].count),2);
 }finally{await afterCrash.end();}
 console.log('Actual compiled process interruption after idle checkpoint and before durable settlement: direct restart rejected, original evidence and billing records preserved.');
 }
}finally{
 if(child){if(child.exitCode===null&&child.signalCode===null)child.kill();await exited;}
 assert.equal(fileDigest(original),originalDigest);
 assert.equal(fileDigest(policyPath),policyDigest);
 fs.rmSync(project,{recursive:true,force:true});
}
