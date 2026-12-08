// Internal native Windows recovery selection coordinator.
// No UI/CLI entry point, no application startup, no removal of a recovery
// hold. Both business databases remain closed after selection or rollback.
import pg from 'pg';
import dotenv from 'dotenv';
import {execFile} from 'node:child_process';
import {promisify,isDeepStrictEqual} from 'node:util';
import {join,resolve,isAbsolute} from 'node:path';
import {lstat} from 'node:fs/promises';
import {createWindowsNativeHost} from './windows-installed-native-host.mjs';
import {installedDatabaseConnection,validateInstalledDatabaseBinding} from './installed-database-host.mjs';
import {reviewCurrentWindowsMaintenanceInstallation} from './windows-maintenance-current-identity.mjs';
import {readBoundFile} from './windows-final-backup-binding.mjs';
import {windowsCloudCandidateNames,validateWindowsCandidateContainer} from './windows-cloud-candidate-stage.mjs';
import {prepareWindowsCloudRecoveryHold,readWindowsCloudRecoveryEvidence} from './windows-cloud-recovery-hold.mjs';
import {withInstalledCloudClusterFence} from './cloud-recovery-cluster-fence.mjs';
import {executeInstalledCloudCutover} from './cloud-recovery-cutover-rehearsal.mjs';
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
const run=promisify(execFile);
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
const parse=b=>JSON.parse(b.toString('utf8').replace(/^\uFEFF/,''));
async function exists(p){try{await lstat(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
export async function runWindowsCloudProtectedSelection({root,recoveryId,signal,confirmation}={}){
 if(process.platform!=='win32'||!isAbsolute(root||'')||!same(resolve(root),root)||!isAbsolute(process.env.LOCALAPPDATA||'')||!signal||signal.aborted||!['SELECT VERIFIED CLOUD CANDIDATE','ROLL BACK VERIFIED CLOUD CANDIDATE'].includes(confirmation)||['ARS_RUNTIME_ROOT','DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH'].some(k=>process.env[k]!==undefined))throw Error('Explicit native Windows recovery selection required.');
 const names=windowsCloudCandidateNames(recoveryId),state=join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor'),control=join(state,'desktop-control'),runtime=join(state,'runtime'),folder=join(state,'cloud-recovery-rollback',recoveryId);
 const rollback=confirmation==='ROLL BACK VERIFIED CLOUD CANDIDATE';
 const native=createWindowsNativeHost({loc:{platform:'win32',state,control,runtime},toolProject:root});
 return native.withMutex(async()=>{
  const assertNativeStopped=async()=>{signal.throwIfAborted();if(await native.assertMutex()!==true||await native.assertStopped()!==true||await native.assertMutex()!==true)throw Error('Native Windows shutdown protection unavailable.');signal.throwIfAborted();return true;};
  await assertNativeStopped();
  const installation=await reviewCurrentWindowsMaintenanceInstallation(root);
  if(!same(installation.installation,root))throw Error('Native recovery installation differs.');
  const holdPath=join(control,'cloud-recovery-pending.json');
  if(!await exists(holdPath)){
   if(rollback)throw Error('No retained recovery hold for rollback.');
   await prepareWindowsCloudRecoveryHold({state,recoveryId,signal,assertProtected:assertNativeStopped,confirmation:'PREPARE VERIFIED CLOUD ACTIVATION HOLD'});
  }
  const initial=readWindowsCloudRecoveryEvidence(state,recoveryId),h=initial.handoff;
  const binding=validateInstalledDatabaseBinding('win32',parse(initial.pair.previous.binding));
  const connection=installedDatabaseConnection('win32',dotenv.parse(readBoundFile(join(runtime,'.env.local'),65536)));
  if(!same(parse(initial.pair.previous.registration).project,root)||!same(parse(initial.pair.previous.registration).runtime,runtime)||!['npipe:////./pipe/docker_engine','npipe:////./pipe/dockerDesktopLinuxEngine'].includes(binding.endpoint)||binding.systemIdentifier!==h.systemIdentifier)throw Error('Registered native recovery binding differs.');
  const invoke=async args=>{
   signal.throwIfAborted();
   const r=await run('docker.exe',args,{windowsHide:true,shell:false,timeout:15000,maxBuffer:4*1024*1024,signal});
   signal.throwIfAborted();return r.stdout.trim();
  };
  const docker=args=>invoke(['--host',binding.endpoint,...args]);
  const observeNative=async()=>{
   await assertNativeStopped();
   if(await invoke(['context','show'])!==binding.context||await invoke(['context','inspect',binding.context,'--format','{{.Endpoints.docker.Host}}'])!==binding.endpoint)throw Error('Registered Docker context changed.');
   const containers=JSON.parse(await docker(['container','inspect','ars-windows-pilot-postgres']));
   if(!Array.isArray(containers)||containers.length!==1)throw Error('Unique registered Docker container required.');
   const container=validateWindowsCandidateContainer(containers[0],binding);
   // Observe from the maintenance database, not the closed business
   // database. No connection admission or SQL mutations are performed.
   const sql="SELECT system_identifier::text FROM pg_control_system()";
   if(await docker(['exec',container.containerId,'psql','-XwAt','-U','ars','-d','postgres','-v','ON_ERROR_STOP=1','-c',sql])!==h.systemIdentifier)throw Error('Registered native cluster differs.');
   await assertNativeStopped();return container;
  };
  const container=await observeNative();
  if(container.containerId!==initial.candidate.native?.containerId)throw Error('Staged recovery container differs.');
  const assertNativeDatabase=async()=>{if(!isDeepStrictEqual(await observeNative(),container))throw Error('Native cluster restarted during recovery.');return true;};
  const admin=new pg.Client({...connection,database:'postgres',query_timeout:15000});
  try{
   await admin.connect();
   const transferExists=await exists(join(folder,'cloud-cluster-handoff.json'));
   if(rollback&&!transferExists)throw Error('No completed original maintenance transfer for rollback.');
   const handoffOriginal=transferExists?undefined:async disable=>{
    const original=new pg.Client(connection);
    return withMaintenanceSession(original,names.active,session=>withMaintenanceTableFence(original,session,async fence=>{
     const scope=Object.freeze({owner:fence.owner,signal:AbortSignal.any([signal,fence.signal]),assertActive:async()=>{signal.throwIfAborted();await assertNativeStopped();await fence.assertActive();signal.throwIfAborted();}});
     await disable(original,scope);
    }));
   };
   const result=await withInstalledCloudClusterFence(admin,{state,recoveryId,signal,assertNativeStopped,assertNativeDatabase,handoffOriginal,work:scope=>executeInstalledCloudCutover(admin,{state,scope,rollbackVerifiedCandidate:rollback})});
   await assertNativeStopped();
   if(result.selectionVerified!==true||result.connectionsDisabled!==true||result.startupAllowed!==false||result.operationalRecoveryAuthorized!==false||result.operationalReady!==false)throw Error('Protected selection result differs.');
   return result;
  }finally{await admin.end().catch(()=>{});}
 });
}
