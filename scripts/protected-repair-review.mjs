// Internal preparation only. No CLI, file switching, live restore or startup.
// Trusted callers supply a fresh dedicated client and read-only evidence readers.
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const flags=['activationAllowed','startupAllowed','repairApplied','rollbackAllowed','fileSwitchAllowed'];
function validate(record){
 if(record?.schema!==1||record.kind!=='windows-repair-activation-plan'||record.observationOnly!==true||
 !/^repair-preparation-[a-f0-9]{32}$/.test(record.repairFolder)||!digest(record.rollbackReceiptDigest?.toLowerCase?.())||
 flags.some(k=>record[k]!==false)||record.continuousExclusionVerified!==false||record.nativeHostRepairCertified!==false)
  throw Error('Non-authorizing repair plan required.');
 return JSON.stringify(record);
}
export async function reviewRepairUnderProtection(client,database,{readPlan,verifyEvidence}={}){
 if(typeof readPlan!=='function'||typeof verifyEvidence!=='function')throw Error('Repair evidence readers required.');
 return withMaintenanceSession(client,database,session=>withMaintenanceTableFence(client,session,async fence=>{
  await fence.assertActive();
  const plan=await readPlan();
  const before=validate(plan);
  await fence.assertActive();
  if(await verifyEvidence(Object.freeze(JSON.parse(before)),fence)!==true)throw Error('Repair evidence verification failed.');
  await fence.assertActive();
  if(validate(await readPlan())!==before)throw Error('Repair plan changed during protected review.');
  await fence.assertActive();
  return Object.freeze({schema:1,kind:'protected-repair-review',repairFolder:plan.repairFolder,
   evidenceMatched:true,observationOnly:true,continuousExclusionVerified:false,
   activationAllowed:false,startupAllowed:false,repairApplied:false,rollbackAllowed:false,fileSwitchAllowed:false});
 }));
}
