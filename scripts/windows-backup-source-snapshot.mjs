// Windows installed backup: pg_dump and original table fingerprints share
// one exported PostgreSQL snapshot. No business writes or restore authorization.
import pg from 'pg';
import dotenv from 'dotenv';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile,open} from 'node:fs/promises';
import {basename,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {fingerprintPublicTables} from './uninstall-table-fingerprints.mjs';
import {resolveWindowsMaintenanceDatabase} from './windows-maintenance-database-config.mjs';
import {normalizeMaintenanceClusterIdentity,assertMaintenanceClusterMatch} from './maintenance-cluster-identity.mjs';
const run=promisify(execFile);
const identitySQL="SELECT current_database() AS database, system_identifier::text AS system_identifier, (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS database_oid FROM pg_control_system()";
export function sourceSnapshotManifest(archive,sha256,tables){
 if(typeof archive!=='string'||!/^ars-hardware_pos_ars-[0-9]{8}-[0-9]{6}-[0-9]{3}-[a-f0-9]{32}-v2-(?:with-uploads|database-only)\.dump$/.test(archive)||typeof sha256!=='string'||! /^[a-f0-9]{64}$/.test(sha256)||!tables||Array.isArray(tables)||typeof tables!=='object')throw Error('Invalid source backup evidence.');
 const names=Object.keys(tables);
 if(names.length<8||names.length>10000||!['products','customers','sales_transactions','sales_transaction_items','purchase_orders','purchase_order_items','supplier_payments','customer_credit_payments'].every(k=>Object.hasOwn(tables,k))||names.some(k=>!k||!Number.isSafeInteger(tables[k]?.rows)||tables[k].rows<0||! /^[a-f0-9]{64}$/.test(tables[k]?.sha256)))throw Error('Incomplete original table fingerprints.');
 return {version:1,archive,dumpSha256:sha256,tables};
}
export async function captureSharedSnapshot(client,dump,fingerprint=fingerprintPublicTables){
 await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 try{
  const result=await client.query('SELECT pg_export_snapshot() AS snapshot');
  const snapshot=result.rows?.[0]?.snapshot;
  if(result.rows?.length!==1||typeof snapshot!=='string'||! /^[0-9A-Fa-f-]+$/.test(snapshot)||snapshot.length>128)throw Error('Invalid exported snapshot.');
  const digest=await dump(snapshot);
  const tables=await fingerprint(client);
  await client.query('COMMIT');
  return {digest,tables};
 }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}
}
async function main(){
 if(process.platform!=='win32'||process.argv.length!==7||['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH'].some(k=>process.env[k]!==undefined))throw Error('Installed local Windows backup required.');
 const [configPath,container,remote,manifestPath,archive]=process.argv.slice(2);
 if(!/^[a-f0-9]{64}$/.test(container)||remote!=='/tmp/'+archive||basename(manifestPath)!==archive.slice(0,-5)+'.manifest.json.partial')throw Error('Invalid snapshot capture destination.');
 const config=resolveWindowsMaintenanceDatabase(dotenv.parse(await readFile(configPath)));
 if(config.database!=='hardware_pos_ars')throw Error('Installed ARS source database required.');
 const docker=async(args,timeout=15000)=>(await run('docker.exe',args,{timeout,windowsHide:true,maxBuffer:65536})).stdout.trim();
 const endpoint=await docker(['context','inspect','--format','{{.Endpoints.docker.Host}}']);
 if(!['npipe:////./pipe/docker_engine','npipe:////./pipe/dockerDesktopLinuxEngine'].includes(endpoint))throw Error('Local Docker endpoint required.');
 const fixed=(args,timeout)=>docker(['--host',endpoint,...args],timeout);
 const psql=['exec',container,'psql','-XqAt','-w','-F','|','-v','ON_ERROR_STOP=1','-h','/var/run/postgresql','-p','5432','-U',config.user,'-d',config.database];
 const client=new pg.Client({...config.connection,query_timeout:300000});
 const observe=async()=>{
  if(await fixed(['inspect','--type','container','--format','{{.Id}}',config.container])!==container)throw Error('Registered Docker container changed.');
  const [database,system_identifier,database_oid,...extra]=(await fixed([...psql,'-c',identitySQL])).split('|');
  if(extra.length)throw Error('Invalid Docker identity response.');
  const actual=normalizeMaintenanceClusterIdentity({database,system_identifier,database_oid},config.database);
  const rows=(await client.query(identitySQL)).rows;
  if(rows.length!==1)throw Error('Unique source database required.');
  assertMaintenanceClusterMatch(actual,normalizeMaintenanceClusterIdentity(rows[0],config.database));
  return actual;
 };
 await client.connect();
 try{
  const identity=await observe();
  const {digest,tables}=await captureSharedSnapshot(client,async snapshot=>{
   await fixed(['exec',container,'pg_dump','-w','-h','/var/run/postgresql','-p','5432','-U',config.user,'-d',config.database,'-Fc','--snapshot',snapshot,'-f',remote],900000);
   const hash=(await fixed(['exec',container,'sha256sum',remote],300000)).split(/\s+/)[0];
   if(!/^[a-f0-9]{64}$/.test(hash))throw Error('Source archive digest unavailable.');
   return hash;
  });
  assertMaintenanceClusterMatch(identity,await observe());
  if(await docker(['context','inspect','--format','{{.Endpoints.docker.Host}}'])!==endpoint)throw Error('Docker endpoint changed.');
  const manifest=sourceSnapshotManifest(archive,digest,tables);
  const data=JSON.stringify(manifest)+'\n';
  if(Buffer.byteLength(data)>16777216)throw Error('Source manifest too large.');
  const file=await open(manifestPath,'wx',0o600);
  try{await file.writeFile(data);await file.sync();}finally{await file.close();}
 }finally{await client.end();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{console.error('Original snapshot capture failed. Backup not published.');process.exitCode=1;});
