// Internal closure for verified Windows same-version repairs.
 // No database restoration. A retained repair marker blocks ordinary startup
 // until the exact restart archive and authorization have been published.
import {open,lstat,realpath,unlink} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {verifyBackup as verifyBackupSet} from './verify-backup.mjs';
import {isDeepStrictEqual} from 'node:util';
import {inspectArchivedRepairCompletion} from './windows-repair-completion.mjs';
import {inspectWindowsRepairRuntime,assertRepairPlanRuntime} from './windows-repair-runtime-binding.mjs';
import {buildDigest} from './windows-repair-build-switch.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const hash=b=>createHash('sha256').update(b).digest('hex');
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
const markers=['maintenance-shutdown.json','maintenance.json','repair-interrupted.json'];
const authorization='repair-operational-authorization.json';
async function exists(p){try{await lstat(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
async function read(p,limit=65536){
 const st=await lstat(p);
 if(!st.isFile()||st.nlink!==1||st.size<1||st.size>limit||!same(await realpath(p),p))throw Error('Invalid repair closure evidence.');
 const fd=await open(p,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 try{
  if(!stable(st,await fd.stat()))throw Error('Repair closure evidence replaced.');
  const raw=await fd.readFile();
  if(raw.length!==st.size||!stable(st,await fd.stat())||!stable(st,await lstat(p)))throw Error('Repair closure evidence changed.');
  return {raw,digest:hash(raw)};
 }finally{await fd.close();}
}
const parse=s=>JSON.parse(s.raw.toString('utf8').replace(/^\uFEFF/,''));
async function retain(p,raw){
 let fd;
 try{fd=await open(p,'wx',0o600);}catch(e){if(e.code!=='EEXIST')throw e;}
 if(fd){try{await fd.writeFile(raw);await fd.sync();}finally{await fd.close();}}
 if(!(await read(p)).raw.equals(raw))throw Error('Repair closure authorization differs.');
}
async function inspectPreparation(loc,folder,project,expected){
 const runtimeBinding=inspectWindowsRepairRuntime(loc,project);
 if(typeof folder!=='string'||!/^repair-preparation-[a-f0-9]{32}$/.test(folder)||!isAbsolute(project||'')||!same(await realpath(project),project))throw Error('Managed repair restart preparation required.');
 const root=join(loc.state,folder),file=join(root,'repair-restart-preparation.json'),saved=await read(file),p=parse(saved);
 if(p?.schema!==1||p.kind!=='windows-repair-restart-preparation'||p.repairFolder!==folder||!same(p.project,project)||typeof p.version!=='string'||!/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(p.version)||!hex(p.selectedDigest)||!hex(p.serverDigest)||!hex(p.configurationDigest)||!hex(p.databaseBindingDigest)||!hex(p.completionDigest)||typeof p.completionFile!=='string'||!/^repair-completion-[a-f0-9]{64}\.json$/.test(p.completionFile)||p.maintenanceRetained!==true||p.activationAllowed!==false||p.startupAllowed!==false||p.businessTrafficAllowed!==false||!p.markers||Object.keys(p.markers).length!==markers.length||markers.some(n=>!hex(p.markers[n]))||expected?.database!=='hardware_pos_ars'||!['database','databaseOid','systemIdentifier'].every(k=>p.database?.[k]===expected[k]))throw Error('Invalid repair restart preparation.');
 if(runtimeBinding.mode==='permanent'?!isDeepStrictEqual(p.runtimeBinding,runtimeBinding):p.runtimeBinding!==undefined)throw Error('Repair restart runtime binding mismatch.');
 const plan=parse(await read(join(root,'activation-plan.json')));
 assertRepairPlanRuntime(loc,project,folder,plan);
 if((await read(join(root,p.completionFile))).digest!==p.completionDigest||(await read(join(loc.control,'database-binding.json'))).digest!==p.databaseBindingDigest||(await read(join(runtimeBinding.runtime,'.env.local'))).digest!==p.configurationDigest||parse(await read(join(project,'package.json'))).version!==p.version||(await read(join(project,'dist','server.cjs'),256*1024*1024)).digest!==p.serverDigest||await buildDigest(join(project,'dist'))!==p.selectedDigest)throw Error('Repair restart selection or configuration changed.');
 for(const n of markers){
  if((await read(join(root,'restart-archived-'+n))).digest!==p.markers[n])throw Error('Repair restart archive changed.');
  const live=join(loc.control,n);
  if(await exists(live)&&(await read(live)).digest!==p.markers[n])throw Error('Live repair marker changed.');
 }
 if(!isDeepStrictEqual(inspectWindowsRepairRuntime(loc,project),runtimeBinding)||(await read(file)).digest!==saved.digest)throw Error('Repair restart preparation changed.');
 return {p,digest:saved.digest,root,runtimeBinding};
}
export async function finalizeRepairRestart({loc,folder,project,scope,assertStopped,expected,confirmation,preparationDigest,verifyBackup}={}){
 if(confirmation!=='RESTART VERIFIED REPAIR'||!hex(preparationDigest)||!scope?.signal||typeof scope.assertActive!=='function'||typeof assertStopped!=='function'||typeof verifyBackup!=='function')throw Error('Explicit protected repair restart required.');
 const check=async()=>{
  if(scope.signal.aborted||await scope.assertActive()!==true||await assertStopped()!==true||scope.signal.aborted)throw Error('Repair restart closure protection lost.');
  return true;
 };
 await check();
 const first=await inspectPreparation(loc,folder,project,expected);
 if(first.digest!==preparationDigest)throw Error('Repair restart approval differs.');
 const review=()=>inspectArchivedRepairCompletion({loc,folder,project,scope,assertStopped,expected});
 const verify=async()=>{
  await check();
  const current=await inspectPreparation(loc,folder,project,expected);
  if(current.digest!==first.digest)throw Error('Repair restart preparation changed.');
  const completion=await review();
  if(completion?.receiptDigest!==first.p.completionDigest||completion.selectedDigest!==first.p.selectedDigest)throw Error('Completed repair differs.');
  await check();
 };
 await verify();
 if(await verifyBackup(first.p,scope)!==true)throw Error('Repair restart backup could not be verified.');
 await verify();
 const published=join(loc.control,authorization),retained=join(first.root,'repair-restart-authorization.json');
 const r={schema:1,kind:'windows-repair-operational-authorization',repairFolder:folder,project,version:first.p.version,selectedDigest:first.p.selectedDigest,serverDigest:first.p.serverDigest,preparationDigest:first.digest,database:first.p.database,...(first.runtimeBinding.mode==='permanent'?{runtimeBinding:first.runtimeBinding}:{}),activationAllowed:false,operationalReady:false};
 const raw=Buffer.from(JSON.stringify(r)+'\n');
 const hadAll=await Promise.all(markers.map(n=>exists(join(loc.control,n))));
 if(hadAll.some(x=>!x)&&(!(await exists(published))||!(await exists(retained))))throw Error('Partial closure lacks authorization.');
 if(!hadAll[2]&&(hadAll[0]||hadAll[1]))throw Error('Repair launch hold removed out of order.');
 await retain(retained,raw);await verify();
 await retain(published,raw);await verify();
 for(const n of markers){
  await verify();
  if(!(await read(published)).raw.equals(raw)||!(await read(retained)).raw.equals(raw))throw Error('Repair restart authorization changed.');
  const live=join(loc.control,n);
  if(await exists(live)){
   if((await read(live)).digest!==first.p.markers[n])throw Error('Repair restart marker differs.');
   await check();
   await unlink(live);
  }
 }
 await verify();
 if((await Promise.all(markers.map(n=>exists(join(loc.control,n))))).some(Boolean))throw Error('Repair restart closure incomplete.');
 return Object.freeze({status:'restart-authorized',digest:r.selectedDigest,operationalReady:false});
}
// Ordinary startup verification is distinct from protected repair startup.
// No receipt may substitute for a live maintenance hold.
export async function inspectRepairOperationalAuthorization(loc,{project,runtime,version,serverPath,expected,assertProtected}={}){
 const published=join(loc.control,authorization);
 if(!await exists(published))return null;
 if(typeof assertProtected!=='function'||await assertProtected()!==true)throw Error('Repair startup protection unavailable.');
 const saved=await read(published),r=parse(saved);
 if(r?.schema!==1||r.kind!=='windows-repair-operational-authorization'||r.activationAllowed!==false||r.operationalReady!==false||!same(project,r.project)||version!==r.version||!same(serverPath,join(project,'dist','server.cjs'))||!hex(r.preparationDigest))throw Error('Unauthorized repaired application startup.');
 const current=await inspectPreparation(loc,r.repairFolder,project,expected);
 if(!same(runtime,current.runtimeBinding.runtime)||(current.runtimeBinding.mode==='permanent'?!isDeepStrictEqual(r.runtimeBinding,current.runtimeBinding):r.runtimeBinding!==undefined))throw Error('Unauthorized repaired application runtime.');
 if(current.digest!==r.preparationDigest||current.p.selectedDigest!==r.selectedDigest||current.p.serverDigest!==r.serverDigest||!isDeepStrictEqual(current.p.database,r.database)||!(await read(join(current.root,'repair-restart-authorization.json'))).raw.equals(saved.raw)||(await Promise.all(markers.map(n=>exists(join(loc.control,n))))).some(Boolean)||(await read(published)).digest!==saved.digest||await assertProtected()!==true)throw Error('Repair operational authorization differs or closure incomplete.');
 return Object.freeze(r);
}

export async function verifyRepairRestartBackup(loc,p,scope){
 const check=async()=>{if(scope.signal.aborted||await scope.assertActive()!==true)throw Error('Repair backup protection lost.');};
 await check();
 const root=join(loc.state,p.repairFolder);
 const plan=await read(join(root,'activation-plan.json')),a=parse(plan);
 const rollback=await read(join(root,'rollback-preparation.json')),r=parse(rollback);
 if(a.rollbackReceiptDigest?.toLowerCase()!==rollback.digest||a.recoveryId!==r.recoveryId||a.archiveSha256!==r.archiveSha256||!hex(r.archiveSha256?.toLowerCase())||typeof r.recoveryId!=='string'||!/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?-[a-f0-9]{32}$/.test(r.recoveryId))throw Error('Repair backup plan differs.');
 const backupRoot=join(loc.state,'update-recovery',r.recoveryId);
 const meta=await read(join(backupRoot,'recovery.json')),m=parse(meta);
 const receipt=await read(join(backupRoot,'protected-final-backup.json')),b=parse(receipt);
 const prior=await read(join(backupRoot,'rollback-compatibility-rehearsal.json'));
 const observation=await read(join(root,'backup-observation.json')),o=parse(observation);
 if(r.previousReceiptDigest?.toLowerCase()!==prior.digest||r.repairEvidenceDigests?.['backup-observation.json']?.toLowerCase()!==observation.digest||o.evidence?.['recovery.json']?.toLowerCase()!==meta.digest||o.evidence?.['rollback-compatibility-rehearsal.json']?.toLowerCase()!==prior.digest||m.protectedReceiptSha256?.toLowerCase()!==receipt.digest||m.archiveSha256?.toLowerCase()!==r.archiveSha256.toLowerCase()||b.archiveSha256?.toLowerCase()!==r.archiveSha256.toLowerCase()||m.archive!==b.archive||typeof m.archive!=='string'||!/^ars-[A-Za-z0-9_-]+\.dump$/.test(m.archive)||b.kind!=='windows-protected-final-backup'||b.backupSetVerified!==true||b.locksObserved!==true||b.activationAllowed!==false||!['database','databaseOid','systemIdentifier'].every(k=>b[k]===p.database[k])||b.configDigest?.toLowerCase()!==p.configurationDigest||b.maintenanceDigest!==p.markers['maintenance.json'].toUpperCase()+':'+p.markers['maintenance-shutdown.json'].toUpperCase())throw Error('Protected repair backup binding differs.');
 const runtime=inspectWindowsRepairRuntime(loc,p.project);
 assertRepairPlanRuntime(loc,p.project,p.repairFolder,a);
 if(runtime.mode==='permanent'&&(!isDeepStrictEqual(p.runtimeBinding,runtime)||!isDeepStrictEqual(b.runtimeBinding,runtime)||!isDeepStrictEqual(m.runtimeBinding,runtime)))throw Error('Protected repair backup runtime differs.');
 if(runtime.mode==='legacy'&&(p.runtimeBinding!==undefined||b.runtimeBinding!==undefined||m.runtimeBinding!==undefined))throw Error('Registered repair backup cannot fall back to legacy storage.');
 const archive=join(backupRoot,m.archive),before=await lstat(archive);
 if(!before.isFile()||before.nlink!==1||!same(await realpath(archive),archive))throw Error('Invalid retained repair backup.');
 await verifyBackupSet(archive,{signal:scope.signal});
 const fd=await open(archive,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 try{
  if(!stable(before,await fd.stat()))throw Error('Repair backup changed.');
  const h=createHash('sha256');
  for await(const chunk of fd.createReadStream({autoClose:false})){scope.signal.throwIfAborted();h.update(chunk);}
  if(h.digest('hex')!==r.archiveSha256.toLowerCase()||!stable(before,await fd.stat())||!stable(before,await lstat(archive)))throw Error('Repair backup digest differs.');
 }finally{await fd.close();}
 await check();
 for(const [path,saved] of [[join(root,'activation-plan.json'),plan],[join(root,'rollback-preparation.json'),rollback],[join(root,'backup-observation.json'),observation],[join(backupRoot,'recovery.json'),meta],[join(backupRoot,'protected-final-backup.json'),receipt],[join(backupRoot,'rollback-compatibility-rehearsal.json'),prior]])if((await read(path)).digest!==saved.digest)throw Error('Repair backup evidence changed.');
 assertRepairPlanRuntime(loc,p.project,p.repairFolder,a);
 await check();return true;
}
