import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {authenticateRetainedMigration} from '../scripts/windows-coordinator-migration-recovery-auth.mjs';
const d=c=>c.repeat(64),id='a'.repeat(32),commit='b'.repeat(40);
function fixture(){
 const previous={schema:1,project:'C:\\original',version:'1.0.12',digest:d('1'),serverDigest:d('2'),provenance:'retained-initial-installation',activationAllowed:false};
 const candidate={schema:1,project:'C:\\candidate',version:'1.0.15',digest:d('3'),serverDigest:d('4'),archiveDigest:d('5'),sourceCommit:commit,executorDigest:d('6'),provenance:'signed-source-and-local-build',activationAllowed:false};
 const support={schema:1,kind:'windows-coordinator-support-observation',originalVersion:'1.0.12',sourceCommit:commit,payloadDigest:d('6'),manifestDigest:d('7'),signatureVerified:true,executionAllowed:false,migrationAllowed:false,activationAllowed:false};
 const migrationBinding={schema:1,kind:'windows-coordinator-migration-transaction',originalVersion:previous.version,candidateVersion:candidate.version,previousDigest:previous.digest,candidateDigest:candidate.digest,candidateServerDigest:candidate.serverDigest,candidateArchiveDigest:candidate.archiveDigest,sourceCommit:commit,payloadDigest:support.payloadDigest,supportManifestDigest:support.manifestDigest,activationAllowed:false};
 return {id,hold:{schema:1,kind:'installed-update-pending',id,previous:previous.digest,candidate:candidate.digest,activationAllowed:false},saved:{schema:1,id,previous:{...previous},candidate:{...candidate},migrationBinding,activationAllowed:false},previous,candidate,support};
}
test('offline recovery authenticates retained toolkit without current offer or readiness',()=>{
 const r=authenticateRetainedMigration(fixture());
 assert.equal(r.retainedToolkitVerified,true);assert.equal(r.currentOfferVerified,false);assert.equal(r.id,id);
 for(const k of ['executionAllowed','migrationAllowed','activationAllowed'])assert.equal(r[k],false);
});
for(const [group,key,value] of [['hold','id','0'.repeat(32)],['hold','candidate',d('9')],['saved','migrationBinding',undefined],['candidate','archiveDigest',d('9')],['candidate','sourceCommit','c'.repeat(40)],['candidate','executorDigest',d('9')],['candidate','provenance','unverified'],['previous','activationAllowed',true],['support','signatureVerified',false],['support','manifestDigest',d('9')]])test('rejects '+group+'.'+key,()=>{const f=fixture();f[group][key]=value;assert.throws(()=>authenticateRetainedMigration(f));});
test('native recovery review verifies original, candidate and database and never requests current offer or live readiness',()=>{
 const src=readFileSync(new URL('../scripts/review-windows-coordinator-migration-recovery.ps1',import.meta.url),'utf8');
 for(const token of ['Review-ArsInstallationIdentity','Get-ArsInstalledReleaseReview','windows-database-binding.ps1','installed-update-pending.json','orchestration.json','Observe-Hashes','ARSDistributorPOSLauncher'])assert.ok(src.includes(token),token);
 assert.doesNotMatch(src,/api\/ready|assertFreshCoordinatorPreflight|reviewRegisteredMigrationOffer|Remove-Item|--install|--recover/);
});

test('native host selects offline authentication only for explicit recovery ID',()=>{
 const src=readFileSync(new URL('../scripts/windows-installed-native-host.mjs',import.meta.url),'utf8');
 assert.match(src,/recovering\?'review-windows-coordinator-migration-recovery\.ps1':'review-windows-coordinator-migration-candidate\.ps1'/);
 assert.match(src,/r\.id===migrationReview\.recoveryId&&r\.retainedToolkitVerified===true&&r\.currentOfferVerified===false/);
 assert.match(src,/if\(migrationReview\)assertMigrationReviewRequest/);
});
