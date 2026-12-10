// Read-only recovery discovery. A journal classification is NOT authority
// to restart a service, reverse a pointer, remove a hold or restore data.
import {lstat,realpath,open,readdir} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {openInstalledUpdateJournal} from './installed-update-journal.mjs';
import {inspectEmptyPreparation} from './installed-preparation-recovery.mjs';
import {validateMigrationTransactionBinding} from './windows-coordinator-migration-transaction-binding.mjs';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const idOk=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const samePath=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
const equal=(a,b,keys)=>!!a&&!!b&&keys.every(k=>a[k]===b[k]);
const release=r=>r&&typeof r.project==='string'&&isAbsolute(r.project)&&typeof r.version==='string'&&/^[0-9]+\.[0-9]+\.[0-9]+$/.test(r.version)&&hex(r.digest)&&hex(r.serverDigest);
const bindingKeys=['id','previous','candidate'];
const journalKeys=[...bindingKeys,'backup','phase','revision','sequence','prior'];
const descriptorKeys=['project','version','digest','serverDigest'];
const dbKeys=['database','databaseOid','systemIdentifier'];
const recoverable=new Set(['switching','candidate-selected','candidate-ready','rollback-required','previous-selected','previous-ready']);
const terminal=new Set(['completed','rolled-back']);
const hash=b=>createHash('sha256').update(b).digest('hex');
const blockers=/^(?:activation\.json|handoff-pending\.json|runtime-switch-intent\.json|runtime-switch-journal\.json|runtime-active\.json|release-selection\.json|repair-interrupted\.json|runtime-activation-interrupted\.json|runtime-previous\.json|runtime-failed-candidate\.json|switch-journal\.json|runtime-migration-interrupted\.json|runtime-switch-pending-.*|journal-history-.*|handoff-stage-.*|handoff-closure.*)$/i;
async function exists(p){try{await lstat(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
async function directory(p){if(!isAbsolute(p)||!samePath(await realpath(p),p)||!(await lstat(p)).isDirectory())throw Error('Invalid recovery directory.');}
async function snapshot(p,limit=65536){
 const st=await lstat(p);
 if(!st.isFile()||st.size<1||st.size>limit||!samePath(await realpath(p),p))throw Error('Invalid recovery evidence file.');
 const f=await open(p,'r');
 try{
  const raw=await f.readFile();
  if(raw.length!==st.size||[await f.stat(),await lstat(p)].some(a=>['dev','ino','size','mtimeMs','ctimeMs'].some(k=>a[k]!==st[k])))throw Error('Recovery evidence changed.');
  return {raw,value:JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''))};
 }finally{await f.close();}
}
export function classifyRecoveryPhase(phase,hasCold){
 if(phase==='empty')return hasCold?'manual-review':'preparation-interrupted';
 if(phase==='prepared')return hasCold?'manual-review':'protected-rollback-review';
 if(recoverable.has(phase))return hasCold?'manual-review':'protected-rollback-review';
 if(terminal.has(phase))return hasCold?'restart-closure-review':'manual-review';
 return 'manual-review';
}
export async function inspectInstalledRecovery(loc,assertMutex,{includeBinding=false}={}){
 if(!loc||!['win32','linux'].includes(loc.platform)||typeof assertMutex!=='function')throw Error('Native recovery review required.');
 const check=async()=>{if(await assertMutex()!==true)throw Error('Native recovery mutex unavailable.');return true;};
 await check();for(const p of [loc.state,loc.control,loc.runtime])await directory(p);
 const base={schema:1,kind:'installed-recovery-review',activationAllowed:false,recoveryAuthorized:false,operationalReady:false};
 const report=(state,extra={})=>Object.freeze({...base,state,...extra});
 const names=await readdir(loc.control);
 if(names.some(n=>blockers.test(n))||await exists(join(loc.runtime,'.ars-writer-loss.json')))return report('manual-review',{reason:'unrelated-recovery-evidence'});
 const holdPath=join(loc.control,'installed-update-pending.json'),published=join(loc.control,'installed-operational-release.json');
 const hasHold=await exists(holdPath),hasPublished=await exists(published);
 if(!hasHold){
  const maintenance=loc.platform==='win32'?['maintenance.json','maintenance-shutdown.json']:['maintenance-hold.json'];
  if(maintenance.some(n=>names.includes(n)))return report('manual-review',{reason:'unbound-maintenance'});
  if(!hasPublished){
   if(loc.platform==='win32'&&names.includes('installed-selected-release.json'))return report('manual-review',{reason:'unbound-selection'});
   await check();return report('no-pending-update');
  }
  // A published cold-restart receipt by itself cannot prove billing has
  // started or that a restart failed. Do not automatically replay it.
  const p=await snapshot(published);
  if(p.value?.kind!=='installed-cold-restart-authorization'||!idOk(p.value.id)||p.value.activationAllowed!==false)throw Error('Invalid published restart evidence.');
  const folder=join(loc.state,'installed-update-recovery',p.value.id);
  await directory(folder);
  if(!(await snapshot(join(folder,'cold-restart.json'))).raw.equals(p.raw))throw Error('Published restart evidence differs.');
  const journal=await (await openInstalledUpdateJournal(join(folder,'journal'),check)).readJournal();
  if(!terminal.has(journal.phase)||!equal(journal,p.value.journal,journalKeys)||!release(p.value.release)||p.value.release.digest!==(journal.phase==='completed'?journal.candidate:journal.previous))throw Error('Published restart journal mismatch.');
  await check();
  return report('published-restart-review',{id:p.value.id,phase:journal.phase,version:p.value.release.version,reason:'operational-readiness-not-observed'});
 }
 const hold=await snapshot(holdPath),h=hold.value;
 if(h?.schema!==1||h.kind!=='installed-update-pending'||h.activationAllowed!==false||!idOk(h.id)||!hex(h.previous)||!hex(h.candidate)||h.previous===h.candidate)throw Error('Invalid installed update hold.');
 const folder=join(loc.state,'installed-update-recovery',h.id),journalPath=join(folder,'journal');
 await directory(folder);await directory(journalPath);
 const saved=await snapshot(join(folder,'orchestration.json')),s=saved.value;
 if(s.schema!==1||s.id!==h.id||s.activationAllowed!==false||!release(s.previous)||!release(s.candidate)||s.previous.digest!==h.previous||s.candidate.digest!==h.candidate||!samePath(s.candidate.project,join(loc.state,loc.platform==='win32'?'prepared-releases':'staged-releases',s.candidate.version))||s.database?.database!=='hardware_pos_ars'||!/^[0-9]{1,10}$/.test(s.database.databaseOid)||!/^[0-9]{1,20}$/.test(s.database.systemIdentifier))throw Error('Recovery orchestration binding mismatch.');
 const migration=validateMigrationTransactionBinding(s.migrationBinding,{platform:loc.platform,previous:s.previous,candidate:s.candidate});
 const db=await snapshot(join(loc.control,'database-binding.json'));
 if(!equal(db.value,s.database,dbKeys)||db.value.activationAllowed!==false)throw Error('Recovery database binding mismatch.');
 const entries=await readdir(journalPath),coldPath=join(folder,'cold-restart.json'),hasCold=await exists(coldPath);
 let j,phase='empty',cold,backup;
 if(entries.length){
  j=await (await openInstalledUpdateJournal(journalPath,check)).readJournal();
  if(!equal(j,h,bindingKeys))throw Error('Recovery journal binding mismatch.');
  phase=j.phase;
  backup=await snapshot(join(folder,'final-backup','final-backup.json'),16*1024*1024);
  if(hash(backup.raw)!==j.backup||backup.value.schema!==1||backup.value.kind!=='installed-final-stopped-backup'||!equal(backup.value.database,s.database,dbKeys)||!equal(backup.value,h,bindingKeys)||backup.value.quiesced!==true||backup.value.activationAllowed!==false)throw Error('Recovery final backup receipt mismatch.');
 }
 if(hasCold){
  cold=await snapshot(coldPath);const c=cold.value;
  if(!j||!terminal.has(j.phase)||c.schema!==1||c.kind!=='installed-cold-restart-authorization'||c.id!==h.id||c.activationAllowed!==false||!equal(c.journal,j,journalKeys)||!equal(c.release,j.phase==='completed'?s.candidate:s.previous,descriptorKeys)||!equal(c.database,s.database,dbKeys)||c.holdDigest!==hash(hold.raw)||c.protectedChildStopped!==true||c.writerReclaimed!==true)throw Error('Recovery cold restart receipt mismatch.');
 }
 await check();
 for(const [path,original,limit] of [[holdPath,hold],[join(folder,'orchestration.json'),saved],[join(loc.control,'database-binding.json'),db],...(cold?[[coldPath,cold]]:[]),...(backup?[[join(folder,'final-backup','final-backup.json'),backup,16*1024*1024]]:[])]){
  if(!(await snapshot(path,limit)).raw.equals(original.raw))throw Error('Recovery evidence changed during review.');
 }
 if(j){
  const again=await (await openInstalledUpdateJournal(journalPath,check)).readJournal();
  if(!equal(again,j,journalKeys))throw Error('Recovery journal changed.');
 }else if((await readdir(journalPath)).length)throw Error('Recovery journal appeared during review.');
 if(await exists(coldPath)!==hasCold)throw Error('Recovery restart evidence changed.');
 await check();
 const state=phase==='empty'&&!hasCold&&await inspectEmptyPreparation(loc,folder)?'preparation-retry-review':classifyRecoveryPhase(phase,hasCold);
 await check();
 return report(state,{id:h.id,phase,previousVersion:s.previous.version,candidateVersion:s.candidate.version,backupReceiptMatched:!!backup,migrationToolkitRequired:!!migration,fullBackupVerified:false,processExitVerified:false,...(includeBinding?{binding:Object.freeze({id:h.id,previous:Object.freeze({...s.previous}),candidate:Object.freeze({...s.candidate}),database:Object.freeze({...s.database}),journalRevision:j?.revision??null,holdDigest:hash(hold.raw),...(migration?{migrationBinding:migration}:{})})}:{})});
}
