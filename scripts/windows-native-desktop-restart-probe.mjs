// Disposable native Windows CI only. Never connect to the installed shop DB.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import http from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {Client} from 'pg';
import {checkpointName,inspectDesktopRestartCheckpoint} from './windows-desktop-session-checkpoint.mjs';
import {reviewDesktopRestartUnderProtection} from './windows-desktop-restart-protection.mjs';
import {verifyInstalledRelease} from './verify-installed-release-readiness.mjs';
const env=process.env;
if(process.platform!=='win32'||env.GITHUB_ACTIONS!=='true'||env.RUNNER_ENVIRONMENT!=='github-hosted'||env.RUNNER_OS!=='Windows'||process.argv.length!==4)throw Error('Disposable Windows CI only.');
const project=fs.realpathSync(process.argv[2]),root=fs.realpathSync(process.argv[3]),relative=path.relative(root,project);
if(!root.startsWith(fs.realpathSync(env.RUNNER_TEMP)+path.sep)||!path.basename(root).startsWith('ars-native-smoke-')||relative!=='app')throw Error('Unexpected native CI fixture location.');
const conn='postgresql://restore_admin@127.0.0.1:55433/hardware_pos_ars';
const createClient=()=>new Client({connectionString:conn,connectionTimeoutMillis:5000,query_timeout:15000});
const admin=()=>new Client({connectionString:conn.replace('/hardware_pos_ars','/postgres'),connectionTimeoutMillis:5000,query_timeout:15000});
const local=path.join(root,'desktop-reboot-local'),state=path.join(local,'RS Nextward','ARS Distributor'),control=path.join(state,'desktop-control'),runtime=path.join(state,'runtime'),loc={platform:'win32',state,control,runtime};
for(const p of [control,path.join(runtime,'uploads'),path.join(runtime,'backups')])fs.mkdirSync(p,{recursive:true});
const sha=raw=>createHash('sha256').update(raw).digest('hex');
const write=(p,r)=>{const raw=JSON.stringify(r);fs.writeFileSync(p,raw,{flag:'wx'});return sha(raw);};
const client=createClient();
let db;
try{
 await client.connect();
 db=(await client.query("SELECT current_database() AS database,system_identifier::text AS \"systemIdentifier\",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_control_system()")).rows[0];
 assert.equal(db.database,'hardware_pos_ars');
 assert.equal((await client.query("SELECT count(*)::int AS count FROM pg_tables WHERE schemaname='public'")).rows[0].count,0);
}finally{await client.end();}
const databaseBindingDigest=write(path.join(control,'database-binding.json'),{schema:1,activationAllowed:false,...db,port:5433,volume:'ars-windows-pilot_pilot_pgdata',project:'ars-windows-pilot',context:'ci-only',endpoint:'npipe://ci-only'});
const desktopSid='S-1-5-21-123';
const installationIdentityDigest=write(path.join(state,'installation-identity.json'),{schema:1,kind:'windows-installation-identity-observation',installation:project,desktopSid,runtimeExcluded:true,applicationRemovalAllowed:false,databaseDeletionAllowed:false});
write(path.join(state,'runtime-registration.json'),{schema:1,kind:'windows-fresh-runtime-registration',project,runtime,desktopSid,originalConfigurationRetained:true,activationAllowed:false,databaseBindingDigest,installationIdentityDigest});
const jwt=randomUUID()+randomUUID();
fs.writeFileSync(path.join(runtime,'.env.local'),'DATABASE_URL='+conn+'\nJWT_SECRET='+jwt+'\n');
const version=JSON.parse(fs.readFileSync(path.join(project,'package.json'),'utf8')).version;
const inspect=()=>inspectDesktopRestartCheckpoint(loc,project,version);
const record=path.join(control,'instance.json');
let child,exited,logs='',pendingRequest;
async function until(check,message){
 for(let n=0;n<180;n++){
  if(await check())return;
  await delay(250);
 }
 throw Error(message);
}
async function start(){
 const pipe='ars-pos-'+randomUUID().replaceAll('-',''),secret=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
 const base=Object.fromEntries(Object.entries(env).filter(([k])=>/^(SYSTEMROOT|WINDIR|SYSTEMDRIVE|PATH|TEMP|TMP|USERPROFILE|HOME|COMSPEC|PATHEXT|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMDATA)$/i.test(k)));
 child=spawn(process.execPath,[path.join(project,'dist','server.cjs')],{cwd:project,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...base,LOCALAPPDATA:local,APPDATA:local,ARS_RUNTIME_ROOT:runtime,NODE_ENV:'production',PORT:'3000',ARS_LISTEN_HOST:'127.0.0.1',DATABASE_URL:conn,JWT_SECRET:jwt,ARS_DESKTOP_SHUTDOWN_PIPE:'\\\\.\\pipe\\'+pipe,ARS_DESKTOP_SHUTDOWN_SECRET:secret}});
 exited=new Promise(resolve=>child.once('exit',resolve));
 child.on('error',e=>{logs+=e.message;});
 for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{logs=(logs+b).slice(-12000);});
 write(record,{schema:1,project,pid:child.pid,pipe,startedUtc:'638000000000000000',protectedSecret:'ci-only'});
 await until(async()=>{
  if(child.exitCode!==null||child.signalCode!==null)throw Error('Native checkpoint server exited: '+logs);
  try{await verifyInstalledRelease(version,child.pid,3000,{businessOnly:true});return true;}catch{return false;}
 },'Native checkpoint server not ready: '+logs);
 await until(()=>{try{return inspect().phase==='idle';}catch{return false;}},'No idle checkpoint: '+logs);
 return path.join(control,checkpointName(pipe));
}
async function stopSynthetic(){
 if(child.exitCode===null&&child.signalCode===null)child.kill();
 await exited;
 child=null;
 const observer=admin();
 try{
  await observer.connect();
  await until(async()=>((await observer.query("SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname='hardware_pos_ars' AND backend_type='client backend'")).rows[0].count===0),'Old fixture PostgreSQL sessions still active.');
 }finally{await observer.end();}
}
try{
 const firstFile=await start(),first=inspect();
 assert.equal(first.phase,'idle');
 // Terminate only our disposable child; this deliberately models abrupt
 // loss of the app process without pretending CI rebooted Windows.
 await stopSynthetic();
 const verified=await reviewDesktopRestartUnderProtection(createClient(),loc,project,version);
 assert.deepEqual(verified,first);
 const observer=createClient();
 try{await observer.connect();await assert.rejects(reviewDesktopRestartUnderProtection(createClient(),loc,project,version),/Other database clients/);}
 finally{await observer.end();}
 fs.renameSync(record,path.join(control,'ci-retained-instance.json'));
 const secondFile=await start();
 assert.notEqual(secondFile,firstFile);
 // Keep an admitted API request incomplete, with a partial request body.
 // The production middleware must publish busy before parsing the body.
 pendingRequest=http.request({hostname:'127.0.0.1',port:3000,path:'/api/login',method:'POST',headers:{'Content-Type':'application/json','Content-Length':128}});
 pendingRequest.on('error',()=>{});
 pendingRequest.write('{');
 await until(()=>JSON.parse(fs.readFileSync(secondFile,'utf8')).phase==='busy','Admitted API request did not persist busy evidence.');
 await stopSynthetic();
 pendingRequest.destroy();pendingRequest=null;
 assert.throws(inspect,/not proven settled/);
 assert.equal(JSON.parse(fs.readFileSync(secondFile,'utf8')).phase,'busy');
 assert.equal(fs.existsSync(record),true);
 console.log('Native compiled Windows desktop: idle process loss verified under actual PostgreSQL exclusion; incomplete API request retained and restart rejected.');
}finally{
 pendingRequest?.destroy();
 if(child)await stopSynthetic();
}
