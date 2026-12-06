import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openInstalledUpdateJournal} from '../scripts/installed-update-journal.mjs';
import {runProtectedInstalledUpdate} from '../scripts/installed-update-transaction.mjs';
const binding={schema:1,id:'d'.repeat(32),previous:'a'.repeat(64),candidate:'b'.repeat(64),backup:'c'.repeat(64)};
const confirmation='INSTALL VERIFIED UPDATE';
async function fixture(t){
 const archivePath=await mkdtemp(join(tmpdir(),'ars-installed-entry-'));
 t.after(()=>rm(archivePath,{recursive:true,force:true}));
 let mutex=false,stops=0;
 const platform={
  async withMutex(fn){mutex=true;try{return await fn();}finally{mutex=false;}},
  async assertMutex(){return mutex;},async assertMaintenanceHold(b){return mutex&&b.id===binding.id;},
  async quiesceExisting(){stops++;return false;},
  async authenticateChild(){assert.fail('unexpected authentication');},async verifyChildStopped(){assert.fail('unexpected child');},
  async verifyBackup(){assert.fail('unexpected backup');},async verifyReleases(){assert.fail('unexpected releases');},
  async selectedDigest(){assert.fail('unexpected selection');},async stopAndVerify(){assert.fail('unexpected stop');},
  async selectRelease(){assert.fail('unexpected switch');},async startProtected(){assert.fail('unexpected startup');},
  async verifyReadiness(){assert.fail('unexpected readiness');},async verifyCommitReadiness(){assert.fail('unexpected commit readiness');},async stopProtectedChild(){assert.fail('unexpected child shutdown');},async stopFailedChild(){assert.fail('unexpected failed child shutdown');}
 };
 const args={archivePath,platform,binding,confirmation,client:{connect(){},end(){},query(){},on(){},off(){}},expected:{database:'hardware_pos_ci',databaseOid:'12345',systemIdentifier:'1234567890123456789'}};
 platform.createFinalBackup=async()=>assert.fail('unexpected backup creation');
 const journal=await openInstalledUpdateJournal(archivePath,async()=>true);
 await journal.initialize(binding,'PREPARE VERIFIED UPDATE JOURNAL');
 return {args,journal,stops:()=>stops};
}
test('unapproved, ambiguous or mismatched recovery never quiesces an installed writer',async t=>{
 const f=await fixture(t);
 await assert.rejects(runProtectedInstalledUpdate({...f.args,confirmation:'no'}),/authorization/);
 await assert.rejects(runProtectedInstalledUpdate({...f.args,recover:true,prepare:true}),/authorization/);
 await assert.rejects(runProtectedInstalledUpdate({...f.args,binding:{...binding,candidate:'e'.repeat(64)}}),/binding mismatch/);
 await assert.rejects(runProtectedInstalledUpdate({...f.args,recover:true}),/authenticated review/);
 await assert.rejects(runProtectedInstalledUpdate({...f.args,prepare:true}),/authorization/);
 const {backup,...intent}=binding;
 await assert.rejects(runProtectedInstalledUpdate({...f.args,binding:intent,prepare:true}),/archive must be empty/);
 assert.equal(f.stops(),0);
});
test('interrupted committing or terminal archive is never used for automatic shutdown or rollback',async t=>{
 const f=await fixture(t);
 for(const phase of ['switching','candidate-selected','candidate-ready','committing','completed']){
  const before=await f.journal.readJournal();
  await f.journal.appendJournal(before,{...before,phase});
  if(['committing','completed'].includes(phase)){
   await assert.rejects(runProtectedInstalledUpdate({...f.args,recover:true}),/authenticated review/);
   await assert.rejects(runProtectedInstalledUpdate(f.args),/authenticated review/);
  }
 }
 assert.equal(f.stops(),0);
});
test('failed graceful quiescence preserves the prepared journal and does not acquire or switch',async t=>{
 const f=await fixture(t);
 const before=await f.journal.readJournal();
 await assert.rejects(runProtectedInstalledUpdate(f.args),/shutdown unconfirmed/);
 assert.equal(f.stops(),1);
 assert.deepEqual(await f.journal.readJournal(),before);
});
test('lost platform mutex or durable hold prevents shutdown',async t=>{
 const f=await fixture(t);
 f.args.platform.assertMutex=async()=>false;
 await assert.rejects(runProtectedInstalledUpdate(f.args),/mutex unavailable/);
 f.args.platform.assertMutex=async()=>true;f.args.platform.assertMaintenanceHold=async()=>false;
 await assert.rejects(runProtectedInstalledUpdate(f.args),/maintenance hold unavailable/);
 assert.equal(f.stops(),0);
});

test('invalid database adapter is rejected before stopping the existing application',async t=>{
 const f=await fixture(t);
 await assert.rejects(runProtectedInstalledUpdate({...f.args,client:null}),/dedicated database connection/);
 assert.equal(f.stops(),0);
});

test('legacy platform commit callback cannot substitute for authenticated terminal readiness',async t=>{
 const f=await fixture(t);delete f.args.platform.verifyCommitReadiness;
 f.args.platform.commitOperational=async()=>true;
 await assert.rejects(runProtectedInstalledUpdate(f.args),/Trusted installed update platform adapter required/);
 assert.equal(f.stops(),0);
});

test('prepared recovery requires separate approval and still refuses failed quiescence',async t=>{
 const f=await fixture(t);
 const before=await f.journal.readJournal();
 await assert.rejects(runProtectedInstalledUpdate({...f.args,recover:true,recoverPrepared:true}),/shutdown unconfirmed/);
 assert.equal(f.stops(),1);
 assert.deepEqual(await f.journal.readJournal(),before);
});
