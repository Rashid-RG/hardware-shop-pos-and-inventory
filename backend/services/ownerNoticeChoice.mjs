// TEST only. Persist a new-events boundary on the local database. A backup
// cannot enable sending on a different cluster or a different database.
import {randomUUID} from 'node:crypto';
const current=` FROM ars_business_email_owner o JOIN users u ON u.id=o.user_id
 AND u.created_at=o.user_created_at AND u.email=o.email AND u.role='Super Admin'
 WHERE o.id='owner' AND o.revision=$1 AND o.email=$2 AND o.enabled
 AND o.verified_at IS NOT NULL AND o.transport='managed' `;
export async function saveNoticeChoice(db,{revision,email,enabled,stillCurrent}){
 if(typeof enabled!=='boolean'||!await stillCurrent())throw Error('Owner confirmation required.');
 const epoch=randomUUID();
 const c=await db.connect();
 try{
  await c.query('BEGIN');
  await c.query(`CREATE TABLE IF NOT EXISTS ars_owner_notice_choice(
   owner_revision UUID PRIMARY KEY, epoch UUID NOT NULL, enabled boolean NOT NULL,
   start_at TIMESTAMPTZ NOT NULL, cluster_id TEXT NOT NULL, database_id OID NOT NULL)`);
  if(!(await c.query('SELECT 1'+current+' FOR UPDATE OF o',[revision,email])).rowCount)throw Error('Owner changed.');
  // Retain exact job IDs in addition to the time boundary. An old job may
  // have a future timestamp after a clock correction or an imported backup.
  await c.query("CREATE TABLE IF NOT EXISTS ars_owner_notice_held(id TEXT PRIMARY KEY)");
  await c.query("INSERT INTO ars_owner_notice_held SELECT id FROM ars_business_email_outbox WHERE state IN ('queued','preparing','sending') ON CONFLICT DO NOTHING");
  await c.query(`INSERT INTO ars_owner_notice_choice(owner_revision,epoch,enabled,start_at,cluster_id,database_id)
   SELECT $1,$2,$3,clock_timestamp(),system_identifier::text,(SELECT oid FROM pg_database WHERE datname=current_database())
   FROM pg_control_system() ON CONFLICT(owner_revision) DO UPDATE SET epoch=EXCLUDED.epoch,enabled=EXCLUDED.enabled,
   start_at=EXCLUDED.start_at,cluster_id=EXCLUDED.cluster_id,database_id=EXCLUDED.database_id`,[revision,epoch,enabled]);
  if(!await stillCurrent())throw Error('Authorization changed.');
  await c.query('COMMIT');
  return {enabled};
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}
 finally{c.release();}
}
export async function noticeChoice(db,revision,email){
 const off={enabled:false,epoch:null,held:null};
 if(!revision||!email||!(await db.query("SELECT to_regclass('ars_owner_notice_choice') IS NOT NULL AS present")).rows[0]?.present)return off;
 const row=(await db.query(`SELECT c.epoch,
  (SELECT COUNT(*)::integer FROM ars_business_email_outbox j WHERE j.recipient=$2 AND j.state='queued'
   AND (EXISTS(SELECT 1 FROM ars_owner_notice_held h WHERE h.id=j.id) OR j.created_at<=c.start_at OR j.owner_revision<>c.owner_revision OR j.invoice_id='registration-welcome' OR COALESCE(j.snapshot->>'schema','') NOT IN ('1','2','3'))) AS held
  FROM ars_owner_notice_choice c WHERE c.owner_revision=$1 AND c.enabled
  AND c.cluster_id=(SELECT system_identifier::text FROM pg_control_system())
  AND c.database_id=(SELECT oid FROM pg_database WHERE datname=current_database())
  AND EXISTS(SELECT 1 `+current+')',[revision,email])).rows[0];
 return row?.epoch?{epoch:row.epoch,enabled:true,held:row.held}:off;
}
