import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {resolveWindowsRegisteredOriginal,resolveWindowsCoordinatorRoots} from '../scripts/windows-repair-runtime-binding.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
async function fixture(t){
 const root=await realpath(await mkdtemp(join(tmpdir(),'ars-original-toolkit-')));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const state=join(root,'state'),control=join(state,'desktop-control'),runtime=join(state,'runtime'),original=join(root,'original'),replacement=join(state,'prepared-releases','1.0.9');
 for(const p of [control,runtime,original,replacement])await mkdir(p,{recursive:true});
 const db=Buffer.from('{"fixture":true}'),identity=Buffer.from(JSON.stringify({schema:1,kind:'windows-installation-identity-observation',installation:original,desktopSid:'S-1-5-21-1',runtimeExcluded:true,applicationRemovalAllowed:false,databaseDeletionAllowed:false}));
 const record={schema:1,kind:'windows-fresh-runtime-registration',project:original,runtime,desktopSid:'S-1-5-21-1',originalConfigurationRetained:true,activationAllowed:false,databaseBindingDigest:hash(db),installationIdentityDigest:hash(identity)};
 const registration=join(state,'runtime-registration.json');
 await writeFile(join(control,'database-binding.json'),db);await writeFile(join(state,'installation-identity.json'),identity);await writeFile(registration,JSON.stringify(record));
 return {loc:{platform:'win32',state,control,runtime},original,replacement,registration,record};
}
test('registered original is discovered independently of candidate executable root; only original execution remains authorized',async t=>{
 const f=await fixture(t),before=await readFile(f.registration);
 const proof=resolveWindowsRegisteredOriginal(f.loc);
 assert.equal(proof.originalProject,f.original);
 assert.equal(proof.runtime,f.loc.runtime);
 assert.equal(resolveWindowsCoordinatorRoots(f.loc,f.original).toolProject,f.original);
 assert.throws(()=>resolveWindowsCoordinatorRoots(f.loc,f.replacement),/not authorized/);
 assert.deepEqual(await readFile(f.registration),before);
});
test('modified registration cannot redirect the original to prepared candidate or change permanent runtime',async t=>{
 const f=await fixture(t);
 await writeFile(f.registration,JSON.stringify({...f.record,project:f.replacement}));
 assert.throws(()=>resolveWindowsRegisteredOriginal(f.loc));
 await writeFile(f.registration,JSON.stringify({...f.record,runtime:f.original}));
 assert.throws(()=>resolveWindowsRegisteredOriginal(f.loc));
});
test('changed original identity or database binding cannot authorize toolkit execution',async t=>{
 const f=await fixture(t);
 await writeFile(join(f.loc.control,'database-binding.json'),'changed');
 assert.throws(()=>resolveWindowsCoordinatorRoots(f.loc,f.original),/registration mismatch/);
});
