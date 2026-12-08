// Bound database portion of the installed native host.
// Only the registered local installed cluster is accepted; no database
// creation, privilege changes, session termination or restoration.
import {readFile,lstat,realpath,open} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {resolveWindowsMaintenanceDatabase} from './windows-maintenance-database-config.mjs';
const samePath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const digest=raw=>createHash('sha256').update(raw).digest('hex');
const keys=['database','databaseOid','systemIdentifier','volume','port'];
export function validateInstalledDatabaseBinding(platform,b){
 if(!['win32','linux'].includes(platform)||b?.schema!==1||b.activationAllowed!==false||b.database!=='hardware_pos_ars'||typeof b.databaseOid!=='string'||!/^\d{1,10}$/.test(b.databaseOid)||typeof b.systemIdentifier!=='string'||!/^\d{1,20}$/.test(b.systemIdentifier)||String(b.port)!==(platform==='win32'?'5433':'5434')||b.volume!==(platform==='win32'?'ars-windows-pilot_pilot_pgdata':'ars-mint_data'))throw Error('Registered installed database binding required.');
 if(platform==='win32'&&(b.project!=='ars-windows-pilot'||typeof b.context!=='string'||!b.context||typeof b.endpoint!=='string'||!b.endpoint.startsWith('npipe://')))throw Error('Invalid registered Windows database context.');
 return Object.freeze(Object.fromEntries([...keys,...(platform==='win32'?['project','context','endpoint']:[])].map(k=>[k,b[k]])));
}
export function installedDatabaseConnection(platform,config){
 if(!config||typeof config.DATABASE_URL!=='string')throw Error('Permanent installed database configuration required.');
 if(platform==='win32'){
  const result=resolveWindowsMaintenanceDatabase(config);
  if(result.pilot!==true||result.database!=='hardware_pos_ars'||result.host!=='127.0.0.1')throw Error('Registered Windows pilot database required.');
  return result.connection;
 }
 if(platform!=='linux')throw Error('Unsupported installed database platform.');
 let u;
 try{u=new URL(config.DATABASE_URL);}catch{throw Error('Invalid permanent database URL.');}
 if(!['postgres:','postgresql:'].includes(u.protocol)||u.hostname!=='127.0.0.1'||u.port!=='5434'||u.pathname!=='/hardware_pos_ars'||u.username!=='ars'||!u.password||u.search||u.hash)throw Error('Registered Mint database endpoint required.');
 const password=decodeURIComponent(u.password);
 if(!password||password.includes('\0'))throw Error('Invalid installed credentials.');
 return Object.freeze({host:'127.0.0.1',port:5434,database:'hardware_pos_ars',user:'ars',password,ssl:false,connectionTimeoutMillis:5000,query_timeout:15000,keepAlive:true});
}
async function snapshot(path){
 const st=await lstat(path);
 if(!st.isFile()||st.size<1||st.size>65536||!samePath(await realpath(path),path))throw Error('Invalid installed configuration evidence.');
 const fd=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 try{
  const raw=await fd.readFile();
  const same=s=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>s[k]===st[k]);
  if(raw.length!==st.size||!same(await fd.stat())||!same(await lstat(path)))throw Error('Installed configuration changed.');
  return {raw,digest:digest(raw)};
 }finally{await fd.close();}
}
export async function createInstalledDatabaseHost({loc,native,Client,parseEnv}={}){
 if(!loc||!isAbsolute(loc.runtime||'')||!isAbsolute(loc.control||'')||typeof native?.observeNativeDatabase!=='function'||typeof native?.assertMutex!=='function'||typeof Client!=='function'||typeof parseEnv!=='function')throw Error('Trusted installed database host required.');
 const bindingPath=join(loc.control,'database-binding.json'),configPath=join(loc.runtime,'.env.local');
 const binding=await snapshot(bindingPath),configFile=await snapshot(configPath);
 const registered=validateInstalledDatabaseBinding(loc.platform,JSON.parse(binding.raw.toString('utf8').replace(/^\uFEFF/,'')));
 const config=parseEnv(configFile.raw);
 const connection=installedDatabaseConnection(loc.platform,config);
 const expected=Object.freeze(Object.fromEntries(keys.slice(0,3).map(k=>[k,registered[k]])));
 const unchanged=async()=>{
  if((await snapshot(bindingPath)).digest!==binding.digest||(await snapshot(configPath)).digest!==configFile.digest)throw Error('Permanent database binding changed.');
 };
 const createClient=()=>new Client({...connection});
 const identity=async c=>{
  const q=await c.query("SELECT current_database() AS database, system_identifier::text AS \"systemIdentifier\", (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_control_system()");
  if(q.rows?.length!==1||Object.keys(expected).some(k=>q.rows[0][k]!==expected[k]))throw Error('Installed PostgreSQL identity mismatch.');
 };
 async function observe(work){
  await unchanged();
  const c=createClient();
  try{await c.connect();await identity(c);const result=await work(c);await identity(c);await unchanged();return result;}
  finally{await c.end().catch(()=>{});}
 }
 return Object.freeze({
  expected,createClient,
  async assertConfiguration(){await unchanged();return true;},
  async verifyDatabase(){
   if(await native.assertMutex()!==true)throw Error('Native database observation requires the update mutex.');
   await unchanged();
   const actual=await native.observeNativeDatabase();
   if(actual?.schema!==1||actual.activationAllowed!==false||Object.keys(registered).some(k=>String(actual[k])!==String(registered[k])))throw Error('Native Docker database binding mismatch.');
   await observe(async()=>true);
   if(await native.assertMutex()!==true)throw Error('Native database observation mutex lost.');
   return true;
  },
  async observeSession(pid){
   if(!Number.isSafeInteger(pid)||pid<1)throw Error('Invalid protected session identifier.');
   return observe(async c=>{
    const q=await c.query("SELECT pid, backend_start::text AS started, datname AS database, (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_stat_activity WHERE pid=$1 AND datname=current_database() AND backend_type='client backend'",[pid]);
    const v=q.rows?.[0];if(q.rows?.length!==1||v.pid!==pid||typeof v.started!=='string'||v.database!==expected.database||v.databaseOid!==expected.databaseOid)throw Error('Protected database session unavailable.');
    return Object.freeze({...v,systemIdentifier:expected.systemIdentifier});
   });
  },
  async environmentForRelease(){
   await unchanged();
   // Preserve ordinary platform paths, but never inherit Node injection or
   // stale database, recovery or private IPC environment values.
   const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR|HOME|USER|LOGNAME|USERPROFILE|LOCALAPPDATA|APPDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|COMSPEC|PATHEXT|LANG|LC_[A-Z_]+)$/i.test(k)));
   for(const [k,v] of Object.entries(config))if(!/^(NODE_|ARS_INSTALLED_|ARS_CI_|ARS_INCIDENT_|ARS_REPAIR_|ARS_CLOUD_PROTECTED_STARTUP$|ARS_CLOUD_RECOVERY_ID$|ARS_CLOUD_STARTUP_REVISION$|ARS_RUNTIME_ROOT$|ARS_DESKTOP_SHUTDOWN_|PORT$|ARS_LISTEN_HOST$|NODE_ENV$|PATH$|DOCKER_)/i.test(k)&&typeof v==='string')env[k]=v;
   return {...env,DATABASE_URL:config.DATABASE_URL,NODE_ENV:'production',PORT:'3000',ARS_LISTEN_HOST:'127.0.0.1',ARS_RUNTIME_ROOT:loc.runtime};
  }
 });
}
