// Strict binding of independently verified staged toolkit evidence.
// No launch or selection authority is conveyed by a staging receipt.
import {createHash} from 'node:crypto';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const flags=['executionAllowed','migrationAllowed','activationAllowed','startupAllowed'];
const fields=['schema','kind','version','commit','sourceArchiveDigest','inventoryDigest','trustDigest','metadataDigest','ancestorDigest','entryCount','nodeSha256','staged',...flags];
const same=(a,b,keys)=>keys.every(k=>a?.[k]===b?.[k]);
export function bindStagedToolkitReview({receipt,signed,first,last,approved}={}){
 if(!receipt||Object.keys(receipt).length!==fields.length||fields.some(k=>!Object.hasOwn(receipt,k))||
 receipt.schema!==1||receipt.kind!=='windows-protected-toolkit-staging-observation'||receipt.staged!==true||
 flags.some(k=>receipt[k]!==false)||!Number.isSafeInteger(receipt.entryCount)||receipt.entryCount<1||receipt.entryCount>200001||
 ['inventoryDigest','trustDigest','metadataDigest','ancestorDigest','nodeSha256','sourceArchiveDigest'].some(k=>!hex(receipt[k]))||
 !approved||!same(receipt,approved,['version','commit','sourceArchiveDigest','nodeSha256'])||
 !/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(approved.version)||!/^[a-f0-9]{40}$/.test(approved.commit))throw Error('Invalid protected toolkit staging receipt.');
 if(signed?.schema!==1||signed.kind!=='windows-maintenance-toolkit-publisher-review'||signed.signatureVerified!==true||signed.completeInventoryMatched!==true||
 flags.some(k=>signed[k]!==false)||!same(receipt,signed,['version','commit','sourceArchiveDigest','inventoryDigest','trustDigest']))throw Error('Staged toolkit signature evidence differs.');
 const nativeFields=['schema','kind','root','entryCount','metadataDigest','ancestorDigest','ntfsObserved','alternateStreamsAbsent','aclReviewed','protectedStoreObserved','executionAllowed','activationAllowed'];
 const nativeOk=n=>n?.schema===1&&n.kind==='windows-protected-toolkit-filesystem-observation'&&
 typeof n.root==='string'&&typeof approved.root==='string'&&n.root.toLowerCase()===approved.root.toLowerCase()&&
 n.ntfsObserved===true&&n.alternateStreamsAbsent===true&&n.aclReviewed===true&&n.protectedStoreObserved===true&&n.executionAllowed===false&&n.activationAllowed===false&&
 same(n,receipt,['entryCount','metadataDigest','ancestorDigest']);
 if(!nativeOk(first)||!nativeOk(last)||!same(first,last,nativeFields))throw Error('Staged toolkit protected filesystem evidence differs.');
 const reviewDigest=createHash('sha256').update(JSON.stringify({kind:'windows-protected-toolkit-revalidated',root:approved.root,...Object.fromEntries(fields.map(k=>[k,receipt[k]]))})).digest('hex');
 return Object.freeze({schema:1,kind:'windows-protected-toolkit-revalidated',version:receipt.version,commit:receipt.commit,sourceArchiveDigest:receipt.sourceArchiveDigest,inventoryDigest:receipt.inventoryDigest,trustDigest:receipt.trustDigest,metadataDigest:receipt.metadataDigest,reviewDigest,stagingEvidenceMatched:true,signatureVerified:true,protectedStoreObserved:true,executionAllowed:false,migrationAllowed:false,activationAllowed:false,startupAllowed:false});
}
