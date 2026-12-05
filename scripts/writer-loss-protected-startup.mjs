// Exact private recovery startup evidence. No ordinary startup permission.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {capturePendingWriterRestart} from './writer-loss-closure.mjs';
import {writerLossClosureEnabled,writerLossClosureBlocker} from './writer-loss-closure-policy.mjs';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const hash=b=>createHash('sha256').update(b).digest('hex');
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
const validOwner=o=>Number.isSafeInteger(o?.pid)&&o.pid>0&&typeof o.started==='string'&&o.started.length>0&&o.started.length<=128;
const dbKeys=['database','databaseOid','systemIdentifier'];
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
function read(p,max=65536){
 if(!path.isAbsolute(p)||!same(fs.realpathSync(p),p))throw Error('Invalid startup evidence path.');
 const s=fs.lstatSync(p);
 if(!s.isFile()||s.size<1||s.size>max)throw Error('Invalid startup evidence.');
 const fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
 try{
  const raw=fs.readFileSync(fd);
  if(raw.length!==s.size||!stable(s,fs.fstatSync(fd))||!stable(s,fs.lstatSync(p)))throw Error('Startup evidence changed.');
  return {raw,digest:hash(raw)};
 }finally{fs.closeSync(fd);}
}
function retain(p,raw){
 const fd=fs.openSync(p,'wx',0o600);
 try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 if(process.platform!=='win32'){const dir=fs.openSync(path.dirname(p),'r');try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}}
 if(!read(p).raw.equals(raw))throw Error('Startup evidence not retained.');
}
function configuration(loc,db){
 const binding=read(path.join(loc.control,'database-binding.json')),config=read(path.join(loc.runtime,'.env.local'));
 const b=JSON.parse(binding.raw.toString('utf8').replace(/^\uFEFF/,''));
 if(b.schema!==1||b.activationAllowed!==false||dbKeys.some(k=>b[k]!==db[k])||String(b.port)!==(loc.platform==='win32'?'5433':'5434')||b.volume!==(loc.platform==='win32'?'ars-windows-pilot_pilot_pgdata':'ars-mint_data'))throw Error('Registered startup database differs.');
 return {databaseBindingDigest:binding.digest,runtimeConfigDigest:config.digest};
}
export function matchesRecoveryStartupAttempt(a,context){
 const r=context?.authorization,c=context?.configuration;
 return a?.schema===1&&a.kind==='writer-loss-protected-startup'&&a.activationAllowed===false&&a.businessTrafficAllowed===false&&a.incidentDigest===r?.binding?.incidentDigest&&a.authorizationDigest===context.authorizationDigest&&a.pendingDigest===context.pendingDigest&&a.releaseDigest===r.binding.releaseDigest&&a.serverDigest===r.serverDigest&&a.version===r.version&&same(a.project,r.project)&&same(a.runtime,context.runtime)&&validOwner(a.owner)&&dbKeys.every(k=>a.database?.[k]===r.binding.database[k])&&a.databaseBindingDigest===c?.databaseBindingDigest&&a.runtimeConfigDigest===c?.runtimeConfigDigest&&[a.authorizationDigest,a.pendingDigest,a.releaseDigest,a.serverDigest,a.databaseBindingDigest,a.runtimeConfigDigest].every(hex)&&Number.isFinite(Date.parse(a.createdAt));
}
function context(loc,incidentDigest,authorizationDigest){
 const pending=capturePendingWriterRestart(loc.runtime,incidentDigest,authorizationDigest),r=pending.record,c=configuration(loc,r.binding.database);
 return {pending,authorization:r,authorizationDigest,pendingDigest:pending.pendingDigest,runtime:loc.runtime,configuration:c};
}
export async function retainWriterRecoveryStartupAttempt(loc,{incidentDigest,authorizationDigest,scope,assertNative,verifyRelease}={}){
 if(!writerLossClosureEnabled)throw Error(writerLossClosureBlocker);
 if(!scope?.signal||scope.signal.aborted||!validOwner(scope.owner)||typeof assertNative!=='function'||typeof verifyRelease!=='function')throw Error('Protected startup scope required.');
 const check=async()=>{if(await assertNative()!==true||await scope.assertActive()!==true||scope.signal.aborted)throw Error('Startup protection lost.');};
 await check();
 const c=context(loc,incidentDigest,authorizationDigest),r=c.authorization;
 if(scope.owner.database!==r.binding.database.database||scope.owner.databaseOid!==r.binding.database.databaseOid||await verifyRelease(r)!==true)throw Error('Startup identity differs.');
 const a={schema:1,kind:'writer-loss-protected-startup',incidentDigest,authorizationDigest,pendingDigest:c.pendingDigest,releaseDigest:r.binding.releaseDigest,serverDigest:r.serverDigest,version:r.version,project:r.project,runtime:loc.runtime,owner:{pid:scope.owner.pid,started:scope.owner.started},database:r.binding.database,...c.configuration,createdAt:new Date().toISOString(),activationAllowed:false,businessTrafficAllowed:false};
 if(!matchesRecoveryStartupAttempt(a,c))throw Error('Invalid startup attempt.');
 const raw=Buffer.from(JSON.stringify(a)+'\n'),attemptDigest=hash(raw);
 await check();c.pending.assertCurrent();
 retain(path.join(c.pending.folder,'protected-startup-'+attemptDigest+'.json'),raw);
 await check();c.pending.assertCurrent();
 return {attemptDigest,record:a};
}
export function captureWriterRecoveryStartupEvidence(loc,{incidentDigest,authorizationDigest,attemptDigest,project,runtime,version,serverDigest}={}){
 if(!writerLossClosureEnabled)throw Error(writerLossClosureBlocker);
 if(!hex(attemptDigest)||!same(runtime,loc.runtime))throw Error('Exact protected attempt required.');
 const c=context(loc,incidentDigest,authorizationDigest),p=path.join(c.pending.folder,'protected-startup-'+attemptDigest+'.json'),saved=read(p),a=JSON.parse(saved.raw.toString('utf8'));
 if(saved.digest!==attemptDigest||!matchesRecoveryStartupAttempt(a,c)||!same(project,a.project)||version!==a.version||serverDigest!==a.serverDigest)throw Error('Protected executable or startup context mismatch.');
 const assertCurrent=()=>{
  c.pending.assertCurrent();
  const current=configuration(loc,a.database);
  if(read(p).digest!==saved.digest||!matchesRecoveryStartupAttempt(a,{...c,configuration:current}))throw Error('Protected startup attempt changed.');
  return true;
 };
 assertCurrent();
 return Object.freeze({record:Object.freeze(a),assertCurrent,async verifySelectedJournal(assertProtected){assertCurrent();if(await assertProtected()!==true)throw Error('Coordinator gate unavailable.');assertCurrent();return true;}});
}

