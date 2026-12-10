import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../scripts/windows-coordinator-migration-prepare.ps1',import.meta.url),'utf8');
test('signed preparation binds reviewed candidate and original under one mutex before loading executor',()=>{
 for(const value of ['PREPARE SIGNED COMPATIBILITY IMAGES','ARSDistributorPOSLauncher','review-windows-coordinator-migration-candidate.ps1','windows-installed-release-review.ps1','[IO.FileShare]::Read','$digest -cne $bound.payloadDigest','Get-ArsCompatibilityImages $previous $next ([bool]$Prepare) $state'])assert.ok(source.includes(value),value);
 assert.ok(source.indexOf('review-windows-coordinator-migration-candidate.ps1')<source.indexOf('. $executor'));
 assert.ok(source.indexOf('$digest -cne $bound.payloadDigest')<source.indexOf('. $executor'));
});
test('preparation retains live POS and cannot request activation',()=>{
 assert.match(source,/assertFreshCoordinatorPreflight/);
 assert.match(source,/businessTrafficAllowed -ne \$true/);
 assert.match(source,/migrationAllowed=\$false;activationAllowed=\$false/);
 assert.doesNotMatch(source,/--install|--recover|stop-local|Start-Process|Set-Content|Move-Item|Remove-Item|DROP DATABASE/i);
});
