// Archive the exact completed repair and shutdown records under the
// existing mutex and database fence. This is not restart authorization.
import {open,lstat,realpath,readdir} from 'node:fs/promises';
import {join,isAbsolute,resolve} from 'node:path';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {inspectWindowsRepairRuntime} from './windows-repair-runtime-binding.mjs';
import {inspectRepairCompletion} from './windows-repair-completion.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const hash=x=>createHash('sha256').update(x).digest('hex');
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
async function snapshot(p){
 const st=await lstat(p);
 if(!st.isFile()||st.nlink!==1||st.size<1||st.size>65536||!same(await realpath(p),p))throw Error('Invalid repair restart evidence.');
 const fd=await open(p,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 try{
  const raw=await fd.readFile();
  if(raw.length!==st.size||!stable(st,await fd.stat())||!stable(st,await lstat(p))||!same(await realpath(p),p))throw Error('Repair restart evidence changed.');
  return {raw,digest:hash(raw)};
 }finally{await fd.close();}
}
async function retain(p,raw){
 let fd;
 try{fd=await open(p,'wx',0o600);}
 catch(e){if(e.code!=='EEXIST')throw e;}
 if(fd){try{await fd.writeFile(raw);await fd.sync();}finally{await fd.close();}}
 if(!(await snapshot(p)).raw.equals(raw))throw Error('Retained repair restart archive differs.');
}
const parse=s=>JSON.parse(s.raw.toString('utf8').replace(/^\uFEFF/,''));
export async function prepareRepairRestart({loc,folder,project,scope,assertStopped,expected}={}){
 if(loc?.platform!=='win32'||!isAbsolute(loc.state||'')||!same(resolve(loc.state),loc.state)||!same(join(loc.state,'desktop-control'),loc.control)||!/^repair-preparation-[a-f0-9]{32}$/.test(folder||'')||!isAbsolute(project||'')||typeof scope?.assertActive!=='function'||!scope.signal||typeof assertStopped!=='function')throw Error('Protected repair restart preparation required.');
 const check=async()=>{
  if(scope.signal.aborted||await scope.assertActive()!==true||await assertStopped()!==true||scope.signal.aborted)throw Error('Repair restart preparation protection lost.');
 };
 const review=()=>inspectRepairCompletion({loc,folder,project,scope,assertStopped,expected});
 await check();
 const first=await review();
 if(!first||first.completionMatched!==true||first.activationAllowed!==false||!hex(first.receiptDigest))throw Error('Verified completed repair required.');
 const root=join(loc.state,folder);
 const names=(await readdir(root)).filter(n=>n.startsWith('repair-completion-'));
 if(names.length!==1||!/^repair-completion-[a-f0-9]{64}\.json$/.test(names[0]))throw Error('Ambiguous completed repair.');
 const completion=await snapshot(join(root,names[0]));
 if(completion.digest!==first.receiptDigest)throw Error('Completed repair changed.');
 const record=parse(completion);
 const liveNames={'repair-interrupted.json':'marker','maintenance.json':'hold','maintenance-shutdown.json':'shutdown'};
 const snapshots={};
 for(const [name,key] of Object.entries(liveNames)){
  const raw=await snapshot(join(loc.control,name));
  if(raw.digest!==record.evidence[key])throw Error('Repair restart marker differs.');
  snapshots[name]=raw;
 }
 const attempt=await snapshot(join(root,'protected-'+record.role+'-'+record.readiness.attemptRevision+'.json'));
 if(attempt.digest!==record.evidence.attempt)throw Error('Repair restart attempt differs.');
 const a=parse(attempt),runtimeBinding=inspectWindowsRepairRuntime(loc,project);
 if(!same(a.runtime,runtimeBinding.runtime)||(runtimeBinding.mode==='permanent'&&(a.evidence.registration!==runtimeBinding.registrationDigest||a.evidence.installationIdentity!==runtimeBinding.installationIdentityDigest)))throw Error('Repair restart runtime changed.');
 const receipt={schema:1,kind:'windows-repair-restart-preparation',repairFolder:folder,project,version:a.version,selectedDigest:first.selectedDigest,serverDigest:record.readiness.serverDigest,completionFile:names[0],completionDigest:completion.digest,database:record.database,markers:Object.fromEntries(Object.entries(snapshots).map(([n,s])=>[n,s.digest])),configurationDigest:a.evidence.config,databaseBindingDigest:record.evidence.binding,...(runtimeBinding.mode==='permanent'?{runtimeBinding}:{}),maintenanceRetained:true,activationAllowed:false,startupAllowed:false,businessTrafficAllowed:false};
 const verify=async()=>{
  await check();
  if(!isDeepStrictEqual(inspectWindowsRepairRuntime(loc,project),runtimeBinding))throw Error('Repair restart runtime changed.');
  if(!isDeepStrictEqual(await review(),first))throw Error('Completed repair review changed.');
  for(const [name,raw] of Object.entries(snapshots))if((await snapshot(join(loc.control,name))).digest!==raw.digest)throw Error('Repair restart marker changed.');
  await check();
 };
 await verify();
 // Create exclusive, flushed copies. A partial archive can be resumed only
 // with the identical bytes; the live hold stays present at every stage.
 for(const [name,raw] of Object.entries(snapshots)){
  await check();
  await retain(join(root,'restart-archived-'+name),raw.raw);
 }
 await verify();
 const file=join(root,'repair-restart-preparation.json');
 await retain(file,Buffer.from(JSON.stringify(receipt)+'\n'));
 await verify();
 for(const [name,raw] of Object.entries(snapshots))if((await snapshot(join(root,'restart-archived-'+name))).digest!==raw.digest)throw Error('Repair restart archive changed.');
 const saved=await snapshot(file);
 if(!isDeepStrictEqual(parse(saved),receipt))throw Error('Repair restart preparation changed.');
 await check();
 return Object.freeze({schema:1,kind:'windows-repair-restart-preparation-review',preparationDigest:saved.digest,selectedDigest:receipt.selectedDigest,archiveVerified:true,maintenanceRetained:true,activationAllowed:false,startupAllowed:false,businessTrafficAllowed:false});
}
