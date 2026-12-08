// Private readiness-only startup. The original CI fixture is kept separate.
// Installed mode additionally requires bound retained maintenance evidence.
import type { Client } from 'pg';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { captureInstalledStartupEvidence, installedStartupLocations } from '../scripts/installed-startup-evidence.mjs';
import {captureWriterRecoveryStartupEvidence} from '../scripts/writer-loss-protected-startup.mjs';
import {captureRepairStartupEvidence} from '../scripts/windows-repair-startup-evidence.mjs';
import {captureCloudStartupEvidence} from '../scripts/windows-cloud-startup-evidence.mjs';
import {windowsRepairExecutionEnabled,windowsRepairExecutionBlocker} from '../scripts/windows-repair-startup-policy.mjs';
let installedEvidence: ReturnType<typeof captureInstalledStartupEvidence>|ReturnType<typeof captureWriterRecoveryStartupEvidence>|ReturnType<typeof captureRepairStartupEvidence>|ReturnType<typeof captureCloudStartupEvidence>|null=null;
const repairHandoffRequested=()=>process.env.ARS_REPAIR_PROTECTED_STARTUP==='1';
const cloudHandoffRequested=()=>process.env.ARS_CLOUD_PROTECTED_STARTUP==='1';
export function incidentHandoffRequested(){return process.env.ARS_INCIDENT_PROTECTED_STARTUP==='1';}
export function assertIncidentStartupStillBound(){if(!incidentHandoffRequested()||!installedEvidence)throw Error('Incident startup evidence unavailable.');installedEvidence.assertCurrent();}
export function installedHandoffRequested(){return process.env.ARS_INSTALLED_PROTECTED_STARTUP==='1'||repairHandoffRequested()||cloudHandoffRequested();}
export function assertInstalledStartupStillBound(){if(!installedEvidence)throw Error('Installed startup evidence unavailable.');installedEvidence.assertCurrent();}
type Owner={pid:number;started:string};
type Grant=Owner & {token:string};
type ChildSession={pid:number;started:string;database:string;databaseOid:string};
async function readChildSession(client:Client):Promise<ChildSession>{
 const r=await client.query<ChildSession>("SELECT pg_backend_pid() AS pid, backend_start::text AS started, current_database() AS database, (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_stat_activity WHERE pid=pg_backend_pid()");
 const row=r.rows[0];
 if(r.rows.length!==1||!Number.isSafeInteger(row?.pid)||row.pid<1||typeof row.started!=='string'||!row.started||row.database!==(installedEvidence?installedEvidence.record.database.database:'ars_native_ci')||!/^\d{1,10}$/.test(row.databaseOid))throw Error('Native child database identity unavailable.');
 if(installedEvidence){
  const wanted=installedEvidence.record.database;
  const identity=await client.query<{system_identifier:string}>("SELECT system_identifier::text AS system_identifier FROM pg_control_system()");
  if(row.databaseOid!==wanted.databaseOid||identity.rows.length!==1||identity.rows[0].system_identifier!==wanted.systemIdentifier)throw Error('Installed child database cluster mismatch.');
  assertInstalledStartupStillBound();
 }
 return Object.freeze({...row});
}
export async function assertNativeChildWriter(client:Client,owner:Owner|null,requireFence:boolean):Promise<void>{
 if(!owner)return;
 await assertNativeCoordinatorGate(client,owner);
 const r=await client.query<{owned:boolean}>(
  "SELECT count(DISTINCT objid)=$1::integer AS owned FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=1642958133 AND objid=ANY($2::oid[]) AND objsubid=2 AND mode='ExclusiveLock' AND granted AND pid=pg_backend_pid()",
  [requireFence?2:1,requireFence?[1,3]:[1]]);
 if(r.rows[0]?.owned!==true)throw Error('Native child writer protection unavailable.');
 await assertNativeCoordinatorGate(client,owner);
}
// Keep the exclusive transaction fence until the parent independently observes
// both child-owned locks. A private acknowledgement permits initialization,
// not business traffic or operational activation.
export async function confirmNativeWriterTransfer(client:Client,grant:Grant|null):Promise<void>{
 if(!grant)return;
 await assertNativeChildWriter(client,grant,true);
 const session=await readChildSession(client);
 await new Promise<void>((resolve,reject)=>{
  let settled=false;
  const finish=(error?:unknown)=>{
   if(settled)return;settled=true;clearTimeout(timer);
   process.off('message',receive);process.off('disconnect',disconnect);
   if(error)reject(error);else resolve();
  };
  const disconnect=()=>finish(Error('Native writer transfer disconnected.'));
  const timer=setTimeout(()=>finish(Error('Native writer transfer acknowledgement timed out.')),10000);
  const receive=(raw:unknown)=>{
   const m=raw as {schema?:number;type?:string;token?:string};
   if(m?.schema!==1||m.type!=='writer-confirmed'||m.token!==grant.token){
    finish(Error('Invalid native writer transfer acknowledgement.'));return;
   }
   finish();
  };
  process.on('message',receive);process.once('disconnect',disconnect);
  if(!process.connected){disconnect();return;}
  process.send!({schema:1,type:'writer-acquired',token:grant.token,session},error=>{if(error)finish(error);});
 });
 await assertNativeChildWriter(client,grant,true);
 const actual=await readChildSession(client);
 if(JSON.stringify(actual)!==JSON.stringify(session))throw Error('Native writer session changed.');
}
export function nativeHandoffRequested(){
 return process.env.ARS_CI_PROTECTED_STARTUP==='1'||installedHandoffRequested()||incidentHandoffRequested();
}
function assertFixture(){
 if(process.platform!=='win32'||process.env.ARS_NATIVE_CI!=='disposable-windows-runner'||process.env.DATABASE_URL!=='postgresql://restore_admin@127.0.0.1:55433/ars_native_ci'||process.env.PORT!=='30123'||process.env.ARS_LISTEN_HOST!=='127.0.0.1'||typeof process.send!=='function'||!process.connected)throw Error('Disposable native startup handoff required.');
}
export async function assertNativeCoordinatorGate(client:Client,owner:Owner){
 if(installedEvidence){if(owner.pid!==installedEvidence.record.owner.pid||owner.started!==installedEvidence.record.owner.started)throw Error('Installed coordinator identity mismatch.');assertInstalledStartupStillBound();}
 const result=await client.query<{owned:boolean}>(
  "SELECT EXISTS (SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE l.locktype='advisory' AND l.database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND l.classid=1642958133 AND l.objid=2 AND l.objsubid=2 AND l.mode='ExclusiveLock' AND l.granted AND l.pid=$1::integer AND a.backend_start=$2::timestamptz AND a.datname=current_database()) AS owned",
  [owner.pid,owner.started]);
 if(result.rows[0]?.owned!==true||!process.connected)throw Error('Native coordinator gate unavailable.');
 if(installedEvidence)assertInstalledStartupStillBound();
}
export async function receiveNativeStartupHandoff(client:Client,version:string):Promise<Grant>{
 // Only the private parent IPC channel can supply a challenge or acceptance.
 const digest=createHash('sha256').update(readFileSync(process.argv[1])).digest('hex');
 if(installedHandoffRequested()||incidentHandoffRequested()){
  if(Number(process.env.ARS_INSTALLED_PROTECTED_STARTUP==='1')+Number(incidentHandoffRequested())+Number(repairHandoffRequested())+Number(cloudHandoffRequested())!==1)throw Error('Conflicting protected startup modes.');
  if(repairHandoffRequested()&&!windowsRepairExecutionEnabled)throw Error(windowsRepairExecutionBlocker);
  if(process.env.ARS_CI_PROTECTED_STARTUP!==undefined||process.env.NODE_ENV!=='production'||process.env.PORT!=='3000'||process.env.ARS_LISTEN_HOST!=='127.0.0.1'||typeof process.send!=='function'||!process.connected||(!repairHandoffRequested()&&!process.env.ARS_RUNTIME_ROOT))throw Error('Private installed protected startup required.');
  const loc=installedStartupLocations();
  const url=new URL(process.env.DATABASE_URL||'');
  if(url.protocol!=='postgresql:'||url.hostname!=='127.0.0.1'||url.port!==(loc.platform==='win32'?'5433':'5434')||url.pathname!=='/hardware_pos_ars'||url.username!=='ars')throw Error('Managed local database required.');
  if(cloudHandoffRequested()&&loc.platform!=='win32')throw Error('Protected cloud startup requires Windows.');
  installedEvidence=cloudHandoffRequested()?captureCloudStartupEvidence(loc,{recoveryId:process.env.ARS_CLOUD_RECOVERY_ID,revision:process.env.ARS_CLOUD_STARTUP_REVISION,project:process.cwd(),runtime:process.env.ARS_RUNTIME_ROOT,version,serverDigest:digest}):repairHandoffRequested()?captureRepairStartupEvidence(loc,{id:process.env.ARS_REPAIR_ID,role:process.env.ARS_REPAIR_ROLE,revision:process.env.ARS_REPAIR_REVISION,project:process.cwd(),runtime:process.env.ARS_RUNTIME_ROOT??process.cwd(),version,serverDigest:digest}):incidentHandoffRequested()?captureWriterRecoveryStartupEvidence(loc,{incidentDigest:process.env.ARS_INCIDENT_DIGEST,authorizationDigest:process.env.ARS_INCIDENT_AUTHORIZATION_DIGEST,attemptDigest:process.env.ARS_INCIDENT_ATTEMPT_DIGEST,project:process.cwd(),runtime:process.env.ARS_RUNTIME_ROOT,version,serverDigest:digest}):captureInstalledStartupEvidence(loc,{id:process.env.ARS_INSTALLED_UPDATE_ID,attempt:process.env.ARS_INSTALLED_UPDATE_ATTEMPT,revision:process.env.ARS_INSTALLED_UPDATE_REVISION,project:process.cwd(),runtime:process.env.ARS_RUNTIME_ROOT,version,serverDigest:digest});
  await assertNativeCoordinatorGate(client,installedEvidence.record.owner);
  await installedEvidence.verifySelectedJournal(async()=>{await assertNativeCoordinatorGate(client,installedEvidence!.record.owner);return true;});
 }else assertFixture();
 const session=await readChildSession(client);
 return new Promise((resolve,reject)=>{
  let token:string|undefined,owner:Owner|undefined,phase='challenge',settled=false;
  const finish=(error?:unknown)=>{
   if(settled)return;settled=true;clearTimeout(timer);
   process.off('message',receive);process.off('disconnect',disconnect);
   if(error||!owner||!token)reject(error||Error('Missing native coordinator.'));else resolve(Object.freeze({...owner,token}));
  };
  const disconnect=()=>finish(Error('Native coordinator disconnected.'));
  const timer=setTimeout(()=>finish(Error('Native startup handoff timed out.')),15000);
  const receive=async(raw:unknown)=>{
   try{
    const m=raw as {schema?:number;type?:string;token?:string;pid?:number;version?:string;digest?:string;owner?:Owner};
    if(m?.schema!==1)throw Error('Invalid native handoff message.');
    if(phase==='challenge'&&m.type==='challenge'){
     if(typeof m.token!=='string'||!/^[a-f0-9]{64}$/.test(m.token)||m.pid!==process.pid||m.version!==version||m.digest!==digest)throw Error('Native release challenge mismatch.');
     token=m.token;phase='accepted';
     process.send!({schema:1,type:'proof',token,pid:process.pid,version,digest,session},error=>{if(error)finish(error);});
    }else if(phase==='accepted'&&m.type==='accepted'&&m.token===token){
     phase='verifying';
     if(!Number.isSafeInteger(m.owner?.pid)||m.owner!.pid<1||typeof m.owner?.started!=='string'||!m.owner.started||m.owner.started.length>128)throw Error('Invalid coordinator owner.');
     if(m.owner!.pid===session.pid)throw Error('Native coordinator and child sessions must differ.');
     owner=Object.freeze({...m.owner!});
     await assertNativeCoordinatorGate(client,owner);
     const actual=await readChildSession(client);
     if(JSON.stringify(actual)!==JSON.stringify(session))throw Error('Native child session changed during authorization.');
     finish();
    }else throw Error('Unexpected native handoff phase.');
   }catch(error){finish(error);}
  };
  process.on('message',receive);process.once('disconnect',disconnect);
  if(!process.connected){disconnect();return;}
  // The parent must wait until the child has connected and installed its IPC receiver.
  process.send!({schema:1,type:'ready-for-challenge',pid:process.pid,version,digest},error=>{if(error)finish(error);});
 });
}
