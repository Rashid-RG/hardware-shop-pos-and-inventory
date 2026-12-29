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

import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {runInNewContext} from 'node:vm';
test('local schedule uses Colombo capture day even when an older file was copied today',async()=>{
 const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const code=server.slice(server.indexOf('let lastDailyLocalAttempt='),server.indexOf("app.get('/api/backup/daily-local-status'"));
 const now=Date.parse('2026-12-07T18:31:00Z');
 const reportDay=date=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Colombo'}).format(date);
 const at=time=>name.replace('100000',time);
 for(const [files,expected] of [
  [[at('182959')],'new'],[[at('183100')],at('183100')],[[at('183101')],'new'],
  [['ars-old-with-uploads.dump'],'new'],[[at('183101'),at('183000')],at('183000')],
  [[at('183055'),at('183050')],at('183050')],[[],'new']
 ]){
  let starts=0;
  const ctx={Date:class extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}},
   reportDay,managedArchiveCaptureTime,manualBackupMode:()=>'windows-installed',manualBackupRunning:false,
   shutdownRequested:false,databaseWriteHealthy:true,backupRoot:'fixture',managedBackupName:/\.dump$/,
   fs:{promises:{readdir:async()=>files}},managedBackupFile:async()=>({info:{mtime:new Date(now)}}),
   verifyManagedBackup:async file=>{if(file===at('183055'))throw Error('damaged');},
   createVerifiedLocalBackup:async()=>{starts++;return {archive:'new',verifiedAt:new Date(now).toISOString()};}};
  const run=runInNewContext(stripTypeScriptTypes(code)+'\n(async()=>{await dailyInstalledLocalBackup();return dailyLocalStatus;})',ctx);
  for(let attempt=0;attempt<2;attempt++)assert.equal((await run()).archive,expected);
  assert.equal(starts,expected==='new'?1:0);
  assert.equal(ctx.manualBackupRunning,false);
 }
});
