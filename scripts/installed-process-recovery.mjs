// Retained spawn evidence, before private startup challenge / writer handoff.
// A missing or ambiguous PID is NOT exit proof. Never send a termination signal.
import {open,lstat,realpath,readdir} from 'node:fs/promises';
import {join,isAbsolute,dirname} from 'node:path';
import {createHash} from 'node:crypto';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const idOk=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const hash=b=>createHash('sha256').update(b).digest('hex');
const attemptPattern=/^protected-(candidate|previous)-([a-f0-9]{64})\.json$/;
const spawnPattern=/^spawn-(candidate|previous)-([a-f0-9]{64})\.json$/;
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
async function directory(p){if(!isAbsolute(p)||!same(await realpath(p),p)||!(await lstat(p)).isDirectory())throw Error('Invalid process recovery archive.');}
async function read(p){
 const st=await lstat(p);
 if(!st.isFile()||st.size<1||st.size>65536||!same(await realpath(p),p))throw Error('Invalid process recovery evidence.');
 const fd=await open(p,'r');
 try{
  const raw=await fd.readFile();
  if(raw.length!==st.size||!stable(st,await fd.stat())||!stable(st,await lstat(p)))throw Error('Process recovery evidence changed.');
  return {raw,value:JSON.parse(raw.toString('utf8'))};
 }finally{await fd.close();}
}
async function write(p,value){
 const fd=await open(p,'wx',0o600);
 try{await fd.writeFile(JSON.stringify(value)+'\n');await fd.sync();}finally{await fd.close();}
 if(process.platform!=='win32'){const d=await open(dirname(p),'r');try{await d.sync();}finally{await d.close();}}
}
const validPid=n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
function validateAttempt(r,intent,role,revision){
 if(r?.schema!==1||r.kind!=='installed-protected-startup'||r.activationAllowed!==false||r.id!==intent.id||r.previous!==intent.previous||r.candidate!==intent.candidate||r.attempt!==role||r.revision!==revision||r.releaseDigest!==intent[role]||!hex(r.serverDigest)||!validPid(r.owner?.pid)||typeof r.owner.started!=='string'||!r.owner.started)throw Error('Retained startup attempt mismatch.');
}
function validIntent(b){return idOk(b?.id)&&hex(b.previous)&&hex(b.candidate)&&b.previous!==b.candidate;}
export async function retainProtectedSpawn({folder,intent,role,revision,pid,scope}){
 if(!validIntent(intent)||!['candidate','previous'].includes(role)||!hex(revision)||!validPid(pid)||!scope?.signal||scope.signal.aborted||await scope.assertActive()!==true)throw Error('Protected spawn binding required.');
 await directory(folder);
 const a=await read(join(folder,'protected-'+role+'-'+revision+'.json'));
 validateAttempt(a.value,intent,role,revision);
 if(a.value.owner.pid!==scope.owner?.pid||a.value.owner.started!==scope.owner?.started)throw Error('Protected spawn owner differs.');
 const record={schema:1,kind:'installed-protected-spawn',id:intent.id,role,revision,pid,releaseDigest:a.value.releaseDigest,attemptDigest:hash(a.raw),activationAllowed:false};
 await write(join(folder,'spawn-'+role+'-'+revision+'.json'),record);
 if(scope.signal.aborted||await scope.assertActive()!==true)throw Error('Protected spawn scope lost.');
 return true;
}
// Signal 0 only probes existence; it does not terminate a process.
// PID reuse is conservatively treated as a possible live process.
export function processDefinitelyAbsent(pid){
 if(!validPid(pid))throw Error('Invalid retained process ID.');
 try{process.kill(pid,0);return false;}catch(e){if(e.code==='ESRCH')return true;throw Error('Protected process exit cannot be observed.',{cause:e});}
}
export async function assertPriorProtectedProcessesExited({folder,intent,assertProtected,observeAbsent=processDefinitelyAbsent}){
 if(!validIntent(intent)||typeof assertProtected!=='function'||typeof observeAbsent!=='function')throw Error('Bound recovery process review required.');
 const check=async()=>{if(await assertProtected()!==true)throw Error('Recovery process protection unavailable.');};
 await check();await directory(folder);
 const relevant=async()=>(await readdir(folder)).filter(n=>/^(protected-|spawn-)/.test(n)).sort();
 const names=await relevant(),attempts=names.filter(n=>attemptPattern.test(n));
 if(names.length>256||names.some(n=>!attemptPattern.test(n)&&!spawnPattern.test(n))||names.length!==attempts.length*2)throw Error('Incomplete or legacy protected process evidence; manual review required.');
 const records=[];
 for(const name of attempts){
  const [,role,revision]=name.match(attemptPattern),spawn='spawn-'+role+'-'+revision+'.json';
  if(!names.includes(spawn))throw Error('Protected process spawn evidence missing.');
  const a=await read(join(folder,name)),s=await read(join(folder,spawn)),r=s.value;
  validateAttempt(a.value,intent,role,revision);
  if(r.schema!==1||r.kind!=='installed-protected-spawn'||r.id!==intent.id||r.role!==role||r.revision!==revision||r.releaseDigest!==intent[role]||r.attemptDigest!==hash(a.raw)||r.activationAllowed!==false||!validPid(r.pid))throw Error('Retained process identity differs.');
  if(await observeAbsent(r.pid)!==true)throw Error('Prior protected process exit unconfirmed.');
  records.push({name,spawn,a,s,pid:r.pid});
 }
 await check();
 if(JSON.stringify(await relevant())!==JSON.stringify(names))throw Error('Protected process inventory changed.');
 for(const r of records){
  if(!(await read(join(folder,r.name))).raw.equals(r.a.raw)||!(await read(join(folder,r.spawn))).raw.equals(r.s.raw)||await observeAbsent(r.pid)!==true)throw Error('Retained process exit evidence changed.');
 }
 await check();return true;
}
