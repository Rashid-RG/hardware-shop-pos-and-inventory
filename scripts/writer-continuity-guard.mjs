// Independent writer-continuity witness. Development primitive only:
// not wired into startup, not permission to clear an incident or admit billing.
import {HANDOFF_CLASS,HANDOFF_ID,WRITER_ID} from './database-handoff-gate.mjs';
const hex=/^\d{1,20}$/;
const valid=d=>d?.database==='hardware_pos_ars'&&hex.test(d.systemIdentifier??'')&&/^\d{1,10}$/.test(d.databaseOid??'');
const distinct=(a,b)=>a!==b&&typeof b?.release!=='function'&&typeof b?.connect==='function'&&typeof b?.end==='function'&&typeof b?.on==='function'&&typeof b?.off==='function';
async function identity(client,expected){
 const q=await client.query('SELECT pg_backend_pid() AS pid, backend_start::text AS started, current_database() AS database, system_identifier::text AS "systemIdentifier", (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS "databaseOid" FROM pg_stat_activity CROSS JOIN pg_control_system() WHERE pid=pg_backend_pid()');
 const r=q.rows?.[0];
 if(q.rows?.length!==1||!Number.isSafeInteger(r?.pid)||r.pid<1||typeof r.started!=='string'||!r.started||Object.keys(expected).some(k=>r[k]!==expected[k]))throw Error('Continuity database identity unavailable.');
 return Object.freeze({pid:r.pid,started:r.started});
}
async function owns(client,owner,id,mode){
 const q=await client.query("SELECT EXISTS (SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE l.locktype='advisory' AND l.database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND l.classid=$1::oid AND l.objid=$2::oid AND l.objsubid=2 AND l.mode=$3 AND l.granted AND l.pid=$4::integer AND a.backend_start=$5::timestamptz AND a.datname=current_database()) AS owned",[HANDOFF_CLASS,id,mode,owner.pid,owner.started]);
 if(q.rows?.length!==1||q.rows[0]?.owned!==true)throw Error('Continuity lock not verified.');
}
export async function establishWriterContinuity({writer,guardian,expected,assertLocal}){
 if(!valid(expected)||!distinct(writer,guardian)||typeof writer?.query!=='function'||typeof assertLocal!=='function')throw Error('Independent registered database sessions required.');
 const binding=Object.freeze({database:expected.database,systemIdentifier:expected.systemIdentifier,databaseOid:expected.databaseOid});
 let lost=false,closed=false,owner;
 const lose=()=>{lost=true;};
 guardian.on('error',lose);guardian.on('end',lose);
 const checkLocal=async()=>{if(lost||closed||await assertLocal()!==true||lost||closed)throw Error('Continuity protection unavailable.');};
 const check=async()=>{
  await checkLocal();
  const current=await identity(guardian,binding);
  if(current.pid!==owner.pid||current.started!==owner.started)throw Error('Continuity session replaced.');
  await owns(guardian,owner,HANDOFF_ID,'ShareLock');
  await checkLocal();
  return true;
 };
 const close=async()=>{
  if(closed)return;
  closed=true;lost=true;
  try{await guardian.end();}finally{guardian.off('error',lose);guardian.off('end',lose);}
 };
 try{
  await checkLocal();
  const previous=await identity(writer,binding);
  await owns(writer,previous,WRITER_ID,'ExclusiveLock');
  await guardian.connect();owner=await identity(guardian,binding);
  if(owner.pid===previous.pid)throw Error('Continuity session must be independent.');
  const gate=await guardian.query('SELECT pg_try_advisory_lock_shared($1::integer,$2::integer) AS acquired',[HANDOFF_CLASS,HANDOFF_ID]);
  if(gate.rows?.length!==1||gate.rows[0]?.acquired!==true)throw Error('Maintenance gate is unavailable.');
  await check();
  // The original writer must still own its lease after the independent
  // shared gate is acquired. No release/reacquisition gap is accepted.
  const still=await identity(writer,binding);
  if(still.pid!==previous.pid||still.started!==previous.started)throw Error('Original writer changed.');
  await owns(writer,previous,WRITER_ID,'ExclusiveLock');
  await owns(guardian,previous,WRITER_ID,'ExclusiveLock');
  await check();
  return Object.freeze({previous,owner,isLost:()=>lost||closed,assertContinuous:async()=>{
   try{return await check();}catch(e){lost=true;throw e;}
  },close});
 }catch(error){await close();throw error;}
}
