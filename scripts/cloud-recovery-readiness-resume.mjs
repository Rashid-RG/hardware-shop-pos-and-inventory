// Advisory only. Select a unique retained readiness attempt for the exact
// terminal journal digest. Full stopped-process and admission evidence must
// still be reverified by the native coordinator before any restart.
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
export function selectRetainedCloudReadinessAttempt(entries,{recoveryId,terminalDigest}={}){
 if(!uuid(recoveryId)||!hex(terminalDigest)||!Array.isArray(entries)||entries.length>64)throw Error('Bound readiness attempt inventory required.');
 const names=new Set(),matched=[];
 for(const entry of entries){
  const r=entry?.record;
  if(!r||r.schema!==1||r.kind!=='windows-cloud-protected-startup'||r.recoveryId!==recoveryId||!hex(r.revision)||!hex(r.terminalDigest)||!['candidate','previous'].includes(r.role)||r.activationAllowed!==false||r.businessTrafficAllowed!==false||r.operationalReady!==false||entry.name!=='cloud-startup-attempt-'+r.revision+'.json'||names.has(entry.name))throw Error('Invalid retained cloud readiness attempt.');
  names.add(entry.name);
  if(r.terminalDigest===terminalDigest)matched.push(r.revision);
 }
 if(matched.length>1)throw Error('Ambiguous retained readiness attempts; protected review required.');
 return matched[0]??null;
}
