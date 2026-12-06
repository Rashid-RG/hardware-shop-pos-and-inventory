import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,readFile,writeFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openToolkitMigrationJournal,reviewToolkitMigration} from '../scripts/windows-maintenance-toolkit-journal.mjs';
const digest=c=>c.repeat(64);
const binding={schema:1,id:'a'.repeat(32),originalDigest:digest('1'),candidateDigest:digest('2'),registrationDigest:digest('3'),installationIdentityDigest:digest('4'),databaseBindingDigest:digest('5'),trustDigest:digest('6'),reviewDigest:digest('7')};
async function fixture(t){
 const root=await realpath(await mkdtemp(join(tmpdir(),'ars-toolkit-journal-')));
 t.after(()=>rm(root,{recursive:true,force:true}));
 let locked=true;const store=await openToolkitMigrationJournal(root,async()=>locked);
 return {root,store,unlock:()=>{locked=false;}};
}
const prepare=s=>s.initialize(binding,'PREPARE VERIFIED TOOLKIT JOURNAL');
const observe=(journal,selection,extra={})=>reviewToolkitMigration({journal,selection,original:binding.originalDigest,candidate:binding.candidateDigest,registrationMatched:true,...extra});
test('journal records a complete selection without granting any execution authority',async t=>{
 const {store}=await fixture(t);
 let j=await prepare(store);
 assert.equal(observe(j,'original').action,'review-before-switch');
 j=await store.advance(j,'switching');
 assert.equal(observe(j,'original').action,'review-original-retained');
 assert.equal(observe(j,'candidate').action,'review-candidate-selection');
 j=await store.advance(j,'candidate-selected');
 assert.equal(observe(j,'candidate').action,'review-before-commit');
 j=await store.advance(j,'committed');
 const result=observe(j,'candidate');
 assert.equal(result.action,'review-committed-toolkit');
 for(const key of ['executionAllowed','migrationAllowed','activationAllowed','startupAllowed'])assert.equal(result[key],false);
 assert.equal((await store.read()).revision,j.revision);
 await assert.rejects(()=>store.advance(j,'rollback-required'),/invalid/);
});
test('interrupted switch can be classified for rollback only with intact identities and evidence',async t=>{
 const {store}=await fixture(t);let j=await prepare(store);
 j=await store.advance(j,'switching');
 j=await store.advance(j,'rollback-required');
 assert.equal(observe(j,'candidate').action,'review-rollback');
 assert.equal(observe(j,'original').action,'review-restored-original');
 assert.equal(observe(j,'absent').action,'manual-review');
 assert.equal(observe(j,'original',{registrationMatched:false}).action,'manual-review');
 assert.equal(observe(j,'original',{original:null}).action,'manual-review');
 assert.equal(observe(j,'original',{candidate:digest('9')}).action,'manual-review');
 j=await store.advance(j,'rolled-back');
 assert.equal(observe(j,'original').action,'review-rolled-back-toolkit');
 assert.equal(observe(j,'candidate').action,'manual-review');
});
test('stale, changed or unauthorized journal operations fail closed',async t=>{
 const {root,store,unlock}=await fixture(t);
 await assert.rejects(()=>store.initialize(binding,'yes'),/Explicit/);
 const first=await prepare(store);
 await assert.rejects(()=>prepare(store),/already exists/);
 const second=await store.advance(first,'switching');
 await assert.rejects(()=>store.advance(first,'rollback-required'),/Stale/);
 await assert.rejects(()=>store.advance({...second,trustDigest:digest('9')},'candidate-selected'),/Stale/);
 unlock();
 await assert.rejects(()=>store.read(),/protection unavailable/);
 assert.equal((await readdir(root)).length,2);
});
test('partial or altered journal records are retained and rejected',async t=>{
 const {root,store}=await fixture(t);
 const first=await prepare(store);await store.advance(first,'switching');
 const file=join(root,'toolkit-stage-0001.json');
 const r=JSON.parse(await readFile(file,'utf8'));r.trustDigest=digest('9');
 await writeFile(file,JSON.stringify(r));
 await assert.rejects(()=>store.read(),/chain|transition/);
 assert.equal(JSON.parse(await readFile(file,'utf8')).trustDigest,digest('9'));
});
test('incomplete journal inventory does not silently restart migration',async t=>{
 const {root,store}=await fixture(t);
 await prepare(store);await writeFile(join(root,'toolkit-stage-0003.json'),'{}');
 await assert.rejects(()=>store.read(),/inventory/);
});
