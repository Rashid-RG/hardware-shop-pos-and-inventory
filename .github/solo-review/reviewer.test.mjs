// Fixture only. No file imports of credentials, key persistence, trust changes or launch path.
import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash,constants,sign,verify} from 'node:crypto';
import {makeSupportRequest,supportApprovalPayload,supportRequestDigest,verifyConfiguredSupportApproval,verifySupportApproval} from '../../scripts/writer-loss-support-approval.mjs';
import {writerLossClosureEnabled,interruptedOperationalReleaseEnabled,interruptedReadinessLaunchEnabled} from '../../scripts/writer-loss-closure-policy.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
function disposable(){
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:3072});
 const pin=hash(publicKey.export({format:'der',type:'spki'}));
 const pem=publicKey.export({format:'pem',type:'spki'});
 return {pin,pem,sign:bytes=>sign('sha256',bytes,{key:privateKey,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32}).toString('base64')};
}
const prior=disposable(),alternate=disposable(),publisher=disposable();
const installation=hash('fictional registered desktop');
const original=makeSupportRequest({incidentDigest:hash('sample incident'),evidenceDigest:hash('sample records'),
 archiveSha256:hash('sample dump'),backupInventoryDigest:hash('sample files'),releaseDigest:hash('sample build'),
 database:{database:'hardware_pos_ars',systemIdentifier:'101',databaseOid:'9001'},
 operator:{id:'sample operator',revisionDigest:hash('sample account')}});
const now=Date.parse(original.createdAt)+1000;
const incidentAt=now-30000;
const reference='TEST rehearsal '+hash('prepared evidence');
const enrollment={purpose:'ARS TEST standby review v1',installation,reviewer:hash('different custodian'),
 pin:alternate.pin,created:incidentAt-86400000,expires:incidentAt+86400000};
const encode=x=>Buffer.from(JSON.stringify([x.purpose,x.installation,x.reviewer,x.pin,x.created,x.expires]));
const certificate=prior.sign(encode(enrollment));
const response=(fields={},key=alternate)=>{
 const payload={schema:1,kind:'rs-nextward-recovery-review-approval',decision:'approve-independent-review',
  requestId:original.requestId,requestDigest:supportRequestDigest(original),reviewReference:reference,
  issuedAt:new Date(now-500).toISOString(),expiresAt:new Date(now+300000).toISOString(),...fields};
 return {...payload,signature:key.sign(supportApprovalPayload(payload))};
};
const reply=response();
const denied={originalHeld:true,startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false,
 approvalGranted:false,productionAllowed:false};
function simulate({solo=false,priorRecord=enrollment,seal=certificate,person=enrollment.reviewer,revoked=false,
 request=original,answer=reply,consumed=new Set(),at=now}={}){
 const stop={...denied,state:'independent-review-required'};
 try{
  // Prior custody and authenticated person are simulated inputs. The real app
  // has no such enrollment store. Never accept a new pin from an approval.
  if(solo||!priorRecord||revoked||priorRecord.purpose!==enrollment.purpose||priorRecord.installation!==installation||
    priorRecord.pin===publisher.pin||priorRecord.pin===prior.pin||priorRecord.pin!==alternate.pin||
    priorRecord.reviewer!==person||person===original.operatorIdDigest||!Number.isSafeInteger(priorRecord.created)||
    !Number.isSafeInteger(priorRecord.expires)||priorRecord.created>=incidentAt||priorRecord.expires<=at||
    !verify('sha256',encode(priorRecord),{key:prior.pem,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32},Buffer.from(seal,'base64'))||
    supportRequestDigest(request)!==supportRequestDigest(original)||answer.reviewReference!==reference||
    consumed.has(request.requestId))return stop;
  const match=verifySupportApproval(request,answer,alternate.pem,priorRecord.pin,at);
  if(match.state!=='support-signature-matched'||match.expiresAt!==answer.expiresAt||Date.parse(match.expiresAt)>priorRecord.expires)return stop;
  consumed.add(request.requestId);
  return {...denied,state:'disposable-review-observed'};
 }catch{return stop;}
}
const reject=options=>assert.deepEqual(simulate(options),{...denied,state:'independent-review-required'});
test('one person cannot review their own case, even with a valid sample response',()=>reject({solo:true}));
test('no previous enrollment',()=>reject({priorRecord:null}));
test('wrong independent custodian',()=>reject({person:original.operatorIdDigest}));
test('revoked custodian',()=>reject({revoked:true}));
test('release signing key cannot approve',()=>reject({answer:response({},publisher)}));
test('the prior key cannot impersonate the enrolled reviewer',()=>reject({answer:response({},prior)}));
test('forged enrollment',()=>reject({seal:alternate.sign(encode(enrollment))}));
for(const [name,fields] of Object.entries({
 'self-enrollment':{reviewer:original.operatorIdDigest},'release-key enrollment':{pin:publisher.pin},
 'root key reuse':{pin:prior.pin},'changed installation':{installation:hash('other')},
 'enrollment after incident':{created:incidentAt+1},'expired enrollment':{expires:now},
 'wrong purpose':{purpose:'install'},'response outlives enrollment':{expires:now+1}
}))test(name,()=>{
 const record={...enrollment,...fields};
 reject({priorRecord:record,person:record.reviewer,seal:prior.sign(encode(record))});
});
for(const field of ['incidentDigest','evidenceDigest','archiveSha256','backupInventoryDigest','releaseDigest','operatorIdDigest','operatorRevisionDigest'])
 test('changed '+field,()=>reject({request:{...original,[field]:hash('changed')}}));
test('different database',()=>reject({request:{...original,database:{...original.database,databaseOid:'1001'}}}));
test('different review reference',()=>reject({answer:response({reviewReference:'other'})}));
test('expired answer',()=>reject({at:now+300000}));
test('future response',()=>reject({answer:response({issuedAt:new Date(now+2000).toISOString()})}));
test('forged response',()=>reject({answer:{...reply,signature:certificate}}));
test('only the first observation in this simulation can match',()=>{
 const consumed=new Set();
 assert.deepEqual(simulate({consumed}),{...denied,state:'disposable-review-observed'});
 reject({consumed});
});
test('installed trust denies fixture and existing closure gates stay shut',()=>{
 assert.notEqual(verifyConfiguredSupportApproval(original,reply).state,'support-signature-matched');
 assert.deepEqual([writerLossClosureEnabled,interruptedReadinessLaunchEnabled,interruptedOperationalReleaseEnabled],[false,false,false]);
});
