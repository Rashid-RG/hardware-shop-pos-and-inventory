// Live idle incident evidence is diagnostic only. The writer-loss hold stays
// in place. No drain, closure, authorization or operational release occurs.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const pidOk=x=>Number.isSafeInteger(x)&&x>0;
const blocked=Object.freeze({startupAllowed:false,recoveryAllowed:false,operationalReady:false,businessTrafficAllowed:false});
export function validateLiveIdleIncident({incident,observation,instance,invalidatedCheckpoint,binding,pid,pipe,incidentDigest,observationDigest,instanceDigest,checkpointDigest}){
 if(!pidOk(pid)||!/^ars-pos-[a-f0-9]{32}$/.test(pipe??'')||![incidentDigest,observationDigest,instanceDigest,checkpointDigest].every(hex))throw Error('Live incident identity unavailable.');
 if(incident?.schema!==1||incident.reason!=='writer-lease-lost'||incident.pid!==pid||incident.reconciliationRequired!==true)throw Error('Live writer incident differs.');
 if(observation?.schema!==1||observation.kind!=='writer-loss-activity-observation'||observation.activity!=='idle-observed'||observation.pid!==pid||observation.incidentDigest!==incidentDigest||observation.startupAllowed!==false||observation.recoveryAllowed!==false||!hex(observation.checkpointDigest)||!Number.isSafeInteger(observation.sequence)||observation.sequence<2||typeof observation.checkpointSnapshot!=='string'||observation.checkpointSnapshot.length>87384)throw Error('Retained idle evidence unavailable.');
 const raw=Buffer.from(observation.checkpointSnapshot,'base64');
 if(raw.length>65536||raw.toString('base64')!==observation.checkpointSnapshot||createHash('sha256').update(raw).digest('hex')!==observation.checkpointDigest)throw Error('Retained idle checkpoint changed.');
 const idle=JSON.parse(raw.toString('utf8'));
 const {schema,kind,pid:oldPid,pipe:oldPipe,sequence,phase,activationAllowed,...actual}=idle;
 if(schema!==1||kind!=='windows-desktop-session-checkpoint'||oldPid!==pid||oldPipe!==pipe||sequence!==observation.sequence||phase!=='idle'||activationAllowed!==false||!binding||!isDeepStrictEqual(actual,binding))throw Error('Idle checkpoint registration differs.');
 if(instance?.schema!==1||instance.pid!==pid||instance.pipe!==pipe||typeof instance.project!=='string'||typeof binding.project!=='string'||instance.project.toLowerCase()!==binding.project.toLowerCase()||!/^[1-9]\d{0,18}$/.test(instance.startedUtc??''))throw Error('Registered process differs.');
 if(!Number.isSafeInteger(sequence+1)||!isDeepStrictEqual(invalidatedCheckpoint,{...idle,phase:'busy',sequence:sequence+1}))throw Error('Durable busy transition unavailable.');
 return Object.freeze({schema:1,state:'live-idle-evidence-matched',incidentDigest,observationDigest,instanceDigest,checkpointDigest,idleCheckpointDigest:observation.checkpointDigest,pid,pipe,sequence,...blocked});
}
export function assertLiveIdleIncidentUnchanged(expected,actual){
 if(expected?.state!=='live-idle-evidence-matched'||Object.keys(blocked).some(k=>expected[k]!==false)||!isDeepStrictEqual(expected,actual))throw Error('Live idle incident evidence changed.');
 return true;
}
