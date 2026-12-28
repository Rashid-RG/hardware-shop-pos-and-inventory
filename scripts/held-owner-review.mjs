// Internal TEST coordinator. Never accept a client-provided "verified" flag.
// The local checks finish and release all database locks before Google sign-in.
import {isDeepStrictEqual as same} from 'node:util';
import {supportRequestDigest} from './writer-loss-support-approval.mjs';
const denied=Object.freeze({approvalGranted:false,independenceVerified:false,accountingVerified:false,
 startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false,businessTrafficAllowed:false,operationalReady:false});
function check(ok){if(!ok)throw Error('Owner observation unavailable. Keep billing paused.');}

export async function startOwnerObservation({deviceId,request,reference,credential,broker,inspect}){
 const saved=structuredClone(request),requestDigest=supportRequestDigest(saved);
 const verify=async current=>{
  const result=await inspect({action:'compare-owner',request:structuredClone(saved),reference,credential:current});
  check(result.state==='held-owner-request-matched'&&result.requestDigest===requestDigest&&
   Object.keys(denied).every(k=>result[k]===false)&&Number.isSafeInteger(result.incidentAt));
  return result;
 };
 const before=await verify(credential);
 const auth=await broker.beginHeldOwnerReview({deviceId,expectedEmail:credential.email.trim().toLowerCase(),
  requestDigest,incidentAt:before.incidentAt});
 let consumed=false;
 return Object.freeze({authorizationUrl:auth.authorizationUrl,expiresAt:auth.expiresAt,async confirm(otp,current){
  check(!consumed);
  consumed=true;
  const observation=await auth.confirm(otp);
  check(observation.ownerVerified===true&&observation.requestDigest===requestDigest&&observation.operationalRecoveryAuthorized===false);
  check(same(before,await verify(current))&&Date.now()<auth.expiresAt*1000);
  return Object.freeze({state:'owner-identity-observed',activity:'unsettled-or-unknown',...denied});
 }});
}

export async function startInstalledOwnerObservation(options){
 const {inspectInstalledHeldReview}=await import('./windows-held-review-request.mjs');
 return startOwnerObservation({...options,inspect:inspectInstalledHeldReview});
}
