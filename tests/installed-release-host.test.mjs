import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {validateReleaseReview,createInstalledReleaseHost} from '../scripts/installed-release-host.mjs';
const project=resolve('candidate'),version='2.0.0';
const record={schema:1,project,version,digest:'a'.repeat(64),serverDigest:'b'.repeat(64),provenance:'signed-source-and-local-build',activationAllowed:false};
test('candidate requires signed source and exact prepared build provenance',()=>{
 assert.equal(validateReleaseReview(record,{project,version,role:'candidate'}).digest,record.digest);
 for(const change of [{activationAllowed:true},{provenance:'retained-initial-installation'},{version:'1.0.0'},{serverDigest:'unknown'},{project:resolve('other')}])assert.throws(()=>validateReleaseReview({...record,...change},{project,version,role:'candidate'}),/provenance mismatch/);
});
test('retained original installation is accepted only as previous release',()=>{
 const original={...record,provenance:'retained-initial-installation'};
 assert.equal(validateReleaseReview(original,{project,version,role:'previous'}).version,version);
 assert.throws(()=>validateReleaseReview(original,{project,version,role:'candidate'}));
});
test('release host refuses untrusted native review or version downgrade',()=>{
 const native={assertMutex:async()=>true,reviewNativeRelease:async()=>record};
 const args={loc:{platform:'linux',state:resolve('state')},native,previousProject:resolve('previous'),previousVersion:'2.0.0',candidateVersion:'1.0.0'};
 assert.throws(()=>createInstalledReleaseHost(args),/newer/);
 assert.throws(()=>createInstalledReleaseHost({...args,native:{}}),/Trusted/);
});
