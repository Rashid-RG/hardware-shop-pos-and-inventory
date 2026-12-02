import test from 'node:test';
import {readFileSync} from 'node:fs';
import {supportRecoveryPublicKey,supportRecoveryKeyFingerprint} from '../scripts/writer-loss-support-trust.mjs';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,constants} from 'node:crypto';
import {describeRecoveryPublicKey,makeRecoveryTrustModule} from '../scripts/recovery-trust-provisioning.mjs';
import {makeOperationalApprovalRequest,operationalRequestDigest,operationalApprovalPayload,verifyOperationalApproval,verifyConfiguredOperationalApproval} from '../scripts/recovery-operational-approval.mjs';
const keys=generateKeyPairSync('rsa',{modulusLength:3072});
const pem=keys.publicKey.export({type:'spki',format:'pem'});
const publisher=generateKeyPairSync('rsa',{modulusLength:2048}).publicKey.export({type:'spki',format:'pem'});
const pin=describeRecoveryPublicKey(pem).fingerprint;
test('provisioning emits public trust only and rejects weak, reused and mismatched keys',()=>{
 assert.match(pin,/^[a-f0-9]{64}$/);
 const source=makeRecoveryTrustModule(pem,publisher,pin);
 assert.ok(source.includes(pin));
 assert.doesNotMatch(source,/PRIVATE KEY/);
 assert.throws(()=>makeRecoveryTrustModule(pem,pem,pin),/independent/);
 assert.throws(()=>makeRecoveryTrustModule(pem,publisher,'a'.repeat(64)),/confirmed/);
 assert.throws(()=>describeRecoveryPublicKey(publisher),/3072/);
 assert.throws(()=>describeRecoveryPublicKey(keys.privateKey.export({type:'pkcs8',format:'pem'})),/public PEM/);
});
test('operational review is bound to exact native process and evidence, and never itself unlocks billing',()=>{
 const h='a'.repeat(64);
 const observation={schema:1,kind:'writer-loss-interrupted-readiness-observation',pid:4123,version:'1.0.1',startedUtc:'639000000000000000'};
 for(const k of ['incidentDigest','releaseDigest','coldStartDigest','attemptDigest','preparationDigest','originalAttemptDigest','initializedDigest','instanceDigest','schemaReceiptDigest','tableSetDigest','catalogDigest','restoredCatalogDigest','sequenceDigest','uploadsDigest'])observation[k]=h;
 for(const k of ['businessBaselineMatched','expandedCatalogMatched','independentCatalogMatched','uploadsMatched','readinessObserved'])observation[k]=true;
 for(const k of ['startupAllowed','recoveryAllowed','operationalReady','businessTrafficAllowed','schemaReplayAllowed','automaticReplayAllowed','fullSchemaVerified'])observation[k]=false;
 const request=makeOperationalApprovalRequest(observation,h),now=Date.parse(request.createdAt)+1000;
 const approval={schema:1,kind:'rs-nextward-operational-approval',decision:'approve-operational-release',requestId:request.requestId,requestDigest:operationalRequestDigest(request),observationDigest:h,issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+60000).toISOString()};
 approval.signature=sign('sha256',operationalApprovalPayload(approval),{key:keys.privateKey,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32}).toString('base64');
 const check=(o=observation,a=approval,d=h,at=now)=>verifyOperationalApproval(request,a,o,d,pem,pin,at);
 const result=check();
 assert.equal(result.state,'operational-review-signature-matched');
 assert.equal(result.businessTrafficAllowed,false);
 for(const patch of [{pid:4124},{instanceDigest:'b'.repeat(64)},{uploadsMatched:false},{fullSchemaVerified:true}])assert.equal(check({...observation,...patch}).state,'operational-review-denied');
 assert.equal(check(observation,{...approval,kind:'rs-nextward-interrupted-restart-preparation'}).state,'operational-review-denied');
 assert.equal(check(observation,{...approval,decision:'approve-operational-release-review'}).state,'operational-review-denied');
 assert.equal(check(observation,approval,'b'.repeat(64)).state,'operational-review-denied');
 assert.equal(check(observation,approval,h,now+60001).state,'operational-review-denied');
 assert.equal(verifyConfiguredOperationalApproval(request,approval,observation,h).state,"operational-review-denied");
});

test('installed recovery trust is a valid independent pinned RSA public key',()=>{
 const actual=describeRecoveryPublicKey(supportRecoveryPublicKey);
 assert.equal(actual.fingerprint,supportRecoveryKeyFingerprint);
 const publisherPem=readFileSync(new URL('../release-trust/release-signing-public.pem',import.meta.url),'utf8');
 assert.doesNotThrow(()=>makeRecoveryTrustModule(supportRecoveryPublicKey,publisherPem,supportRecoveryKeyFingerprint));
 assert.notEqual(actual.fingerprint,pin);
});