// The first attempt is never silently superseded. An interrupted spawn
// requires separate process/evidence review before another attempt.
export function assertUnusedRecoveryStartup(loc,incidentDigest,authorizationDigest){
 if(!writerLossClosureEnabled)throw Error(writerLossClosureBlocker);
 const c=context(loc,incidentDigest,authorizationDigest);
 if(fs.readdirSync(c.pending.folder).some(n=>/^(protected-startup-|startup-spawn-|startup-preflight-)/.test(n)))throw Error('Prior recovery startup requires review.');
 c.pending.assertCurrent();return true;
}
export async function retainRecoveryStartupSpawn(loc,attempt,pid,scope){
 if(!writerLossClosureEnabled)throw Error(writerLossClosureBlocker);
 const a=attempt.record;
 if(!Number.isSafeInteger(pid)||pid<1||!hex(attempt.attemptDigest)||scope.signal.aborted||await scope.assertActive()!==true)throw Error('Protected recovery spawn required.');
 const e=captureWriterRecoveryStartupEvidence(loc,{...a,attemptDigest:attempt.attemptDigest});
 if(e.record.owner.pid!==scope.owner.pid||e.record.owner.started!==scope.owner.started)throw Error('Spawn owner changed.');
 const c=context(loc,a.incidentDigest,a.authorizationDigest);
 const record={schema:1,kind:'writer-loss-startup-spawn',attemptDigest:attempt.attemptDigest,authorizationDigest:a.authorizationDigest,pid,activationAllowed:false};
 retain(path.join(c.pending.folder,'startup-spawn-'+attempt.attemptDigest+'.json'),Buffer.from(JSON.stringify(record)+'\n'));
 if(await scope.assertActive()!==true||scope.signal.aborted)throw Error('Spawn protection lost.');
 return true;
}
export async function retainRecoveryStartupPreflight(loc,attempt,proof,scope){
 if(!writerLossClosureEnabled)throw Error(writerLossClosureBlocker);
 const a=attempt.record,c=context(loc,a.incidentDigest,a.authorizationDigest);
 const e=captureWriterRecoveryStartupEvidence(loc,{...a,attemptDigest:attempt.attemptDigest});
 const spawn=read(path.join(c.pending.folder,'startup-spawn-'+attempt.attemptDigest+'.json')),s=JSON.parse(spawn.raw.toString('utf8'));
 if(e.record.owner.pid!==scope.owner.pid||e.record.owner.started!==scope.owner.started||scope.signal.aborted||await scope.assertActive()!==true||s.kind!=='writer-loss-startup-spawn'||s.attemptDigest!==attempt.attemptDigest||s.authorizationDigest!==a.authorizationDigest||s.pid!==proof?.pid||proof.digest!==a.releaseDigest||proof.privatePreflightVerified!==true||proof.businessTrafficAllowed!==false||proof.processExited!==true||proof.writerReclaimed!==true)throw Error('Verified stopped preflight required.');
 const result={schema:1,kind:'writer-loss-startup-preflight',incidentDigest:a.incidentDigest,authorizationDigest:a.authorizationDigest,attemptDigest:attempt.attemptDigest,spawnDigest:spawn.digest,pid:s.pid,releaseDigest:a.releaseDigest,privatePreflightVerified:true,processExited:true,writerReclaimed:true,businessTrafficAllowed:false,operationalReady:false,recordedAt:new Date().toISOString()};
 retain(path.join(c.pending.folder,'startup-preflight-'+attempt.attemptDigest+'.json'),Buffer.from(JSON.stringify(result)+'\n'));
 if(await scope.assertActive()!==true||scope.signal.aborted)throw Error('Preflight protection lost.');
 c.pending.assertCurrent();
 assertRetainedRecoveryPreflight(loc,c.pending.folder,{authorization:c.authorization,authorizationDigest:a.authorizationDigest,pendingDigest:c.pendingDigest,attemptDigest:attempt.attemptDigest,preflightDigest:read(path.join(c.pending.folder,'startup-preflight-'+attempt.attemptDigest+'.json')).digest});
 c.pending.assertCurrent();return result;
}

