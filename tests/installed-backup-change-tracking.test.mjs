import test from 'node:test';
import assert from 'node:assert/strict';
import {compareBusinessBackupObservation,observeBusinessBackupChanges,trackedBusinessTables} from '../scripts/installed-backup-change-tracking.mjs';
const database={database:'hardware_pos_ars',system_identifier:'123',database_oid:'456'};
const status={phase:'verified',archive:'sample.dump',verifiedAt:'2026-12-08T02:00:00Z'};
const baseline={schema:1,database,digest:'a'.repeat(64),observedAt:'2026-12-08T01:00:00Z',archive:status.archive,verifiedAt:status.verifiedAt};
test('change observations require matching archive, verification and database identity',()=>{
 const observed={...baseline,observedAt:'2026-12-08T03:00:00Z'};
 assert.equal(compareBusinessBackupObservation(baseline,observed,status),'no-tracked-change');
 assert.equal(compareBusinessBackupObservation(baseline,{...observed,digest:'b'.repeat(64)},status),'tracked-change');
 assert.equal(compareBusinessBackupObservation(baseline,observed,{...status,archive:'different.dump'}),'unavailable');
 assert.equal(compareBusinessBackupObservation(baseline,{...observed,database:{...database,database_oid:'99'}},status),'unavailable');
 assert.equal(compareBusinessBackupObservation(baseline,observed,{...status,phase:'upload-failed'}),'unavailable');
});
test('scan is bounded, read-only and excludes authentication and email-delivery activity',async()=>{
 const queries=[];let released=false;
 const c={async query(sql){queries.push(sql);return {rows:sql.includes('pg_control_system')?[database]:[]};},release(){released=true;}};
 const result=await observeBusinessBackupChanges({connect:async()=>c},()=>true);
 assert.match(result.digest,/^[a-f0-9]{64}$/);
 assert.match(queries[0],/REPEATABLE READ READ ONLY/);
 assert.equal(queries.at(-1),'ROLLBACK');
 assert.equal(queries.filter(x=>x.startsWith('DECLARE')).length,trackedBusinessTables.length);
 assert.equal(released,true);
 assert.equal(trackedBusinessTables.includes('auth_sessions'),false);
 assert.equal(trackedBusinessTables.includes('ars_business_email_outbox'),false);
 assert.equal(await observeBusinessBackupChanges({connect:async()=>c},()=>false),null);
});
