import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {retainProtectedSpawn,assertPriorProtectedProcessesExited,processDefinitelyAbsent} from '../scripts/installed-process-recovery.mjs';
const intent={id:'a'.repeat(32),previous:'b'.repeat(64),candidate:'c'.repeat(64)},revision='d'.repeat(64),owner={pid:123,started:'owner'};
const check=async()=>true;
async function fixture(t){
 const folder=await realpath(await mkdtemp(join(tmpdir(),'ars-process-recovery-')));t.after(()=>rm(folder,{recursive:true,force:true}));
 const attempt=join(folder,'protected-candidate-'+revision+'.json'),spawn=join(folder,'spawn-candidate-'+revision+'.json');
 await writeFile(attempt,JSON.stringify({schema:1,kind:'installed-protected-startup',...intent,attempt:'candidate',revision,releaseDigest:intent.candidate,serverDigest:'e'.repeat(64),owner,activationAllowed:false}));
 const record=()=>retainProtectedSpawn({folder,intent,role:'candidate',revision,pid:456,scope:{owner,signal:new AbortController().signal,assertActive:check}});
 const review=observeAbsent=>assertPriorProtectedProcessesExited({folder,intent,assertProtected:check,observeAbsent});
 return {folder,attempt,spawn,record,review};
}
test('missing spawn record blocks recovery even when no PID has been observed',async t=>{
 const f=await fixture(t);
 await assert.rejects(f.review(async()=>true),/Incomplete/);
});
test('immutable spawn receipt binds exact attempt and requires PID absence',async t=>{
 const f=await fixture(t);await f.record();
 const before=await readFile(f.spawn);
 await assert.rejects(f.record(),/EEXIST/);
 assert.deepEqual(await readFile(f.spawn),before);
 await assert.rejects(f.review(async()=>false),/exit unconfirmed/);
 assert.equal(await f.review(async pid=>pid===456),true);
 await writeFile(f.attempt,'{}');
 await assert.rejects(f.review(async()=>true),/attempt mismatch/);
});
test('actual running coordinator PID is never classified as absent',()=>{
 assert.equal(processDefinitelyAbsent(process.pid),false);
 assert.throws(()=>processDefinitelyAbsent(0),/Invalid/);
});
