// Durable protected readiness observation. This is NOT permission to
// remove maintenance evidence, restore the database or open billing.
import {open,lstat,realpath,readdir} from 'node:fs/promises';
import {join,isAbsolute,resolve} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {buildDigest} from './windows-repair-build-switch.mjs';
import {isDeepStrictEqual} from 'node:util';
import {captureRepairStartupEvidence,captureArchivedRepairEvidence} from './windows-repair-startup-evidence.mjs';
import {assertPriorProtectedProcessesExited} from './installed-process-recovery.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
const hash=b=>createHash('sha256').update(b).digest('hex');
async function read(p){
 const before=await lstat(p);
 if(!before.isFile()||before.nlink!==1||before.size<1||before.size>65536||!same(await realpath(p),p))throw Error('Invalid repair completion evidence.');
 const f=await open(p,'r');
 try{
  const raw=await f.readFile();
  if(raw.length!==before.size||!stable(before,await f.stat())||!stable(before,await lstat(p)))throw Error('Repair completion evidence changed.');
  return {digest:hash(raw),value:JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''))};
 }finally{await f.close();}
}
export async function retainRepairCompletion({state,binding,status,readiness,scope,assertStopped}={}){
 if(!isAbsolute(state||'')||!same(resolve(state),state)||!isAbsolute(binding?.project||'')||!/^[a-f0-9]{32}$/.test(binding.repairId||'')||!hex(binding.previousDigest)||!hex(binding.candidateDigest)||binding.previousDigest===binding.candidateDigest||!['candidate-verified','previous-verified'].includes(status)||!scope?.signal||typeof scope.assertActive!=='function'||typeof assertStopped!=='function')throw Error('Bound protected repair completion required.');
 const role=status==='candidate-verified'?'candidate':'previous';
 const target=role==='candidate'?binding.candidateDigest:binding.previousDigest;
 if(readiness?.digest!==target||!Number.isSafeInteger(readiness.pid)||readiness.pid<1||readiness.businessTrafficAllowed!==false||!hex(readiness.attemptRevision))throw Error('Exact protected readiness observation required.');
 const check=async()=>{
  if(scope.signal.aborted||await scope.assertActive()!==true||await assertStopped()!==true||scope.signal.aborted)throw Error('Repair completion protection unavailable.');
 };
 const folder=join(state,'repair-preparation-'+binding.repairId),control=join(state,'desktop-control');
 const attempt=join(folder,'protected-'+role+'-'+readiness.attemptRevision+'.json');
 const spawn=join(folder,'spawn-'+role+'-'+readiness.attemptRevision+'.json');
 const paths=[join(control,'repair-interrupted.json'),join(folder,'activation-plan.json'),join(folder,'rollback-preparation.json'),join(folder,'native-staging-observation.json'),join(control,'maintenance.json'),join(control,'maintenance-shutdown.json'),join(control,'database-binding.json'),attempt,spawn];
 await check();
 const evidence=await Promise.all(paths.map(read));
 const [marker,plan,rollback,stage,hold,shutdown,db,a,s]=evidence;
 const {repairId,...executionBinding}=binding;
 if(marker.value?.kind!=='windows-repair-interruption'||marker.value.repairFolder!=='repair-preparation-'+repairId||!isDeepStrictEqual(marker.value.executionBinding,executionBinding)||marker.value.rollbackReceiptDigest!==rollback.digest||marker.value.activationAllowed!==false||marker.value.startupAllowed!==false||plan.value?.previousBuildDigest!==binding.previousDigest||stage.value?.candidateDigest!==binding.candidateDigest||stage.value.planDigest!==plan.digest||stage.value.shutdownDigest!==hold.digest.toUpperCase()+':'+shutdown.digest.toUpperCase()||db.value?.database!==binding.database||db.value.databaseOid!==binding.databaseOid||db.value.systemIdentifier!==binding.systemIdentifier)throw Error('Repair completion binding mismatch.');
 if(a.value?.kind!=='installed-protected-startup'||a.value.mode!=='windows-repair'||a.value.id!==repairId||a.value.attempt!==role||a.value.revision!==readiness.attemptRevision||a.value.releaseDigest!==target||a.value.activationAllowed!==false||a.value.businessTrafficAllowed!==false||a.value.owner?.pid!==scope.owner?.pid||a.value.owner.started!==scope.owner.started||a.value.evidence?.marker!==marker.digest||a.value.evidence.plan!==plan.digest||a.value.evidence.rollback!==rollback.digest||a.value.evidence.stage!==stage.digest||a.value.evidence.hold!==hold.digest||a.value.evidence.proof!==shutdown.digest||a.value.evidence.binding!==db.digest||s.value?.kind!=='installed-protected-spawn'||s.value.id!==repairId||s.value.role!==role||s.value.revision!==readiness.attemptRevision||s.value.pid!==readiness.pid||s.value.releaseDigest!==target||s.value.attemptDigest!==a.digest||s.value.activationAllowed!==false)throw Error('Retained repair startup proof mismatch.');
 const verify=async()=>{
  await check();
  for(let i=0;i<paths.length;i++)if((await read(paths[i])).digest!==evidence[i].digest)throw Error('Repair completion evidence changed.');
  if(await buildDigest(join(binding.project,'dist'))!==target)throw Error('Repair completion build changed.');
  await check();
 };
 await verify();
 const result={schema:1,kind:'windows-repair-protected-completion',repairId,role,status,project:binding.project,selectedDigest:target,previousDigest:binding.previousDigest,candidateDigest:binding.candidateDigest,database:{database:binding.database,databaseOid:binding.databaseOid,systemIdentifier:binding.systemIdentifier},readiness:{pid:readiness.pid,attemptRevision:readiness.attemptRevision,serverDigest:a.value.serverDigest},evidence:Object.fromEntries(['marker','plan','rollback','stage','hold','shutdown','binding','attempt','spawn'].map((k,i)=>[k,evidence[i].digest])),maintenanceRetained:true,writerReclaimed:true,activationAllowed:false,startupAllowed:false,businessTrafficAllowed:false};
 const receipt=join(folder,'repair-completion-'+randomBytes(32).toString('hex')+'.json');
 const fd=await open(receipt,'wx',0o600);
 try{await fd.writeFile(JSON.stringify(result)+'\n');await fd.sync();}finally{await fd.close();}
 await verify();
 const saved=await read(receipt);
 if(!isDeepStrictEqual(saved.value,result))throw Error('Repair completion receipt changed.');
 return Object.freeze({status,receiptDigest:saved.digest,maintenanceRetained:true,activationAllowed:false,businessTrafficAllowed:false});
}


