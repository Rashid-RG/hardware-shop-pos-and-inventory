import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {prepareInstalledStartupHold,recordInstalledStartupAttempt,captureInstalledStartupEvidence} from '../scripts/installed-startup-evidence.mjs';
import {openInstalledUpdateJournal} from '../scripts/installed-update-journal.mjs';
const intent={schema:1,id:'d'.repeat(32),previous:'a'.repeat(64),candidate:'b'.repeat(64)},backup='c'.repeat(64),serverDigest='e'.repeat(64);
async function fixture(t){
 const state=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ars-startup-evidence-')));t.after(()=>fs.rmSync(state,{recursive:true,force:true}));
 const loc={state,control:state,runtime:path.join(state,'runtime'),platform:'win32'};
 // Use Windows-shaped evidence on both test platforms, without touching a real installation.
 fs.mkdirSync(loc.runtime);fs.writeFileSync(path.join(loc.runtime,'.env.local'),'fixture');
 for(const n of ['maintenance.json','maintenance-shutdown.json'])fs.writeFileSync(path.join(state,n),'fixture');
 fs.writeFileSync(path.join(state,'database-binding.json'),JSON.stringify({schema:1,activationAllowed:false,database:'hardware_pos_ars',databaseOid:'12345',systemIdentifier:'1234567890123456789',port:5433,volume:'ars-windows-pilot_pilot_pgdata'}));
 prepareInstalledStartupHold(loc,intent,'INSTALL VERIFIED UPDATE');
 const project=path.join(state,'prepared-releases','1.2.3');fs.mkdirSync(project,{recursive:true});
 fs.writeFileSync(path.join(state,'installed-selected-release.json'),JSON.stringify({schema:1,kind:'installed-release-pointer',project,version:'1.2.3',digest:intent.candidate,serverDigest,activationAllowed:false}));
 const journalPath=path.join(state,'installed-update-recovery',intent.id,'journal');fs.mkdirSync(journalPath,{recursive:true});
 const scope={owner:{pid:100,started:'owner'},signal:new AbortController().signal,assertActive:async()=>true};
 const store=await openInstalledUpdateJournal(journalPath,scope.assertActive);let j=await store.initialize({...intent,backup},'PREPARE VERIFIED UPDATE JOURNAL');
 for(const phase of ['switching','candidate-selected']){await store.appendJournal(j,{...j,phase});j=await store.readJournal();}
 const args={scope,journal:j,project,version:'1.2.3',serverDigest,releaseDigest:intent.candidate,attempt:'candidate',verifyRelease:async()=>true};
 const request={id:intent.id,attempt:'candidate',revision:j.revision,project,runtime:loc.runtime,version:'1.2.3',serverDigest};
 return {loc,args,request,store};
}
test('selected durable attempt binds the exact installed context and fails closed on changed hold',async t=>{
 const f=await fixture(t);await recordInstalledStartupAttempt(f.loc,f.args);const e=captureInstalledStartupEvidence(f.loc,f.request);assert.equal(e.assertCurrent(),true);
 fs.appendFileSync(path.join(f.loc.state,'maintenance.json'),'changed');assert.throws(()=>e.assertCurrent(),/binding mismatch/);
});
test('attempt is not granted by an environment flag, wrong release or unrelated incident',async t=>{
 const f=await fixture(t);assert.throws(()=>captureInstalledStartupEvidence(f.loc,f.request));
 await assert.rejects(recordInstalledStartupAttempt(f.loc,{...f.args,verifyRelease:async()=>false}),/Unverified/);
 await recordInstalledStartupAttempt(f.loc,f.args);
 assert.throws(()=>captureInstalledStartupEvidence(f.loc,{...f.request,serverDigest:'f'.repeat(64)}),/context mismatch/);
 fs.writeFileSync(path.join(f.loc.state,'repair-interrupted.json'),'partial');
 assert.throws(()=>captureInstalledStartupEvidence(f.loc,f.request),/Unrelated recovery evidence/);
});

test('repeated rollback attempts preserve earlier authorization and bind a new journal revision',async t=>{
 const f=await fixture(t);
 const oldProject=path.join(f.loc.state,'old');fs.mkdirSync(oldProject);
 const pointer=path.join(f.loc.state,'installed-selected-release.json');
 fs.writeFileSync(pointer,JSON.stringify({schema:1,kind:'installed-release-pointer',project:oldProject,version:'1.0.0',digest:intent.previous,serverDigest,activationAllowed:false}));
 let j=f.args.journal;
 async function advance(phase){await f.store.appendJournal(j,{...j,phase});j=await f.store.readJournal();}
 await advance('rollback-required');await advance('previous-selected');
 const args={...f.args,journal:j,project:oldProject,version:'1.0.0',releaseDigest:intent.previous,attempt:'previous'};
 const request={...f.request,project:oldProject,version:'1.0.0',attempt:'previous',revision:j.revision};
 await recordInstalledStartupAttempt(f.loc,args);
 const folder=path.join(f.loc.state,'installed-update-recovery',intent.id),first=path.join(folder,'protected-previous-'+j.revision+'.json');
 const bytes=fs.readFileSync(first);
 const prior=captureInstalledStartupEvidence(f.loc,request);
 await assert.rejects(recordInstalledStartupAttempt(f.loc,args),/EEXIST/);
 await advance('rollback-required');await advance('previous-selected');
 const retry={...args,journal:j,scope:{...args.scope,owner:{pid:200,started:'new-owner'}}};
 await recordInstalledStartupAttempt(f.loc,retry);
 const current=captureInstalledStartupEvidence(f.loc,{...request,revision:j.revision});
 assert.equal(current.record.owner.pid,200);
 assert.deepEqual(fs.readFileSync(first),bytes);
 await assert.rejects(prior.verifySelectedJournal(async()=>true),/journal changed/);
 assert.equal(await current.verifySelectedJournal(async()=>true),true);
 assert.throws(()=>captureInstalledStartupEvidence(f.loc,{...request,revision:'../escape'}),/revision required/);
});
