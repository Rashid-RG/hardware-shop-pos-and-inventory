import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../scripts/review-windows-coordinator-migration-base.ps1',import.meta.url),'utf8');
test('migration base observation retains original trust and refuses activation',()=>{
 for(const check of ['Review-ArsInstallationIdentity','Get-ArsRegisteredPermanentRuntime','assertFreshCoordinatorPreflight','windows-database-binding.ps1','Observe-Hashes','ARSDistributorPOSLauncher','publisherTrustVerified=$true','candidateVerified=$false','migrationAllowed=$false','activationAllowed=$false'])assert.ok(source.includes(check),check);
 assert.ok(source.indexOf('Review-ArsInstallationIdentity $original $state')<source.indexOf('Invoke-ArsCompatibilityNative $node'));
 assert.doesNotMatch(source,/Set-Content|Remove-Item|Move-Item|WriteAllBytes|CreateNew|--install|--recover|DROP DATABASE/i);
});
