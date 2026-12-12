// Durable toolkit provenance, never activation authority.
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const commit=v=>typeof v==='string'&&/^[a-f0-9]{40}$/.test(v);
const version=v=>typeof v==='string'&&/^1\.0\.(1[5-9]|[2-9][0-9]|[1-9][0-9]{2,8})$/.test(v);
const keys=['schema','kind','originalVersion','candidateVersion','previousDigest','candidateDigest','candidateServerDigest','candidateArchiveDigest','sourceCommit','payloadDigest','supportManifestDigest','activationAllowed'];
export function validateMigrationTransactionBinding(binding,{platform,previous,candidate}={}){
 if(binding===undefined)return undefined;
 if(platform!=='win32'||!binding||Object.keys(binding).length!==keys.length||!keys.every(k=>Object.hasOwn(binding,k))||binding.schema!==1||binding.kind!=='windows-coordinator-migration-transaction'||binding.originalVersion!=='1.0.12'||previous?.version!==binding.originalVersion||!version(binding.candidateVersion)||candidate?.version!==binding.candidateVersion||!['previousDigest','candidateDigest','candidateServerDigest','candidateArchiveDigest','payloadDigest','supportManifestDigest'].every(k=>hex(binding[k]))||binding.previousDigest!==previous.digest||binding.candidateDigest!==candidate.digest||binding.candidateServerDigest!==candidate.serverDigest||binding.previousDigest===binding.candidateDigest||!commit(binding.sourceCommit)||binding.activationAllowed!==false)throw Error('Invalid migration transaction binding.');
 return Object.freeze(Object.fromEntries(keys.map(k=>[k,binding[k]])));
}
export function assertSameMigrationTransactionBinding(retained,current,pair){
 const a=validateMigrationTransactionBinding(retained,pair),b=validateMigrationTransactionBinding(current,pair);
 if((a===undefined)!==(b===undefined)||a&&keys.some(k=>a[k]!==b[k]))throw Error('Recovery requires exact retained migration toolkit.');
 return true;
}
export function createMigrationTransactionBinding(review,{platform,previous,candidate,recoveryId,acceptanceOnly=false}={}){
 const recovering=recoveryId!==undefined;
 const modeOk=recovering?typeof recoveryId==='string'&&/^[a-f0-9]{32}$/.test(recoveryId)&&review?.kind==='windows-coordinator-migration-recovery-toolkit-review'&&review.id===recoveryId&&review.retainedToolkitVerified===true&&review.currentOfferVerified===false:review?.kind==='windows-coordinator-migration-bound-review'&&(acceptanceOnly===true?review.acceptanceOnly===true&&review.scopedOfferVerified===true&&review.currentOfferVerified===false&&candidate?.version==='1.0.19':review.currentOfferVerified===true&&review.acceptanceOnly!==true);
 if(review?.schema!==1||!modeOk||['originalIdentityVerified','publisherTrustVerified','databaseBindingVerified','candidateVerified'].some(k=>review[k]!==true)||['executionAllowed','migrationAllowed','activationAllowed'].some(k=>review[k]!==false))throw Error('Non-authorizing migration review required.');
 return validateMigrationTransactionBinding({schema:1,kind:'windows-coordinator-migration-transaction',originalVersion:review.originalVersion,candidateVersion:review.candidateVersion,previousDigest:previous?.digest,candidateDigest:review.candidateDigest,candidateServerDigest:review.candidateServerDigest,candidateArchiveDigest:review.candidateArchiveDigest,sourceCommit:review.sourceCommit,payloadDigest:review.payloadDigest,supportManifestDigest:review.supportManifestDigest,activationAllowed:false},{platform,previous,candidate});
}
