// Internal closure for the legacy release-local Windows repair path.
 // No database restoration. A retained repair marker blocks ordinary startup
 // until the exact restart archive and authorization have been published.
import {open,lstat,realpath,unlink} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {inspectArchivedRepairCompletion} from './windows-repair-completion.mjs';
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
async function legacy(loc){
 if(loc?.platform!=='win32'||!isAbsolute(loc.state||'')||!same(loc.control,join(loc.state,'desktop-control')))throw Error('Legacy managed Windows repair required.');
 for(const dir of [loc.state,loc.control])if(!same(await realpath(dir),dir)||!(await lstat(dir)).isDirectory())throw Error('Invalid repair closure directory.');
 for(const name of ['runtime-registration.json','runtime'])if(await exists(join(loc.state,name)))throw Error('Permanent runtime requires its dedicated recovery workflow.');
 for(const name of ['installed-selected-release.json','installed-operational-release.json','installed-update-pending.json'])if(await exists(join(loc.control,name)))throw Error('Managed release selection requires its dedicated recovery workflow.');
}
async function inspectPreparation(loc,folder,project,expected){
 await legacy(loc);
 if(typeof folder!=='string'||!/^repair-preparation-[a-f0-9]{32}$/.test(folder)||!isAbsolute(project||'')||!same(await realpath(project),project))throw Error('Managed repair restart preparation required.');
 const root=join(loc.state,folder),file=join(root,'repair-restart-preparation.json'),saved=await read(file),p=parse(saved);
 if(p?.schema!==1||p.kind!=='windows-repair-restart-preparation'||p.repairFolder!==folder||!same(p.project,project)||typeof p.version!=='string'||!/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(p.version)||!hex(p.selectedDigest)||!hex(p.serverDigest)||!hex(p.configurationDigest)||!hex(p.databaseBindingDigest)||!hex(p.completionDigest)||typeof p.completionFile!=='string'||!/^repair-completion-[a-f0-9]{64}\.json$/.test(p.completionFile)||p.maintenanceRetained!==true||p.activationAllowed!==false||p.startupAllowed!==false||p.businessTrafficAllowed!==false||!p.markers||Object.keys(p.markers).length!==markers.length||markers.some(n=>!hex(p.markers[n]))||expected?.database!=='hardware_pos_ars'||!['database','databaseOid','systemIdentifier'].every(k=>p.database?.[k]===expected[k]))throw Error('Invalid repair restart preparation.');
 if((await read(join(root,p.completionFile))).digest!==p.completionDigest||(await read(join(loc.control,'database-binding.json'))).digest!==p.databaseBindingDigest||(await read(join(project,'.env.local'))).digest!==p.configurationDigest||parse(await read(join(project,'package.json'))).version!==p.version||(await read(join(project,'dist','server.cjs'),256*1024*1024)).digest!==p.serverDigest||await buildDigest(join(project,'dist'))!==p.selectedDigest)throw Error('Repair restart selection or configuration changed.');
 for(const n of markers){
  if((await read(join(root,'restart-archived-'+n))).digest!==p.markers[n])throw Error('Repair restart archive changed.');
  const live=join(loc.control,n);
  if(await exists(live)&&(await read(live)).digest!==p.markers[n])throw Error('Live repair marker changed.');
 }
 if((await read(file)).digest!==saved.digest)throw Error('Repair restart preparation changed.');
 return {p,digest:saved.digest,root};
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
 const r={schema:1,kind:'windows-repair-operational-authorization',repairFolder:folder,project,version:first.p.version,selectedDigest:first.p.selectedDigest,serverDigest:first.p.serverDigest,preparationDigest:first.digest,database:first.p.database,activationAllowed:false,operationalReady:false};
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
 if(r?.schema!==1||r.kind!=='windows-repair-operational-authorization'||r.activationAllowed!==false||r.operationalReady!==false||!same(project,r.project)||!same(runtime,project)||version!==r.version||!same(serverPath,join(project,'dist','server.cjs'))||!hex(r.preparationDigest))throw Error('Unauthorized repaired application startup.');
 const current=await inspectPreparation(loc,r.repairFolder,project,expected);
 if(current.digest!==r.preparationDigest||current.p.selectedDigest!==r.selectedDigest||current.p.serverDigest!==r.serverDigest||!isDeepStrictEqual(current.p.database,r.database)||!(await read(join(current.root,'repair-restart-authorization.json'))).raw.equals(saved.raw)||(await Promise.all(markers.map(n=>exists(join(loc.control,n))))).some(Boolean)||(await read(published)).digest!==saved.digest||await assertProtected()!==true)throw Error('Repair operational authorization differs or closure incomplete.');
 return Object.freeze(r);
}
