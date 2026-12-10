// Single installed update transaction composition. Native host owns the OS
// mutex for the complete operation; no web request can supply these adapters.
// Safe failure retains all evidence. No destructive business DB restore.
import {mkdir,lstat,realpath,readFile,open,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {prepareInstalledStartupHold,observeInstalledStartupInventory} from './installed-startup-evidence.mjs';
import {createInstalledFinalBackup} from './installed-final-backup.mjs';
import {createInstalledReleaseSelection,assertInstalledSelection} from './installed-release-selection.mjs';
import {createInstalledProcessLifecycle} from './installed-process-lifecycle.mjs';
import {runProtectedInstalledUpdate} from './installed-update-transaction.mjs';
import {retainColdRestartAuthorization,finalizeInstalledRestart,inspectOperationalRelease,retainCloudUpdateContinuity} from './installed-operational-restart.mjs';
import {openInstalledUpdateJournal} from './installed-update-journal.mjs';
import {assertPriorProtectedProcessesExited} from './installed-process-recovery.mjs';
import {inspectEmptyPreparation,retainInterruptedPreparation} from './installed-preparation-recovery.mjs';
import {assertFreshCoordinatorPreflight,assertNoPendingBackupOperation} from './installed-coordinator-preflight.mjs';
import {validateMigrationTransactionBinding,assertSameMigrationTransactionBinding} from './windows-coordinator-migration-transaction-binding.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const idOk=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const same=(a,b)=>!!a&&!!b&&['project','version','digest','serverDigest'].every(k=>a[k]===b[k]);
const required=(v,m)=>{if(v!==true)throw Error(m);};
async function plain(p){const s=await lstat(p);if(!s.isDirectory()||await realpath(p)!==resolve(p))throw Error('Invalid installed orchestration directory.');}
async function exists(p){try{await lstat(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
async function readJson(p){
 const a=await lstat(p);if(!a.isFile()||a.size<1||a.size>65536||await realpath(p)!==p)throw Error('Invalid installed orchestration evidence.');
 const f=await open(p,'r');try{const s=await f.stat(),raw=await f.readFile(),z=await lstat(p);if(raw.length!==a.size||['ino','dev','size','mtimeMs','ctimeMs'].some(k=>a[k]!==s[k]||a[k]!==z[k]))throw Error('Installed evidence changed.');return JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''));}finally{await f.close();}
}
async function writeJson(p,v){const fd=await open(p,'wx',0o600);try{await fd.writeFile(JSON.stringify(v)+'\n');await fd.sync();}finally{await fd.close();}if(process.platform!=='win32'){const parent=await open(resolve(p,'..'),'r');try{await parent.sync();}finally{await parent.close();}}}
export async function orchestrateInstalledUpdate({loc,host,previous,candidate,expected,toolProject=previous?.project,confirmation,recoveryId,migrationBinding,onProgress=()=>{}}={}){
 if(confirmation!=='INSTALL VERIFIED UPDATE'||!['win32','linux'].includes(loc?.platform)||expected?.database!=='hardware_pos_ars'||!/^\d{1,10}$/.test(expected.databaseOid)||!/^\d{1,20}$/.test(expected.systemIdentifier)||typeof onProgress!=='function'||!host||!['withMutex','assertMutex','assertInstallation','verifyRelease','ensureMaintenanceShutdown','assertStopped','createClient','observeSession','environmentForRelease','verifyFinalCompatibility','restartAndVerify'].every(k=>typeof host[k]==='function'))throw Error('Trusted installed update host required.');
 for(const r of [previous,candidate])if(!r||!hex(r.digest)||!hex(r.serverDigest)||typeof r.project!=='string'||typeof r.version!=='string')throw Error('Bound installed release pair required.');
 if(previous.digest===candidate.digest||previous.project===candidate.project||previous.version===candidate.version||recoveryId!==undefined&&!idOk(recoveryId))throw Error('Invalid installed update binding.');
 const migrationPair={platform:loc.platform,previous,candidate};
 const migration=validateMigrationTransactionBinding(migrationBinding,migrationPair);
 const id=recoveryId??randomUUID().replaceAll('-',''),intent={schema:1,id,previous:previous.digest,candidate:candidate.digest},root=join(loc.state,'installed-update-recovery'),archiveRoot=join(root,id),journalPath=join(archiveRoot,'journal'),pending=join(loc.control,'installed-update-pending.json');
 const progress=async(stage)=>{await onProgress(Object.freeze({schema:1,id,stage}));};
 let entered=false,output;
 await host.withMutex(async()=>{
  if(entered)throw Error('Native update mutex callback repeated.');entered=true;
  const mutex=async()=>{required(await host.assertMutex(),'Native update mutex lost.');return true;};
  await mutex();await plain(loc.state);await plain(loc.control);await plain(loc.runtime);
  const resolveRelease=d=>d===previous.digest?previous:d===candidate.digest?candidate:(()=>{throw Error('Unknown installed release.');})();
  const verifyRelease=async r=>same(resolveRelease(r.digest),r)&&await host.verifyRelease(r)===true;
  await progress('verifying-releases');
  required(await host.assertInstallation(previous,candidate),'Installed identity or permanent runtime invalid.');
  required(await verifyRelease(previous)&&await verifyRelease(candidate),'Installed release integrity invalid.');
  if(!recoveryId){
   await mutex();
   await assertFreshCoordinatorPreflight(loc);
   if(await exists(pending))throw Error('Interrupted update requires recovery.');
   await mkdir(root,{mode:0o700,recursive:true});await plain(root);await mkdir(archiveRoot,{mode:0o700});await mkdir(journalPath,{mode:0o700});
   await writeJson(join(archiveRoot,'orchestration.json'),{schema:1,id,previous,candidate,database:expected,activationAllowed:false,...(migration?{migrationBinding:migration}:{})});
   // Recheck after creating the archive, before publishing the startup hold.
   // Any abandoned empty archive is retained, never overwritten.
   await mutex();await assertFreshCoordinatorPreflight(loc);
   await retainCloudUpdateContinuity(loc,{id,previous,candidate,expected,assertProtected:mutex});
   await mutex();await assertFreshCoordinatorPreflight(loc);
   prepareInstalledStartupHold(loc,intent,confirmation);
  }else{
   await plain(archiveRoot);await plain(journalPath);
   const saved=await readJson(join(archiveRoot,'orchestration.json'));
   if(saved.schema!==1||saved.id!==id||saved.activationAllowed!==false||!same(saved.previous,previous)||!same(saved.candidate,candidate)||['database','databaseOid','systemIdentifier'].some(k=>saved.database?.[k]!==expected[k]))throw Error('Interrupted update identity mismatch.');
   assertSameMigrationTransactionBinding(saved.migrationBinding,migration,migrationPair);
  }
  const hasCold=await exists(join(archiveRoot,'cold-restart.json'));
  let binding=intent,recover=false,prepare=!recoveryId,recoverPrepared=false,resumePreparation=false;
  if(recoveryId&&!hasCold&&!(await readdir(journalPath)).length){
   if(!await inspectEmptyPreparation(loc,archiveRoot))throw Error('Interrupted preparation requires authenticated manual review.');
   resumePreparation=true;prepare=true;
  }else if(recoveryId&&!hasCold){
   const store=await openInstalledUpdateJournal(journalPath,mutex),j=await store.readJournal();
   if(j.id!==id||j.previous!==intent.previous||j.candidate!==intent.candidate||!hex(j.backup))throw Error('Recovery journal binding mismatch.');
   if(!['prepared','switching','candidate-selected','candidate-ready','rollback-required','previous-selected','previous-ready'].includes(j.phase))throw Error('Uncertain terminal or prepared update requires authenticated review.');
   binding={...intent,backup:j.backup};recover=true;recoverPrepared=j.phase==='prepared';
  }
  if(recoveryId&&!hasCold)await assertPriorProtectedProcessesExited({folder:archiveRoot,intent,assertProtected:mutex});
  let backup,selection,observed,priorProcessesVerified=false;
  const client=host.createClient();
  const stopped=async()=>await host.assertStopped()===true;
  const verifyInstall=async()=>await host.assertInstallation(previous,candidate)===true;
  const makeBackup=()=>createInstalledFinalBackup({client,expected,project:previous.project,toolProject,runtime:loc.runtime,archiveRoot,assertStopped:stopped,verifyInstallation:verifyInstall});
  backup=makeBackup();
  const hold=async b=>{
   await mutex();
   const r=await readJson(pending);
   if(r.schema!==1||r.kind!=='installed-update-pending'||r.activationAllowed!==false||['id','previous','candidate'].some(k=>r[k]!==b[k]))return false;
   if(observed){
    const now=observeInstalledStartupInventory(loc);
    if(now.holdDigest!==observed.holdDigest||now.databaseBindingDigest!==observed.databaseBindingDigest||now.runtimeConfigDigest!==observed.runtimeConfigDigest||JSON.stringify(now.maintenance)!==JSON.stringify(observed.maintenance))return false;
   }
   return true;
  };
  let result;
  if(!hasCold){
   await progress(recover||resumePreparation?'recovering':'stopping-billing');
   const lifecycle=createInstalledProcessLifecycle({expected,resolveRelease,verifyRelease,observeSession:pid=>host.observeSession(pid),environmentForRelease:r=>host.environmentForRelease(r)});
   const getSelection=async scope=>{
    if(!selection)selection=await createInstalledReleaseSelection({loc,intent,previous,candidate,archiveRoot,scope,assertMutex:mutex,assertStopped:async()=>await lifecycle.noProtectedChild()&&await stopped(),verifyRelease,initialize:!recover});
    return selection;
   };
   const compatibility=async(b,scope)=>{
    await progress('verifying-final-compatibility');
    required(await host.verifyFinalCompatibility({binding:b,previous,candidate,archiveRoot,expected,scope}),'Final compatibility rehearsal failed.');
    return true;
   };
   const platform={
    ...lifecycle,
    withMutex:fn=>fn(),assertMutex:mutex,assertMaintenanceHold:hold,
    async quiesceExisting(){
     // The startup hold is already published. Updated ordinary backup
     // workers recheck it after taking their own lock, so an earlier worker
     // must either finish or remain visible here before POS shutdown.
     await assertNoPendingBackupOperation(loc);
     required(await host.ensureMaintenanceShutdown({intent,previous,candidate,recover:recover||resumePreparation}),'Managed application shutdown unconfirmed.');
     required(await stopped(),'Managed POS still running.');
     observed=observeInstalledStartupInventory(loc);
     if(['database','databaseOid','systemIdentifier'].some(k=>observed.database[k]!==expected[k]))throw Error('Registered database identity mismatch.');
     return hold(intent);
    },
    async verifyReleases(b,scope){
     if((recover||resumePreparation)&&!priorProcessesVerified){
      await assertPriorProtectedProcessesExited({folder:archiveRoot,intent,assertProtected:async()=>await mutex()&&await scope.assertActive()});
      priorProcessesVerified=true;
     }
     if(!await verifyRelease(previous)||!await verifyRelease(candidate)||!await verifyInstall())return false;
     await getSelection(scope);
     return true;
    },
    async createFinalBackup(b,scope){
     if(resumePreparation)await retainInterruptedPreparation({loc,folder:archiveRoot,scope,assertStopped:stopped,assertPrevious:async()=>await selection.selectedDigest()===previous.digest});
     await progress('creating-final-backup');return backup.createFinalBackup(b,scope);
    },
    verifyBackup:(b,s)=>backup.verifyBackup(b,s),verifyFinalCompatibility:compatibility,
    selectedDigest:()=>selection.selectedDigest(),
    stopAndVerify:async()=>await lifecycle.noProtectedChild()&&await stopped(),
    async selectRelease(from,to,j,s){await progress(to===candidate.digest?'switching-release':'rolling-back');return selection.selectRelease(from,to,j);},
    async startProtected(target,j,s){await progress(target===candidate.digest?'verifying-candidate':'verifying-previous');return lifecycle.startProtected(target,j,s);},
    async retainRestartAuthorization(j,proof,scope){
     await progress('retaining-restart-evidence');
     await retainColdRestartAuthorization(loc,{journal:j,proof,scope,release:resolveRelease(proof.digest),assertStopped:async()=>await lifecycle.noProtectedChild()&&await stopped()});
     return true;
    }
   };
   result=await runProtectedInstalledUpdate({client,expected,archivePath:journalPath,binding,platform,confirmation,recover,prepare,recoverPrepared,resumePreparation});
  }else{
   // Terminal closure recovery never tries to reverse a potentially
   // committed release. Its exact retained authorization governs restart.
   const cold=await readJson(join(archiveRoot,'cold-restart.json'));
   if(cold.id!==id||!same(resolveRelease(cold.release?.digest),cold.release))throw Error('Retained restart release mismatch.');
   result={status:cold.journal?.phase,digest:cold.release.digest,activationAllowed:false};
  }
  await mutex();await progress('closing-maintenance');
  const release=resolveRelease(result.digest);
  const closure=await finalizeInstalledRestart({loc,id,client:host.createClient(),expected,assertMutex:mutex,assertStopped:stopped,verifyRelease,verifyBackup:(b,s)=>backup.verifyBackup(b,s),confirmation:'RESTART VERIFIED INSTALLED RELEASE'});
  if(closure.digest!==release.digest)throw Error('Restart closure release mismatch.');
  const published=await inspectOperationalRelease(loc,mutex);
  if(!published||!same(published.release,release))throw Error('Operational release receipt mismatch.');
  // Host may re-enter its own Windows launcher mutex on the same owner
  // thread; Mint starts only the selected systemd unit. No arbitrary spawn.
  await progress('restarting-pos');
  const ready=await host.restartAndVerify(release,{id,expected});
  if(ready?.verified!==true||ready.digest!==release.digest||ready.version!==release.version||!Number.isSafeInteger(ready.pid)||ready.pid<1)throw Error('Operational readiness unconfirmed; selected release retained for review.');
  await mutex();await assertInstalledSelection(loc,release);
  const final=await inspectOperationalRelease(loc,mutex);
  if(!same(final?.release,release))throw Error('Operational selection changed during restart.');
  await progress('complete');
  output=Object.freeze({id,status:result.status,digest:release.digest,version:release.version,pid:ready.pid,operationalReady:true});
 });
 if(!entered||!output)throw Error('Installed orchestration did not complete.');
 return output;
}
