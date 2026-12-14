import test from 'node:test';
import assert from 'node:assert/strict';
import {driveLabel,dailyLabel} from '../src/utils/driveStatus.mjs';
import {nextDailyCapture} from '../scripts/installed-cloud-backup-policy.mjs';
import {isAuditedDesktopReadRequest} from '../scripts/mutation-admission-evidence.mjs';
const ready={ready:true,configured:true,recoveryOnly:false,checked:true,installed:true,scheduled:true,schedulePolicy:'rolling-daily'};
test('saved setup is independent of first upload or schedule',()=>{
 for(const firstVerified of [false,true])for(const scheduled of [false,true]){
  const label=driveLabel({...ready,firstVerified,scheduled});
  assert.match(label,/Already connected/);assert.doesNotMatch(label,/verified|reconnect/i);
 }
 assert.match(driveLabel({...ready,recoveryOnly:true}),/recovery only/);
 assert.equal(dailyLabel({...ready,recoveryOnly:true},{}),'Uploads unavailable');
});
test('unknown, incomplete and failed checks never suggest a fresh connection',()=>{
 for(const s of [null,{...ready,installed:false},{...ready,checked:false},{...ready,configured:false},{...ready,ready:false}]){
  assert.doesNotMatch(driveLabel(s),/Not connected|Already connected/);
 }
 assert.equal(driveLabel({...ready,ready:false,configured:false,setupAllowed:true}),'Not connected');
});
test('capture time determines daily due date, not delayed upload time',()=>{
 const archive='ars-hardware_pos_ars-20261207-100000-000-'+'a'.repeat(32)+'-with-uploads.dump';
 const s={archive,phase:'verified',verifiedAt:'2026-12-07T19:00:00Z'};
 const now=Date.parse('2026-12-07T20:00:00Z');
 const nextDailyAt=nextDailyCapture(s,now);
 assert.equal(nextDailyAt,'2026-12-08T10:00:00.000Z');
 assert.match(dailyLabel(ready,{...s,nextDailyAt},now),/Next daily/);
 assert.match(dailyLabel(ready,{...s,nextDailyAt},now+86400000),/waiting/);
 assert.equal(nextDailyCapture({...s,archive:'unknown'},now),null);
 for(const phase of ['local-failed','upload-failed']){
  assert.equal(nextDailyCapture({...s,phase},now),null);
  assert.match(dailyLabel(ready,{phase}),/Retry pending/);
  assert.match(dailyLabel({...ready,scheduled:false},{phase}),/off/);
 }
});
test('only the read-only Drive status check is exempt, not cloud backup actions',()=>{
 assert.equal(isAuditedDesktopReadRequest('GET','/backup/cloud-readiness'),true);
 for(const method of ['POST','PUT','DELETE'])assert.equal(isAuditedDesktopReadRequest(method,'/backup/cloud-readiness'),false);
 for(const path of ['/backup/cloud-run','/backup/cloud-setup','/backup/cloud-schedule','/backup/cloud-quota'])assert.equal(isAuditedDesktopReadRequest('GET',path),false);
});
