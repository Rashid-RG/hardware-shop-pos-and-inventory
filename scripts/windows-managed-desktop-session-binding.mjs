// A versioned selected release is not the original registered project.
// Bind its per-session recovery evidence to BOTH the original registration
// and the completed signed update. Never compare to an old data backup.
import fs from 'node:fs';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {inspectOperationalRelease,compareHeldRelease} from './installed-operational-restart.mjs';
import {inspectWindowsPermanentRegistration} from './windows-repair-runtime-binding.mjs';
import {validateInstalledDatabaseBinding} from './installed-database-host.mjs';
import {readDesktopEvidence,parseDesktopEvidence,verifyDesktopSessionDatabase,hasRetainedDesktopCommitIntent,restartCheckpointName} from './windows-desktop-session-checkpoint.mjs';
import {assertNoUnsettledIdlePublication} from './idle-operational-publication.mjs';

const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
const plainDirectory=p=>{if(!path.isAbsolute(p)||!same(fs.realpathSync(p),p)||!fs.lstatSync(p).isDirectory())throw Error('Invalid managed desktop directory.');};
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const readJson=p=>parseDesktopEvidence(readDesktopEvidence(p));
const fileDigest=p=>readDesktopEvidence(p).digest;

// A live recovery can only recheck a binding issued by this process under
// the original exclusive startup gate. No persisted receipt can grant this.
const issued=new WeakMap();
function managedSnapshot(loc,project,version,protectedIncident,intent){
 if(loc?.platform!=='win32'||!same(loc.control,path.join(loc.state,'desktop-control'))||!same(loc.runtime,path.join(loc.state,'runtime')))throw Error('Registered managed Windows runtime required.');
 for(const p of [loc.state,loc.control,loc.runtime,project,path.join(loc.runtime,'uploads'),path.join(loc.runtime,'backups')])plainDirectory(p);
 if(fs.readdirSync(loc.state).some(n=>/^(?:\.fresh-runtime-|\.migration-runtime-|recovery-bootstrap-transaction$)/i.test(n)))throw Error('Runtime registration incomplete.');

  if(fs.readdirSync(loc.control).some(n=>n!==intent&&/^(repair-operational-authorization\.json|cloud-operational-restart\.json|commit-intent-)/i.test(n)))throw Error('Separate recovery evidence requires review.');
  if(!protectedIncident)assertNoUnsettledIdlePublication(loc.runtime);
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

function terminalFiles(loc){
 const id=readJson(path.join(loc.control,'installed-operational-release.json')).id;
 if(!/^[a-f0-9]{32}$/.test(id))throw Error('Invalid operational receipt.');
 const folder=path.join(loc.state,'installed-update-recovery',id),journal=path.join(folder,'journal');
 plainDirectory(folder);plainDirectory(journal);
 const names=fs.readdirSync(journal).sort();
 if(!names.length||names.length>256)throw Error('Terminal journal unavailable.');
 return [fileDigest(path.join(folder,'cold-restart.json')),fileDigest(path.join(folder,'release-binding.json')),names.map(name=>[name,fileDigest(path.join(journal,name))])];
}
export function observeLiveManagedDesktopBinding(loc,project,version,prior,protectedIncident){
 const saved=issued.get(prior);
 if(!saved||!isDeepStrictEqual(saved.files,terminalFiles(loc))||!isDeepStrictEqual(saved.binding,managedSnapshot(loc,project,version,protectedIncident)))throw Error('Managed session binding changed.');
 return prior;
}
// Called only while the real database gate is held (startup or exclusive
// recovery). No independent authority to launch, archive or clear a hold.
export function captureManagedDesktopSessionBinding(client,loc,project,version){
 return captureUnderGate(client,loc,project,version);
}
async function captureUnderGate(client,loc,project,version,intent=undefined){
 const check=async()=>{
  const q=await client.query("SELECT count(DISTINCT objid)=2 AS owned FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=1642958133 AND objid IN (1,2) AND objsubid=2 AND mode='ExclusiveLock' AND granted AND pid=pg_backend_pid()");
  if(q.rows?.length!==1||q.rows[0]?.owned!==true)throw Error('Managed desktop database gate and writer unavailable.');
  return true;
 };
 const snapshot=()=>managedSnapshot(loc,project,version,false,intent);
 await check();
 const binding=snapshot();
 const files=terminalFiles(loc);
 const receipt=await inspectOperationalRelease(loc,check);
 if(!receipt||!same(receipt.release.project,project)||receipt.release.version!==version||receipt.release.serverDigest!==binding.serverDigest||receipt.databaseBindingDigest!==binding.databaseBindingDigest||receipt.runtimeConfigDigest!==binding.configurationDigest||!isDeepStrictEqual(receipt.database,binding.database)||!hex(receipt.release.digest)||!hex(receipt.journal.revision))throw Error('Managed desktop operational receipt differs.');
 await verifyDesktopSessionDatabase(client,binding);
 if(!isDeepStrictEqual(snapshot(),binding))throw Error('Managed desktop binding changed.');
 await check();
 if(!isDeepStrictEqual(files,terminalFiles(loc)))throw Error('Terminal journal changed.');
 const result=Object.freeze({...binding,database:Object.freeze({...binding.database}),releaseDigest:receipt.release.digest,terminalRevision:receipt.journal.revision});
 if(!intent)issued.set(result,{binding,files});
 return result;
}

// A stale instance alone is not enough. Only a matching durable checkpoint
// recording settled activity from this exact release can qualify for review.
export async function inspectManagedDesktopRestartCheckpoint(client,loc,project,version){
 const evidence=await readManagedEvidence(client,loc,project,version);
 if(!['idle','drained'].includes(evidence.phase)||hasRetainedDesktopCommitIntent(loc.control))throw Error('Managed desktop session remains unsettled.');
 return evidence;
}
export async function observeManagedCheckout(client,loc,project,version,intent){
 const evidence=await readManagedEvidence(client,loc,project,version,intent);
 if(evidence.phase!=='busy'||(!evidence.checkout&&!evidence.operation))throw Error('No recoverable managed checkout.');
 return Object.freeze({...evidence,startupAllowed:false,recoveryAllowed:false});
}
async function readManagedEvidence(client,loc,project,version,intent=undefined){
 const binding=await captureUnderGate(client,loc,project,version,intent);
 const record=readDesktopEvidence(path.join(loc.control,'instance.json'),8192),r=parseDesktopEvidence(record);
 if(r?.schema!==1||!same(r.project,project)||!Number.isSafeInteger(r.pid)||r.pid<1||typeof r.startedUtc!=='string'||!/^[1-9]\d{0,18}$/.test(r.startedUtc))throw Error('Invalid managed desktop instance.');
 const name=restartCheckpointName(loc.control,r.pipe),saved=readDesktopEvidence(path.join(loc.control,name)),p=parseDesktopEvidence(saved);
 const {schema,kind,pid,pipe,sequence,phase,activationAllowed,checkout,operation,...actual}=p;
 if(Object.hasOwn(p,'operation')&&(!operation||phase!=='busy'||Object.hasOwn(p,'checkout')))throw Error('Unexpected operation marker.');
 if(Object.hasOwn(p,'checkout')&&phase!=='busy')throw Error('Unexpected checkout marker.');
 if(schema!==1||kind!=='windows-desktop-session-checkpoint'||pid!==r.pid||pipe!==r.pipe||!Number.isSafeInteger(sequence)||sequence<2||activationAllowed!==false||!isDeepStrictEqual(actual,binding))throw Error('Managed desktop checkpoint does not prove settlement.');
 return Object.freeze({binding,recordDigest:record.digest,checkpointDigest:saved.digest,checkpointName:name,pid:r.pid,startedUtc:r.startedUtc,phase,...(operation?{operation,pipe}:{}),...(checkout?{checkout,pipe}:{})});
}

// A busy checkpoint can be compared, never passed to the idle restart path.
export async function compareHeldDesktopBinding(loc,binding,check){
 const {releaseDigest,terminalRevision,...snapshot}=binding;
 const verify=()=>{
  if(!hex(releaseDigest)||!hex(terminalRevision)||
     !isDeepStrictEqual(snapshot,managedSnapshot(loc,binding.project,binding.version,false)))
   throw Error('Installed release no longer matches the held desktop session.');
 };
 verify();
 await compareHeldRelease(loc,binding,check);
 verify();
 return true;
}
