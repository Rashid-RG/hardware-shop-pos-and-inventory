// Optional diagnostic snapshot of the normalized business projection.
 // No table fence that would reject ordinary sales, no live publication,
 // no transaction replay. The exact settled checkpoint invalidates stale
 // observations after ANY admitted desktop activity.
import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {readDesktopEvidence,parseDesktopEvidence,verifyDesktopSessionDatabase} from './windows-desktop-session-checkpoint.mjs';
import {validIdleTableEvidence,validIdleCatalogEvidence} from './idle-table-content-evidence.mjs';
import {assertGateOwner,WRITER_ID} from './database-handoff-gate.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const pipeOk=x=>typeof x==='string'&&/^ars-pos-[a-f0-9]{32}$/.test(x);
const settled=s=>s&&hex(s.checkpointDigest)&&Number.isSafeInteger(s.sequence)&&s.sequence>=2&&Number.isSafeInteger(s.pid)&&s.pid>0&&pipeOk(s.pipe);
const proof=o=>o?.state==='hydration-state-reconstruction-verified'&&o.queryCount===18&&o.observationVersion===2&&hex(o.observationDigest)&&o.stateReconstructed===true&&o.applicationHydrated===false&&o.startupAllowed===false&&o.recoveryAllowed===false&&o.automaticReplayAllowed===false;
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
function target(control,pipe){
 if(!pipeOk(pipe)||!path.isAbsolute(control)||!same(fs.realpathSync(control),control)||!fs.lstatSync(control).isDirectory())throw Error('Invalid projection baseline location.');
 return path.join(control,'idle-projection-'+pipe.slice(8)+'.json');
}
export function readIdleProjectionBaseline({control,checkpoint,binding}){
 if(!settled(checkpoint)||!hex(binding?.databaseBindingDigest))return undefined;
 try{
  const saved=readDesktopEvidence(target(control,checkpoint.pipe),8192),r=parseDesktopEvidence(saved);
  if(r.schema!==1||r.kind!=='desktop-idle-projection-baseline'||r.checkpointDigest!==checkpoint.checkpointDigest||r.sequence!==checkpoint.sequence||r.pid!==checkpoint.pid||r.pipe!==checkpoint.pipe||r.databaseBindingDigest!==binding.databaseBindingDigest||!isDeepStrictEqual(r.database,binding.database)||r.observationVersion!==2||r.queryCount!==18||!hex(r.observationDigest)||r.startupAllowed!==false||r.recoveryAllowed!==false||r.accountingVerified!==false)return undefined;
  if(r.tableEvidence!==undefined&&!validIdleTableEvidence(r.tableEvidence))return undefined;
  if(r.catalogEvidence!==undefined&&!validIdleCatalogEvidence(r.catalogEvidence))return undefined;
  return Object.freeze({digest:saved.digest,observationDigest:r.observationDigest,...(r.tableEvidence?{tableEvidence:Object.freeze(r.tableEvidence)}:{}),...(r.catalogEvidence?{catalogEvidence:Object.freeze(r.catalogEvidence)}:{})});
 }catch{return undefined;}
}
export function compareIdleProjection(baseline,observationDigest){
 if(!baseline||!hex(baseline.digest)||!hex(baseline.observationDigest)||!hex(observationDigest))return Object.freeze({status:'unavailable',matched:false,baselineDigest:null});
 const matched=baseline.observationDigest===observationDigest;
 return Object.freeze({status:matched?'matched':'different',matched,baselineDigest:baseline.digest});
}
export async function captureIdleProjection({control,checkpoint,binding,client,writerOwner,assertLocal,reconstruct,captureTables,captureCatalog}){
 if(!settled(checkpoint)||!hex(binding?.databaseBindingDigest)||typeof assertLocal!=='function'||typeof reconstruct!=='function'||typeof client?.connect!=='function'||typeof client?.end!=='function'||typeof client?.release==='function'||!Number.isSafeInteger(writerOwner?.pid)||writerOwner.pid<1||typeof writerOwner.started!=='string')throw Error('Bound idle projection required.');
 const file=target(control,checkpoint.pipe);
 let lost=false,begun=false,observation,tableEvidence,catalogEvidence;
 const lose=()=>{lost=true;};
 const check=()=>{if(lost||assertLocal()!==true)throw Error('Idle projection context changed.');};
 const verify=async()=>{
  check();
  await assertGateOwner(client,writerOwner,{lockId:WRITER_ID});
  check();
 };
 client.on('error',lose);client.on('end',lose);
 try{
  check();await client.connect();await verify();
  await verifyDesktopSessionDatabase(client,binding);
  // Snapshot reads are consistent, never request an exclusive write fence.
  // The original app writer must remain verified at each read boundary.
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;
  await client.query("SET LOCAL statement_timeout='5s'");
  await verify();
  observation=(await reconstruct(client,verify))?.observation;
  if(!proof(observation))throw Error('Normalized projection unavailable.');
  if(captureTables!==undefined){
   if(typeof captureTables!=='function')throw Error('Invalid table evidence capture.');
   tableEvidence=await captureTables(client,verify);
   if(!validIdleTableEvidence(tableEvidence))throw Error('Invalid table evidence.');
  }
  if(captureCatalog!==undefined){
   if(typeof captureCatalog!=='function')throw Error('Invalid catalog evidence capture.');
   catalogEvidence=await captureCatalog(client,verify);
   if(!validIdleCatalogEvidence(catalogEvidence))throw Error('Invalid catalog evidence.');
  }
  await verify();
  await client.query('ROLLBACK');begun=false;
  await verify();
 }finally{
  try{if(begun)await client.query('ROLLBACK').catch(()=>{});}
  finally{try{await client.end();}finally{client.off('error',lose);client.off('end',lose);}}
 }
 // end is expected here; the writer's identity and checkpoint still have
 // to match immediately before publication. No await during local write.
 if(assertLocal()!==true)throw Error('Idle projection context changed before retention.');
 const raw=Buffer.from(JSON.stringify({schema:1,kind:'desktop-idle-projection-baseline',...checkpoint,databaseBindingDigest:binding.databaseBindingDigest,database:binding.database,observationVersion:2,queryCount:18,observationDigest:observation.observationDigest,...(tableEvidence?{tableEvidence}:{}),...(catalogEvidence?{catalogEvidence}:{}),recordedAt:new Date().toISOString(),startupAllowed:false,recoveryAllowed:false,accountingVerified:false})+'\n');
 const temporary=file+'.'+randomBytes(16).toString('hex')+'.tmp';
 let created=false;
 try{
  const fd=fs.openSync(temporary,'wx',0o600);created=true;
  try{if(fs.writeSync(fd,raw,0,raw.length,0)!==raw.length)throw Error('Incomplete idle projection.');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  if(!readDesktopEvidence(temporary,8192).raw.equals(raw)||assertLocal()!==true)throw Error('Idle projection changed.');
  // Retain at most one optional baseline per process. Do not overwrite
  // incident/commit records or remove any recovery marker.
  fs.renameSync(temporary,file);created=false;
  if(!readDesktopEvidence(file,8192).raw.equals(raw))throw Error('Idle projection not retained.');
 }finally{if(created)fs.unlinkSync(temporary);}
 return readIdleProjectionBaseline({control,checkpoint,binding});
}
