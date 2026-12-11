// Pure observation binding. Does not confer permission to execute any tool.
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const commit=v=>typeof v==='string'&&/^[a-f0-9]{40}$/.test(v);
export function validMigrationCandidateVersion(version){
 if(typeof version!=='string'||!/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(version))return false;
 const [a,b,c]=version.split('.').map(Number);
 return a>1||a===1&&(b>0||b===0&&c>=15);
}
export function bindMigrationObservations({base,support,candidate,offer,acceptanceOnly=false}={}){
 if(base?.schema!==1||base.kind!=='windows-coordinator-migration-base-review'||base.originalVersion!=='1.0.12'||
 ['originalIdentityVerified','publisherTrustVerified','databaseBindingVerified','preflightPassed','operationalReady'].some(k=>base[k]!==true)||
 ['candidateVerified','migrationAllowed','activationAllowed'].some(k=>base[k]!==false))throw Error('Original installation observation incomplete.');
 if(support?.schema!==1||support.kind!=='windows-coordinator-support-observation'||support.originalVersion!==base.originalVersion||support.signatureVerified!==true||
 ['executionAllowed','migrationAllowed','activationAllowed'].some(k=>support[k]!==false)||!commit(support.sourceCommit)||!hex(support.payloadDigest)||!hex(support.manifestDigest))throw Error('Invalid signed support observation.');
 if(candidate?.schema!==1||candidate.provenance!=='signed-source-and-local-build'||candidate.activationAllowed!==false||
 !validMigrationCandidateVersion(candidate.version)||!hex(candidate.digest)||!hex(candidate.serverDigest)||
 !hex(candidate.archiveDigest)||!hex(candidate.executorDigest)||!commit(candidate.sourceCommit))throw Error('Invalid candidate observation.');
 if(candidate.sourceCommit!==support.sourceCommit||candidate.executorDigest!==support.payloadDigest)throw Error('Support and candidate release differ.');
 if((acceptanceOnly===true)!==(offer?.acceptanceOnly===true)||acceptanceOnly===true&&candidate.version!=='1.0.17'||offer?.signatureVerified!==true||offer.version!==candidate.version||offer.sourceCommit!==candidate.sourceCommit||offer.archiveDigest!==candidate.archiveDigest)throw Error('Current signed offer differs from candidate.');
 return Object.freeze({schema:1,kind:'windows-coordinator-migration-bound-review',originalVersion:base.originalVersion,candidateVersion:candidate.version,candidateDigest:candidate.digest,candidateServerDigest:candidate.serverDigest,candidateArchiveDigest:candidate.archiveDigest,sourceCommit:support.sourceCommit,payloadDigest:support.payloadDigest,supportManifestDigest:support.manifestDigest,originalIdentityVerified:true,publisherTrustVerified:true,databaseBindingVerified:true,candidateVerified:true,currentOfferVerified:acceptanceOnly!==true,...(acceptanceOnly===true?{acceptanceOnly:true,scopedOfferVerified:true}:{}),executionAllowed:false,migrationAllowed:false,activationAllowed:false});
}
