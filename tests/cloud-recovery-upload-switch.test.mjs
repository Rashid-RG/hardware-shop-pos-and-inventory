import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rename,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {fingerprintRecoveryUploads} from '../scripts/uninstall-table-fingerprints.mjs';
import {switchCloudRecoveryUploads,observeCloudRecoveryUploads} from '../scripts/cloud-recovery-upload-switch.mjs';
import {verifyRollbackUploadInventory} from '../scripts/cloud-recovery-protected-rollback.mjs';
async function fixture(t,{identical=false}={}){
 const state=await mkdtemp(join(tmpdir(),'ars-upload-switch-'));
 t.after(()=>rm(state,{recursive:true,force:true}));
 const runtime=join(state,'runtime'),destination=join(state,'cloud-recovery-rollback',randomUUID());
 const live=join(runtime,'uploads'),staged=join(destination,'candidate-uploads'),retained=join(destination,'previous-uploads');
 await mkdir(live,{recursive:true});await mkdir(staged,{recursive:true});
 await writeFile(join(live,'product.txt'),'original');await writeFile(join(staged,'product.txt'),identical?'original':'recovered');
 const originalUploads=await fingerprintRecoveryUploads(live),inventory=await fingerprintRecoveryUploads(staged);
 const receipt={kind:'cloud-recovery-protected-rollback-observation',sharedProtectionScopeObserved:true,operationalRecoveryAuthorized:false,finalRollbackBackupVerified:false,continuousExclusionVerified:false,originalUploads,stagedUploads:{inventory,stagedFilesMatched:true,operationalUploadsChanged:false}};
 const signal=new AbortController().signal;
 const args={state,runtime,destination,receipt,signal,assertProtected:async()=>true};
 return {args,live,staged,retained};
}
test('upload candidate switch preserves previous files and rolls back without deletion',async t=>{
 const f=await fixture(t);
 const selected=await switchCloudRecoveryUploads({...f.args,direction:'candidate'});
 assert.equal(selected.selection,'candidate');assert.equal(selected.startupAllowed,false);
 assert.equal(await readFile(join(f.live,'product.txt'),'utf8'),'recovered');
 assert.equal(await readFile(join(f.retained,'product.txt'),'utf8'),'original');
 assert.equal((await switchCloudRecoveryUploads({...f.args,direction:'candidate'})).selection,'candidate');
 assert.equal((await switchCloudRecoveryUploads({...f.args,direction:'previous'})).selection,'previous');
 assert.equal(await readFile(join(f.live,'product.txt'),'utf8'),'original');
 assert.equal(await readFile(join(f.staged,'product.txt'),'utf8'),'recovered');
});
test('interrupted first rename has a recoverable exact inventory',async t=>{
 const f=await fixture(t);
 await rename(f.live,f.retained);
 assert.equal((await switchCloudRecoveryUploads({...f.args,direction:'previous'})).selection,'previous');
 assert.equal(await readFile(join(f.live,'product.txt'),'utf8'),'original');
});
test('changed file and lost maintenance protection block any switch',async t=>{
 const f=await fixture(t);
 await assert.rejects(switchCloudRecoveryUploads({...f.args,assertProtected:async()=>false,direction:'candidate'}),/protection/);
 await writeFile(join(f.staged,'product.txt'),'tampered');
 await assert.rejects(switchCloudRecoveryUploads({...f.args,direction:'candidate'}),/inventory/);
 assert.equal(await readFile(join(f.live,'product.txt'),'utf8'),'original');
});
test('identical uploads are a no-op and rollback inventory requires three equal observations',async t=>{
 const f=await fixture(t,{identical:true});
 const a=f.args.receipt.originalUploads,b=f.args.receipt.stagedUploads.inventory;
 assert.deepEqual(verifyRollbackUploadInventory(a,b,a),a);
 assert.throws(()=>verifyRollbackUploadInventory(a,{...b,digest:'0'.repeat(64)},a),/differs/);
 assert.equal((await switchCloudRecoveryUploads({...f.args,direction:'candidate'})).selection,'unchanged');
 assert.equal(await readFile(join(f.staged,'product.txt'),'utf8'),'original');
});

test('read-only upload observation distinguishes every stage without moving files',async t=>{
 const f=await fixture(t);
 assert.equal((await observeCloudRecoveryUploads(f.args)).selection,'previous');
 assert.equal(await readFile(join(f.live,'product.txt'),'utf8'),'original');
 await rename(f.live,f.retained);
 assert.equal((await observeCloudRecoveryUploads(f.args)).selection,'between');
 await assert.rejects(readFile(join(f.live,'product.txt')),e=>e.code==='ENOENT');
 await rename(f.staged,f.live);
 assert.equal((await observeCloudRecoveryUploads(f.args)).selection,'candidate');
 assert.equal(await readFile(join(f.retained,'product.txt'),'utf8'),'original');
 await writeFile(join(f.live,'product.txt'),'tampered');
 await assert.rejects(observeCloudRecoveryUploads(f.args),/inventory/);
});
