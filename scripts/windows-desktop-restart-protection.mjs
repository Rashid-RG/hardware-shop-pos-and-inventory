import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {withExclusiveDesktopReview} from './desktop-exclusive-review.mjs';
import {inspectDesktopRestartCheckpoint,verifyDesktopSessionDatabase} from './windows-desktop-session-checkpoint.mjs';
import {isDeepStrictEqual} from 'node:util';
export async function reviewDesktopRestartUnderProtection(c,loc,project,version,first=inspectDesktopRestartCheckpoint(loc,project,version)){
 await withMaintenanceSession(c,'hardware_pos_ars',async scope=>{
  await verifyDesktopSessionDatabase(c,first.binding);
  await withMaintenanceTableFence(c,scope,fence=>withExclusiveDesktopReview(c,fence,async strict=>{
   await verifyDesktopSessionDatabase(c,first.binding);
   if(!isDeepStrictEqual(inspectDesktopRestartCheckpoint(loc,project,version),first))throw Error('Desktop restart evidence changed.');
   await strict.assertActive();
  }));
 });
 if(!isDeepStrictEqual(inspectDesktopRestartCheckpoint(loc,project,version),first))throw Error('Desktop restart evidence changed.');
 return first;
}
