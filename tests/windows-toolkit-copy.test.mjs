import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,realpath,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {copyVerifiedToolkitTree} from '../scripts/windows-toolkit-copy.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
async function fixture(t){
 const root=await realpath(await mkdtemp(join(tmpdir(),'ars-toolkit-copy-')));t.after(()=>rm(root,{recursive:true,force:true}));
 const source=join(root,'source'),target=join(root,'target');await mkdir(source);await mkdir(target);await mkdir(join(source,'scripts'));
 await writeFile(join(source,'scripts','worker.mjs'),'fixture');
 return {source,target,entries:[{path:'scripts',type:'directory'},{path:'scripts/worker.mjs',type:'file',size:7,sha256:hash('fixture')}]};
}
test('copies exact reviewed bytes without execution',async t=>{const f=await fixture(t);const r=await copyVerifiedToolkitTree(f.source,f.target,f.entries);assert.equal(await readFile(join(f.target,'scripts','worker.mjs'),'utf8'),'fixture');assert.equal(r.executionAllowed,false);});
test('changed same-size source rejected and partial evidence retained',async t=>{const f=await fixture(t);await writeFile(join(f.source,'scripts','worker.mjs'),'changed');await assert.rejects(()=>copyVerifiedToolkitTree(f.source,f.target,f.entries),/digest differs/);assert.equal(await readFile(join(f.target,'scripts','worker.mjs'),'utf8'),'changed');});
test('existing target and path traversal are rejected',async t=>{const f=await fixture(t);await assert.rejects(()=>copyVerifiedToolkitTree(f.source,f.target,[{path:'../escape',type:'directory'}]),/Unsafe/);await writeFile(join(f.target,'retain'),'original');await assert.rejects(()=>copyVerifiedToolkitTree(f.source,f.target,f.entries),/Fresh/);assert.equal(await readFile(join(f.target,'retain'),'utf8'),'original');});
test('linked source is rejected',{skip:process.platform==='win32'},async t=>{const f=await fixture(t);await rm(join(f.source,'scripts','worker.mjs'));await symlink(join(f.source,'missing'),join(f.source,'scripts','worker.mjs'));await assert.rejects(()=>copyVerifiedToolkitTree(f.source,f.target,f.entries));});
