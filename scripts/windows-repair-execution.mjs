// Private native coordinator. The installed host must independently verify the
// staged image, shutdown proof, and native readiness of each exact build.
import {join,isAbsolute,resolve} from 'node:path';
import {open,realpath,lstat,readdir} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {withInstalledUpdateProtection} from './installed-update-protection.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {assertMaintenanceClusterMatch,readProtectedMaintenanceClusterIdentity} from './maintenance-cluster-identity.mjs';
import {assertRepairPlanRuntime} from './windows-repair-runtime-binding.mjs';
import {retainRepairCompletion} from './windows-repair-completion.mjs';
import {retainProtectedRepairInterruption} from './protected-repair-interruption.mjs';
import {assertRepairReadinessAdapter,executeRepairHandoffTransition} from './windows-repair-handoff-transition.mjs';

const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const unchanged=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
async function snapshot(path){
 const before=await lstat(path);
 if(!before.isFile()||before.size<1||before.size>65536||before.nlink!==1||!same(await realpath(path),path))throw Error('Invalid repair execution evidence.');
 const fd=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 try{
  const raw=await fd.readFile(),after=await fd.stat(),current=await lstat(path);
  if(raw.length!==before.size||!unchanged(before,after)||!unchanged(before,current)||!current.isFile()||current.nlink!==1||!same(await realpath(path),path))throw Error('Repair execution evidence changed.');
  return {value:JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,'')),digest:createHash('sha256').update(raw).digest('hex')};
 }finally{await fd.close();}
}
// Observe the same plan and rollback receipt at every protected switch boundary.
// A changed or missing receipt never authorizes a move, including rollback.
export async function captureRepairExecutionEvidence(state,folder,plan){
 if(typeof state!=='string'||!isAbsolute(state)||!same(resolve(state),state)||typeof folder!=='string'||!/^repair-preparation-[a-f0-9]{32}$/.test(folder)||plan?.repairFolder!==folder||typeof plan.rollbackReceiptDigest!=='string'||!hex(plan.rollbackReceiptDigest.toLowerCase()))throw Error('Invalid repair execution plan binding.');
 const root=join(state,folder),planPath=join(root,'activation-plan.json'),receiptPath=join(root,'rollback-preparation.json');
 const first=await snapshot(planPath),receipt=await snapshot(receiptPath);
 if(!isDeepStrictEqual(first.value,plan)||receipt.digest!==plan.rollbackReceiptDigest.toLowerCase()||receipt.value?.schema!==1||receipt.value.kind!=='windows-repair-rollback-preparation'||receipt.value.repairSpecificRollbackTested!==true||['activationAllowed','startupAllowed','repairApplied','rollbackAllowed'].some(k=>receipt.value[k]!==false))throw Error('Repair execution plan or rollback evidence mismatch.');
 return async()=>{
  if((await snapshot(planPath)).digest!==first.digest||(await snapshot(receiptPath)).digest!==receipt.digest)throw Error('Repair execution evidence changed.');
  return true;
 };
}
export async function runProtectedRepair({state,folder,native,database,recover}) {
  if(typeof recover!=='boolean'||typeof folder!=='string'||!/^repair-preparation-[a-f0-9]{32}$/.test(folder))throw Error('Managed repair selection required.');
  // A syntax-only native adapter is not sufficient for live repair.
  assertRepairReadinessAdapter(native);
  if(!['withMutex','assertMutex','assertStopped','verifyRepairBuilds'].every(key=>typeof native?.[key]==='function')||
     !['verifyDatabase','createClient','assertConfiguration'].every(key=>typeof database?.[key]==='function'))throw Error('Complete native repair execution adapter required.');
  if(typeof state!=='string'||!isAbsolute(state)||!same(resolve(state),state))throw Error('Managed repair state required.');
  return native.withMutex(async()=>{
    if(await database.verifyDatabase()!==true||await native.assertStopped()!==true)throw Error('Installed database or shutdown verification failed.');
    const identity=database.expected;
    const control=join(state,'desktop-control');
    const marker=join(control,'repair-interrupted.json');
    const shutdownPaths=['maintenance.json','maintenance-shutdown.json'].map(name=>join(control,name));
    const shutdown=await Promise.all(shutdownPaths.map(snapshot));
    const {plan,candidateDigest}=await native.verifyRepairBuilds(folder,{recover});
    if(plan?.repairFolder!==folder||!hex(plan.previousBuildDigest)||!hex(candidateDigest)||plan.previousBuildDigest===candidateDigest||typeof plan.previousProject!=='string'||!isAbsolute(plan.previousProject))throw Error('Distinct verified repair builds and managed preparation required.');
    const loc={platform:'win32',state,control};
    assertRepairPlanRuntime(loc,plan.previousProject,folder,plan);
    const assertEvidence=await captureRepairExecutionEvidence(state,folder,plan);
    const stage=await snapshot(join(state,folder,'native-staging-observation.json'));
    if(stage.value?.schema!==1||stage.value.kind!=='windows-staged-repair-observation'||stage.value.repairFolder!==folder||stage.value.previousDigest!==plan.previousBuildDigest||stage.value.candidateDigest!==candidateDigest||stage.value.activationAllowed!==false||stage.value.startupAllowed!==false||stage.value.nativeStartupVerified!==false||stage.value.shutdownDigest!==shutdown.map(x=>x.digest.toUpperCase()).join(':'))throw Error('Staged repair shutdown binding mismatch.');
    const binding=Object.freeze({project:plan.previousProject,previousDigest:plan.previousBuildDigest,candidateDigest,
      database:identity.database,databaseOid:identity.databaseOid,systemIdentifier:identity.systemIdentifier,repairId:folder.slice('repair-preparation-'.length)});
    // Completed repair is a distinct lifecycle phase. Never treat a durable
    // completion as permission to roll back automatically on re-entry.
    if((await readdir(join(state,folder))).some(name=>name.startsWith('repair-completion-')))throw Error('Repair completion exists; use protected completion review.');
    let original=recover?await snapshot(marker):null;
    const validateMarker=record=>{
      const {repairId,...executionBinding}=binding;
      if(record?.schema!==1||record.kind!=='windows-repair-interruption'||record.phase!=='pre-activation'||record.repairFolder!==folder||
        record.rollbackReceiptDigest!==plan.rollbackReceiptDigest.toLowerCase()||!isDeepStrictEqual(record.executionBinding,executionBinding)||
        ['activationAllowed','startupAllowed','repairApplied','rollbackAllowed'].some(k=>record[k]!==false))throw Error('Repair interruption binding mismatch.');
    };
    if(original)validateMarker(original.value);
    const assertHold=async()=>{
      if(await native.assertMutex()!==true||await database.assertConfiguration()!==true)throw Error('Repair protection unavailable.');
      await assertEvidence();
      assertRepairPlanRuntime(loc,plan.previousProject,folder,plan);
      if((await snapshot(join(state,folder,'native-staging-observation.json'))).digest!==stage.digest)throw Error('Staged repair evidence changed.');
      for(let i=0;i<shutdownPaths.length;i++)if((await snapshot(shutdownPaths[i])).digest!==shutdown[i].digest)throw Error('Repair shutdown evidence changed.');
      if(original&&(await snapshot(marker)).digest!==original.digest)throw Error('Repair interruption evidence changed.');
      return await native.assertMutex()===true;
    };
    const client=database.createClient();
    return withInstalledUpdateProtection(client,identity,{
      assertMaintenanceHold:assertHold,
      authenticateChild:child=>native.authenticateChild(child,binding),
      verifyChildStopped:child=>native.verifyChildStopped(child,binding),
      work:async scope=>{
        const assertStopped=async()=>{
          if(await assertHold()!==true||await native.assertStopped()!==true)throw Error('Repair shutdown protection unavailable.');
          await scope.assertActive();
          assertMaintenanceClusterMatch(identity,await readProtectedMaintenanceClusterIdentity(client,scope));
          return true;
        };
        await assertStopped();
        // Publish the interruption record under actual table and writer locks.
        // Table locks end before authenticated startup, but the gate is never
        // released between switching, readiness, stopping and rollback.
        await withMaintenanceTableFence(client,scope,async fence=>{
          await assertStopped();
          // The full native review was performed while holding the same OS
          // mutex. Do not occupy its RPC queue during the protection
          // heartbeat; immutable evidence is rechecked here and the switch
          // independently fingerprints all three build directories.
          await assertHold();await fence.assertActive();
          if(!recover){
            await retainProtectedRepairInterruption(state,plan,fence,native.assertMutex,binding);
            original=await snapshot(marker);validateMarker(original.value);
          }
          await assertHold();await fence.assertActive();
        });
        if(!original)throw Error('Durable repair interruption record unavailable.');
        let completion;
        const status=await executeRepairHandoffTransition({binding,recover,scope,native,assertStopped,
          withTableFence:work=>withMaintenanceTableFence(client,scope,work),
          onVerified:async(status,readiness)=>{
            completion=await retainRepairCompletion({state,binding,status,readiness,scope,assertStopped});
            return true;
          }});
        if(completion?.status!==status)throw Error('Durable repair completion missing.');
        return completion;
      }
    });
  });
}
