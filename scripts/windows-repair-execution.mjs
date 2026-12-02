// Private native coordinator. The installed host must independently verify the
// staged image, shutdown proof, and native readiness of each exact build.
import {join,isAbsolute,resolve} from 'node:path';
import {open,realpath,lstat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {assertMaintenanceClusterMatch,readProtectedMaintenanceClusterIdentity} from './maintenance-cluster-identity.mjs';
import {retainProtectedRepairInterruption} from './protected-repair-interruption.mjs';
import {executeRepairBuildSwitch} from './windows-repair-build-switch.mjs';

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
      if(plan?.repairFolder!==folder||!hex(plan.previousBuildDigest)||!hex(candidateDigest)||plan.previousBuildDigest===candidateDigest||typeof plan.previousProject!=='string'||!isAbsolute(plan.previousProject))throw Error('Distinct verified repair builds and managed preparation required.');
      const assertEvidence=await captureRepairExecutionEvidence(state,folder,plan);
      await assertStopped();
      await assertEvidence();
      const binding={project:plan.previousProject,previousDigest:plan.previousBuildDigest,candidateDigest,
        database:identity.database,databaseOid:identity.databaseOid,systemIdentifier:identity.systemIdentifier};
      if(!recover)await retainProtectedRepairInterruption(state,plan,fence,native.assertMutex,binding);
      const marker=join(state,'desktop-control','repair-interrupted.json');
      const original=await snapshot(marker),record=original.value;
      if(record.schema!==1||record.kind!=='windows-repair-interruption'||record.phase!=='pre-activation'||
        record.repairFolder!==folder||record.rollbackReceiptDigest!==plan.rollbackReceiptDigest.toLowerCase()||
        !isDeepStrictEqual(record.executionBinding,binding)||
        ['activationAllowed','startupAllowed','repairApplied','rollbackAllowed'].some(k=>record[k]!==false))throw Error('Repair interruption binding mismatch.');
      async function assertProtected(){
        await assertStopped();
        if((await snapshot(marker)).digest!==original.digest)throw Error('Repair interruption evidence changed.');
        await assertEvidence();
        return assertStopped();
      }
      return executeRepairBuildSwitch({...binding,repairId:folder.slice('repair-preparation-'.length),assertProtected},{
        recover,verifyCandidate:()=>native.verifyStoppedBuild(binding,'candidate',fence),
        verifyPrevious:()=>native.verifyStoppedBuild(binding,'previous',fence)
      });
    }));
  });
}
