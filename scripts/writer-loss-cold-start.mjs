// Incident-specific cold-start authorization. No fallback to an unverified
// startup. The compiled recovery policy gates both creation and consumption.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {assertMaintenanceOwner} from './database-handoff-gate.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {fingerprintPublicTables} from './uninstall-table-fingerprints.mjs';
import {writerLossClosureEnabled,writerLossClosureBlocker} from './writer-loss-closure-policy.mjs';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const hash=v=>createHash('sha256').update(v).digest('hex');
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
const dbKeys=['database','systemIdentifier','databaseOid'];
const coldName='.ars-writer-cold-start.json',pendingName='.ars-writer-restart-pending.json';
const otherMarkers=['.ars-writer-loss.json','.ars-writer-drain.json','.ars-writer-drain-request.json','.ars-writer-recovery-pending.json',pendingName];
function exists(p){try{fs.lstatSync(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
function read(p,max=65536){
 const st=fs.lstatSync(p);
 if(!path.isAbsolute(p)||!same(fs.realpathSync(p),p)||!st.isFile()||st.size<1||st.size>max)throw Error('Invalid cold-start evidence.');
 const fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
 try{const raw=fs.readFileSync(fd);if(raw.length!==st.size||!stable(st,fs.fstatSync(fd))||!stable(st,fs.lstatSync(p)))throw Error('Cold-start evidence changed.');return {raw,digest:hash(raw),record:()=>JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''))};}finally{fs.closeSync(fd);}
}
function syncDir(p){if(process.platform!=='win32'){const fd=fs.openSync(p,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}}
function retain(p,raw){
 const fd=fs.openSync(p,'wx',0o600);
 try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 syncDir(path.dirname(p));if(!read(p).raw.equals(raw))throw Error('Cold-start evidence not retained.');
}
const bytes=r=>Buffer.from(JSON.stringify(r)+'\n');
const policy=()=>{if(!writerLossClosureEnabled)throw Error(writerLossClosureBlocker);};
export function matchesColdStart(c,a,p){
 return c?.schema===1&&c.kind==='writer-loss-cold-start'&&c.businessTrafficAllowed===false&&c.operationalReady===false&&c.incidentDigest===a?.binding?.incidentDigest&&c.releaseDigest===a.binding.releaseDigest&&c.serverDigest===a.serverDigest&&c.version===a.version&&same(c.project,a.project)&&c.authorizationDigest===p?.authorizationDigest&&c.pendingDigest===p.pendingDigest&&c.reviewDigest===p.reviewDigest&&c.attemptDigest===p.attemptDigest&&c.tableSetDigest===p.tableSetDigest&&c.tableCount===p.tableCount&&Number.isSafeInteger(c.tableCount)&&c.tableCount>0&&c.backupInventoryDigest===a.binding.finalBackupDigest&&dbKeys.every(k=>c.database?.[k]===a.binding.database[k]&&c.database[k]===p.database?.[k])&&p.kind==='writer-loss-operational-activation-prepared'&&p.incidentDigest===c.incidentDigest&&p.release?.digest===c.releaseDigest&&p.release?.serverDigest===c.serverDigest&&p.release?.version===c.version&&same(p.release?.project,c.project)&&p.childExited===true&&p.writerReclaimed===true&&p.operationalReady===false&&p.startupAllowed===false&&p.recoveryAllowed===false&&[c.incidentDigest,c.releaseDigest,c.serverDigest,c.authorizationDigest,c.pendingDigest,c.reviewDigest,c.attemptDigest,c.tableSetDigest,c.backupInventoryDigest,c.preparedDigest,c.configurationDigest,c.databaseBindingDigest].every(hex);
}
export async function authorizeRecoveryColdStart(loc,pending,authorization,prepared,scope,assertProtected){
 policy();
 const check=async()=>{if(scope.signal.aborted||await scope.assertActive()!==true||await assertProtected()!==true||scope.signal.aborted)throw Error('Cold-start protection lost.');};
 await check();pending.assertCurrent();
 const a=pending.record,p=read(path.join(pending.folder,'operational-activation-prepared.json')),marker=path.join(loc.runtime,pendingName),saved=read(marker);
 if(authorization.authorizationDigest!==prepared.authorizationDigest||saved.digest!==pending.pendingDigest||!p.raw.equals(bytes(prepared)))throw Error('Prepared authorization changed.');
 const cold={schema:1,kind:'writer-loss-cold-start',incidentDigest:authorization.incidentDigest,authorizationDigest:authorization.authorizationDigest,pendingDigest:saved.digest,preparedDigest:p.digest,releaseDigest:a.binding.releaseDigest,serverDigest:a.serverDigest,project:a.project,version:a.version,database:a.binding.database,reviewDigest:prepared.reviewDigest,attemptDigest:prepared.attemptDigest,tableSetDigest:prepared.tableSetDigest,tableCount:prepared.tableCount,backupInventoryDigest:a.binding.finalBackupDigest,configurationDigest:read(path.join(loc.runtime,'.env.local')).digest,databaseBindingDigest:read(path.join(loc.control,'database-binding.json')).digest,businessTrafficAllowed:false,operationalReady:false};
 if(!matchesColdStart(cold,a,prepared))throw Error('Invalid cold-start binding.');
 retain(path.join(pending.folder,'archived-restart-pending.json'),saved.raw);
 const live=path.join(loc.runtime,coldName),raw=bytes(cold);
 retain(live,raw);
 await check();pending.assertCurrent();
 if(!read(live).raw.equals(raw)||!read(marker).raw.equals(saved.raw)||read(path.join(pending.folder,'operational-activation-prepared.json')).digest!==p.digest)throw Error('Cold-start marker changed.');
 fs.unlinkSync(marker);syncDir(loc.runtime);
 return {coldStartAuthorizationDigest:hash(raw),operationalReady:false};
}
function snapshot(loc){
 const marker=path.join(loc.runtime,coldName),saved=read(marker),c=saved.record();
 if(otherMarkers.some(n=>exists(path.join(loc.runtime,n)))||!hex(c.incidentDigest)||!hex(c.authorizationDigest)||!hex(c.attemptDigest))throw Error('Unresolved recovery evidence.');
 const folder=path.join(loc.runtime,'writer-loss-closed',c.incidentDigest),a=read(path.join(folder,'restart-authorization.json')),p=read(path.join(folder,'operational-activation-prepared.json')),archived=read(path.join(folder,'archived-restart-pending.json'));
 if(a.digest!==c.authorizationDigest||p.digest!==c.preparedDigest||archived.digest!==c.pendingDigest||!matchesColdStart(c,a.record(),p.record())||read(path.join(loc.runtime,'.env.local')).digest!==c.configurationDigest||read(path.join(loc.control,'database-binding.json')).digest!==c.databaseBindingDigest)throw Error('Cold-start authorization changed.');
 const ar=a.record(),decision=read(path.join(folder,'closure-decision.json'));
 if(decision.digest!==ar.decisionDigest||decision.record().kind!=='writer-loss-closure-decision')throw Error('Closure decision changed.');
 const files=decision.record().files;
 if(!files||typeof files!=='object'||Object.keys(files).length<7||Object.entries(files).some(([n,d])=>!/^\.ars-[a-z-]+\.json$/.test(n)||!hex(d)||read(path.join(folder,n)).digest!==d))throw Error('Archived incident changed.');
 const ref=ar.protectedReview;
 if(!ref||!/^protected-review-[a-f0-9-]{36}\.json$/.test(ref.name??'')||ref.digest!==c.reviewDigest||read(path.join(loc.runtime,'writer-loss-evidence',c.incidentDigest,ref.name)).digest!==c.reviewDigest)throw Error('Review observation changed.');
 if(read(path.join(folder,'startup-preflight-'+c.attemptDigest+'.json')).digest!==p.record().preflightDigest)throw Error('Preflight receipt changed.');
 return {marker,saved,c,folder};
}
export function captureRecoveryColdStart(loc,{project,runtime,version,serverPath,pid}){
 const marker=path.join(loc.runtime,coldName);
 if(!exists(marker))return null;
 policy();
 const s=snapshot(loc),c=s.c;
 if(!same(fs.realpathSync(project),c.project)||version!==c.version||!same(serverPath,path.join(c.project,'dist','server.cjs'))||read(serverPath,256*1024*1024).digest!==c.serverDigest||!Number.isSafeInteger(pid)||pid<1)throw Error('Cold-start executable differs.');
 if(!same(fs.realpathSync(runtime),loc.runtime)&&(loc.platform!=='linux'||['.env.local','uploads','backups'].some(n=>!same(fs.realpathSync(path.join(project,n)),path.join(loc.runtime,n)))))throw Error('Cold-start runtime differs.');
 const attempt=path.join(s.folder,'cold-start-attempt.json'),initialized=path.join(s.folder,'cold-start-initialized.json'),result=path.join(s.folder,'restart-result.json');
 if([attempt,initialized,result].some(exists))throw Error('Interrupted cold startup requires independent review.');
 const assertCurrent=()=>{if(snapshot(loc).saved.digest!==s.saved.digest)throw Error('Cold-start binding changed.');return true;};
 let attemptDigest;
 return Object.freeze({record:Object.freeze(c),assertCurrent,
  begin(){
   assertCurrent();
   const raw=bytes({schema:1,kind:'writer-loss-cold-start-attempt',coldStartDigest:s.saved.digest,processId:pid,recordedAt:new Date().toISOString(),businessTrafficAllowed:false});
   retain(attempt,raw);attemptDigest=hash(raw);assertCurrent();
  },
  recordInitialized(actualPid){
   assertCurrent();
   if(actualPid!==pid||!attemptDigest||read(attempt).digest!==attemptDigest)throw Error('Cold-start attempt mismatch.');
   retain(initialized,bytes({schema:1,kind:'writer-loss-cold-start-initialized',coldStartDigest:s.saved.digest,attemptDigest,processId:pid,version:c.version,releaseDigest:c.releaseDigest,businessTrafficAllowed:false,recordedAt:new Date().toISOString()}));
   assertCurrent();
  },
  businessReleased(actualPid){
   if(exists(marker)||actualPid!==pid||!attemptDigest)return false;
   if(otherMarkers.some(n=>exists(path.join(loc.runtime,n))))return false;
   const v=read(result).record(),i=read(initialized);
   return v.kind==='writer-loss-restart-result'&&v.coldStartDigest===s.saved.digest&&v.initializedDigest===i.digest&&v.processId===pid&&v.version===c.version&&v.releaseDigest===c.releaseDigest&&v.authorizationDigest===c.authorizationDigest&&v.readinessObserved===true&&v.liveRestorePerformed===false;
  }
 });
}
export async function verifyRecoveryColdStartDatabase(client,start,healthy){
 const owner=await assertMaintenanceOwner(client),controller=new AbortController();
 const check=async()=>{if(!healthy())throw Error('Cold-start database session lost.');await assertMaintenanceOwner(client,owner);start.assertCurrent();};
 await check();
 await withMaintenanceTableFence(client,{owner,signal:controller.signal,assertActive:check},async fence=>{
  const q=await client.query("SELECT current_database() AS database,system_identifier::text AS \"systemIdentifier\",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_control_system()");
  if(q.rows.length!==1||dbKeys.some(k=>q.rows[0][k]!==start.record.database[k]))throw Error('Cold-start database differs.');
  const tables=await fingerprintPublicTables(client),entries=Object.entries(tables).sort(([a],[b])=>a<b?-1:a>b?1:0);
  if(entries.length!==start.record.tableCount||hash(JSON.stringify(entries))!==start.record.tableSetDigest)throw Error('Reviewed database changed before cold startup.');
  await fence.assertActive();start.begin();await fence.assertActive();
 });
 await check();
}
export async function completeRecoveryColdStart(loc,authorization,ready,assertMutex){
 policy();
 if(await assertMutex()!==true||ready?.verified!==true||!Number.isSafeInteger(ready.pid)||ready.pid<1||ready.pid===authorization.previousPid)throw Error('Native readiness unavailable.');
 const s=snapshot(loc),c=s.c,attempt=read(path.join(s.folder,'cold-start-attempt.json')),initialized=read(path.join(s.folder,'cold-start-initialized.json')),a=attempt.record(),i=initialized.record();
 if(c.incidentDigest!==authorization.incidentDigest||c.authorizationDigest!==authorization.authorizationDigest||c.releaseDigest!==ready.digest||c.version!==ready.version||a.kind!=='writer-loss-cold-start-attempt'||a.coldStartDigest!==s.saved.digest||a.processId!==ready.pid||a.businessTrafficAllowed!==false||i.kind!=='writer-loss-cold-start-initialized'||i.coldStartDigest!==s.saved.digest||i.attemptDigest!==attempt.digest||i.processId!==ready.pid||i.releaseDigest!==ready.digest||i.version!==ready.version||i.businessTrafficAllowed!==false)throw Error('Initialized process differs.');
 const result={schema:1,kind:'writer-loss-restart-result',incidentDigest:c.incidentDigest,authorizationDigest:c.authorizationDigest,coldStartDigest:s.saved.digest,initializedDigest:initialized.digest,releaseDigest:c.releaseDigest,version:c.version,processId:ready.pid,recordedAt:new Date().toISOString(),readinessObserved:true,liveRestorePerformed:false};
 const target=path.join(s.folder,'restart-result.json'),raw=bytes(result);
 retain(target,raw);
 if(await assertMutex()!==true||snapshot(loc).saved.digest!==s.saved.digest||read(path.join(s.folder,'cold-start-initialized.json')).digest!==initialized.digest||!read(target).raw.equals(raw))throw Error('Cold-start acknowledgement changed.');
 fs.unlinkSync(s.marker);syncDir(loc.runtime);return result;
}
