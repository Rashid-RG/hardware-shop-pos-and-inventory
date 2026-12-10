import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {inspectInstalledRecovery,classifyRecoveryPhase} from '../scripts/installed-recovery-review.mjs';
import {openInstalledUpdateJournal} from '../scripts/installed-update-journal.mjs';
const id='a'.repeat(32),previous='b'.repeat(64),candidate='c'.repeat(64),db={database:'hardware_pos_ars',databaseOid:'12345',systemIdentifier:'1234567890123456789'};
const check=async()=>true;
async function fixture(t){
 const state=await realpath(await mkdtemp(join(tmpdir(),'ars-recovery-review-')));t.after(()=>rm(state,{recursive:true,force:true}));
 const runtime=join(state,'runtime'),folder=join(state,'installed-update-recovery',id),journalPath=join(folder,'journal');
 await mkdir(runtime);await mkdir(journalPath,{recursive:true});await mkdir(join(folder,'final-backup'));
 const hold={schema:1,kind:'installed-update-pending',id,previous,candidate,activationAllowed:false};
 const holdPath=join(state,'installed-update-pending.json');
 await writeFile(holdPath,JSON.stringify(hold));
 await writeFile(join(state,'database-binding.json'),JSON.stringify({...db,activationAllowed:false}));
 const saved={schema:1,id,previous:{project:join(state,'old'),version:'1.0.0',digest:previous,serverDigest:'d'.repeat(64)},candidate:{project:join(state,'staged-releases','2.0.0'),version:'2.0.0',digest:candidate,serverDigest:'e'.repeat(64)},database:db,activationAllowed:false};
 await writeFile(join(folder,'orchestration.json'),JSON.stringify(saved));
 const backup=JSON.stringify({schema:1,kind:'installed-final-stopped-backup',id,previous,candidate,database:db,quiesced:true,activationAllowed:false});
 await writeFile(join(folder,'final-backup','final-backup.json'),backup);
 const binding={schema:1,id,previous,candidate,backup:createHash('sha256').update(backup).digest('hex')};
 return {loc:{platform:'linux',state,control:state,runtime},folder,journalPath,holdPath,binding};
}
test('classifies only precommit switch phases as rollback review',()=>{
 for(const phase of ['switching','candidate-selected','candidate-ready','rollback-required','previous-selected','previous-ready'])assert.equal(classifyRecoveryPhase(phase,false),'protected-rollback-review');
 for(const phase of ['committing','manual-recovery-required','completed','rolled-back'])assert.equal(classifyRecoveryPhase(phase,false),'manual-review');
 assert.equal(classifyRecoveryPhase('completed',true),'restart-closure-review');
 assert.equal(classifyRecoveryPhase('empty',false),'preparation-interrupted');
});
test('retained hold without journal remains read-only and does not authorize restart',async t=>{
 const f=await fixture(t);const before=await readFile(f.holdPath);
 const r=await inspectInstalledRecovery(f.loc,check);
 assert.equal(r.state,'preparation-interrupted');assert.equal(r.recoveryAuthorized,false);assert.equal(r.operationalReady,false);
 assert.deepEqual(await readFile(f.holdPath),before);
});
test('bound journal and exact backup receipt identify interrupted switch',async t=>{
 const f=await fixture(t),store=await openInstalledUpdateJournal(f.journalPath,check);
 const j=await store.initialize(f.binding,'PREPARE VERIFIED UPDATE JOURNAL');
 await store.appendJournal(j,{...j,phase:'switching'});
 const r=await inspectInstalledRecovery(f.loc,check);
 assert.equal(r.state,'protected-rollback-review');assert.equal(r.backupReceiptMatched,true);assert.equal(r.fullBackupVerified,false);assert.equal(r.processExitVerified,false);
 await writeFile(join(f.folder,'final-backup','final-backup.json'),'{}');
 await assert.rejects(inspectInstalledRecovery(f.loc,check),/backup receipt mismatch/);
});
test('unrelated incident and missing mutex cannot authorize recovery',async t=>{
 const f=await fixture(t);
 await assert.rejects(inspectInstalledRecovery(f.loc,async()=>false),/mutex unavailable/);
 await writeFile(join(f.loc.runtime,'.ars-writer-loss.json'),'{}');
 assert.equal((await inspectInstalledRecovery(f.loc,check)).state,'manual-review');
});

test('verified prepared journal is classified for protected previous-version recovery',async t=>{
 const f=await fixture(t),store=await openInstalledUpdateJournal(f.journalPath,check);
 await store.initialize(f.binding,'PREPARE VERIFIED UPDATE JOURNAL');
 const report=await inspectInstalledRecovery(f.loc,check);
 assert.equal(report.state,'protected-rollback-review');
 assert.equal(report.phase,'prepared');
 assert.equal(report.recoveryAuthorized,false);
});

test('migration recovery reports exact retained toolkit without granting authority',async t=>{
 const f=await fixture(t),p=join(f.folder,'orchestration.json'),s=JSON.parse(await readFile(p,'utf8'));
 f.loc.platform='win32';
 s.previous.version='1.0.12';s.candidate.version='1.0.15';s.candidate.project=join(f.loc.state,'prepared-releases','1.0.15');
 s.migrationBinding={schema:1,kind:'windows-coordinator-migration-transaction',originalVersion:s.previous.version,candidateVersion:s.candidate.version,previousDigest:s.previous.digest,candidateDigest:s.candidate.digest,candidateServerDigest:s.candidate.serverDigest,candidateArchiveDigest:'1'.repeat(64),sourceCommit:'2'.repeat(40),payloadDigest:'3'.repeat(64),supportManifestDigest:'4'.repeat(64),activationAllowed:false};
 await writeFile(p,JSON.stringify(s));
 const store=await openInstalledUpdateJournal(f.journalPath,check);await store.initialize(f.binding,'PREPARE VERIFIED UPDATE JOURNAL');
 const result=await inspectInstalledRecovery(f.loc,check,{includeBinding:true});
 assert.equal(result.migrationToolkitRequired,true);assert.deepEqual(result.binding.migrationBinding,s.migrationBinding);assert.equal(result.recoveryAuthorized,false);
 s.migrationBinding.activationAllowed=true;await writeFile(p,JSON.stringify(s));await assert.rejects(inspectInstalledRecovery(f.loc,check),/Invalid migration transaction binding/);
});
