// Exact private repair authorization. Never removes the interruption hold.
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {inspectWindowsRepairRuntime,assertRepairPlanRuntime} from './windows-repair-runtime-binding.mjs';
import {buildDigest} from './windows-repair-build-switch.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const idOk=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const hash=b=>createHash('sha256').update(b).digest('hex');
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
const dbKeys=['database','databaseOid','systemIdentifier'];
function plain(p,directory=false){
 if(!path.isAbsolute(p)||!same(fs.realpathSync(p),p))throw Error('Invalid repair startup path.');
 const s=fs.lstatSync(p);
 if(directory?!s.isDirectory():!s.isFile()||s.nlink!==1)throw Error('Invalid repair startup evidence.');
 return s;
}
function snapshot(p){
 const s=plain(p);
 if(s.size<1||s.size>65536)throw Error('Invalid repair startup evidence size.');
 const fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
 try{
  const raw=fs.readFileSync(fd);
  if(raw.length!==s.size||!stable(s,fs.fstatSync(fd))||!stable(s,plain(p)))throw Error('Repair startup evidence changed.');
  return {raw,digest:hash(raw)};
 }finally{fs.closeSync(fd);}
}
const parse=s=>JSON.parse(s.raw.toString('utf8').replace(/^\uFEFF/,''));
const exists=p=>{try{fs.lstatSync(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}};
const blocked=['activation.json','handoff-pending.json','installed-update-pending.json','runtime-switch-intent.json','runtime-switch-journal.json','runtime-active.json','runtime-previous.json','runtime-failed-candidate.json','release-selection.json','runtime-activation-interrupted.json','runtime-migration-interrupted.json','switch-journal.json','instance.json'];
const incidents=['.ars-writer-loss.json','.ars-writer-drain.json','.ars-writer-drain-request.json','.ars-writer-recovery-pending.json','.ars-writer-restart-pending.json','.ars-support-review.json','.ars-writer-cold-start.json'];
const flags=['activationAllowed','startupAllowed','repairApplied','rollbackAllowed'];
function inventory(loc,project,id,archived=false){
 if(loc.platform!=='win32'||!idOk(id)||!same(loc.control,path.join(loc.state,'desktop-control')))throw Error('Managed Windows repair required.');
 for(const dir of [loc.state,loc.control,project])plain(dir,true);
 const runtimeBinding=inspectWindowsRepairRuntime(loc,project);
 const folder=path.join(loc.state,'repair-preparation-'+id);
 plain(folder,true);
 if(blocked.some(n=>exists(path.join(loc.control,n)))||fs.readdirSync(loc.control).some(n=>/^(runtime-switch-pending-|journal-history-|handoff-stage-|handoff-closure)/i.test(n))||[project,runtimeBinding.runtime].some(root=>incidents.some(n=>exists(path.join(root,n)))))throw Error('Unrelated recovery evidence blocks repair startup.');
 const markerSnapshot=name=>{
  if(!archived)return snapshot(path.join(loc.control,name));
  const retained=snapshot(path.join(folder,'restart-archived-'+name));
  const live=path.join(loc.control,name);
  if(exists(live)&&snapshot(live).digest!==retained.digest)throw Error('Live repair marker differs from restart archive.');
  return retained;
 };
 const marker=markerSnapshot('repair-interrupted.json'),m=parse(marker);
 const plan=snapshot(path.join(folder,'activation-plan.json')),p=parse(plan);
 const rollback=snapshot(path.join(folder,'rollback-preparation.json')),r=parse(rollback);
 assertRepairPlanRuntime(loc,project,'repair-preparation-'+id,p);
 const stage=snapshot(path.join(folder,'native-staging-observation.json')),s=parse(stage);
 const binding=snapshot(path.join(loc.control,'database-binding.json')),b=parse(binding);
 const config=snapshot(path.join(runtimeBinding.runtime,'.env.local'));
 const pkg=snapshot(path.join(project,'package.json')),version=parse(pkg).version;
 const hold=markerSnapshot('maintenance.json'),proof=markerSnapshot('maintenance-shutdown.json');
 const x=m.executionBinding;
 if(m.schema!==1||m.kind!=='windows-repair-interruption'||m.phase!=='pre-activation'||m.repairFolder!=='repair-preparation-'+id||flags.some(k=>m[k]!==false)||!same(x?.project,project)||!hex(x?.previousDigest)||!hex(x?.candidateDigest)||x.previousDigest===x.candidateDigest||m.rollbackReceiptDigest!==rollback.digest)throw Error('Repair hold binding mismatch.');
 if(p.schema!==1||p.kind!=='windows-repair-activation-plan'||p.observationOnly!==true||p.repairFolder!==m.repairFolder||!same(p.previousProject,project)||p.previousBuildDigest!==x.previousDigest||p.rollbackReceiptDigest?.toLowerCase()!==rollback.digest||[...flags,'fileSwitchAllowed','nativeHostRepairCertified','continuousExclusionVerified'].some(k=>p[k]!==false)||r.schema!==1||r.kind!=='windows-repair-rollback-preparation'||r.repairSpecificRollbackTested!==true||flags.some(k=>r[k]!==false))throw Error('Repair plan or rollback evidence mismatch.');
 if(s.schema!==1||s.kind!=='windows-staged-repair-observation'||s.repairFolder!==m.repairFolder||!same(s.project,project)||s.previousDigest!==x.previousDigest||s.candidateDigest!==x.candidateDigest||s.planDigest!==plan.digest||s.shutdownDigest!==hold.digest.toUpperCase()+':'+proof.digest.toUpperCase()||s.testedImageId!==p.repairDependencyImageId||s.nativeSyntaxVerified!==true||s.nativeStartupVerified!==false||flags.some(k=>s[k]!==false))throw Error('Native repair staging mismatch.');
 if(b.schema!==1||b.activationAllowed!==false||b.database!=='hardware_pos_ars'||String(b.port)!=='5433'||b.volume!=='ars-windows-pilot_pilot_pgdata'||dbKeys.some(k=>b[k]!==x[k])||typeof b.databaseOid!=='string'||!/^\d{1,10}$/.test(b.databaseOid)||typeof b.systemIdentifier!=='string'||!/^\d{1,20}$/.test(b.systemIdentifier)||typeof version!=='string'||!/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(version))throw Error('Repair database or version binding mismatch.');
 return {folder,version,runtime:runtimeBinding.runtime,previous:x.previousDigest,candidate:x.candidateDigest,database:Object.fromEntries(dbKeys.map(k=>[k,b[k]])),evidence:{marker:marker.digest,plan:plan.digest,rollback:rollback.digest,stage:stage.digest,hold:hold.digest,proof:proof.digest,binding:binding.digest,config:config.digest,package:pkg.digest,...(runtimeBinding.mode==='permanent'?{registration:runtimeBinding.registrationDigest,installationIdentity:runtimeBinding.installationIdentityDigest}:{})}};
}
function attemptPath(folder,role,revision){
 if(!['candidate','previous'].includes(role)||!hex(revision))throw Error('Invalid repair startup attempt.');
 return path.join(folder,'protected-'+role+'-'+revision+'.json');
}
function validate(a,obs,project,id,role,revision){
 if(a?.schema!==1||a.kind!=='installed-protected-startup'||a.mode!=='windows-repair'||a.id!==id||a.attempt!==role||a.revision!==revision||!same(a.project,project)||!same(a.runtime,obs.runtime)||a.version!==obs.version||a.previous!==obs.previous||a.candidate!==obs.candidate||a.releaseDigest!==obs[role]||!hex(a.serverDigest)||!isDeepStrictEqual(a.database,obs.database)||!isDeepStrictEqual(a.evidence,obs.evidence)||!Number.isSafeInteger(a.owner?.pid)||a.owner.pid<1||typeof a.owner.started!=='string'||!a.owner.started||a.owner.started.length>128||a.activationAllowed!==false||a.businessTrafficAllowed!==false)throw Error('Repair startup attempt mismatch.');
}
export async function recordRepairStartupAttempt(loc,{binding,target,serverDigest,scope,assertNative}){
 if(!scope?.signal||typeof scope.assertActive!=='function'||typeof assertNative!=='function'||!hex(serverDigest))throw Error('Protected repair startup required.');
 const check=async()=>{if(scope.signal.aborted||await assertNative()!==true||await scope.assertActive()!==true||scope.signal.aborted)throw Error('Repair startup protection lost.');};
 await check();
 const {project,repairId:id}=binding,obs=inventory(loc,project,id);
 const role=target===obs.candidate?'candidate':target===obs.previous?'previous':null;
 if(!role||binding.previousDigest!==obs.previous||binding.candidateDigest!==obs.candidate||dbKeys.some(k=>binding[k]!==obs.database[k])||scope.owner.database!==obs.database.database||scope.owner.databaseOid!==obs.database.databaseOid||await buildDigest(path.join(project,'dist'))!==target)throw Error('Selected repair build mismatch.');
 const revision=randomBytes(32).toString('hex');
 const a={schema:1,kind:'installed-protected-startup',mode:'windows-repair',id,attempt:role,revision,project,runtime:obs.runtime,version:obs.version,previous:obs.previous,candidate:obs.candidate,releaseDigest:target,serverDigest,owner:{pid:scope.owner.pid,started:scope.owner.started},database:obs.database,evidence:obs.evidence,activationAllowed:false,businessTrafficAllowed:false};
 validate(a,obs,project,id,role,revision);
 await check();
 const file=attemptPath(obs.folder,role,revision),fd=fs.openSync(file,'wx',0o600);
 try{fs.writeFileSync(fd,JSON.stringify(a)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 const retained=captureRepairStartupEvidence(loc,{id,role,revision,project,version:obs.version,serverDigest});
 await check();return retained.record;
}
function captureEvidence(loc,{id,role,revision,project,runtime,version,serverDigest},archived){
 const obs=inventory(loc,project,id,archived),file=attemptPath(obs.folder,role,revision),saved=snapshot(file),a=parse(saved);
 validate(a,obs,project,id,role,revision);
 if(a.version!==version||a.serverDigest!==serverDigest||(runtime!==undefined&&!same(runtime,a.runtime)))throw Error('Repair executable identity mismatch.');
 const assertCurrent=()=>{
  validate(a,inventory(loc,project,id,archived),project,id,role,revision);
  if(snapshot(file).digest!==saved.digest)throw Error('Repair startup authorization changed.');
  return true;
 };
 assertCurrent();
 return Object.freeze({record:Object.freeze(a),assertCurrent,async verifySelectedJournal(assertProtected){
  assertCurrent();
  if(await assertProtected()!==true||await buildDigest(path.join(project,'dist'))!==a.releaseDigest||await assertProtected()!==true)throw Error('Repair selection or gate changed.');
  assertCurrent();return true;
 }});
}

// Private startup never uses archived maintenance markers. The archived
// view is only for validating a completed, stopped repair during closure.
export function captureRepairStartupEvidence(loc,request){return captureEvidence(loc,request,false);}
export function captureArchivedRepairEvidence(loc,request){return captureEvidence(loc,request,true);}
