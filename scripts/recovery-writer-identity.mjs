// Independent, fresh PostgreSQL observation of the single dedicated POS writer.
// This is evidence only, not authorization to acquire, transfer or release a lease.
import {HANDOFF_CLASS,WRITER_ID} from './database-handoff-gate.mjs';
export function validRecoveryWriter(w){
 return Number.isSafeInteger(w?.pid)&&w.pid>0&&typeof w.started==='string'&&w.started.length>0&&w.started.length<=128;
}
export function sameRecoveryWriter(a,b){
 return validRecoveryWriter(a)&&validRecoveryWriter(b)&&a.pid===b.pid&&a.started===b.started;
}
export async function observeRecoveryWriter(client,{expected,ownSession=false}={}){
 if(typeof client?.query!=='function'||typeof ownSession!=='boolean'||expected!==undefined&&!validRecoveryWriter(expected))throw Error('Bound recovery writer observation required.');
 await client.query('SELECT pg_catalog.pg_stat_clear_snapshot()');
 const q=await client.query("SELECT l.pid,a.backend_start::text AS started,pg_backend_pid() AS observer_pid,(SELECT rolsuper OR pg_has_role(current_user,'pg_read_all_stats','USAGE') FROM pg_roles WHERE rolname=current_user) AS visible FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE l.locktype='advisory' AND l.database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND l.classid=$1::oid AND l.objid=$2::oid AND l.objsubid=2 AND l.mode='ExclusiveLock' AND l.granted AND a.datname=current_database() AND a.backend_type='client backend'",[HANDOFF_CLASS,WRITER_ID]);
 const row=q.rows?.[0];
 if(q.rows?.length!==1||row.visible!==true||!validRecoveryWriter(row)||!Number.isSafeInteger(row.observer_pid)||row.observer_pid<1||ownSession&&row.pid!==row.observer_pid||expected!==undefined&&!sameRecoveryWriter(expected,row))throw Error('Recovery writer identity not verified.');
 return Object.freeze({pid:row.pid,started:row.started});
}
