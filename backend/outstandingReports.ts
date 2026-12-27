import type {Pool,PoolClient} from 'pg';
import {receivableAging} from './receivableAging';
import {supplierPayableAging} from './payableAging';
export async function initOutstandingReports(db:Pool|PoolClient){
 await db.query(`CREATE TABLE IF NOT EXISTS ars_outstanding_report_schedule(shop_id TEXT PRIMARY KEY,enabled BOOLEAN NOT NULL DEFAULT FALSE,run_time TEXT NOT NULL CHECK(run_time ~ '^[0-2][0-9]:[0-5][0-9]$'),changed_by TEXT NOT NULL,changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE TABLE IF NOT EXISTS ars_outstanding_report_snapshots(shop_id TEXT NOT NULL,report_day DATE NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),report JSONB NOT NULL,PRIMARY KEY(shop_id,report_day));`);
}
export async function setOutstandingSchedule(db:Pool,shopId:string,actor:string,input:any){
 const {enabled,time}=input||{};if(typeof enabled!=='boolean'||typeof time!=='string'||!/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(time))throw Error('Invalid report schedule.');
 const c=await db.connect();try{await c.query('BEGIN');await c.query('INSERT INTO ars_outstanding_report_schedule(shop_id,enabled,run_time,changed_by) VALUES($1,$2,$3,$4) ON CONFLICT(shop_id) DO UPDATE SET enabled=EXCLUDED.enabled,run_time=EXCLUDED.run_time,changed_by=EXCLUDED.changed_by,changed_at=NOW()',[shopId,enabled,time,actor]);await c.query('COMMIT');return {enabled,time};}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function outstandingSchedule(db:Pool,shopId:string){
 const s=(await db.query('SELECT enabled,run_time AS time,changed_by,changed_at FROM ars_outstanding_report_schedule WHERE shop_id=$1',[shopId])).rows[0]||{enabled:false,time:'08:00'};
 const rows=(await db.query('SELECT report_day::text AS day,created_at FROM ars_outstanding_report_snapshots WHERE shop_id=$1 ORDER BY report_day DESC LIMIT 90',[shopId])).rows;
 return {...s,rows};
}
export async function readOutstandingSnapshot(db:Pool,shopId:string,day:string){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day)throw Error('Invalid report day.');
 return (await db.query('SELECT report_day::text AS day,created_at,report FROM ars_outstanding_report_snapshots WHERE shop_id=$1 AND report_day=$2',[shopId,day])).rows[0]||null;
}
export async function generateOutstandingSnapshot(db:Pool,shopId:string){
 const c=await db.connect();try{
 await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
 const schedule=(await c.query('SELECT enabled,run_time FROM ars_outstanding_report_schedule WHERE shop_id=$1 FOR UPDATE',[shopId])).rows[0];
 const now=(await c.query("SELECT (NOW() AT TIME ZONE 'Asia/Colombo')::date::text AS day,to_char(NOW() AT TIME ZONE 'Asia/Colombo','HH24:MI') AS clock")).rows[0];
 if(!schedule?.enabled||schedule.run_time>now.clock||(await c.query('SELECT 1 FROM ars_outstanding_report_snapshots WHERE shop_id=$1 AND report_day=$2',[shopId,now.day])).rowCount){await c.query('COMMIT');return false;}
 const receivable=await receivableAging(c,shopId),payable=await supplierPayableAging(c,shopId);
 const report={receivable,payable};
 await c.query('INSERT INTO ars_outstanding_report_snapshots(shop_id,report_day,report) VALUES($1,$2,$3::jsonb) ON CONFLICT DO NOTHING',[shopId,now.day,JSON.stringify(report)]);
 await c.query('COMMIT');return true;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function runOutstandingSchedules(db:Pool,canContinue=()=>true){
 let shops:{shop_id:string}[];
 try{
  shops=(await db.query('SELECT shop_id FROM ars_outstanding_report_schedule WHERE enabled ORDER BY shop_id')).rows;
 }catch(error){
  // Only the read that discovers due reports can be deferred. No snapshot
  // started. A failed transaction or release is tracked by the pool itself.
  console.warn('Scheduled report lookup unavailable. Waiting for the next cycle.');
  return false;
 }
 for(const shop of shops){
  if(!canContinue())return false;
  try{await generateOutstandingSnapshot(db,shop.shop_id);}catch(e){console.error('Outstanding scheduled snapshot failed',e);}
 }
 return true;
}
