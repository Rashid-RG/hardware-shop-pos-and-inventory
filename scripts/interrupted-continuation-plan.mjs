// A plan is an observation, never an executable authorization. Keep the
// interrupted attempt, every intent, and all database receipts unchanged.
import {createHash} from 'node:crypto';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const blocked=Object.freeze({startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false,fullSchemaVerified:false,liveRestoreAllowed:false});
const total=21;
export function classifyInterruptedContinuation(progress,receipts){
 if(!progress||progress.journal!==2||receipts?.state==='legacy-unavailable'||receipts?.totalStages===20)return Object.freeze({state:'legacy-evidence-unavailable',committedStages:null,recordedStages:null,pendingStage:null,nextStage:null,...blocked});
 const recorded=progress.recordedStages,pending=progress.pendingStage,committed=receipts?.committedStages;
 if(progress.totalStages!==total||!Number.isInteger(recorded)||recorded<0||recorded>total||!hex(progress.lastDigest)||!(pending===null&&progress.pendingIntentDigest===null||recorded<total&&pending===recorded+1&&hex(progress.pendingIntentDigest))||receipts?.state!=='observed'||receipts.totalStages!==total||!Number.isInteger(committed)||committed<recorded||committed>recorded+(pending===null?0:1)||committed>total||!hex(receipts.receiptDigest)||receipts.automaticReplayAllowed!==false||receipts.pendingCommitObserved!==(pending!==null&&committed===pending))throw Error('Inconsistent continuation journal or transaction receipts.');
 let state,nextStage=null;
 if(pending!==null&&committed===recorded)state='unresolved-stage-effects';
 else if(committed===total)state='all-transactions-committed-rehydrate-review';
 else if(pending!==null){state='committed-stage-checkpoint-review';nextStage=committed+1;}
 else if(committed===0){state='initialization-not-entered-review';nextStage=1;}
 else {state='recorded-boundary-review';nextStage=committed+1;}
 return Object.freeze({state,committedStages:committed,recordedStages:recorded,pendingStage:pending,nextStage,...blocked});
}
export function interruptedPlanDigest(plan){
 const validStates=['legacy-evidence-unavailable','unresolved-stage-effects','all-transactions-committed-rehydrate-review','committed-stage-checkpoint-review','initialization-not-entered-review','recorded-boundary-review'];
 if(!validStates.includes(plan?.state)||Object.keys(blocked).some(k=>plan[k]!==false))throw Error('Invalid continuation observation.');
 return createHash('sha256').update(JSON.stringify([1,plan.state,plan.committedStages,plan.recordedStages,plan.pendingStage,plan.nextStage])).digest('hex');
}
