import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,realpath,rm,readFile,writeFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openToolkitSelectionTransaction} from '../scripts/windows-maintenance-toolkit-selection.mjs';
import {openToolkitMigrationJournal} from '../scripts/windows-maintenance-toolkit-journal.mjs';
const digest=c=>c.repeat(64);
const binding={schema:1,id:'a'.repeat(32),originalDigest:digest('1'),candidateDigest:digest('2'),registrationDigest:digest('3'),installationIdentityDigest:digest('4'),databaseBindingDigest:digest('5'),trustDigest:digest('6'),reviewDigest:digest('7')};
async function fixture(t){
 const root=await realpath(await mkdtemp(join(tmpdir(),'ars-toolkit-selection-')));
 t.after(()=>rm(root,{recursive:true,force:true}));
 await mkdir(join(root,'journal'));
 let locked=true,match=true;
 const options={assertProtected:async()=>locked,verifyInventory:async()=>({...binding,registrationMatched:match,originalVerified:true,candidateVerified:true})};
 const store=await openToolkitSelectionTransaction(root,options);
 return {root,store,options,unlock:()=>{locked=false;},change:()=>{match=false;}};
}
const init=s=>s.initialize(binding,'PREPARE VERIFIED TOOLKIT SELECTION');
const select=s=>s.selectCandidate('RECORD VERIFIED CANDIDATE SELECTION');
const rollback=s=>s.rollback('RECORD VERIFIED TOOLKIT ROLLBACK');
test('actual atomic transaction selection retains previous identity and grants no execution permission',async t=>{
 const {root,store,options}=await fixture(t);
 assert.equal((await init(store)).selection,'original');
 const candidate=await select(store);
 assert.equal(candidate.selection,'candidate');assert.equal(candidate.journal.phase,'candidate-selected');
 assert.equal(candidate.journal.originalDigest,binding.originalDigest);
 assert.equal((await readdir(root)).filter(n=>n.startsWith('intent-')).length,1);
 const reopened=await openToolkitSelectionTransaction(root,options);
 const committed=await reopened.commit('RECORD VERIFIED TOOLKIT COMMIT');
 assert.equal(committed.action,'review-committed-toolkit');
 for(const key of ['executionAllowed','migrationAllowed','activationAllowed','startupAllowed'])assert.equal(committed[key],false);
 await assert.rejects(()=>rollback(reopened),/not permitted/);
});
test('actual rollback changes only the observation pointer and preserves both intents',async t=>{
 const {root,store}=await fixture(t);
 await init(store);await select(store);
 const restored=await rollback(store);
 assert.equal(restored.selection,'original');assert.equal(restored.journal.phase,'rolled-back');
 assert.equal((await readdir(root)).filter(n=>n.startsWith('intent-')).length,2);
 assert.equal(restored.journal.candidateDigest,binding.candidateDigest);
});
test('interrupted switch before pointer replacement resumes using exact retained journal',async t=>{
 const {root,store,options}=await fixture(t);
 const initial=await init(store);
 const journal=await openToolkitMigrationJournal(join(root,'journal'),options.assertProtected);
 await journal.advance(initial.journal,'switching');
 const reopened=await openToolkitSelectionTransaction(root,options);
 assert.equal((await reopened.observe()).action,'review-original-retained');
 assert.equal((await select(reopened)).selection,'candidate');
});
test('changed registration, lost protection, and missing or malformed pointer block selection',async t=>{
 const f=await fixture(t);await init(f.store);
 const path=join(f.root,'toolkit-selection.json'),original=await readFile(path);
 await writeFile(path,'{}');await assert.rejects(()=>select(f.store),/evidence differs/);
 await writeFile(path,original);f.change();await assert.rejects(()=>select(f.store),/registration differs/);
 assert.deepEqual(await readFile(path),original);
 f.unlock();await assert.rejects(()=>f.store.observe(),/protection unavailable/);
});
test('initial preparation requires explicit confirmation and cannot be repeated',async t=>{
 const {store}=await fixture(t);
 await assert.rejects(()=>store.initialize(binding,'yes'),/Explicit/);
 await init(store);await assert.rejects(()=>init(store),/already exists/);
});
