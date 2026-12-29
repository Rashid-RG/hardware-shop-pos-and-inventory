// Internal TEST coordinator. No path, command, decision, or restart flag
// comes from UI. Only the live broker can complete the final challenge.
import {isDeepStrictEqual as same} from 'node:util';
import {performance} from 'node:perf_hooks';
import {supportRequestDigest} from './writer-loss-support-approval.mjs';

function requireMatch(value,reviewCode){
 if(value!==true)throw Object.assign(Error('Dell authorization incomplete.'),{reviewCode});
}
export async function startDellDecision(broker,local,credential,comparison,summary,ui){
 return startDecision(broker,local,credential,comparison,summary,ui,false);
}
export async function startOwner112Decision(broker,local,credential,comparison,summary,ui){
 return startDecision(broker,local,credential,comparison,summary,ui,true);
}
async function startDecision(broker,local,credential,comparison,summary,ui,builtIn){
 const {deviceId,requestDigest,caseAt,incidentAt}=local;
 const expectedEmail=credential.email.trim().toLowerCase();
 requireMatch(local.email===expectedEmail&&requestDigest===supportRequestDigest(local.request)&&
  comparison.state==='held-owner-request-matched'&&comparison.requestDigest===requestDigest&&
  ['startupAllowed','recoveryAllowed','automaticReplayAllowed','businessTrafficAllowed','accountingVerified',
   'independenceVerified','approvalGranted','operationalReady'].every(k=>comparison[k]===false),'OWNER');
 requireMatch(await ui.review(Object.freeze({...summary})),'CANCELLED');
 const input={deviceId,expectedEmail,requestDigest,caseAt,incidentAt};
 if(builtIn){
  // Begin the Google challenge in a later second than the backup. Avoid
  // waiting for the next OTP interval while the table fence is held.
  const wait=(Math.floor(caseAt/30)+1)*30000-Date.now();
  if(wait>30000)throw Object.assign(Error('Backup time differs.'),{reviewCode:'BACKUP-TIME'});
  if(wait>0)await new Promise(resolve=>setTimeout(resolve,wait));
 }
 const auth=builtIn?await broker.beginOwner112(input):await broker.beginDellResume(input);
 const started=performance.now();
 await ui.signIn(auth.authorizationUrl);
 let used=false;
 return async (recheck,consume)=>{
  requireMatch(!used,'SPENT');
  used=true;
  requireMatch(Date.now()<auth.expiresAt*1000&&performance.now()-started<660000,'EXPIRED');
  requireMatch(await recheck(),'CHANGED');
  // Use a fresh phone interval strictly after the verified backup.
  if(builtIn&&Math.floor(Date.now()/30000)*30<=caseAt)throw Object.assign(Error('Wait for fresh phone interval.'),{reviewCode:'PHONE-INTERVAL'});
  const otp=await ui.phone();
  requireMatch(typeof otp==='string'&&/^\d{6}$/.test(otp),'PHONE');
  requireMatch(Date.now()<auth.expiresAt*1000,'EXPIRED');
  const sent=performance.now();
  const reply=await auth.confirm(otp);
  const current=()=>{
   requireMatch(same(reply,{action:builtIn?'reconcile-windows-test-112':'reconcile-dell-test-credit-v1',requestDigest,expiresAt:reply?.expiresAt})&&
    Number.isSafeInteger(reply.expiresAt)&&reply.expiresAt<=auth.expiresAt&&reply.expiresAt*1000>Date.now()&&
    reply.expiresAt*1000<=Date.now()+120000&&performance.now()-sent<90000,'DECISION');
  };
  current();
  requireMatch(await recheck(),'CHANGED');
  current();
  return consume(current);
 };
}
