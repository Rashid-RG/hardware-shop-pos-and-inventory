// Private native coordinator. The installed host must independently verify the
// staged image, shutdown proof, and native readiness of each exact build.
import {join} from 'node:path';
import {readFile,realpath,lstat} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {assertMaintenanceClusterMatch,readProtectedMaintenanceClusterIdentity} from './maintenance-cluster-identity.mjs';
import {retainProtectedRepairInterruption} from './protected-repair-interruption.mjs';
import {executeRepairBuildSwitch} from './windows-repair-build-switch.mjs';

export async function runProtectedRepair({state,folder,native,database,recover}) {
  if(typeof recover!=='boolean'||typeof folder!=='string'||!/^repair-preparation-[a-f0-9]{32}$/.test(folder))throw Error('Managed repair selection required.');
  // Do not create a hold or switch any files when the native readiness
  // adapter is incomplete. A staged syntax check is not a startup proof.
  if(!['withMutex','assertMutex','assertStopped','verifyRepairBuilds','verifyStoppedBuild'].every(key=>typeof native?.[key]==='function')||
     !['verifyDatabase','createClient','assertConfiguration'].every(key=>typeof database?.[key]==='function'))throw Error('Complete native repair execution adapter required.');
  return native.withMutex(async()=>{
    if(await database.verifyDatabase()!==true)throw Error('Installed database verification failed.');
    const client=database.createClient();
    const identity=database.expected;
    return withMaintenanceSession(client,identity.database,session=>withMaintenanceTableFence(client,session,async fence=>{
      async function assertStopped(){
        await fence.assertActive();
        if(await native.assertMutex()!==true||await native.assertStopped()!==true||await database.assertConfiguration()!==true)throw Error('Repair protection unavailable.');
        assertMaintenanceClusterMatch(identity,await readProtectedMaintenanceClusterIdentity(client,fence));
        return true;
      }
      await assertStopped();
      const {plan,candidateDigest}=await native.verifyRepairBuilds(folder,{recover});
      if(plan.repairFolder!==folder)throw Error('Repair evidence belongs to another preparation.');
      const binding={project:plan.previousProject,previousDigest:plan.previousBuildDigest,candidateDigest,
        database:identity.database,databaseOid:identity.databaseOid,systemIdentifier:identity.systemIdentifier};
      if(!recover)await retainProtectedRepairInterruption(state,plan,fence,native.assertMutex,binding);
      const marker=join(state,'desktop-control','repair-interrupted.json');
      async function readMarker(){
        const stat=await lstat(marker);
        if(!stat.isFile()||stat.size<1||stat.size>65536||await realpath(marker)!==marker)throw Error('Invalid repair interruption marker.');
        return readFile(marker,'utf8');
      }
      const original=await readMarker(),record=JSON.parse(original);
      if(record.schema!==1||record.kind!=='windows-repair-interruption'||record.phase!=='pre-activation'||
        record.repairFolder!==folder||record.rollbackReceiptDigest!==plan.rollbackReceiptDigest.toLowerCase()||
        !isDeepStrictEqual(record.executionBinding,binding)||
        ['activationAllowed','startupAllowed','repairApplied','rollbackAllowed'].some(k=>record[k]!==false))throw Error('Repair interruption binding mismatch.');
      async function assertProtected(){
        if(await readMarker()!==original)throw Error('Repair interruption evidence changed.');
        return assertStopped();
      }
      return executeRepairBuildSwitch({...binding,repairId:folder.slice('repair-preparation-'.length),assertProtected},{
        recover,verifyCandidate:()=>native.verifyStoppedBuild(binding,'candidate',fence),
        verifyPrevious:()=>native.verifyStoppedBuild(binding,'previous',fence)
      });
    }));
  });
}
