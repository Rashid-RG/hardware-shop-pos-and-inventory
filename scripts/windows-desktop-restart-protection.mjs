import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {inspectDesktopRestartCheckpoint,verifyDesktopSessionDatabase} from './windows-desktop-session-checkpoint.mjs';
import {isDeepStrictEqual} from 'node:util';
export async function reviewDesktopRestartUnderProtection(c,loc,project,version,first=inspectDesktopRestartCheckpoint(loc,project,version)){
 await withMaintenanceSession(c,'hardware_pos_ars',async scope=>{
  await verifyDesktopSessionDatabase(c,first.binding);
  await withMaintenanceTableFence(c,scope,async fence=>{
   const activity=await c.query("SELECT (SELECT rolsuper OR pg_has_role(current_user,'pg_read_all_stats','USAGE') FROM pg_roles WHERE rolname=current_user) AS visible, NOT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend') AND NOT EXISTS (SELECT 1 FROM pg_prepared_xacts WHERE database=current_database()) AS quiet");
   if(activity.rows.length!==1||activity.rows[0].visible!==true||activity.rows[0].quiet!==true)throw Error('Database session exclusion not verified.');
   await verifyDesktopSessionDatabase(c,first.binding);
   if(!isDeepStrictEqual(inspectDesktopRestartCheckpoint(loc,project,version),first))throw Error('Desktop restart evidence changed.');
   await fence.assertActive();
  });
 });
 if(!isDeepStrictEqual(inspectDesktopRestartCheckpoint(loc,project,version),first))throw Error('Desktop restart evidence changed.');
 return first;
}
