// Keep only module names. No draft, record identifier or token is persisted.
export function advanceTrail(trail,active,allowed){
 if(!allowed.includes(active)||active==='dashboard')return [];
 const valid=trail.filter(tab=>allowed.includes(tab));
 if(valid.at(-1)===active)return valid;
 if(valid.at(-2)===active)return valid.slice(0,-1);
 return [...valid.slice(-19),active];
}
export function backDestination(trail,active,allowed){
 if(active==='dashboard'||!allowed.includes(active))return null;
 const prior=trail.at(-1)===active?trail.at(-2):null;
 if(prior&&prior!==active&&allowed.includes(prior))return prior;
 return allowed.includes('dashboard')?'dashboard':null;
}
