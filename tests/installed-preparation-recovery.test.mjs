import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm,realpath} from 'node:fs/promises';
import {join} from 'node:path';import {tmpdir} from 'node:os';
import {inspectEmptyPreparation,retainInterruptedPreparation} from '../scripts/installed-preparation-recovery.mjs';
async function fixture(t){
 const state=await realpath(await mkdtemp(join(tmpdir(),'ars-preparation-')));t.after(()=>rm(state,{recursive:true,force:true}));
 const runtime=join(state,'runtime'),folder=join(state,'archive');
 for(const dir of [join(runtime,'backups'),join(folder,'journal'),join(folder,'native-backup'),join(folder,'final-backup')])await mkdir(dir,{recursive:true});
 await writeFile(join(state,'maintenance-hold.json'),'fixture');
 await writeFile(join(folder,'final-backup','partial.dump'),'keep original');
 const loc={state,control:state,runtime,platform:'linux'};
 const args={loc,folder,scope:{signal:new AbortController().signal,assertActive:async()=>true},assertStopped:async()=>true,assertPrevious:async()=>true};
 return {loc,folder,args};
}
test('incomplete backup is retained before a new attempt; no overwrite or deletion',async t=>{
 const f=await fixture(t);
 assert.equal(await inspectEmptyPreparation(f.loc,f.folder),true);
 assert.equal(await retainInterruptedPreparation(f.args),true);
 const history=(await readdir(f.folder)).find(n=>n.startsWith('interrupted-preparation-'));
 assert.equal(await readFile(join(f.folder,history,'final-backup','partial.dump'),'utf8'),'keep original');
 assert.equal((await readdir(f.folder)).includes('final-backup'),false);
 assert.equal(await retainInterruptedPreparation(f.args),true);
});
test('later evidence and unverified shutdown block preparation retry',async t=>{
 const f=await fixture(t);
 await assert.rejects(retainInterruptedPreparation({...f.args,assertStopped:async()=>false}),/not verified/);
 await writeFile(join(f.folder,'compatibility-request.json'),'{}');
 await assert.rejects(inspectEmptyPreparation(f.loc,f.folder),/Later update evidence/);
 assert.equal(await readFile(join(f.folder,'final-backup','partial.dump'),'utf8'),'keep original');
});
test('retained cloud backup lock prevents preparation recovery',async t=>{
 const f=await fixture(t);
 await writeFile(join(f.loc.runtime,'backups','.ars-drive-backup.lock'),'{}');
 assert.equal(await inspectEmptyPreparation(f.loc,f.folder),false);
});
