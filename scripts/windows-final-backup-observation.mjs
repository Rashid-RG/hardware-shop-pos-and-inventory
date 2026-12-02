// Read-only observation of the configured Windows database, before/after backup.
// No credentials in output and no client termination or database changes.
import {resolveWindowsMaintenanceDatabase} from './windows-maintenance-database-config.mjs';
import {normalizeMaintenanceClusterIdentity} from './maintenance-cluster-identity.mjs';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {inspectWindowsRepairRuntime} from './windows-repair-runtime-binding.mjs';
import {isDeepStrictEqual} from 'node:util';

export function verifyFinalBackupObservation(config, rows){
 if(!config||!Array.isArray(rows)||rows.length!==1||rows[0]?.activity!=='CLEAR')throw Error('Database activity is not confirmed clear.');
 return normalizeMaintenanceClusterIdentity(rows[0],config.database);
}

export async function observeFinalBackup(root,loc){
 const binding=loc?inspectWindowsRepairRuntime(loc,root):null;
 const {default:dotenv}=await import('dotenv');
 const {default:pg}=await import('pg');
 const config=resolveWindowsMaintenanceDatabase(dotenv.parse(await readFile(resolve(binding?.runtime??root,'.env.local'))));
 const client=new pg.Client(config.connection);
 try{
  await client.connect();
  const result=await client.query(`SELECT current_database() AS database, system_identifier::text AS system_identifier,
    (SELECT oid::text FROM pg_catalog.pg_database WHERE datname=current_database()) AS database_oid,
    CASE WHEN NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN 'UNVERIFIED'
    WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type IS DISTINCT FROM 'autovacuum worker') THEN 'CLIENTS_PRESENT'
    WHEN EXISTS (SELECT 1 FROM pg_prepared_xacts WHERE database=current_database()) THEN 'PREPARED_TRANSACTIONS'
    ELSE 'CLEAR' END AS activity FROM pg_control_system()`);
  if(binding&&!isDeepStrictEqual(inspectWindowsRepairRuntime(loc,root),binding))throw Error('Final backup runtime changed.');
  return verifyFinalBackupObservation(config,result.rows);
 }finally{await client.end();}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  if(process.platform!=='win32'||process.argv.length!==2||process.env.ARS_RUNTIME_ROOT!==undefined)throw Error('Unsupported maintenance runtime.');
  if(!process.env.LOCALAPPDATA)throw Error('Local application state unavailable.');
  const state=resolve(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor');
  console.log(JSON.stringify(await observeFinalBackup(process.cwd(),{platform:'win32',state,control:resolve(state,'desktop-control')})));
 }catch{
  console.error('Configured database identity or client activity could not be verified.');
  process.exitCode=1;
 }
}
