// Advisory change tracking only. Never use this digest as proof of a
// restorable archive or permission to suppress the normal daily backup.
import {createHash,randomUUID} from 'node:crypto';
import {lstat,readFile,writeFile,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {managedArchiveCaptureTime} from './installed-cloud-backup-policy.mjs';
export const trackedBusinessTables=Object.freeze(['products','customers','suppliers','employees','sales_transactions','sales_transaction_items','purchase_orders','purchase_order_items','stock_logs','store_settings','manual_expenses','supplier_payments','quotations','cash_shifts','customer_credit_payments','ars_import_shipments','ars_business_partners','ars_partner_capital_entries','ars_financial_accounts','ars_financial_movements','ars_customer_cheques','ars_supplier_cheques','ars_gl_sales_returns','ars_gl_sales_return_lines','ars_fifo_collections']);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const binding=x=>x?.database==='hardware_pos_ars'&&typeof x.system_identifier==='string'&&/^\d+$/.test(x.system_identifier)&&typeof x.database_oid==='string'&&/^\d+$/.test(x.database_oid);
const same=(a,b)=>binding(a)&&binding(b)&&a.system_identifier===b.system_identifier&&a.database_oid===b.database_oid;
const validTime=x=>typeof x==='string'&&Number.isFinite(Date.parse(x));
export async function observeBusinessBackupChanges(pool,allowed,{budgetMs=8000}={}){
 if(!allowed())return null;
 const end=Date.now()+budgetMs;
 const check=()=>{if(Date.now()>=end||!allowed())throw Error('Change observation stopped.');};
 let c;
 try{
  c=await pool.connect();check();
  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await c.query("SET LOCAL statement_timeout='2s'");
  await c.query("SET LOCAL lock_timeout='1s'");
  await c.query("SET LOCAL TIME ZONE 'UTC'");
  await c.query("SET LOCAL DateStyle='ISO, YMD'");
  await c.query("SET LOCAL extra_float_digits=3");
  await c.query("SET LOCAL bytea_output='hex'");
  const identity=(await c.query("SELECT current_database() AS database,system_identifier::text AS system_identifier,(SELECT oid::text FROM pg_catalog.pg_database WHERE datname=current_database()) AS database_oid FROM pg_catalog.pg_control_system()")).rows[0];
  if(!binding(identity))throw Error('Database identity unavailable.');
  const hash=createHash('sha256');
  for(const name of trackedBusinessTables){
   check();
   hash.update(JSON.stringify(name)+'\n');
   // All identifiers come from the immutable list above.
   await c.query('DECLARE ars_backup_change_cursor NO SCROLL CURSOR FOR SELECT row_to_json(t)::text AS value FROM public."'+name+'" t ORDER BY row_to_json(t)::text COLLATE "C"');
   for(;;){
    check();
    const batch=(await c.query('FETCH FORWARD 128 FROM ars_backup_change_cursor')).rows;
    if(!batch.length)break;
    for(const row of batch)hash.update(row.value+'\n','utf8');
   }
   await c.query('CLOSE ars_backup_change_cursor');
  }
  check();
  await c.query('ROLLBACK');
  return {schema:1,database:identity,digest:hash.digest('hex'),observedAt:new Date().toISOString()};
 }catch{
  if(c)await c.query('ROLLBACK').catch(()=>{});
  return null;
 }finally{c?.release();}
}
export function compareBusinessBackupObservation(baseline,observed,status){
 if(!baseline||baseline.schema!==1||!observed||observed.schema!==1||!hex(baseline.digest)||!hex(observed.digest)||!same(baseline.database,observed.database)||!validTime(baseline.observedAt)||!validTime(observed.observedAt)||Date.parse(observed.observedAt)<Date.parse(baseline.observedAt)||status?.phase!=='verified'||baseline.archive!==status.archive||baseline.verifiedAt!==status.verifiedAt)return 'unavailable';
 return baseline.digest===observed.digest?'no-tracked-change':'tracked-change';
}
async function readRecord(file){
 const s=await lstat(file);
 if(!s.isFile()||s.isSymbolicLink()||s.size>65536)throw Error('Invalid backup evidence.');
 return JSON.parse(await readFile(file,'utf8'));
}
export async function readBusinessBackupBaseline(root){
 try{return await readRecord(join(root,'business-backup-baseline.json'));}catch{return null;}
}
export async function retainBusinessBackupBaseline(root,archive,observation,allowed){
 if(!allowed()||!observation||observation.schema!==1||!hex(observation.digest)||!binding(observation.database)||!validTime(observation.observedAt))return false;
 const capture=managedArchiveCaptureTime(archive);
 if(capture===null||Date.parse(observation.observedAt)>capture)return false;
 const status=await readRecord(join(root,'drive-status.json'));
 if(status.phase!=='verified'||status.archive!==archive||!validTime(status.verifiedAt)||Date.parse(status.verifiedAt)<capture||Date.parse(status.verifiedAt)>Date.now())return false;
 const target=join(root,'business-backup-baseline.json'),temporary=target+'.'+randomUUID()+'.tmp';
 try{
  await writeFile(temporary,JSON.stringify({...observation,archive,verifiedAt:status.verifiedAt}),{flag:'wx',mode:0o600});
  if(!allowed())return false;
  const latest=await readRecord(join(root,'drive-status.json'));
  if(latest.phase!=='verified'||latest.archive!==archive||latest.verifiedAt!==status.verifiedAt)return false;
  await rename(temporary,target);
  return true;
 }finally{await unlink(temporary).catch(()=>{});}
}
export async function inspectBusinessBackupChanges(pool,root,allowed){
 try{
  const status=await readRecord(join(root,'drive-status.json'));
  const baseline=await readBusinessBackupBaseline(root);
  if(!baseline||baseline.archive!==status.archive||baseline.verifiedAt!==status.verifiedAt||status.phase!=='verified')return 'unavailable';
  return compareBusinessBackupObservation(baseline,await observeBusinessBackupChanges(pool,allowed),status);
 }catch{return 'unavailable';}
}
