// Fresh backup + isolated full-table comparison. No live restore or clearance.
import {lstat,realpath,open,mkdir,readFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {resolve,join,dirname,basename,isAbsolute} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import pg from 'pg';
import {readWindowsInstalledSelection} from './installed-release-selection.mjs';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {validateInstalledDatabaseBinding} from './installed-database-host.mjs';
import {inspectWriterLoss} from './writer-loss-inspection.mjs';
import {configSnapshot,restoreForFullComparison,compareRestoredTables} from './writer-loss-full-compare.mjs';
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {fingerprintPublicTables,assertFingerprintMatch} from './uninstall-table-fingerprints.mjs';
import {runMaintenanceChild} from './database-maintenance-child.mjs';
import {runVerifiedInstalledWindowsBackup} from './windows-verified-installed-backup.mjs';
import {verifyBackup} from './verify-backup.mjs';
const blocked={startupAllowed:false,recoveryAllowed:false,liveRestorePerformed:false,accountingVerified:false};
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
const hash=b=>createHash('sha256').update(b).digest('hex');
const dbKeys=['database','systemIdentifier','databaseOid'];
export function validDrain(r,i){
 return i?.state==='reconciliation-required'&&r?.schema===1&&r.kind==='incident-session-drained'&&r.pid===i.pid&&r.incidentDigest===i.incidentDigest&&r.poolDrained===true&&r.writerSessionClosed===true&&r.ordinaryShutdownVerified===false&&r.startupAllowed===false&&r.recoveryAllowed===false;
}
async function plain(p,dir){
 const st=await lstat(p);
 if(!same(await realpath(p),p)||(dir?!st.isDirectory():!st.isFile()))throw Error('Unexpected managed path.');
 return st;
}
async function record(p){
 const st=await plain(p,false);
 if(st.size<1||st.size>65536)throw Error('Invalid evidence size.');
 const f=await open(p,'r');
 try{
  const raw=await f.readFile(),after=await f.stat(),last=await lstat(p);
  if(raw.length!==st.size||['dev','ino','size','mtimeMs','ctimeMs'].some(k=>st[k]!==after[k]||st[k]!==last[k]))throw Error('Evidence changed.');
  return {value:JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,'')),digest:hash(raw)};
 }finally{await f.close();}
}
async function fileHash(p,signal){
 await plain(p,false);
 const h=createHash('sha256');
 for await(const chunk of createReadStream(p)){signal.throwIfAborted();h.update(chunk);}
 return h.digest('hex');
}
async function retainReport(root,result){
 const folder=join(root,'recovery-backup-tests');
 await mkdir(folder,{recursive:true,mode:0o700});await plain(folder,true);
 const fd=await open(join(folder,randomUUID()+'.json'),'wx',0o600);
 try{await fd.writeFile(JSON.stringify(result)+'\n');await fd.sync();}finally{await fd.close();}
 if(process.platform!=='win32'){const d=await open(folder,'r');try{await d.sync();}finally{await d.close();}}
}
export async function createVerifiedIncidentBackup(root,expected,confirmation){
 return verifiedBackup(root,expected,confirmation,null);
}
// A signed, selected v1.1.19 Windows review may request the existing
// backup operation. The native supervisor remains the original installation.
export async function createOwner112Backup(root,expected,confirmation,selected){
 if(process.platform!=='win32'||selected?.version!=='1.1.19')throw Error('Selected Windows release required.');
 return verifiedBackup(root,expected,confirmation,selected);
}
async function verifiedBackup(root,expected,confirmation,selected){
 if(confirmation!=='CREATE VERIFIED INCIDENT BACKUP'||typeof root!=='string'||!isAbsolute(root)||expected?.database!=='hardware_pos_ars'||typeof expected.systemIdentifier!=='string'||!/^\d{1,20}$/.test(expected.systemIdentifier)||typeof expected.databaseOid!=='string'||!/^\d{1,10}$/.test(expected.databaseOid))throw Error('Explicit registered backup request required.');
 const loc=installedStartupLocations(),entryProject=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 let project=entryProject;
 let checkSelection=async()=>{};
 root=resolve(root);
 if(!same(root,loc.runtime))throw Error('Permanent registered runtime required.');
 for(const p of [root,loc.state,loc.control,join(root,'backups'),join(root,'uploads')])await plain(p,true);
 const bindingPath=join(loc.control,'database-binding.json'),binding=await record(bindingPath);
 const registered=validateInstalledDatabaseBinding(loc.platform,binding.value);
 if(dbKeys.some(k=>registered[k]!==expected[k]))throw Error('Registered database mismatch.');
 if(loc.platform==='win32'){
  const registration=await record(join(loc.state,'runtime-registration.json'));
  if(selected){
   const check=async()=>{
    const actual=await readWindowsInstalledSelection(loc);
    if(!same(entryProject,join(loc.state,'prepared-releases','1.1.19'))||!same(actual.project,entryProject)||
     actual.version!=='1.1.19'||actual.digest!==selected.digest||actual.serverDigest!==selected.serverDigest||
     (await record(join(loc.state,'runtime-registration.json'))).digest!==registration.digest)throw Error('Owner backup selection changed.');
   };
   checkSelection=check;
   await check();
   project=registration.value.project;
   if(!isAbsolute(project)||!same(await realpath(project),project))throw Error('Original installation required.');
  }
  if(!same(registration.value.project,project)||!same(registration.value.runtime,root)||registration.value.activationAllowed!==false||registration.value.databaseBindingDigest!==binding.digest)throw Error('Runtime registration mismatch.');
 }else{
  if(!same(await realpath(join(loc.state,'project')),project))throw Error('Mint project binding mismatch.');
  for(const n of ['.env.local','uploads','backups'])if(!same(await realpath(join(project,n)),join(root,n)))throw Error('Runtime mapping mismatch.');
 }
 const incident=await inspectWriterLoss(root),drainPath=join(root,'.ars-writer-drain.json'),drain=await record(drainPath),config=await configSnapshot(root);
 if(!validDrain(drain.value,incident)||config.options.database!==expected.database)throw Error('Verified incident session drain required.');
 const client=new pg.Client({...config.options,query_timeout:60000,options:'-c statement_timeout=60000'});
 const checkEvidence=async()=>{
  await checkSelection();
  if((await inspectWriterLoss(root)).incidentDigest!==incident.incidentDigest||(await record(drainPath)).digest!==drain.digest||(await record(bindingPath)).digest!==binding.digest||(await configSnapshot(root)).digest!==config.digest)throw Error('Incident or database binding changed.');
  // Separate maintenance workflows must not be mixed into this incident.
  for(const n of ['installed-update-pending.json','maintenance.json','maintenance-shutdown.json','maintenance-hold.json','handoff-pending.json','runtime-activation-interrupted.json','runtime-switch-intent.json','repair-interrupted.json']){
   try{await lstat(join(loc.control,n));throw Error('Separate maintenance evidence requires review.');}catch(e){if(e.code!=='ENOENT')throw e;}
  }
  try{await lstat(join(root,'.ars-writer-recovery-pending.json'));throw Error('Interrupted closure requires review.');}catch(e){if(e.code!=='ENOENT')throw e;}
 };
 await checkEvidence();
 return withMaintenanceSession(client,expected.database,async session=>{
  const verify=async()=>{
   await session.assertActive();
   const q=await client.query("SELECT current_database() AS database,system_identifier::text AS \"systemIdentifier\",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_control_system()");
   if(q.rows.length!==1||dbKeys.some(k=>q.rows[0][k]!==expected[k])||session.owner.databaseOid!==expected.databaseOid)throw Error('Cluster identity changed.');
   await checkEvidence();await session.assertActive();
  };
  await verify();
  return withMaintenanceTableFence(client,session,async fence=>{
   const scope=Object.freeze({...fence,assertActive:async()=>{await fence.assertActive();return true;}});
   const before=await fingerprintPublicTables(client);
   let archive;
   if(loc.platform==='win32'){
    const old=process.env.ARS_RUNTIME_ROOT;
    if(old!==undefined&&!same(old,root))throw Error('Unexpected runtime override.');
    try{
     process.env.ARS_RUNTIME_ROOT=root;
     archive=(await runVerifiedInstalledWindowsBackup(client,scope,{root:project,destination:join(root,'backups')})).archive;
    }finally{if(old===undefined)delete process.env.ARS_RUNTIME_ROOT;else process.env.ARS_RUNTIME_ROOT=old;}
   }else{
    const stdout=await runMaintenanceChild(scope,'/usr/bin/python3',['-E','-s','-B',join(project,'scripts/mint/backup.py'),'--retain-all','--protected-cluster',expected.systemIdentifier,expected.databaseOid],{cwd:project,timeoutMs:900000,maxOutput:65536});
    const lines=stdout.split(/\r?\n/).filter(x=>x.startsWith('ARS_ARCHIVE='));
    if(lines.length!==1)throw Error('Unique backup archive required.');
    archive=await realpath(lines[0].slice('ARS_ARCHIVE='.length));
   }
   if(!same(dirname(archive),join(root,'backups'))||!/^ars-[A-Za-z0-9_-]+-with-uploads\.dump$/.test(basename(archive)))throw Error('Managed full backup required.');
   await verifyBackup(archive,{signal:scope.signal});
   const sha=await fileHash(archive,scope.signal),backup={state:'archive-integrity-matched',archive:basename(archive),archiveSha256:sha,uploadsIncluded:true};
   await scope.assertActive();
   const report=await restoreForFullComparison(root,backup);
   const comparison=compareRestoredTables(before,report.tableFingerprints,report,backup);
   await verify();await scope.assertActive();
   assertFingerprintMatch(before,await fingerprintPublicTables(client));
   await verifyBackup(archive,{signal:scope.signal});
   if(await fileHash(archive,scope.signal)!==sha)throw Error('Backup changed.');
   await scope.assertActive();await verify();
   const result={schema:1,state:'fresh-incident-backup-verified',incidentDigest:incident.incidentDigest,archive:backup.archive,archiveSha256:sha,tableCount:comparison.tableCount,tableSetDigest:hash(JSON.stringify(Object.entries(before).sort(([a],[b])=>a<b?-1:a>b?1:0))),recordedAt:new Date().toISOString(),observationOnly:true,...blocked};
   await retainReport(root,result);await scope.assertActive();
   return result;
  });
 });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  if(process.argv.length!==7)throw Error('Expected backup request.');
  const [root,database,systemIdentifier,databaseOid,confirmation]=process.argv.slice(2);
  console.log(JSON.stringify(await createVerifiedIncidentBackup(root,{database,systemIdentifier,databaseOid},confirmation)));
 }catch{console.error('Protected backup unavailable. Existing evidence retained; no startup authorized.');process.exitCode=1;}
}
