import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {selectSignedFinalRehearsal} from '../scripts/windows-signed-final-rehearsal.mjs';
const members=['rehearse-windows-update-container.ps1','windows-compatibility-images.ps1','windows-prepared-fingerprint.ps1','windows-setup-destination.ps1','verify-backup.mjs','mint/compatibility-api-probe.mjs','mint/compatibility-write-probe.mjs'];
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'ars-final-worker-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const state=join(root,'state'),toolProject=join(root,'original'),project=join(state,'prepared-releases','1.0.15'),scripts=join(project,'scripts');
 await mkdir(join(scripts,'mint'),{recursive:true});await mkdir(toolProject);
 for(const member of members)await writeFile(join(scripts,member),'fixture only');
 const candidate={project,version:'1.0.15',digest:'a'.repeat(64),serverDigest:'b'.repeat(64)};
 let protectedState=true,verified=true,checks=0;
 return {args:{loc:{platform:'win32',state},toolProject,candidate,correctedToolkit:{...candidate},releaseHost:{async verifyRelease(r){assert.deepEqual(r,candidate);checks++;return verified;}},assertProtected:async()=>protectedState},scripts,loseProtection(){protectedState=false;},invalidate(){verified=false;},checks:()=>checks};
}
test('ordinary final rehearsal retains original entry',async t=>{
 const f=await fixture(t);
 const result=await selectSignedFinalRehearsal({...f.args,correctedToolkit:undefined});
 assert.equal(result.script,join(f.args.toolProject,'scripts','rehearse-windows-update-container.ps1'));
 assert.equal(await result.assertCurrent(),true);
});
test('corrected rehearsal selects fixed signed candidate entry and rechecks release',async t=>{
 const f=await fixture(t),r=await selectSignedFinalRehearsal(f.args);
 assert.equal(r.script,join(f.scripts,members[0]));
 const before=f.checks();await r.assertCurrent();assert.ok(f.checks()>before);
});
test('different toolkit rejected rather than falling back',async t=>{
 const f=await fixture(t);
 await assert.rejects(selectSignedFinalRehearsal({...f.args,correctedToolkit:{...f.args.candidate,digest:'c'.repeat(64)}}),/Exact corrected/);
});
test('unverified candidate rejected',async t=>{
 const f=await fixture(t);f.invalidate();
 await assert.rejects(selectSignedFinalRehearsal(f.args),/not verified/);
});
test('changed worker dependency rejected',async t=>{
 const f=await fixture(t),r=await selectSignedFinalRehearsal(f.args);
 await writeFile(join(f.scripts,members[1]),'different');
 await assert.rejects(r.assertCurrent(),/members changed/);
});
test('lost database protection rejected before and after selection',async t=>{
 const f=await fixture(t),r=await selectSignedFinalRehearsal(f.args);f.loseProtection();
 await assert.rejects(r.assertCurrent(),/protection/);
 await assert.rejects(selectSignedFinalRehearsal(f.args),/protection/);
});
test('missing worker dependency fails closed',async t=>{
 const f=await fixture(t);await rm(join(f.scripts,members[2]));
 await assert.rejects(selectSignedFinalRehearsal(f.args));
});