// Read-only chain verification works both before and after the restart-pending
// marker is archived. It never grants startup authority or modifies evidence.
export function assertRetainedRecoveryPreflight(loc,folder,{authorization,authorizationDigest,pendingDigest,attemptDigest,preflightDigest}={}){
 if(!authorization?.binding||![authorizationDigest,pendingDigest,attemptDigest,preflightDigest].every(hex)||!path.isAbsolute(folder)||!same(folder,path.join(loc.runtime,'writer-loss-closed',authorization.binding.incidentDigest))||!hex(authorization.binding.incidentDigest))throw Error('Bound preflight chain required.');
 const c={authorization,authorizationDigest,pendingDigest,runtime:loc.runtime,configuration:configuration(loc,authorization.binding.database)};
 const attemptPath=path.join(folder,'protected-startup-'+attemptDigest+'.json'),spawnPath=path.join(folder,'startup-spawn-'+attemptDigest+'.json'),receiptPath=path.join(folder,'startup-preflight-'+attemptDigest+'.json');
 const attempt=read(attemptPath),spawn=read(spawnPath),receipt=read(receiptPath);
 const a=JSON.parse(attempt.raw.toString('utf8')),s=JSON.parse(spawn.raw.toString('utf8')),p=JSON.parse(receipt.raw.toString('utf8'));
 if(attempt.digest!==attemptDigest||receipt.digest!==preflightDigest||!matchesRecoveryStartupAttempt(a,c)||s?.schema!==1||s.kind!=='writer-loss-startup-spawn'||s.attemptDigest!==attemptDigest||s.authorizationDigest!==authorizationDigest||!Number.isSafeInteger(s.pid)||s.pid<1||s.activationAllowed!==false||p?.schema!==1||p.kind!=='writer-loss-startup-preflight'||p.incidentDigest!==authorization.binding.incidentDigest||p.authorizationDigest!==authorizationDigest||p.attemptDigest!==attemptDigest||p.spawnDigest!==spawn.digest||p.pid!==s.pid||p.releaseDigest!==authorization.binding.releaseDigest||p.privatePreflightVerified!==true||p.processExited!==true||p.writerReclaimed!==true||p.businessTrafficAllowed!==false||p.operationalReady!==false||typeof p.recordedAt!=='string'||!Number.isFinite(Date.parse(p.recordedAt)))throw Error('Retained preflight chain differs.');
 if(read(attemptPath).digest!==attempt.digest||read(spawnPath).digest!==spawn.digest||read(receiptPath).digest!==receipt.digest||!matchesRecoveryStartupAttempt(a,{...c,configuration:configuration(loc,authorization.binding.database)}))throw Error('Retained preflight chain changed.');
 return Object.freeze({attemptDigest,preflightDigest,spawnDigest:spawn.digest,pid:s.pid,startupAllowed:false,recoveryAllowed:false,operationalReady:false});
}
