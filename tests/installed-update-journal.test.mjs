import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile,appendFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openInstalledUpdateJournal} from '../scripts/installed-update-journal.mjs';
import {coordinateInstalledUpdate} from '../scripts/installed-update-coordinator.mjs';
const binding={schema:1,id:'d'.repeat(32),previous:'a'.repeat(64),candidate:'b'.repeat(64),backup:'c'.repeat(64)};
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'ars-update-journal-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 let active=true;
 const protection=async()=>active;
 const journal=await openInstalledUpdateJournal(root,protection);
 await journal.initialize(binding,'PREPARE VERIFIED UPDATE JOURNAL');
 return {root,journal,protection,lose:()=>{active=false;}};
}
test('durable journal rejects stale revisions, duplicate preparation and invalid terminal transitions',async t=>{
 const f=await fixture(t),j=f.journal;
 const initial=await j.readJournal();
 await assert.rejects(j.initialize(binding,'PREPARE VERIFIED UPDATE JOURNAL'),/already exists/);
 await assert.rejects(j.appendJournal(initial,{...initial,phase:'completed'}),/invalid/);
 await j.appendJournal(initial,{...initial,phase:'switching'});
 await assert.rejects(j.appendJournal(initial,{...initial,phase:'switching'}),/Stale/);
 const resumed=await openInstalledUpdateJournal(f.root,f.protection);
 const current=await resumed.readJournal();
 assert.equal(current.phase,'switching');assert.notEqual(current.revision,initial.revision);
 await resumed.appendJournal(current,{...current,phase:'candidate-selected'});
 const selected=await resumed.readJournal();
 await resumed.appendJournal(selected,{...selected,phase:'candidate-ready'});
 const ready=await resumed.readJournal();
 await resumed.appendJournal(ready,{...ready,phase:'committing'});
 const committing=await resumed.readJournal();
 await assert.rejects(resumed.appendJournal(committing,{...committing,phase:'rolled-back'}),/invalid/);
 await resumed.appendJournal(committing,{...committing,phase:'completed'});
 assert.equal((await resumed.readJournal()).phase,'completed');
});
test('partial records and modified chain block recovery without rewriting evidence',async t=>{
 const f=await fixture(t),j=f.journal;
 const initial=await j.readJournal();
 await j.appendJournal(initial,{...initial,phase:'switching'});
 const first=join(f.root,'update-stage-0001.json');
 await appendFile(first,' ');
 await assert.rejects(j.readJournal(),/chain/);
 const second=join(f.root,'update-stage-0002.json');
 const saved=await readFile(second);
 await writeFile(join(f.root,'update-stage-0003.json'),'{');
 await assert.rejects(j.readJournal());
 assert.deepEqual(await readFile(second),saved);
});
test('journal refuses mutation after loss of protected scope',async t=>{
 const f=await fixture(t);
 const initial=await f.journal.readJournal();f.lose();
 await assert.rejects(f.journal.appendJournal(initial,{...initial,phase:'switching'}),/protection unavailable/);
});
test('shared coordinator recovers persisted interrupted update using fresh journal instance',async t=>{
 const f=await fixture(t);
 const initial=await f.journal.readJournal();
 await f.journal.appendJournal(initial,{...initial,phase:'switching'});
 const j=await openInstalledUpdateJournal(f.root,f.protection);
 let pointer=binding.candidate,running=null;
 const events=[];
 const adapter={
  ...j,
  async withProtection(fn){return fn({signal:new AbortController().signal,assertActive:f.protection});},
  verifyBackup:f.protection,verifyReleases:f.protection,
  async selectedDigest(){return pointer;},
  async stopAndVerify(){running=null;events.push('stop');return true;},
  async selectRelease(from,to){assert.equal(pointer,from);assert.equal(running,null);pointer=to;return true;},
  async startProtected(target){assert.equal(pointer,target);running=target;events.push(target);return {digest:target,pid:123};},
  async verifyReadiness(receipt){return receipt.digest===running;},
  async commitOperational(receipt,before,phase){assert.equal(receipt.digest,running);return j.appendJournal(before,{...before,phase});}
 };
 assert.deepEqual(await coordinateInstalledUpdate(adapter,{confirmation:'INSTALL VERIFIED UPDATE',recover:true}),{status:'rolled-back',digest:binding.previous});
 assert.deepEqual(events,['stop',binding.previous]);
 assert.equal((await j.readJournal()).phase,'rolled-back');
});

test('journal preparation rechecks protection after inventory before creating evidence',async t=>{
 const root=await mkdtemp(join(tmpdir(),'ars-update-journal-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 let checks=0;
 const journal=await openInstalledUpdateJournal(root,async()=>++checks<2);
 await assert.rejects(journal.initialize(binding,'PREPARE VERIFIED UPDATE JOURNAL'),/protection unavailable/);
 await assert.rejects(readFile(join(root,'update-stage-0001.json')), {code:'ENOENT'});
});
test('journal advancement rechecks protection after final chain inspection before creating evidence',async t=>{
 const f=await fixture(t);
 const initial=await f.journal.readJournal();
 let checks=0;
 const journal=await openInstalledUpdateJournal(f.root,async()=>++checks<4);
 await assert.rejects(journal.appendJournal(initial,{...initial,phase:'switching'}),/protection unavailable/);
 await assert.rejects(readFile(join(f.root,'update-stage-0002.json')), {code:'ENOENT'});
 assert.deepEqual(await f.journal.readJournal(),initial);
});
