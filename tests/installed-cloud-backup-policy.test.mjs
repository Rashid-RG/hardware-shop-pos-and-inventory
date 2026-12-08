import test from 'node:test';
import assert from 'node:assert/strict';
import {managedArchiveCaptureTime,installedCloudBackupDecision} from '../scripts/installed-cloud-backup-policy.mjs';
const id='a'.repeat(32);
const name='ars-hardware_pos_ars-20261207-100000-000-'+id+'-with-uploads.dump';
const status={phase:'verified',archive:name,verifiedAt:'2026-12-08T10:00:00Z'};
test('capture timestamp supports both managed archive formats and rejects invalid dates',()=>{
 assert.equal(managedArchiveCaptureTime(name),Date.parse('2026-12-07T10:00:00Z'));
 assert.equal(managedArchiveCaptureTime('ars-mint-20261207T100000Z-'+id+'-v2-database-only.dump'),Date.parse('2026-12-07T10:00:00Z'));
 assert.equal(managedArchiveCaptureTime(name.replace('20261207','20260230')),null);
 assert.equal(managedArchiveCaptureTime('../'+name),null);
});
test('recently uploaded old data does not suppress a fresh daily backup',()=>{
 assert.deepEqual(installedCloudBackupDecision(status,Date.parse('2026-12-08T10:01:00Z')),{run:true,reason:'daily-due'});
 assert.equal(installedCloudBackupDecision({...status,verifiedAt:'2026-12-07T10:05:00Z'},Date.parse('2026-12-07T23:00:00Z')).run,false);
});
test('missed schedule catches up at any time and failed uploads retain retry path',()=>{
 assert.equal(installedCloudBackupDecision(null,Date.parse('2026-12-08T01:00:00Z')).run,true);
 assert.equal(installedCloudBackupDecision({phase:'upload-failed'}).reason,'retry');
 assert.equal(installedCloudBackupDecision({phase:'local-failed'}).reason,'retry');
 for(const phase of ['upload','local','recording-failed','unknown'])assert.equal(installedCloudBackupDecision({phase}).run,false);
 assert.equal(installedCloudBackupDecision({...status,verifiedAt:'invalid'}).run,false);
});
