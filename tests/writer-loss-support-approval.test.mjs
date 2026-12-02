import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash,sign,constants} from 'node:crypto';
import {makeSupportRequest,supportRequestDigest,supportApprovalPayload,verifySupportApproval,verifyConfiguredSupportApproval,supportBackupInventoryDigest,supportRequestMatchesCurrent} from '../scripts/writer-loss-support-approval.mjs';
test('support approval is bound to the request, trusted key, purpose and time',()=>{
 const h=c=>c.repeat(64),r=makeSupportRequest({incidentDigest:h('a'),evidenceDigest:h('b'),archiveSha256:h('c'),backupInventoryDigest:h('1'),releaseDigest:h('2'),database:{database:'hardware_pos_ars',systemIdentifier:'123',databaseOid:'456'},operator:{id:'one-admin',revisionDigest:h('d')}});
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:3072});
 const pem=publicKey.export({type:'spki',format:'pem'}),pin=createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex');
 const now=Date.parse(r.createdAt)+1000,a={schema:1,kind:'rs-nextward-recovery-review-approval',requestId:r.requestId,requestDigest:supportRequestDigest(r),decision:'approve-independent-review',reviewReference:'TEST-1',issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+60000).toISOString()};
 a.signature=sign('sha256',supportApprovalPayload(a),{key:privateKey,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32}).toString('base64');
 const result=verifySupportApproval(r,a,pem,pin,now);
 assert.equal(result.state,'support-signature-matched');assert.equal(result.recoveryAllowed,false);
 assert.equal(verifySupportApproval({...r,archiveSha256:h('e')},a,pem,pin,now).state,'support-approval-denied');
 assert.equal(verifySupportApproval(r,a,pem,h('f'),now).state,'support-approval-denied');
 assert.equal(verifySupportApproval(r,a,pem,pin,now+60001).state,'support-approval-denied');
 assert.equal(verifySupportApproval(r,{...a,reviewReference:'changed'},pem,pin,now).state,'support-approval-denied');
 assert.equal(verifyConfiguredSupportApproval(r,a).state,'support-trust-not-provisioned');
 assert.ok(!JSON.stringify(r).includes('one-admin'));assert.ok(!JSON.stringify(r).includes(h('d')));
});

test('support request binds complete backup, release, database and current account revision',()=>{
 const h=c=>c.repeat(64),db={database:'hardware_pos_ars',systemIdentifier:'123',databaseOid:'456'},operator={id:'one-admin',revisionDigest:h('d')};
 const inventory={'ars-test.dump':h('c'),'ars-test.dump.sha256':h('1'),'ars-test-uploads.zip':h('2'),'ars-test-uploads.zip.sha256':h('3')};
 const context={incident:{state:'reconciliation-required',incidentDigest:h('a')},evidence:{state:'evidence-matched',evidenceDigest:h('b')},backup:{state:'archive-integrity-matched',archiveSha256:h('c'),incidentDigest:h('a'),uploadsIncluded:true},inventory,release:{digest:h('e')},expected:db,operator};
 const r=makeSupportRequest({incidentDigest:h('a'),evidenceDigest:h('b'),archiveSha256:h('c'),backupInventoryDigest:supportBackupInventoryDigest(inventory),releaseDigest:h('e'),database:db,operator});
 assert.equal(supportRequestMatchesCurrent(r,context),true);
 assert.equal(supportRequestMatchesCurrent(r,{...context,operator:{...operator,revisionDigest:h('f')}}),false);
 assert.equal(supportRequestMatchesCurrent(r,{...context,release:{digest:h('f')}}),false);
 assert.equal(supportRequestMatchesCurrent(r,{...context,inventory:{...inventory,'ars-test-uploads.zip':h('f')}}),false);
 assert.equal(supportRequestMatchesCurrent(r,{...context,expected:{...db,databaseOid:'457'}}),false);
});
