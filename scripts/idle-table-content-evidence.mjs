// Optional public-table content evidence. This does not prove continuous
// exclusion, schema/sequence integrity, external reconciliation or clearance.
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {fingerprintPublicTables,fingerprintRecoveryCatalog,validRecoveryCatalog,compareRecoveryCatalog} from './uninstall-table-fingerprints.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export function validIdleTableEvidence(v){
 return v?.schema===1&&hex(v.digest)&&Number.isSafeInteger(v.tableCount)&&v.tableCount>0;
}
export function summarizeIdleTableFingerprints(tables){
 if(!tables||typeof tables!=='object'||Array.isArray(tables))throw Error('Public table fingerprint unavailable.');
 const names=Object.keys(tables).sort();
 if(!names.length||names.some(name=>!name||!Number.isSafeInteger(tables[name]?.rows)||tables[name].rows<0||!hex(tables[name].sha256)))throw Error('Invalid public table fingerprint.');
 const digest=createHash('sha256').update(JSON.stringify(names.map(name=>[name,tables[name].rows,tables[name].sha256]))).digest('hex');
 return Object.freeze({schema:1,tableCount:names.length,digest});
}
async function captureBoundedEvidence(client,verify,scan,{budgetMs=12000,now=()=>performance.now()}={}){
 if(typeof client?.query!=='function'||typeof verify!=='function'||typeof now!=='function'||!Number.isSafeInteger(budgetMs)||budgetMs<1||budgetMs>30000)throw Error('Bound table fingerprint required.');
 const started=now();
 const check=()=>{const t=now();if(!Number.isFinite(started)||!Number.isFinite(t)||t<started||t-started>=budgetMs)throw Error('Idle table fingerprint budget exhausted.');};
 const guarded={query:async(...args)=>{
  check();await verify();check();
  const result=await client.query(...args);
  check();await verify();check();return result;
 }};
 const result=await scan(guarded);
 check();await verify();check();return result;
}
export function compareIdleTableEvidence(before,after){
 if(!validIdleTableEvidence(before)||!validIdleTableEvidence(after))return 'unavailable';
 return before.digest===after.digest&&before.tableCount===after.tableCount?'matched':'different';
}

export function captureIdleTableEvidence(client,verify,options){
 return captureBoundedEvidence(client,verify,async guarded=>summarizeIdleTableFingerprints(await fingerprintPublicTables(guarded)),options);
}
// Same registered cluster and release; do not confuse portable restore
// fingerprints with the live schema/sequence comparison.
export function validIdleCatalogEvidence(v){
 return v?.schema===2&&v.profile===undefined&&validRecoveryCatalog(v);
}
export async function captureIdleCatalogEvidence(client,verify,options){
 const result=await captureBoundedEvidence(client,verify,guarded=>fingerprintRecoveryCatalog(guarded,{schema:2}),options);
 if(!validIdleCatalogEvidence(result))throw Error('Invalid idle catalog evidence.');
 return Object.freeze(result);
}
export function compareIdleCatalogEvidence(before,after){
 if(!validIdleCatalogEvidence(before)||!validIdleCatalogEvidence(after))return 'unavailable';
 return compareRecoveryCatalog(before,after);
}
