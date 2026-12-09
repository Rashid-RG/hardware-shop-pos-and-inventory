import {mkdtemp,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import pg from 'pg';
import assert from 'node:assert/strict';

// Uses the same PostgreSQL 16 Docker client as the existing CI restore test.
// Exact CI credentials/endpoint only; no arbitrary DATABASE_URL forwarding.
export async function verifyScaleBackup({url,schema,source}){
 assert.equal(url.toString(),'postgresql://postgres:ci-test-only-password@127.0.0.1:5432/hardware_pos_ci');
 assert.match(schema,/^scale_ci_[a-f0-9]{32}$/);
 const restoreName='scale_restore_'+schema.slice('scale_ci_'.length);
 const admin=new pg.Client({connectionString:url.toString()});
 const dir=await mkdtemp(join(tmpdir(),'ars-scale-backup-'));
 let created=false,restored;
 const docker=args=>new Promise((resolve,reject)=>{
  const p=spawn('docker',['run','--rm','--network','host','-e','PGPASSWORD=ci-test-only-password','-v',dir+':/backup','postgres:16-alpine',...args],{stdio:['ignore','ignore','inherit']});
  p.once('error',reject);p.once('exit',(code,signal)=>code===0?resolve():reject(Error('Scale backup command failed: '+(code??signal))));
 });
 const digest=async(db,table)=>(await db.query(`
  SELECT bucket,COUNT(*)::text AS count,md5(string_agg(hash,'' ORDER BY hash)) AS digest
  FROM (SELECT left(md5(row_to_json(t)::text),2) AS bucket,md5(row_to_json(t)::text) AS hash FROM "${schema}"."${table}" t) r
  GROUP BY bucket ORDER BY bucket`)).rows;
 try{
  await admin.connect();
  await admin.query('CREATE DATABASE '+restoreName);created=true;
  const start=Date.now();
  await docker(['pg_dump','-h','127.0.0.1','-U','postgres','-d','hardware_pos_ci','--schema='+schema,'-Fc','-f','/backup/scale.dump']);
  const dumpMs=Date.now()-start,bytes=(await stat(join(dir,'scale.dump'))).size;
  assert.ok(bytes>0);
  await docker(['pg_restore','--list','/backup/scale.dump']);
  const restoreStart=Date.now();
  await docker(['pg_restore','-h','127.0.0.1','-U','postgres','-d',restoreName,'--exit-on-error','--no-owner','--no-privileges','--single-transaction','/backup/scale.dump']);
  const restoreMs=Date.now()-restoreStart;
  const target=new URL(url);target.pathname='/'+restoreName;
  restored=new pg.Client({connectionString:target.toString()});await restored.connect();
  for(const table of ['customers','products','sales_transactions','sales_transaction_items','customer_credit_payments','stock_logs']){
   const original=await digest(source,table);
   assert.ok(original.length>0,'Synthetic table unexpectedly empty: '+table);
   assert.deepEqual(await digest(restored,table),original,'Restored rows differ: '+table);
  }
  return {dumpMs,restoreMs,archiveBytes:bytes,verifiedTables:6};
 }finally{
  try{if(restored)await restored.end();}finally{
   try{if(created)await admin.query('DROP DATABASE '+restoreName);}finally{await admin.end().catch(()=>{});await rm(dir,{recursive:true,force:true});}
  }
 }
}
