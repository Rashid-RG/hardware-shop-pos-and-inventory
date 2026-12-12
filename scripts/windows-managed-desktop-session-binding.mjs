// A versioned selected release is not the original registered project.
// Bind its per-session recovery evidence to BOTH the original registration
// and the completed signed update. Never compare to an old data backup.
import fs from 'node:fs';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {inspectOperationalRelease} from './installed-operational-restart.mjs';
import {inspectWindowsPermanentRegistration} from './windows-repair-runtime-binding.mjs';
import {validateInstalledDatabaseBinding} from './installed-database-host.mjs';
import {readDesktopEvidence,parseDesktopEvidence,verifyDesktopSessionDatabase,hasRetainedDesktopCommitIntent,checkpointName} from './windows-desktop-session-checkpoint.mjs';
import {assertNoUnsettledIdlePublication} from './idle-operational-publication.mjs';

const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
const plainDirectory=p=>{if(!path.isAbsolute(p)||!same(fs.realpathSync(p),p)||!fs.lstatSync(p).isDirectory())throw Error('Invalid managed desktop directory.');};
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const readJson=p=>parseDesktopEvidence(readDesktopEvidence(p));
const fileDigest=p=>readDesktopEvidence(p).digest;

// Called only while the real database gate is held (startup or exclusive
// recovery). No independent authority to launch, archive or clear a hold.
export async function captureManagedDesktopSessionBinding(client,loc,project,version){
 if(loc?.platform!=='win32'||!same(loc.control,path.join(loc.state,'desktop-control'))||!same(loc.runtime,path.join(loc.state,'runtime')))throw Error('Registered managed Windows runtime required.');
 for(const p of [loc.state,loc.control,loc.runtime,project,path.join(loc.runtime,'uploads'),path.join(loc.runtime,'backups')])plainDirectory(p);
 if(fs.readdirSync(loc.state).some(n=>/^(?:\.fresh-runtime-|\.migration-runtime-|recovery-bootstrap-transaction$)/i.test(n)))throw Error('Runtime registration incomplete.');
 const check=async()=>{
  const q=await client.query("SELECT count(DISTINCT objid)=2 AS owned FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=1642958133 AND objid IN (1,2) AND objsubid=2 AND mode='ExclusiveLock' AND granted AND pid=pg_backend_pid()");
  if(q.rows?.length!==1||q.rows[0]?.owned!==true)throw Error('Managed desktop database gate and writer unavailable.');
  return true;
 };
 const snapshot=()=>{
  if(fs.readdirSync(loc.control).some(n=>/^(repair-operational-authorization\.json|cloud-operational-restart\.json|commit-intent-)/i.test(n)))throw Error('Separate recovery evidence requires review.');
  assertNoUnsettledIdlePublication(loc.runtime);
  const registrationPath=path.join(loc.state,'runtime-registration.json');
  const original=readJson(registrationPath).project;
  plainDirectory(original);
  const registration=inspectWindowsPermanentRegistration(loc,original);
  const databaseFile=readDesktopEvidence(path.join(loc.control,'database-binding.json'));
  const db=validateInstalledDatabaseBinding('win32',parseDesktopEvidence(databaseFile));
  const configurationDigest=fileDigest(path.join(loc.runtime,'.env.local'));
  const serverDigest=readDesktopEvidence(path.join(project,'dist','server.cjs'),256*1024*1024).digest;
  if(readJson(path.join(project,'package.json')).version!==version)throw Error('Managed release version differs.');
  return {project,runtime:loc.runtime,version,serverDigest,configurationDigest,databaseBindingDigest:databaseFile.digest,registrationDigest:registration.registrationDigest,installationIdentityDigest:registration.installationIdentityDigest,database:{database:db.database,databaseOid:db.databaseOid,systemIdentifier:db.systemIdentifier},selectionDigest:fileDigest(path.join(loc.control,'installed-selected-release.json')),operationalReceiptDigest:fileDigest(path.join(loc.control,'installed-operational-release.json'))};
 };
 await check();
 const binding=snapshot();
 const receipt=await inspectOperationalRelease(loc,check);
 if(!receipt||!same(receipt.release.project,project)||receipt.release.version!==version||receipt.release.serverDigest!==binding.serverDigest||receipt.databaseBindingDigest!==binding.databaseBindingDigest||receipt.runtimeConfigDigest!==binding.configurationDigest||!isDeepStrictEqual(receipt.database,binding.database)||!hex(receipt.release.digest)||!hex(receipt.journal.revision))throw Error('Managed desktop operational receipt differs.');
 await verifyDesktopSessionDatabase(client,binding);
 if(!isDeepStrictEqual(snapshot(),binding))throw Error('Managed desktop binding changed.');
 await check();
 return Object.freeze({...binding,releaseDigest:receipt.release.digest,terminalRevision:receipt.journal.revision});
}

// A stale instance alone is not enough. Only a matching durable checkpoint
// recording settled activity from this exact release can qualify for review.
export async function inspectManagedDesktopRestartCheckpoint(client,loc,project,version){
 const binding=await captureManagedDesktopSessionBinding(client,loc,project,version);
 const record=readDesktopEvidence(path.join(loc.control,'instance.json'),8192),r=parseDesktopEvidence(record);
 if(r?.schema!==1||!same(r.project,project)||!Number.isSafeInteger(r.pid)||r.pid<1||typeof r.startedUtc!=='string'||!/^[1-9]\d{0,18}$/.test(r.startedUtc))throw Error('Invalid managed desktop instance.');
 const name=checkpointName(r.pipe),saved=readDesktopEvidence(path.join(loc.control,name)),p=parseDesktopEvidence(saved);
 const {schema,kind,pid,pipe,sequence,phase,activationAllowed,...actual}=p;
 if(schema!==1||kind!=='windows-desktop-session-checkpoint'||pid!==r.pid||pipe!==r.pipe||!Number.isSafeInteger(sequence)||sequence<2||activationAllowed!==false||!isDeepStrictEqual(actual,binding))throw Error('Managed desktop checkpoint does not prove settlement.');
 if(!['idle','drained'].includes(phase)||hasRetainedDesktopCommitIntent(loc.control))throw Error('Managed desktop session remains unsettled.');
 return Object.freeze({binding,recordDigest:record.digest,checkpointDigest:saved.digest,checkpointName:name,pid:r.pid,startedUtc:r.startedUtc,phase});
}
