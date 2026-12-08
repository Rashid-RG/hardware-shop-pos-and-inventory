// Private Windows cloud recovery readiness evidence. Does not reopen a database,
// launch a child, clear a hold or authorize operational business traffic.
import fs from 'node:fs';
import {join,isAbsolute} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {readBoundFile} from './windows-final-backup-binding.mjs';
import {readWindowsCloudRecoveryEvidence} from './windows-cloud-recovery-hold.mjs';
import {inspectCloudCutoverJournal} from './cloud-recovery-cutover-rehearsal.mjs';
import {buildDigest} from './windows-repair-build-switch.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const hash=b=>createHash('sha256').update(b).digest('hex');
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
const parse=b=>JSON.parse(b.toString('utf8').replace(/^\uFEFF/,''));
const snapshot=p=>{const raw=readBoundFile(p,65536);return {raw,digest:hash(raw)};};
const ownerValid=o=>Number.isSafeInteger(o?.pid)&&o.pid>0&&typeof o.started==='string'&&o.started.length>0&&o.started.length<=128;
const dbKeys=['database','databaseOid','systemIdentifier'];
const phases={'candidate-verified':'candidate','previous-verified':'previous'};
function observe(loc,recoveryId,project){
 if(loc?.platform!=='win32'||!isAbsolute(loc.state||'')||!same(loc.control,join(loc.state,'desktop-control'))||!same(loc.runtime,join(loc.state,'runtime'))||!isAbsolute(project||''))throw Error('Managed Windows cloud startup required.');
 const e=readWindowsCloudRecoveryEvidence(loc.state,recoveryId);
 const role=e.registrationSelection;
 if(!['candidate','previous'].includes(role))throw Error('Cloud registration selection incomplete.');
 const registered=parse(e.pair[role].registration);
 if(!same(registered.project,project)||!same(registered.runtime,loc.runtime))throw Error('Cloud startup project or runtime differs.');
 const names=fs.readdirSync(e.folder).filter(n=>/^cloud-cutover-/i.test(n)).sort();
 if(!names.length||names.length>16||names.some((n,i)=>n!=='cloud-cutover-'+String(i+1).padStart(4,'0')+'.json'))throw Error('Cloud startup journal incomplete.');
 const journal=Object.fromEntries(names.map(n=>[n,snapshot(join(e.folder,n)).digest]));
 const terminal=snapshot(join(e.folder,names.at(-1))),r=parse(terminal.raw);
 if(terminal.digest!==journal[names.at(-1)]||r.bindingDigest!==e.holdDigest||phases[r.phase]!==role||r.sequence!==names.length||r.startupAllowed!==false||r.operationalRecoveryAuthorized!==false)throw Error('Cloud startup selection not verified.');
 const transfer=snapshot(join(e.folder,'cloud-cluster-handoff.json')),t=parse(transfer.raw);
 if(t.schema!==1||t.kind!=='windows-cloud-cluster-handoff'||t.recoveryId!==recoveryId||t.holdDigest!==e.holdDigest||t.originalDatabaseOid!==e.handoff.originalDatabaseOid||t.candidateDatabaseOid!==e.handoff.candidateDatabaseOid||t.systemIdentifier!==e.handoff.systemIdentifier||t.connectionsDisabled!==true||t.originalPreserved!==true||t.startupAllowed!==false||t.operationalRecoveryAuthorized!==false)throw Error('Cloud startup transfer evidence differs.');
 const admission=snapshot(join(e.folder,'cloud-admission-'+terminal.digest+'.json')),admitted=parse(admission.raw);
 const selectedOid=role==='candidate'?e.handoff.candidateDatabaseOid:e.handoff.originalDatabaseOid;
 if(admitted.schema!==1||admitted.kind!=='windows-cloud-readiness-admission'||admitted.recoveryId!==recoveryId||admitted.direction!==role||admitted.holdDigest!==e.holdDigest||admitted.terminalDigest!==terminal.digest||admitted.databaseOid!==selectedOid||admitted.systemIdentifier!==e.handoff.systemIdentifier||admitted.startupAllowed!==false||admitted.operationalRecoveryAuthorized!==false||fs.existsSync(join(e.folder,'cloud-admission-closed-'+terminal.digest+'.json')))throw Error('Private cloud readiness admission unavailable.');
 const pkg=snapshot(join(project,'package.json')),version=parse(pkg.raw).version;
 if(typeof version!=='string'||!/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(version))throw Error('Cloud startup release version unavailable.');
 const binding=parse(e.pair[role].binding),database=Object.fromEntries(dbKeys.map(k=>[k,binding[k]]));
 return {folder:e.folder,role,version,database,holdDigest:e.holdDigest,terminalDigest:terminal.digest,sequence:names.length,evidence:{journal,transfer:transfer.digest,admission:admission.digest,package:pkg.digest,registration:hash(e.pair[role].registration),binding:hash(e.pair[role].binding),installation:e.pair.installationDigest}};
}
export function matchesCloudStartupAttempt(a,obs,{recoveryId,project,runtime,revision,version,serverDigest}={}){
 return a?.schema===1&&a.kind==='windows-cloud-protected-startup'&&a.recoveryId===recoveryId&&a.revision===revision&&hex(revision)&&a.role===obs.role&&a.version===obs.version&&a.version===version&&same(a.project,project)&&same(a.runtime,runtime)&&hex(a.releaseDigest)&&hex(a.serverDigest)&&a.serverDigest===serverDigest&&ownerValid(a.owner)&&isDeepStrictEqual(a.database,obs.database)&&a.holdDigest===obs.holdDigest&&a.terminalDigest===obs.terminalDigest&&isDeepStrictEqual(a.evidence,obs.evidence)&&a.activationAllowed===false&&a.businessTrafficAllowed===false&&a.operationalReady===false;
}
const attemptPath=(folder,revision)=>{if(!hex(revision))throw Error('Exact cloud startup attempt required.');return join(folder,'cloud-startup-attempt-'+revision+'.json');};
export function captureCloudStartupEvidence(loc,{recoveryId,revision,project,runtime,version,serverDigest}={}){
 const request={recoveryId,revision,project,runtime,version,serverDigest};
 const obs=observe(loc,recoveryId,project);
 if(!same(runtime,loc.runtime))throw Error('Cloud startup runtime differs.');
 const path=attemptPath(obs.folder,revision),saved=snapshot(path),record=parse(saved.raw);
 const assertCurrent=()=>{
  if(!matchesCloudStartupAttempt(record,observe(loc,recoveryId,project),request)||snapshot(path).digest!==saved.digest)throw Error('Cloud startup authorization changed.');
  return true;
 };
 assertCurrent();
 return Object.freeze({record:Object.freeze(record),assertCurrent,async verifySelectedJournal(assertProtected){
  assertCurrent();
  if(await assertProtected()!==true)throw Error('Cloud startup gate unavailable.');
  const journal=await inspectCloudCutoverJournal(obs.folder,obs.holdDigest);
  if(phases[journal.phase]!==obs.role||journal.previous!==obs.terminalDigest||journal.sequence!==obs.sequence||await buildDigest(join(project,'dist'))!==record.releaseDigest||await assertProtected()!==true)throw Error('Cloud startup journal or release differs.');
  assertCurrent();return true;
 }});
}
export async function recordCloudStartupAttempt(loc,{recoveryId,project,releaseDigest,serverDigest,scope,assertNative,verifyRelease}={}){
 if(process.platform!=='win32'||!hex(releaseDigest)||!hex(serverDigest)||!scope?.signal||!ownerValid(scope.owner)||typeof scope.assertActive!=='function'||typeof assertNative!=='function'||typeof verifyRelease!=='function')throw Error('Protected cloud startup attempt required.');
 const check=async()=>{scope.signal.throwIfAborted();if(await assertNative()!==true||await scope.assertActive()!==true)throw Error('Cloud startup protection unavailable.');scope.signal.throwIfAborted();};
 await check();
 const obs=observe(loc,recoveryId,project);
 if(scope.owner.database!==obs.database.database||scope.owner.databaseOid!==obs.database.databaseOid||await verifyRelease({project,version:obs.version,digest:releaseDigest,serverDigest})!==true||await buildDigest(join(project,'dist'))!==releaseDigest)throw Error('Cloud startup release or database binding differs.');
 const journal=await inspectCloudCutoverJournal(obs.folder,obs.holdDigest);
 if(journal.previous!==obs.terminalDigest||phases[journal.phase]!==obs.role)throw Error('Cloud startup journal differs.');
 // Never silently replace an interrupted attempt for this journal terminal.
 for(const name of fs.readdirSync(obs.folder).filter(n=>/^cloud-startup-attempt-/i.test(n))){
  const prior=parse(snapshot(join(obs.folder,name)).raw);
  if(prior.terminalDigest===obs.terminalDigest)throw Error('Prior cloud startup attempt requires protected review.');
 }
 const revision=randomBytes(32).toString('hex');
 const record={schema:1,kind:'windows-cloud-protected-startup',recoveryId,revision,role:obs.role,project,runtime:loc.runtime,version:obs.version,releaseDigest,serverDigest,owner:{pid:scope.owner.pid,started:scope.owner.started},database:obs.database,holdDigest:obs.holdDigest,terminalDigest:obs.terminalDigest,evidence:obs.evidence,activationAllowed:false,businessTrafficAllowed:false,operationalReady:false};
 await check();
 if(!isDeepStrictEqual(obs,observe(loc,recoveryId,project)))throw Error('Cloud startup evidence changed.');
 const fd=fs.openSync(attemptPath(obs.folder,revision),'wx',0o600);
 try{fs.writeFileSync(fd,JSON.stringify(record)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 const retained=captureCloudStartupEvidence(loc,{...record});
 await retained.verifySelectedJournal(async()=>{await check();return true;});
 return retained.record;
}
