import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../scripts/'+p,import.meta.url),'utf8');
test('offline migration publishes only verified prepared storage and retains originals',()=>{
 const src=read('commit-windows-runtime-migration.ps1');
 assert.match(src,/MAP VERIFIED RUNTIME/);
 assert.match(src,/Assert-ArsInstalledLifecycleStopped/);
 assert.match(src,/verify-backup\.mjs/);
 assert.match(src,/A verified backup created after shutdown/);
 assert.match(src,/Assert-ScheduledBackupsStopped/);
 assert.ok(src.indexOf('Write-MigrationRecord $incident $snapshot')<src.indexOf('[IO.Directory]::Move($prepared,$runtime)'));
 assert.ok(src.indexOf('Write-MigrationRecord $receipt $registration')<src.indexOf('Remove-Item -LiteralPath $incident'));
 assert.equal((src.match(/Remove-Item/g)||[]).length,1);
 assert.doesNotMatch(src,/docker\s+(rm|stop|volume)|Start-Process|restore-local-postgres/);
});
test('published copy is reverified and migration registration is recognized',()=>{
 const src=read('commit-windows-runtime-migration.ps1');
 assert.match(src,/Get-MigrationSnapshot \$true/);
 assert.match(src,/Interrupted migration evidence differs/);
 assert.match(src,/Conflicting registration/);
 assert.match(read('windows-fresh-permanent-runtime.ps1'),/windows-migrated-runtime-registration/);
 assert.match(read('installed-coordinator-preflight.mjs'),/windows-migrated-runtime-registration/);
});
