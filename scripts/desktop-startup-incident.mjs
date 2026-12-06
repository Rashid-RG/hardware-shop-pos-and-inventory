// Read-only routing decision. Never authorizes startup or recovery.
import {isAbsolute} from 'node:path';
import {inspectWriterLoss} from './writer-loss-inspection.mjs';
export async function inspectDesktopStartupIncident(root,pid,inspect=inspectWriterLoss){
 if(typeof root!=='string'||!isAbsolute(root)||!Number.isSafeInteger(pid)||pid<1)return null;
 const r=await inspect(root);
 if(r?.state!=='reconciliation-required'||r.pid!==pid||r.requiresReview!==true||r.startupAllowed!==false||r.recoveryAllowed!==false||typeof r.incidentDigest!=='string'||! /^[a-f0-9]{64}$/.test(r.incidentDigest))return null;
 return {schema:1,state:'desktop-incident-navigation',pid,incidentDigest:r.incidentDigest,startupAllowed:false,recoveryAllowed:false};
}