// Completion is not interruption. Once a verified selection has been
// recorded, a generic recovery request must not undo that selection.
// This review deliberately leaves every live maintenance record intact.
async function inspectCompletion({loc,folder,project,scope,assertStopped,expected}={},archived=false){
 if(loc?.platform!=='win32'||typeof folder!=='string'||!/^repair-preparation-[a-f0-9]{32}$/.test(folder)||!isAbsolute(project||'')||!scope?.signal||typeof scope.assertActive!=='function'||typeof assertStopped!=='function'||expected?.database!=='hardware_pos_ars')throw Error('Protected repair completion review required.');
 const check=async()=>{
  if(scope.signal.aborted||await scope.assertActive()!==true||await assertStopped()!==true||scope.signal.aborted)throw Error('Repair completion review protection lost.');
  return true;
 };
 await check();
 const root=join(loc.state,folder),id=folder.slice('repair-preparation-'.length);
 if(!same(await realpath(root),root)||!(await lstat(root)).isDirectory())throw Error('Invalid repair completion directory.');
 const inventory=async()=>(await readdir(root)).filter(n=>n.startsWith('repair-completion-')).sort();
 const names=await inventory();
 if(!names.length)return null;
 if(names.length!==1||!/^repair-completion-[a-f0-9]{64}\.json$/.test(names[0]))throw Error('Ambiguous repair completion requires support review.');
 const receiptPath=join(root,names[0]),receipt=await read(receiptPath),r=receipt.value;
 if(r?.schema!==1||r.kind!=='windows-repair-protected-completion'||r.repairId!==id||!same(r.project,project)||!['candidate','previous'].includes(r.role)||r.status!==r.role+'-verified'||!hex(r.previousDigest)||!hex(r.candidateDigest)||r.previousDigest===r.candidateDigest||r.selectedDigest!==(r.role==='candidate'?r.candidateDigest:r.previousDigest)||r.maintenanceRetained!==true||r.writerReclaimed!==true||r.activationAllowed!==false||r.startupAllowed!==false||r.businessTrafficAllowed!==false||!Number.isSafeInteger(r.readiness?.pid)||r.readiness.pid<1||!hex(r.readiness.attemptRevision)||!hex(r.readiness.serverDigest)||!['database','databaseOid','systemIdentifier'].every(k=>expected[k]===r.database?.[k]))throw Error('Invalid repair completion receipt.');
 const revision=r.readiness.attemptRevision;
 const attempt=join(root,'protected-'+r.role+'-'+revision+'.json');
 const spawn=join(root,'spawn-'+r.role+'-'+revision+'.json');
 const markerPath=name=>archived?join(root,'restart-archived-'+name):join(loc.control,name);
 const paths={
  marker:markerPath('repair-interrupted.json'),plan:join(root,'activation-plan.json'),
  rollback:join(root,'rollback-preparation.json'),stage:join(root,'native-staging-observation.json'),
  hold:markerPath('maintenance.json'),shutdown:markerPath('maintenance-shutdown.json'),
  binding:join(loc.control,'database-binding.json'),attempt,spawn
 };
 if(!r.evidence||Object.keys(r.evidence).length!==Object.keys(paths).length||Object.keys(paths).some(k=>!hex(r.evidence[k])))throw Error('Incomplete repair completion inventory.');
 const verify=async()=>{
  await check();
  for(const [k,p] of Object.entries(paths))if((await read(p)).digest!==r.evidence[k])throw Error('Repair completion evidence changed.');
  const a=(await read(attempt)).value,s=(await read(spawn)).value;
  if(a.mode!=='windows-repair'||a.releaseDigest!==r.selectedDigest||a.previous!==r.previousDigest||a.candidate!==r.candidateDigest||a.serverDigest!==r.readiness.serverDigest||s.pid!==r.readiness.pid||s.attemptDigest!==r.evidence.attempt||s.releaseDigest!==r.selectedDigest)throw Error('Repair completion process binding mismatch.');
  const captured=(archived?captureArchivedRepairEvidence:captureRepairStartupEvidence)(loc,{id,role:r.role,revision,project,version:a.version,serverDigest:a.serverDigest});
  await captured.verifySelectedJournal(check);
  await assertPriorProtectedProcessesExited({folder:root,intent:{id,previous:r.previousDigest,candidate:r.candidateDigest},assertProtected:check});
  if((await read(receiptPath)).digest!==receipt.digest||!isDeepStrictEqual(await inventory(),names))throw Error('Repair completion receipt changed.');
  await check();
 };
 await verify();
 return Object.freeze({schema:1,kind:'windows-repair-completion-review',status:r.status,receiptDigest:receipt.digest,selectedDigest:r.selectedDigest,completionMatched:true,maintenanceRetained:true,activationAllowed:false,startupAllowed:false,businessTrafficAllowed:false});
}

export async function inspectRepairCompletion(options){return inspectCompletion(options,false);}
export async function inspectArchivedRepairCompletion(options){return inspectCompletion(options,true);}
