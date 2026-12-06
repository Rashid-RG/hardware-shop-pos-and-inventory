import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../scripts/'+p,import.meta.url),'utf8');
test('resume requires exact existing action and explicit approval, preserving daily schedule',()=>{
 const src=read('review-windows-runtime-backup-schedules.ps1');
 assert.match(src,/RESUME VERIFIED BACKUP SCHEDULES/);
 assert.match(src,/Export-ScheduledTask/);
 assert.match(src,/Get-ArsWindowsBackupRuntimeRoot/);
 assert.match(src,/Unexpected backup account or schedule/);
 assert.match(src,/startBoundary -cne/);
 assert.ok(src.indexOf('Export-ScheduledTask')<src.indexOf('Enable-ScheduledTask'));
 assert.doesNotMatch(src,/Register-ScheduledTask|Unregister-ScheduledTask|Start-ScheduledTask/);
});
test('later Windows updates retain the original maintenance supervisor path',()=>{
 assert.match(read('installed-coordinator-entry.mjs'),/expected:database.expected,toolProject,confirmation/);
 assert.match(read('installed-update-orchestrator.mjs'),/project:previous.project,toolProject,runtime:loc.runtime/);
 assert.match(read('installed-final-backup.mjs'),/root:toolProject,destination:worker/);
});
