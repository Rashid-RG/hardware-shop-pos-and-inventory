// TEST preflight for a held checkout session. No launch, write replay,
// incident removal, credential persistence or background service activation.
import {isDeepStrictEqual} from 'node:util';
import {startOwnerObservation} from './held-owner-review.mjs';
import {verifyConfiguredSupportApproval} from './writer-loss-support-approval.mjs';

const blocked=Object.freeze({startupAllowed:false,recoveryAllowed:false,approvalGranted:false,
 automaticReplayAllowed:false,operationalReady:false,businessTrafficAllowed:false,accountingVerified:false});
function requireCheck(ok){
 if(!ok)throw Error('Held restart review incomplete. Keep billing paused.');
}
// Internal coordinator. The installed adapter below binds inspection to
// the selected Windows release. No caller-supplied verdict is persisted.
export async function beginRestartReview({request,approval,reference,credential,deviceId,broker},inspect){
 const saved=structuredClone(request),response=structuredClone(approval);
 const signed=()=>{
  const match=verifyConfiguredSupportApproval(saved,response);
  requireCheck(match.state==='support-signature-matched'&&/^[a-f0-9]{64}$/.test(reference)&&
   response.reviewReference==='ARS-HELD-TEST-1.1.10 '+reference);
  return match;
 };
 // Do not prompt for a phone code when a separate signature is missing.
 if(response==null)return Object.freeze({state:'independent-review-required',...blocked});
 const original=signed();
 const flight=await startOwnerObservation({request:saved,reference,credential,deviceId,broker,inspect});
 const until=Math.min(Date.parse(original.expiresAt),flight.expiresAt*1000);
 const current=()=>requireCheck(Date.now()<until&&isDeepStrictEqual(signed(),original));
 current();
 let spent=false;
 return Object.freeze({authorizationUrl:flight.authorizationUrl,expiresAt:Math.floor(until/1000),
  async confirm(otp,localCredential){
   requireCheck(!spent);
   spent=true;
   current();
   const identity=await flight.confirm(otp,localCredential);
   requireCheck(identity.state==='owner-identity-observed'&&identity.independenceVerified===false);
   current();
   // The installed probe verifies the independent signature again inside
   // the database fence and returns both locks before reporting success.
   const probe=await inspect({action:'probe-writer',request:structuredClone(saved),reference,
    approval:structuredClone(response),credential:localCredential});
   current();
   requireCheck(isDeepStrictEqual(probe,{state:'held-writer-probe-complete',writerReclaimed:true,...blocked}));
   return Object.freeze({state:'held-restart-review-complete',activity:'unsettled-or-unknown',...blocked});
  }});
}

export async function beginInstalledRestartReview(options){
 const {inspectInstalledHeldReview}=await import('./windows-held-review-request.mjs');
 return beginRestartReview(options,inspectInstalledHeldReview);
}
