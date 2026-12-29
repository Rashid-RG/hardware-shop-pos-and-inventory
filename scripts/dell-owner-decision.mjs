// Internal TEST coordinator. No path, command, decision, or restart flag
// comes from UI. Only the live broker can complete the final challenge.
import {isDeepStrictEqual as same} from 'node:util';
import {performance} from 'node:perf_hooks';
import {supportRequestDigest} from './writer-loss-support-approval.mjs';

function requireMatch(value,reviewCode){
 if(value!==true)throw Object.assign(Error('Dell authorization incomplete.'),{reviewCode});
}
export async function startDellDecision(broker,local,credential,comparison,summary,ui){
 const {deviceId,requestDigest,caseAt,incidentAt}=local;
 const expectedEmail=credential.email.trim().toLowerCase();
 requireMatch(local.email===expectedEmail&&requestDigest===supportRequestDigest(local.request)&&
  comparison.state==='held-owner-request-matched'&&comparison.requestDigest===requestDigest&&
  ['startupAllowed','recoveryAllowed','automaticReplayAllowed','businessTrafficAllowed','accountingVerified',
   'independenceVerified','approvalGranted','operationalReady'].every(k=>comparison[k]===false),'OWNER');
 requireMatch(await ui.review(Object.freeze({...summary})),'CANCELLED');
 const auth=await broker.beginDellResume({deviceId,expectedEmail,requestDigest,caseAt,incidentAt});
 const started=performance.now();
 await ui.signIn(auth.authorizationUrl);
 let used=false;
 return async (recheck,consume)=>{
  requireMatch(!used,'SPENT');
  used=true;
  requireMatch(Date.now()<auth.expiresAt*1000&&performance.now()-started<660000,'EXPIRED');
  requireMatch(await recheck(),'CHANGED');
  const otp=await ui.phone();
  requireMatch(typeof otp==='string'&&/^\d{6}$/.test(otp),'PHONE');
  requireMatch(Date.now()<auth.expiresAt*1000,'EXPIRED');
  const sent=performance.now();
  const reply=await auth.confirm(otp);
  const current=()=>{
   requireMatch(same(reply,{action:'reconcile-dell-test-credit-v1',requestDigest,expiresAt:reply?.expiresAt})&&
    Number.isSafeInteger(reply.expiresAt)&&reply.expiresAt<=auth.expiresAt&&reply.expiresAt*1000>Date.now()&&
    reply.expiresAt*1000<=Date.now()+120000&&performance.now()-sent<90000,'DECISION');
  };
  current();
  requireMatch(await recheck(),'CHANGED');
  current();
  return consume(current);
 };
}
