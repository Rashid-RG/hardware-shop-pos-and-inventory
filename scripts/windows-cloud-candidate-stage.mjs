// Installed Windows candidate staging, internal only. No cutover, DROP,
// original database mutation, live registration replacement or activation.
// The caller must retain the native launcher mutex and original table fence.
import pg from 'pg';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {basename,join,dirname,isAbsolute} from 'node:path';
import {open,lstat,realpath} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {verifiedDownloadedRecovery} from './cloud-recovery-download.mjs';
import {readCloudDrillReceipt,recoveryHandoffEvidenceBlockers} from './cloud-recovery-preflight.mjs';
import {readRecoverySourceManifest} from './cloud-recovery-source-verification.mjs';
import {observeRestoredCandidate} from './cloud-recovery-restored-candidate.mjs';
import {validateInstalledDatabaseBinding} from './installed-database-host.mjs';
const run=promisify(execFile);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
export function windowsCloudCandidateNames(recoveryId){
 if(!uuid(recoveryId))throw Error('Invalid candidate recovery identifier.');
 const id=recoveryId.replaceAll('-','');
 return Object.freeze({active:'hardware_pos_ars',candidate:'ars_cloud_candidate_'+id,previous:'ars_cloud_previous_'+id,archive:'/tmp/ars-cloud-'+id+'.dump'});
}
export function validateWindowsCandidateContainer(c,binding){
 const name='/ars-windows-pilot-postgres';
 const ports=c?.HostConfig?.PortBindings?.['5432/tcp'];
 const mounts=c?.Mounts?.filter(m=>m.Destination==='/var/lib/postgresql/data');
 if(c?.Name!==name||!hex(c.Id)||c.State?.Running!==true||!c.State.StartedAt||c.HostConfig?.Privileged!==false||c.Config?.Labels?.['com.docker.compose.project']!==binding.project||c.Config.Labels['com.docker.compose.service']!=='postgres'||mounts?.length!==1||mounts[0].Type!=='volume'||mounts[0].Name!==binding.volume||mounts[0].RW!==true||ports?.length!==1||ports[0].HostIp!=='127.0.0.1'||ports[0].HostPort!=='5433')throw Error('Registered PostgreSQL container differs.');
 return Object.freeze({containerId:c.Id,startedAt:c.State.StartedAt});
}
export async function stageWindowsCloudCandidate(scope,{destination,backupRoot,stem,id,drillId,registered,connection}={}){
 if(process.platform!=='win32'||scope?.owner?.database!=='hardware_pos_ars'||!scope.signal||typeof scope.assertActive!=='function'||!isAbsolute(destination||'')||!isAbsolute(backupRoot||'')||!isAbsolute(process.env.LOCALAPPDATA||'')||['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH'].some(k=>process.env[k]!==undefined))throw Error('Protected installed Windows staging required.');
 const binding=validateInstalledDatabaseBinding('win32',{schema:1,activationAllowed:false,...registered});
 if(binding.databaseOid!==String(scope.owner.databaseOid)||!['npipe:////./pipe/docker_engine','npipe:////./pipe/dockerDesktopLinuxEngine'].includes(binding.endpoint)||connection?.host!=='127.0.0.1'||String(connection.port)!=='5433'||connection.database!==binding.database||connection.user!=='ars'||connection.ssl!==false||typeof connection.password!=='string'||!connection.password)throw Error('Registered local candidate connection required.');
 const state=join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor'),recoveryId=basename(destination),names=windowsCloudCandidateNames(recoveryId);
 if(!same(dirname(destination),join(state,'cloud-recovery-rollback'))||!same(backupRoot,join(state,'runtime','backups')))throw Error('Managed candidate storage required.');
 for(const p of [state,dirname(destination),destination,backupRoot]){
  const st=await lstat(p);
  if(!st.isDirectory()||st.isSymbolicLink()||!same(await realpath(p),p))throw Error('Invalid candidate storage.');
 }
 const check=async()=>{scope.signal.throwIfAborted();await scope.assertActive();scope.signal.throwIfAborted();};
 const invoke=async(args,timeout=15000)=>{
  await check();
  const result=await run('docker.exe',args,{windowsHide:true,shell:false,timeout,maxBuffer:4*1024*1024,signal:scope.signal});
  await check();return result.stdout.trim();
 };
 const docker=(args,timeout)=>invoke(['--host',binding.endpoint,...args],timeout);
 const inspect=async()=>{
  const context=await invoke(['context','show']);
  if(context!==binding.context)throw Error('Docker context changed.');
  const endpoint=await invoke(['context','inspect',context,'--format','{{.Endpoints.docker.Host}}']);
  if(endpoint!==binding.endpoint)throw Error('Docker endpoint changed.');
  const rows=JSON.parse(await docker(['container','inspect','ars-windows-pilot-postgres']));
  if(!Array.isArray(rows)||rows.length!==1)throw Error('Unique registered container required.');
  return validateWindowsCandidateContainer(rows[0],binding);
 };
 const native=await inspect();
 const assertNative=async()=>{await check();if(!isDeepStrictEqual(await inspect(),native))throw Error('Registered PostgreSQL container restarted or changed.');return true;};
 const drill=await readCloudDrillReceipt(backupRoot,stem,id,drillId);
 if(recoveryHandoffEvidenceBlockers(drill).length)throw Error('Candidate recovery evidence incomplete.');
 const copy=await verifiedDownloadedRecovery(backupRoot,stem,id),archive=basename(copy.archive),archiveDigest=drill.memberDigests[archive];
 if(!hex(archiveDigest)||!stem.includes('-v2-'))throw Error('Bound source snapshot required.');
 const manifest=await readRecoverySourceManifest(copy.archive,drill.memberDigests);
 const retain=async(name,record)=>{
  const file=await open(join(destination,name),'wx',0o600);
  try{await file.writeFile(JSON.stringify(record)+'\n');await file.sync();}finally{await file.close();}
 };
 const admin=new pg.Client({...connection,database:'postgres',query_timeout:15000});
 let candidateOid,created=false;
 const inventory=async()=>{
  const q=await admin.query('SELECT datname AS name,oid::text AS oid,datallowconn AS allowed FROM pg_database WHERE datname=ANY($1::text[])',[ [names.active,names.candidate,names.previous] ]);
  return q.rows;
 };
 const assertOriginal=async()=>{
  await assertNative();
  const q=await admin.query('SELECT current_database() AS database,system_identifier::text AS identity FROM pg_control_system()');
  const rows=await inventory();
  if(q.rows?.length!==1||q.rows[0].database!=='postgres'||q.rows[0].identity!==binding.systemIdentifier||rows.find(r=>r.name===names.active)?.oid!==binding.databaseOid||rows.some(r=>r.name===names.previous))throw Error('Original PostgreSQL identity changed.');
  if(candidateOid&&rows.find(r=>r.name===names.candidate)?.oid!==candidateOid)throw Error('Candidate database identity changed.');
  await check();return rows;
 };
 try{
  await admin.connect();
  if((await assertOriginal()).length!==1)throw Error('Existing candidate database requires review.');
  const inside=await docker(['exec',native.containerId,'psql','-XwAt','-U','ars','-d','postgres','-v','ON_ERROR_STOP=1','-c',"SELECT system_identifier::text || ':' || (SELECT oid::text FROM pg_database WHERE datname='hardware_pos_ars') FROM pg_control_system()"]);
  if(inside!==binding.systemIdentifier+':'+binding.databaseOid)throw Error('Docker and local cluster identity differ.');
  await retain('cloud-candidate-intent.json',{schema:1,kind:'windows-cloud-candidate-intent',recoveryId,names,copyId:id,drillId,archive,archiveDigest,database:binding,native,operationalRecoveryAuthorized:false,startupAllowed:false});
  await assertOriginal();
  // Fixed generated name; do not use --create/--clean or overwrite any database.
  await admin.query('CREATE DATABASE "'+names.candidate+'" WITH TEMPLATE template0 OWNER ars');
  created=true;
  const rows=await assertOriginal();
  candidateOid=rows.find(r=>r.name===names.candidate)?.oid;
  if(!/^[1-9][0-9]{0,9}$/.test(candidateOid||'')||candidateOid===binding.databaseOid||rows.length!==2)throw Error('Candidate database creation requires review.');
  await retain('cloud-candidate-created.json',{schema:1,recoveryId,databaseOid:candidateOid,operationalRecoveryAuthorized:false});
  await docker(['cp',copy.archive,native.containerId+':'+names.archive],900000);
  if((await docker(['exec',native.containerId,'sha256sum',names.archive],900000)).split(/\s+/)[0]!==archiveDigest)throw Error('Copied candidate archive differs.');
  await assertOriginal();
  await docker(['exec',native.containerId,'pg_restore','-w','-U','ars','-d',names.candidate,'--single-transaction','--exit-on-error','--no-owner','--no-acl',names.archive],900000);
  const candidate=new pg.Client({...connection,database:names.candidate,query_timeout:65000});
  let observation;
  try{
   await candidate.connect();
   const session=(await candidate.query('SELECT pg_backend_pid() AS pid')).rows[0]?.pid;
   if(!Number.isSafeInteger(session)||session<1)throw Error('Candidate verifier session unavailable.');
   await assertOriginal();
   // Existing verifier stays connected, but new connections are rejected
   // before fingerprinting. Refuse any competing sessions or prepared work.
   await admin.query('ALTER DATABASE "'+names.candidate+'" ALLOW_CONNECTIONS false');
   const assertCandidateFence=async()=>{
    const rows=await assertOriginal();
    const q=await admin.query("SELECT count(*) FILTER (WHERE pid=$2)::int AS own,count(*) FILTER (WHERE pid<>$2)::int AS other,(SELECT count(*)::int FROM pg_prepared_xacts WHERE database=$1) AS prepared FROM pg_stat_activity WHERE datname=$1",[names.candidate,session]);
    const v=q.rows?.[0];
    if(rows.find(r=>r.name===names.candidate)?.allowed!==false||v?.own!==1||v.other!==0||v.prepared!==0)throw Error('Candidate verifier is not exclusively connected.');
    return true;
   };
   await assertCandidateFence();
   observation=await observeRestoredCandidate(candidate,{expectedIdentity:{database:names.candidate,databaseOid:candidateOid,systemIdentifier:binding.systemIdentifier},manifest,sourceEvidence:drill.sourceEvidence,archive,archiveDigest,signal:scope.signal,assertProtected:assertCandidateFence});
   await assertCandidateFence();
  }finally{await candidate.end();}
  await assertOriginal();
  const after=await assertOriginal();
  const activity=await admin.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=$1) OR EXISTS(SELECT 1 FROM pg_prepared_xacts WHERE database=$1) AS busy',[names.candidate]);
  if(after.find(r=>r.name===names.candidate)?.allowed!==false||activity.rows?.[0]?.busy!==false)throw Error('Candidate connection fence requires review.');
  if(!isDeepStrictEqual(drill,await readCloudDrillReceipt(backupRoot,stem,id,drillId)))throw Error('Cloud candidate source changed.');
  await assertOriginal();
  const result={...observation,recoveryId,names,copyId:id,drillId,native,originalDatabaseOid:binding.databaseOid,connectionsDisabled:true,operationalRecoveryAuthorized:false,startupAllowed:false};
  await retain('cloud-candidate-verified.json',result);
  await check();return Object.freeze(result);
 }catch(error){
  // A failed or uncertain creation is never deleted or reused. Disable only
  // the exact candidate if both original protection and its OID are verified.
  if(created&&candidateOid&&!scope.signal.aborted){try{await assertOriginal();await admin.query('ALTER DATABASE "'+names.candidate+'" ALLOW_CONNECTIONS false');}catch{}}
  throw Error('Candidate staging failed; retained evidence requires review.',{cause:error});
 }finally{await admin.end().catch(()=>{});}
}
