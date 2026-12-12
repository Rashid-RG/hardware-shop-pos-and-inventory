import test from 'node:test';
import assert from 'node:assert/strict';
import {bindMigrationObservations,validMigrationCandidateVersion} from '../scripts/windows-coordinator-migration-binding.mjs';
const d=n=>n.repeat(64),c='a'.repeat(40);
const fixture=()=>({base:{schema:1,kind:'windows-coordinator-migration-base-review',originalVersion:'1.0.12',originalIdentityVerified:true,publisherTrustVerified:true,databaseBindingVerified:true,preflightPassed:true,operationalReady:true,candidateVerified:false,migrationAllowed:false,activationAllowed:false},support:{schema:1,kind:'windows-coordinator-support-observation',originalVersion:'1.0.12',signatureVerified:true,sourceCommit:c,payloadDigest:d('b'),manifestDigest:d('c'),executionAllowed:false,migrationAllowed:false,activationAllowed:false},candidate:{schema:1,version:'1.0.15',provenance:'signed-source-and-local-build',activationAllowed:false,digest:d('d'),serverDigest:d('e'),archiveDigest:d('f'),executorDigest:d('b'),sourceCommit:c},offer:{signatureVerified:true,version:'1.0.15',sourceCommit:c,archiveDigest:d('f')}});
test('bound review confers no execution or activation authority',()=>{const r=bindMigrationObservations(fixture());assert.equal(r.candidateVerified,true);for(const k of ['executionAllowed','migrationAllowed','activationAllowed'])assert.equal(r[k],false);});
test('older or malformed candidate versions rejected',()=>{for(const v of ['1.0.12','1.0.14','1.0.15-rc','1.00.15','9999999999.0.0',null])assert.equal(validMigrationCandidateVersion(v),false);for(const v of ['1.0.15','1.0.16','1.1.0','2.0.0'])assert.equal(validMigrationCandidateVersion(v),true);});
for(const [name,group,key,value] of [
 ['database mismatch','base','databaseBindingVerified',false],
 ['missing preflight','base','preflightPassed',false],
 ['support wrong original','support','originalVersion','1.0.11'],
 ['support not verified','support','signatureVerified',false],
 ['support execution grant','support','executionAllowed',true],
 ['candidate provenance mismatch','candidate','provenance','retained-initial-installation'],
 ['old candidate','candidate','version','1.0.14'],
 ['different commit','candidate','sourceCommit','b'.repeat(40)],
 ['different executor','candidate','executorDigest',d('a')],
 ['unsigned offer','offer','signatureVerified',false],
 ['stale offer','offer','version','1.0.16'],
 ['different archive','offer','archiveDigest',d('a')],
 ['different offered commit','offer','sourceCommit','b'.repeat(40)]
])test(name+' rejected',()=>{const f=fixture();f[group][key]=value;assert.throws(()=>bindMigrationObservations(f));});

test('scoped local signed offer never masquerades as production feed offer',()=>{
 const f=fixture();
 f.candidate.version=f.offer.version='1.0.19';
 f.offer.acceptanceOnly=true;
 assert.throws(()=>bindMigrationObservations(f),/offer differs/);
 const r=bindMigrationObservations({...f,acceptanceOnly:true});
 assert.equal(r.currentOfferVerified,false);
 assert.equal(r.scopedOfferVerified,true);
 assert.equal(r.acceptanceOnly,true);
 assert.equal(r.activationAllowed,false);
 delete f.offer.acceptanceOnly;
 assert.throws(()=>bindMigrationObservations({...f,acceptanceOnly:true}),/offer differs/);
});

test('superseded scoped candidate cannot be newly approved',()=>{const f=fixture();f.candidate.version=f.offer.version='1.0.18';f.offer.acceptanceOnly=true;assert.throws(()=>bindMigrationObservations({...f,acceptanceOnly:true}),/offer differs/);});
