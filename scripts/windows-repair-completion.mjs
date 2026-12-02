// Durable protected readiness observation. This is NOT permission to
// remove maintenance evidence, restore the database or open billing.
import {open,lstat,realpath,readFile} from 'node:fs/promises';
import {join,isAbsolute,resolve} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {buildDigest} from './windows-repair-build-switch.mjs';
import {isDeepStrictEqual} from 'node:util';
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
 const receipt=join(folder,'protected-completion-'+randomBytes(32).toString('hex')+'.json');
 const fd=await open(receipt,'wx',0o600);
 try{await fd.writeFile(JSON.stringify(result)+'\n');await fd.sync();}finally{await fd.close();}
 await verify();
 const saved=await read(receipt);
 if(!isDeepStrictEqual(saved.value,result))throw Error('Repair completion receipt changed.');
 return Object.freeze({status,receiptDigest:saved.digest,maintenanceRetained:true,activationAllowed:false,businessTrafficAllowed:false});
}
