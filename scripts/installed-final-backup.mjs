// Final stopped-business backup, bound to the same coordinator session.
// No database restore, deletion, activation or rotation of existing archives.
import {open,lstat,realpath,readdir,mkdir} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,resolve,dirname,basename,isAbsolute} from 'node:path';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {fingerprintPublicTables,assertFingerprintMatch} from './uninstall-table-fingerprints.mjs';
import {verifyBackup} from './verify-backup.mjs';
import {runMaintenanceChild} from './database-maintenance-child.mjs';
import {runVerifiedInstalledWindowsBackup} from './windows-verified-installed-backup.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const validIntent=b=>b?.schema===1&&typeof b.id==='string'&&/^[a-f0-9]{32}$/.test(b.id)&&hex(b.previous)&&hex(b.candidate)&&b.previous!==b.candidate;
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
const hash=b=>createHash('sha256').update(b).digest('hex');
async function directory(p){
 if(typeof p!=='string'||!isAbsolute(p)||!same(resolve(p),p)||!same(await realpath(p),p)||!(await lstat(p)).isDirectory())throw Error('Invalid final backup directory.');
}
async function check(scope){
 if(!scope?.signal||scope.signal.aborted||typeof scope.assertActive!=='function'||await scope.assertActive()!==true||scope.signal.aborted)throw Error('Final backup protection lost.');
}
async function syncDir(p){if(process.platform!=='win32'){const fd=await open(p,'r');try{await fd.sync();}finally{await fd.close();}}}
async function component(file,scope,destination){
 const info=await lstat(file);
 if(!info.isFile()||info.size<1||!same(await realpath(file),file))throw Error('Invalid final backup component.');
 const input=await open(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 let output;
 try{
  const initial=await input.stat();if(!stable(info,initial))throw Error('Final backup component changed.');
  if(destination)output=await open(destination,'wx',0o600);
  const digest=createHash('sha256');let bytes=0;
  for await(const chunk of input.createReadStream({autoClose:false})){
   scope.signal.throwIfAborted();digest.update(chunk);bytes+=chunk.length;
   if(output){let offset=0;while(offset<chunk.length){const {bytesWritten}=await output.write(chunk,offset,chunk.length-offset);if(bytesWritten<1)throw Error('Incomplete backup copy.');offset+=bytesWritten;}}
  }
  if(output)await output.sync();
  if(bytes!==initial.size||!stable(initial,await input.stat())||!stable(initial,await lstat(file)))throw Error('Final backup component changed.');
  return {name:basename(file),size:bytes,sha256:digest.digest('hex')};
 }finally{try{if(output)await output.close();}finally{await input.close();}}
}
function members(name){
 if(typeof name!=='string'||!/^(?:ars-mint|ars-hardware_pos_ars)-[A-Za-z0-9_-]+-with-uploads\.dump$/.test(name))throw Error('Full database and uploads archive required.');
 const stem=name.slice(0,-5);
 return [name,name+'.sha256',stem+'-uploads.zip',stem+'-uploads.zip.sha256',...(name.includes('-v2-')?[stem+'.manifest.json',stem+'.manifest.json.sha256']:[])].sort();
}
async function readReceipt(folder){
 const file=join(folder,'final-backup.json'),info=await lstat(file);
 if(!info.isFile()||info.size<1||info.size>16*1024*1024||!same(await realpath(file),file))throw Error('Invalid final backup receipt.');
 const fd=await open(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 try{const raw=await fd.readFile();if(raw.length!==info.size||!stable(info,await fd.stat())||!stable(info,await lstat(file)))throw Error('Final backup receipt changed.');return {raw,record:JSON.parse(raw)};}finally{await fd.close();}
}
// Worker may write an archive elsewhere; only the exact verified components
// are copied into the dedicated empty transaction backup directory.
export async function pinFinalBackup({folder,archive,intent,expected,scope,tables}){
 if(!validIntent(intent)||!expected||expected.database!=='hardware_pos_ars'||!/^\d{1,20}$/.test(expected.systemIdentifier)||!/^\d{1,10}$/.test(expected.databaseOid)||!tables||!Object.keys(tables).length)throw Error('Bound final backup evidence required.');
 await check(scope);await directory(folder);
 if((await readdir(folder)).length)throw Error('Final backup archive must be new and empty.');
 await directory(dirname(archive));
 const name=basename(archive),names=members(name),source=dirname(archive);
 if(same(source,folder))throw Error('Worker and pinned recovery storage must be separate.');
 await verifyBackup(archive,{signal:scope.signal});
 const entries=[];
 for(const member of names){
  await check(scope);
  const value=await component(join(source,member),scope,join(folder,member));
  const copy=await component(join(folder,member),scope);
  if(JSON.stringify(copy)!==JSON.stringify(value))throw Error('Pinned backup copy mismatch.');
  entries.push(value);
 }
 await verifyBackup(join(folder,name),{signal:scope.signal});
 const record={schema:1,kind:'installed-final-stopped-backup',id:intent.id,previous:intent.previous,candidate:intent.candidate,database:{database:expected.database,systemIdentifier:expected.systemIdentifier,databaseOid:expected.databaseOid},archive:name,entries,tables,quiesced:true,activationAllowed:false};
 const raw=Buffer.from(JSON.stringify(record)+'\n');
 await check(scope);
 const fd=await open(join(folder,'final-backup.json'),'wx',0o600);
 try{await fd.writeFile(raw);await fd.sync();}finally{await fd.close();}
 await syncDir(folder);await check(scope);
 const digest=hash(raw);
 await verifyPinnedFinalBackup({folder,binding:{...intent,backup:digest},expected,scope});
 return Object.freeze({digest,verified:true,quiesced:true});
}
export async function verifyPinnedFinalBackup({folder,binding,expected,scope}){
 if(!validIntent(binding)||!hex(binding.backup))throw Error('Bound recovery archive digest required.');
 await check(scope);await directory(folder);
 const {raw,record:r}=await readReceipt(folder);
 if(hash(raw)!==binding.backup||r.schema!==1||r.kind!=='installed-final-stopped-backup'||['id','previous','candidate'].some(k=>r[k]!==binding[k])||r.quiesced!==true||r.activationAllowed!==false||['database','systemIdentifier','databaseOid'].some(k=>r.database?.[k]!==expected[k])||!r.tables||!Object.keys(r.tables).length)throw Error('Final backup binding mismatch.');
 const names=members(r.archive);
 if(JSON.stringify((await readdir(folder)).sort())!==JSON.stringify([...names,'final-backup.json'].sort())||!Array.isArray(r.entries)||r.entries.length!==names.length)throw Error('Unexpected final backup inventory.');
 for(const [i,name] of names.entries()){
  await check(scope);const observed=await component(join(folder,name),scope);
  if(r.entries[i]?.name!==name||r.entries[i].size!==observed.size||r.entries[i].sha256!==observed.sha256)throw Error('Final backup component mismatch.');
 }
 await verifyBackup(join(folder,r.archive),{signal:scope.signal});
 if(!(await readReceipt(folder)).raw.equals(raw))throw Error('Final backup receipt changed.');
 await check(scope);return true;
}
// Actual installed worker dispatch. Platform owns native mutex, shutdown and
// permanent storage mapping; no new database session is acquired here.
export function createInstalledFinalBackup({client,expected,project,toolProject=project,runtime,archiveRoot,assertStopped,verifyInstallation}={}){
 if(!client||expected?.database!=='hardware_pos_ars'||![project,toolProject,runtime,archiveRoot].every(p=>typeof p==='string'&&isAbsolute(p))||![assertStopped,verifyInstallation].every(f=>typeof f==='function'))throw Error('Verified installed backup context required.');
 const folder=join(archiveRoot,'final-backup');
 return Object.freeze({
  async createFinalBackup(intent,scope){
   if(!validIntent(intent)||scope.owner?.database!==expected.database||scope.owner?.databaseOid!==expected.databaseOid)throw Error('Final backup database ownership mismatch.');
   await check(scope);await directory(project);await directory(runtime);await directory(archiveRoot);
   if(await assertStopped()!==true||await verifyInstallation()!==true)throw Error('Installed shutdown or identity unverified.');
   return withMaintenanceTableFence(client,scope,async fence=>{
    // The existing table-fence guard resolves undefined on success; wrap
    // it with a strict boolean contract for the shared backup verifier.
    const protectedScope=Object.freeze({...fence,assertActive:async()=>{await fence.assertActive();return true;}});
    await check(protectedScope);
    const tables=await fingerprintPublicTables(client);
    let archive;
    if(process.platform==='linux'){
     for(const member of ['.env.local','uploads','backups'])if(await realpath(join(project,member))!==join(runtime,member))throw Error('Mint runtime mapping mismatch.');
     const stdout=await runMaintenanceChild(protectedScope,'/usr/bin/python3',['-E','-s','-B',join(project,'scripts/mint/backup.py'),'--retain-all','--protected-cluster',expected.systemIdentifier,expected.databaseOid],{cwd:project,timeoutMs:900000,maxOutput:65536});
     const lines=stdout.split(/\r?\n/).filter(x=>x.startsWith('ARS_ARCHIVE='));
     if(lines.length!==1)throw Error('Unique Mint final backup required.');
     archive=await realpath(lines[0].slice('ARS_ARCHIVE='.length));
     if(dirname(archive)!==join(runtime,'backups'))throw Error('Unexpected Mint archive destination.');
    }else if(process.platform==='win32'){
     if(!same(process.env.ARS_RUNTIME_ROOT||'',runtime))throw Error('Windows backup must use the permanent runtime.');
     const worker=join(archiveRoot,'native-backup');await mkdir(worker,{mode:0o700});
     archive=(await runVerifiedInstalledWindowsBackup(client,protectedScope,{root:toolProject,destination:worker})).archive;
    }else throw Error('Unsupported installed backup platform.');
    assertFingerprintMatch(tables,await fingerprintPublicTables(client));
    await check(protectedScope);
    await mkdir(folder,{mode:0o700});
    const result=await pinFinalBackup({folder,archive,intent,expected,scope:protectedScope,tables});
    if(await assertStopped()!==true||await verifyInstallation()!==true)throw Error('Installed backup context changed.');
    await check(protectedScope);return result;
   });
  },
  verifyBackup:(binding,scope)=>verifyPinnedFinalBackup({folder,binding,expected,scope})
 });
}
