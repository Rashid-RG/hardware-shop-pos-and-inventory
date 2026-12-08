// Real PostgreSQL cutover primitive, currently restricted to disposable CI.
 // Both databases must be disconnected and disabled BEFORE entering this stage.
 // No DROP, session termination, production registration changes or startup.
import {windowsCloudCandidateNames} from './windows-cloud-candidate-stage.mjs';
import {assertInstalledCloudClusterScope} from './cloud-recovery-cluster-fence.mjs';
const oid=x=>typeof x==='string'&&/^[1-9][0-9]{0,9}$/.test(x)&&BigInt(x)<=4294967295n;
const system=x=>typeof x==='string'&&/^[1-9][0-9]{0,19}$/.test(x)&&BigInt(x)<=18446744073709551615n;
const id=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
export function databaseCutoverNames(recoveryId){
 if(!id(recoveryId))throw Error('Invalid recovery identifier.');
 return Object.freeze({active:'hardware_pos_ci',candidate:'ars_cloud_ci_candidate_'+recoveryId,previous:'ars_cloud_ci_previous_'+recoveryId});
}
export function recoveryDatabaseNames(recoveryId,profile='disposable'){
 if(profile==='disposable')return databaseCutoverNames(recoveryId);
 if(profile!=='installed-windows')throw Error('Unknown database recovery profile.');
 const {active,candidate,previous}=windowsCloudCandidateNames(recoveryId);
 return Object.freeze({active,candidate,previous});
}
export function classifyDatabaseCutover(rows,{recoveryId,previousOid,candidateOid,allowBetween=false,profile='disposable'}={}){
 if(!oid(previousOid)||!oid(candidateOid)||previousOid===candidateOid||!Array.isArray(rows))throw Error('Invalid database pair.');
 const names=recoveryDatabaseNames(recoveryId,profile);
 const map=new Map();
 for(const row of rows){
  if(!Object.values(names).includes(row?.name)||map.has(row.name)||!oid(row.oid)||typeof row.allowConnections!=='boolean')throw Error('Invalid database inventory.');
  map.set(row.name,row);
 }
 if(map.size!==2)throw Error('Database pair incomplete.');
 const a=map.get(names.active),b=map.get(names.candidate),c=map.get(names.previous);
 if(a?.oid===previousOid&&b?.oid===candidateOid&&!c)return 'previous';
 if(a?.oid===candidateOid&&c?.oid===previousOid&&!b)return 'candidate';
 if(allowBetween===true&&!a&&b?.oid===candidateOid&&c?.oid===previousOid&&b.allowConnections===false&&c.allowConnections===false)return 'between';
 throw Error('Database identities differ from approved pair.');
}
export async function switchDisposableCloudDatabase(client,{recoveryId,previousOid,candidateOid,systemIdentifier,direction,assertProtected,assertRenameBoundary=assertProtected,signal}={}){
 if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.ARS_CLOUD_CUTOVER_CI!=='disposable-postgres'||client?.connectionParameters?.database!=='postgres'||client.connectionParameters.host!=='127.0.0.1'||String(client.connectionParameters.port)!=='55439'||!system(systemIdentifier)||!['previous','candidate'].includes(direction)||typeof assertProtected!=='function'||typeof assertRenameBoundary!=='function'||!signal)throw Error('Disposable cloud cutover CI fixture required.');
 return switchBoundCloudDatabase(client,{recoveryId,previousOid,candidateOid,systemIdentifier,direction,assertProtected,assertRenameBoundary,signal,profile:'disposable'});
}
// Internal installed adapter. The scope is supplied by the protected native
// cluster coordinator, not a user-facing command. No reopening is performed.
export async function switchInstalledCloudDatabase(client,{scope,direction}={}){
 if(process.platform!=='win32'||client?.connectionParameters?.database!=='postgres'||client.connectionParameters.host!=='127.0.0.1'||String(client.connectionParameters.port)!=='5433'||client.connectionParameters.user!=='ars'||scope?.profile!=='installed-windows'||scope.startupAllowed!==false||scope.operationalRecoveryAuthorized!==false||!scope.signal||typeof scope.assertActive!=='function'||typeof scope.assertRenameBoundary!=='function'||!system(scope.systemIdentifier)||!['candidate','previous'].includes(direction))throw Error('Protected installed Windows cluster scope required.');
 await assertInstalledCloudClusterScope(client,scope);
 return switchBoundCloudDatabase(client,{recoveryId:scope.recoveryId,previousOid:scope.previousOid,candidateOid:scope.candidateOid,systemIdentifier:scope.systemIdentifier,direction,assertProtected:scope.assertActive,assertRenameBoundary:scope.assertRenameBoundary,signal:scope.signal,profile:'installed-windows'});
}
async function switchBoundCloudDatabase(client,{recoveryId,previousOid,candidateOid,systemIdentifier,direction,assertProtected,assertRenameBoundary,signal,profile}){
 const names=recoveryDatabaseNames(recoveryId,profile),all=Object.values(names);
 const check=async()=>{signal.throwIfAborted();if(await assertProtected()!==true)throw Error('Cutover protection lost.');signal.throwIfAborted();};
 const query=async()=> (await client.query('SELECT datname AS name,oid::text AS oid,datallowconn AS "allowConnections" FROM pg_database WHERE datname=ANY($1::text[]) ORDER BY datname',[all])).rows;
 const cluster=async()=>{const q=await client.query('SELECT current_database() AS database,system_identifier::text AS identity FROM pg_control_system()');if(q.rows?.length!==1||q.rows[0].database!=='postgres'||q.rows[0].identity!==systemIdentifier)throw Error('Cutover cluster identity changed.');};
 const inactive=async rows=>{
  if(rows.some(r=>r.allowConnections!==false))throw Error('Both cutover databases must reject connections.');
  const q=await client.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=ANY($1::text[])) OR EXISTS(SELECT 1 FROM pg_prepared_xacts WHERE database=ANY($1::text[])) AS busy",[all]);
  if(q.rows?.length!==1||q.rows[0].busy!==false)throw Error('Database activity blocks cutover.');
 };
 await check();await cluster();
 await client.query('BEGIN');
 let committed=false;
 try{
  await client.query("SET LOCAL lock_timeout='5s'");
  await client.query("SET LOCAL statement_timeout='15s'");
  const rows=await query();
  const current=classifyDatabaseCutover(rows,{recoveryId,previousOid,candidateOid,profile});
  await inactive(rows);await check();
  if(current!==direction){
   // Names are fixed/generated ASCII identifiers, never arbitrary SQL input.
   const move=(from,to)=>client.query('ALTER DATABASE "'+from+'" RENAME TO "'+to+'"');
   await move(names.active,direction==='candidate'?names.previous:names.candidate);
   signal.throwIfAborted();
   if(classifyDatabaseCutover(await query(),{recoveryId,previousOid,candidateOid,allowBetween:true,profile})!=='between')throw Error('Unexpected intermediate rename inventory.');
   if(await assertRenameBoundary()!==true)throw Error('Cutover protection lost.');
   signal.throwIfAborted();
   await move(direction==='candidate'?names.candidate:names.previous,names.active);
  }
  const observed=await query();
  if(classifyDatabaseCutover(observed,{recoveryId,previousOid,candidateOid,profile})!==direction)throw Error('Cutover selection mismatch.');
  await inactive(observed);await check();await cluster();
  await client.query('COMMIT');committed=true;
 }finally{if(!committed)await client.query('ROLLBACK');}
 // Commit acknowledgement alone is insufficient; independently inspect names/OIDs.
 await check();await cluster();
 const final=await query();
 if(classifyDatabaseCutover(final,{recoveryId,previousOid,candidateOid,profile})!==direction)throw Error('Committed database selection requires review.');
 await inactive(final);await check();
 return Object.freeze({selection:direction,originalPreserved:true,connectionsDisabled:true,operationalRecoveryAuthorized:false,startupAllowed:false});
}
