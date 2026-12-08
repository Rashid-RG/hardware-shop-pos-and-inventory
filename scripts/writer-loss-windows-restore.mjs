// Windows Docker Desktop isolated restore. No live container, credentials, volume or port.
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {join} from 'node:path';
import {createReadStream} from 'node:fs';
import {lstat,realpath} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {fingerprintIsolatedPortableCatalog} from './uninstall-table-fingerprints.mjs';
const run=promisify(execFile);
const tables=['products','customers','sales_transactions','sales_transaction_items','purchase_orders','purchase_order_items','supplier_payments','customer_credit_payments'];
export function isolatedContainerArgs(name,password){
 if(!/^ars-incident-test-[a-f0-9]{32}$/.test(name)||! /^[a-f0-9]{64}$/.test(password))throw Error('Invalid isolated instance identity.');
 return ['run','-d','--pull=never','--network','none','--name',name,'--label','com.rsnextward.ars-purpose=incident-restore-test','--tmpfs','/var/lib/postgresql/data:rw,mode=0700','-e','POSTGRES_USER=restore_admin','-e','POSTGRES_DB=ars_rehearsal','-e','POSTGRES_PASSWORD='+password,'postgres:16-alpine'];
}
// Stream rows from the isolated database, never retain or print raw records.
async function fingerprintDockerTable(endpoint,id,table){
 const quoted='"'+table.replaceAll('"','""')+'"';
 const sql="BEGIN READ ONLY; SET LOCAL TIME ZONE 'UTC'; SET LOCAL DateStyle='ISO, YMD'; SET LOCAL extra_float_digits=3; SET LOCAL bytea_output='hex'; SELECT row_to_json(t)::text FROM public."+quoted+' t ORDER BY row_to_json(t)::text COLLATE "C"; ROLLBACK;';
 return new Promise((resolve,reject)=>{
  const child=spawn('docker.exe',['--host',endpoint,'exec',id,'psql','-XqAt','-U','restore_admin','-d','ars_rehearsal','-v','ON_ERROR_STOP=1','-c',sql],{windowsHide:true,stdio:['ignore','pipe','ignore']});
  const hash=createHash('sha256');let rows=0,failed=false;
  const timer=setTimeout(()=>{failed=true;child.kill();},300000);
  child.stdout.on('data',chunk=>{hash.update(chunk);for(const byte of chunk)if(byte===10)rows++;});
  child.on('error',()=>{clearTimeout(timer);reject(Error('Isolated fingerprint worker failed.'));});
  child.on('close',code=>{clearTimeout(timer);if(failed||code!==0||!Number.isSafeInteger(rows))reject(Error('Isolated fingerprint query failed.'));else resolve({rows,sha256:hash.digest('hex')});});
 });
}
export async function runWindowsIsolatedRestore(root,backup,{includeFingerprints=false,archiveDirectory=join(root,'backups'),inspectBusiness=null}={}){
 if(process.platform!=='win32'||backup.state!=='archive-integrity-matched'||!/^ars-[A-Za-z0-9_-]+\.dump$/.test(backup.archive)||! /^[a-f0-9]{64}$/.test(backup.archiveSha256))throw Error('Verified Windows backup required.');

 const folder=await realpath(archiveDirectory);
 const folderInfo=await lstat(archiveDirectory);
 if(!folderInfo.isDirectory()||folderInfo.isSymbolicLink()||folder.toLowerCase()!==archiveDirectory.toLowerCase())throw Error('Invalid isolated archive directory.');
 const archivePath=join(folder,backup.archive),archiveInfo=await lstat(archivePath);
 if(!archiveInfo.isFile()||archiveInfo.isSymbolicLink()||(await realpath(archivePath)).toLowerCase()!==archivePath.toLowerCase())throw Error('Invalid isolated archive file.');
 const invokeDocker=async(args,timeout=900000)=>(await run('docker.exe',args,{timeout,maxBuffer:1048576,windowsHide:true})).stdout.trim();
 if(process.env.DOCKER_HOST||process.env.DOCKER_CONTEXT)throw Error('Docker endpoint override not allowed.');
 const context=await invokeDocker(['context','show'],5000);
 const endpoint=await invokeDocker(['context','inspect',context,'--format','{{.Endpoints.docker.Host}}'],5000);
 if(!/^npipe:\/\/\/\/\.\/pipe\/[A-Za-z0-9_-]+$/.test(endpoint))throw Error('Local Docker Desktop endpoint required.');
 const docker=(args,timeout)=>invokeDocker(['--host',endpoint,...args],timeout);
 const name='ars-incident-test-'+randomUUID().replaceAll('-','');
 const command=isolatedContainerArgs(name,randomBytes(32).toString('hex'));
 let id;
 try{
  await docker(['image','inspect','postgres:16-alpine'],10000);
  id=await docker(command,120000);
  if(!/^[a-f0-9]{64}$/.test(id))throw Error('Invalid test container ID.');
  const config=JSON.parse(await docker(['inspect',id,'--format','{{json .}}'],10000));
  if(config.Name!=='/'+name||config.Config.Labels['com.rsnextward.ars-purpose']!=='incident-restore-test'||config.HostConfig.NetworkMode!=='none'||Object.keys(config.HostConfig.PortBindings??{}).length||config.HostConfig.Privileged||!config.HostConfig.Tmpfs?.['/var/lib/postgresql/data']||config.Mounts.some(m=>m.Type!=='tmpfs'))throw Error('Test container isolation not verified.');
  let ready=false;
  for(let i=0;i<90;i++){try{await docker(['exec',id,'pg_isready','-h','127.0.0.1','-U','restore_admin','-d','ars_rehearsal'],5000);ready=true;break;}catch{await delay(2000);}}
  if(!ready)throw Error('Test database unavailable.');
  await docker(['cp',archivePath,id+':/tmp/incident.dump']);
  const copied=await docker(['exec',id,'sha256sum','/tmp/incident.dump']);
  if(copied.split(/\s+/)[0]!==backup.archiveSha256)throw Error('Copied archive mismatch.');
  await docker(['exec',id,'pg_restore','-U','restore_admin','-d','ars_rehearsal','--single-transaction','--exit-on-error','--no-owner','--no-acl','/tmp/incident.dump']);
  let uploadArchiveChecked=false;
  if(backup.uploadsIncluded){
   const zip=join(folder,backup.archive.slice(0,-5)+'-uploads.zip');
   const sidecar=zip+'.sha256';
   const stat=await lstat(zip),meta=await lstat(sidecar);
   if(!stat.isFile()||!meta.isFile()||meta.size>4096||(await realpath(zip)).toLowerCase()!==zip.toLowerCase()||(await realpath(sidecar)).toLowerCase()!==sidecar.toLowerCase())throw Error('Invalid upload archive.');
   const {readFile}=await import('node:fs/promises');
   const expected=(await readFile(sidecar,'utf8')).trim().split(/\s+/)[0].toLowerCase();
   if(!/^[a-f0-9]{64}$/.test(expected))throw Error('Invalid upload checksum.');
   const hash=createHash('sha256');
   for await(const chunk of createReadStream(zip))hash.update(chunk);
   if(hash.digest('hex')!==expected)throw Error('Upload checksum mismatch.');
   await docker(['cp',zip,id+':/tmp/incident-uploads.zip']);
   if((await docker(['exec',id,'sha256sum','/tmp/incident-uploads.zip'])).split(/\s+/)[0]!==expected)throw Error('Copied uploads mismatch.');
   // BusyBox unzip -t is not portable across versions. Stream decompressed
   // bytes to /dev/null, with no extracted paths and no live filesystem.
   await docker(['exec',id,'sh','-c','unzip -p /tmp/incident-uploads.zip >/dev/null']);
   uploadArchiveChecked=true;
  }
  const counts={};
  for(const t of tables){
   const n=await docker(['exec',id,'psql','-X','-U','restore_admin','-d','ars_rehearsal','-v','ON_ERROR_STOP=1','-Atc','SELECT count(*) FROM public."'+t+'"']);
   if(!/^\d+$/.test(n)||!Number.isSafeInteger(Number(n)))throw Error('Invalid restored count.');
   counts[t]=Number(n);
  }
  let businessIntegrity;
  if(inspectBusiness){
   const query=async sql=>{
    if(typeof sql!=='string'||!sql.startsWith('SELECT '))throw Error('Unexpected isolated business query.');
    const statement="BEGIN READ ONLY; SET LOCAL search_path=pg_catalog; SET LOCAL statement_timeout='30s'; SELECT COALESCE(json_agg(q),'[]'::json) FROM ("+sql+") q; ROLLBACK;";
    const rows=JSON.parse(await docker(['exec',id,'psql','-XqAt','-U','restore_admin','-d','ars_rehearsal','-v','ON_ERROR_STOP=1','-c',statement],40000));
    if(!Array.isArray(rows))throw Error('Invalid isolated business observation.');return rows;
   };
   businessIntegrity=await inspectBusiness(query);
  }
  let tableFingerprints,portableCatalog;
  if(includeFingerprints){
   const names=JSON.parse(await docker(['exec',id,'psql','-XqAt','-U','restore_admin','-d','ars_rehearsal','-v','ON_ERROR_STOP=1','-c',"SELECT COALESCE(json_agg(tablename ORDER BY tablename COLLATE \"C\"),'[]'::json) FROM pg_tables WHERE schemaname='public'"]));
   if(!Array.isArray(names)||!names.length||names.some(n=>typeof n!=='string'||!n)||new Set(names).size!==names.length)throw Error('Invalid restored table inventory.');
   tableFingerprints=Object.create(null);
   for(const table of names)tableFingerprints[table]=await fingerprintDockerTable(endpoint,id,table);
   const isolated={async query(sql){
    if(typeof sql!=='string'||!sql.startsWith('SELECT '))throw Error('Unexpected isolated catalog operation.');
    const statement="BEGIN READ ONLY; SET LOCAL search_path = pg_catalog; SELECT COALESCE(json_agg(q),'[]'::json) FROM ("+sql+") q; ROLLBACK;";
    const rows=JSON.parse(await docker(['exec',id,'psql','-XqAt','-U','restore_admin','-d','ars_rehearsal','-v','ON_ERROR_STOP=1','-c',statement]));
    if(!Array.isArray(rows))throw Error('Invalid isolated catalog observation.');
    return {rows};
   }};
   portableCatalog=await fingerprintIsolatedPortableCatalog(isolated);
   if(JSON.stringify(await fingerprintIsolatedPortableCatalog(isolated))!==JSON.stringify(portableCatalog))throw Error('Isolated catalog observation changed.');
  }
  return {...(includeFingerprints?{tableFingerprints,portableCatalog}:{}),...(inspectBusiness?{businessIntegrity}:{}),backup:backup.archive,sha256:backup.archiveSha256,testedAt:new Date().toISOString(),restoreTestPassed:true,liveRestoreApproved:false,isolation:'separate-postgres-instance',liveVolumeMounted:false,publishedPort:false,counts,uploadArchiveChecked};
 }catch{throw Error('Isolated Windows restore failed; no recovery authorized.');}
 finally{if(/^[a-f0-9]{64}$/.test(id??''))await docker(['rm','-f','-v',id],120000);}
}
