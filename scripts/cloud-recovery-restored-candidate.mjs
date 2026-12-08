// Verify the actual candidate after restoration, before any database cutover.
// No mutation, startup or production authorization. Caller owns the scope.
import {isDeepStrictEqual} from 'node:util';
import {fingerprintPublicTables,fingerprintRecoveryCatalog,compareRecoveryCatalog} from './uninstall-table-fingerprints.mjs';
import {restoredSourceEvidence,validRestoredSourceEvidence} from './cloud-recovery-source-verification.mjs';
const core=['products','customers','sales_transactions','sales_transaction_items','purchase_orders','purchase_order_items','supplier_payments','customer_credit_payments'];
const oid=x=>typeof x==='string'&&/^[1-9][0-9]{0,9}$/.test(x)&&BigInt(x)<=4294967295n;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export function verifyRestoredCandidateEvidence({manifest,sourceEvidence,observed,expectedIdentity,archive,archiveDigest}={}){
 if(!validRestoredSourceEvidence(sourceEvidence)||sourceEvidence.sourceComparison!=='all-public-tables-matched'||!manifest||!hex(archiveDigest)||typeof archive!=='string'||manifest.archive!==archive||manifest.dumpSha256!==archiveDigest||!oid(expectedIdentity?.databaseOid)||!oid(observed?.identity?.databaseOid)||!isDeepStrictEqual(observed.identity,expectedIdentity))throw Error('Candidate identity or source evidence differs.');
 const tables=observed.tables;
 if(!tables||!core.every(k=>Object.hasOwn(tables,k)))throw Error('Candidate table inventory incomplete.');
 const counts=Object.fromEntries(core.map(k=>[k,tables[k].rows]));
 const actual=restoredSourceEvidence({backup:archive,sha256:archiveDigest,tableFingerprints:tables,counts,portableCatalog:observed.catalog},manifest);
 if(actual.tableCount!==sourceEvidence.tableCount||actual.tableDigest!==sourceEvidence.tableDigest)throw Error('Candidate table inventory differs from verified isolated recovery.');
 if(compareRecoveryCatalog(sourceEvidence.portableCatalog,actual.portableCatalog)!=='matched'){
  if(actual.portableCatalog.sequenceDigest!==sourceEvidence.portableCatalog.sequenceDigest||actual.portableCatalog.sequenceCount!==sourceEvidence.portableCatalog.sequenceCount)throw Error('Candidate sequence state differs from verified isolated recovery.');
  throw Error('Candidate catalog differs from verified isolated recovery.');
 }
 return Object.freeze({schema:1,kind:'cloud-restored-candidate-observation',database:expectedIdentity,archive,archiveDigest,sourceEvidence:actual,operationalRecoveryAuthorized:false,startupAllowed:false});
}
export async function observeRestoredCandidate(client,{expectedIdentity,manifest,sourceEvidence,archive,archiveDigest,signal,assertProtected}={}){
 if(!signal||typeof assertProtected!=='function'||typeof client?.query!=='function'||!expectedIdentity?.database||!oid(expectedIdentity.databaseOid))throw Error('Protected candidate observation required.');
 const check=async()=>{signal.throwIfAborted();if(await assertProtected()!==true)throw Error('Candidate observation protection lost.');signal.throwIfAborted();};
 const identity=async()=>{
  const q=await client.query('SELECT current_database() AS database,system_identifier::text AS "systemIdentifier",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS "databaseOid" FROM pg_control_system()');
  if(q.rows?.length!==1||!isDeepStrictEqual(q.rows[0],expectedIdentity))throw Error('Candidate database identity changed.');
  return q.rows[0];
 };
 await check();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 try{
  await client.query("SET LOCAL statement_timeout='60s'");
  const observedIdentity=await identity();
  const tables=await fingerprintPublicTables(client);
  await check();
  const catalog=await fingerprintRecoveryCatalog(client,{schema:2,portable:true});
  await identity();await check();
  const result=verifyRestoredCandidateEvidence({manifest,sourceEvidence,observed:{identity:observedIdentity,tables,catalog},expectedIdentity,archive,archiveDigest});
  return result;
 }finally{await client.query('ROLLBACK');}
}
