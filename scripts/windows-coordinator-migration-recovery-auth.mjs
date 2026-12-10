// Recovery authenticates the retained signed release, not today's offer.
import {validateMigrationTransactionBinding,assertSameMigrationTransactionBinding} from './windows-coordinator-migration-transaction-binding.mjs';
const fields=['project','version','digest','serverDigest'];
const eq=(a,b)=>!!a&&!!b&&fields.every(k=>a[k]===b[k]);
export function authenticateRetainedMigration({id,hold,saved,previous,candidate,support}={}){
 if(typeof id!=='string'||!/^[a-f0-9]{32}$/.test(id)||hold?.schema!==1||hold.kind!=='installed-update-pending'||hold.id!==id||hold.activationAllowed!==false||saved?.schema!==1||saved.id!==id||saved.activationAllowed!==false||!eq(saved.previous,previous)||!eq(saved.candidate,candidate)||hold.previous!==previous.digest||hold.candidate!==candidate.digest)throw Error('Retained migration release pair mismatch.');
 if(previous.schema!==1||previous.provenance!=='retained-initial-installation'||previous.activationAllowed!==false||candidate.schema!==1||candidate.provenance!=='signed-source-and-local-build'||candidate.activationAllowed!==false||support?.schema!==1||support.kind!=='windows-coordinator-support-observation'||support.signatureVerified!==true||support.originalVersion!==previous.version||['executionAllowed','migrationAllowed','activationAllowed'].some(k=>support[k]!==false))throw Error('Independently verified recovery toolkit required.');
 const pair={platform:'win32',previous,candidate};
 const retained=validateMigrationTransactionBinding(saved.migrationBinding,pair);
 if(!retained)throw Error('No retained migration toolkit.');
 const current={schema:1,kind:'windows-coordinator-migration-transaction',originalVersion:previous.version,candidateVersion:candidate.version,previousDigest:previous.digest,candidateDigest:candidate.digest,candidateServerDigest:candidate.serverDigest,candidateArchiveDigest:candidate.archiveDigest,sourceCommit:candidate.sourceCommit,payloadDigest:candidate.executorDigest,supportManifestDigest:support.manifestDigest,activationAllowed:false};
 if(candidate.sourceCommit!==support.sourceCommit||candidate.executorDigest!==support.payloadDigest)throw Error('Signed recovery support differs from retained release.');
 assertSameMigrationTransactionBinding(retained,current,pair);
 return Object.freeze({schema:1,kind:'windows-coordinator-migration-recovery-toolkit-review',id,originalVersion:previous.version,candidateVersion:candidate.version,candidateDigest:candidate.digest,candidateServerDigest:candidate.serverDigest,candidateArchiveDigest:candidate.archiveDigest,sourceCommit:candidate.sourceCommit,payloadDigest:candidate.executorDigest,supportManifestDigest:support.manifestDigest,originalIdentityVerified:true,publisherTrustVerified:true,databaseBindingVerified:true,candidateVerified:true,retainedToolkitVerified:true,currentOfferVerified:false,executionAllowed:false,migrationAllowed:false,activationAllowed:false});
}
