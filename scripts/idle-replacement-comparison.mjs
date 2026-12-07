// Compare a replacement session against the complete protected idle baseline.
// The caller owns the native mutex and database/table fences. No activation.
import {isDeepStrictEqual} from 'node:util';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const blocked={startupAllowed:false,recoveryAllowed:false,operationalReady:false,accountingVerified:false};
export async function compareIdleReplacement({baseline,hydration,capture,reconstruct,assertActive}){
 if(baseline?.schema!==1||baseline.kind!=='idle-incident-baseline'||!hex(baseline.incidentDigest)||!hex(baseline.evidenceDigest)||!hex(baseline.tableDigest)||!hex(baseline.catalogDigest)||!hex(baseline.sequenceDigest)||!hex(baseline.uploadsDigest)||!Number.isSafeInteger(baseline.tableCount)||baseline.tableCount<1||Object.keys(blocked).some(k=>baseline[k]!==false)||hydration?.queryCount!==18||hydration.observationVersion!==2||!hex(hydration.observationDigest)||hydration.baselineMatched!==true||hydration.stateReconstructed!==true||hydration.applicationHydrated!==false||hydration.automaticReplayAllowed!==false||typeof capture!=='function'||typeof reconstruct!=='function'||typeof assertActive!=='function')throw Error('Protected comparison baseline required.');
 const expected=Object.freeze({...baseline}),observationDigest=hydration.observationDigest;
 const check=async()=>{
  await assertActive();
  if(!isDeepStrictEqual(await capture(),expected))throw Error('Replacement baseline differs.');
  await assertActive();
 };
 await check();
 const rebuilt=await reconstruct();
 const p=rebuilt?.observation;
 if(!rebuilt?.state||p?.state!=='hydration-state-reconstruction-verified'||p.queryCount!==18||p.observationVersion!==2||p.observationDigest!==observationDigest||p.stateReconstructed!==true||p.applicationHydrated!==false||p.startupAllowed!==false||p.recoveryAllowed!==false||p.automaticReplayAllowed!==false)throw Error('Replacement hydration differs.');
 await check();
 return rebuilt;
}
