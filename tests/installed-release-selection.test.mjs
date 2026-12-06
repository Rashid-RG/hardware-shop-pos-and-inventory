import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,symlink,rm,realpath,writeFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {createInstalledReleaseSelection,assertInstalledSelection} from '../scripts/installed-release-selection.mjs';
import {openInstalledUpdateJournal} from '../scripts/installed-update-journal.mjs';
const intent={schema:1,id:'d'.repeat(32),previous:'a'.repeat(64),candidate:'b'.repeat(64)},backup='c'.repeat(64);
async function fixture(t,platform){
 const state=await realpath(await mkdtemp(join(tmpdir(),'ars-release-selection-')));t.after(()=>rm(state,{recursive:true,force:true}));
 const loc={state,control:state,platform};
 const previous={project:join(state,'old'),version:'1.0.0',digest:intent.previous,serverDigest:'e'.repeat(64)};
 const candidate={project:join(state,platform==='win32'?'prepared-releases':'staged-releases','2.0.0'),version:'2.0.0',digest:intent.candidate,serverDigest:'f'.repeat(64)};
 const archiveRoot=join(state,'installed-update-recovery',intent.id),journalPath=join(archiveRoot,'journal');
 for(const dir of [previous.project,candidate.project,journalPath])await mkdir(dir,{recursive:true});
 if(platform==='linux')await symlink(previous.project,join(state,'project'),'dir');
 let stopped=true,mutex=true;
 const scope={signal:new AbortController().signal,assertActive:async()=>true};
 const args={loc,intent,previous,candidate,archiveRoot,scope,assertMutex:async()=>mutex,assertStopped:async()=>stopped,verifyRelease:async()=>true};
 const store=await openInstalledUpdateJournal(journalPath,scope.assertActive);
 let j=await store.initialize({...intent,backup},'PREPARE VERIFIED UPDATE JOURNAL');
 const advance=async phase=>{await store.appendJournal(j,{...j,phase});return j=await store.readJournal();};
 const adapter=await createInstalledReleaseSelection({...args,initialize:true});
 return {args,adapter,advance,stopped:v=>{stopped=v;},mutex:v=>{mutex=v;}};
}
for(const platform of ['win32',...(process.platform==='linux'?['linux']:[])]){
 test(platform+' selected release is switched and reversed only under bound stopped journal',async t=>{
  const f=await fixture(t,platform),a=f.adapter;
  assert.equal(await a.selectedDigest(),intent.previous);
  const switching=await f.advance('switching');
  f.stopped(false);await assert.rejects(a.selectRelease(intent.previous,intent.candidate,switching),/evidence changed/);f.stopped(true);
  await assert.rejects(a.selectRelease(intent.previous,intent.candidate,{...switching,revision:'0'.repeat(64)}),/journal changed/);
  assert.equal(await a.selectRelease(intent.previous,intent.candidate,switching),true);
  assert.equal(await assertInstalledSelection(f.args.loc,f.args.candidate),true);
  // Reconstruct from retained archive, simulating a lost forward acknowledgement.
  const resumed=await createInstalledReleaseSelection(f.args);
  assert.equal(await resumed.selectedDigest(),intent.candidate);
  const rollback=await f.advance('rollback-required');
  assert.equal(await resumed.selectRelease(intent.candidate,intent.previous,rollback),true);
  assert.equal(await resumed.selectedDigest(),intent.previous);
  f.mutex(false);await assert.rejects(resumed.selectRelease(intent.candidate,intent.previous,rollback),/protection lost/);
 });
}

test('exact retained switch intent may resume before rename but altered intent blocks',async t=>{
 for(const tampered of [false,true]){
  const f=await fixture(t,'win32'),j=await f.advance('switching');
  const name='pointer-'+String(j.sequence).padStart(4,'0')+'.json';
  const intentRecord={schema:1,kind:'installed-release-selection-intent',id:intent.id,revision:j.revision,from:intent.previous,to:tampered?intent.previous:intent.candidate,activationAllowed:false};
  await writeFile(join(f.args.archiveRoot,name),JSON.stringify(intentRecord)+'\n',{flag:'wx'});
  if(tampered){
   await assert.rejects(f.adapter.selectRelease(intent.previous,intent.candidate,j),/intent differs/);
   assert.equal(await f.adapter.selectedDigest(),intent.previous);
  }else{
   assert.equal(await f.adapter.selectRelease(intent.previous,intent.candidate,j),true);
   assert.equal(await f.adapter.selectedDigest(),intent.candidate);
  }
 }
});
