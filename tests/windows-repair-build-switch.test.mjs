import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,rm,writeFile,readFile,realpath,rename} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {switchRepairBuild,executeRepairBuildSwitch} from '../scripts/windows-repair-build-switch.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function put(path, value) {
  await mkdir(path);
  for (const name of ['index.html','server.cjs']) await writeFile(join(path,name),value);
  return hash(['index.html','server.cjs'].map(name => [name,value.length,hash(value)].join('\t')).join('\n'));
}
for (const interrupted of [false,true]) {
  test('same-version build activation and rollback with interrupted='+interrupted,async t=>{
    const project=await realpath(await mkdtemp(join(tmpdir(),'ars-switch-')));
    t.after(()=>rm(project,{recursive:true,force:true}));
    const repairId='a'.repeat(32);
    const live=join(project,'dist'), next=join(project,'.ars-repair-'+repairId+'-candidate'), old=join(project,'.ars-repair-'+repairId+'-previous');
    const previousDigest=await put(live,'old'), candidateDigest=await put(next,'new');
    const args={project,repairId,previousDigest,candidateDigest,assertProtected:async()=>true};
    const run=direction=>switchRepairBuild({...args,direction});
    await assert.rejects(switchRepairBuild({...args,direction:'activate',assertProtected:async()=>false}),/protection/);
    await writeFile(join(next,'index.html'),'changed');
    await assert.rejects(run('activate'),/inventory/);
    await writeFile(join(next,'index.html'),'new');
    if(interrupted) await rename(live,old);
    assert.equal(await run('activate'),'candidate');
    assert.equal(await run('activate'),'candidate');
    assert.equal(await readFile(join(live,'server.cjs'),'utf8'),'new');
    if(interrupted) await rename(live,next);
    assert.equal(await run('rollback'),'previous');
    assert.equal(await run('rollback'),'previous');
    const readiness={
      recover:false,
      verifyCandidate:async()=>false,
      verifyPrevious:async()=>await readFile(join(live,'server.cjs'),'utf8')==='old'
    };
    assert.equal(await executeRepairBuildSwitch(args,readiness),'previous-verified');
    await rename(live,old);
    assert.equal(await executeRepairBuildSwitch(args,{...readiness,recover:true}),'previous-verified');
    assert.equal(await readFile(join(live,'server.cjs'),'utf8'),'old');
  });
}

test('native staging verifies both exact build directories before reporting success',async()=>{
 const stage=await readFile(new URL('../scripts/windows-stage-repair-build.ps1',import.meta.url),'utf8');
 const start=stage.indexOf('Publish-ArsRepairCandidate $pending $target $digest');
 const end=stage.indexOf('return $digest',start);
 assert.ok(start>=0&&end>start);
 const body=stage.slice(start,end);
 assert.match(body,/@\{directory=\$active;digest=\$plan\.previousBuildDigest\}/);
 assert.match(body,/@\{directory=\$target;digest=\$digest\}/);
 assert.match(body,/Assert-ArsNativeNodeIdentity \$identity/);
 assert.match(body,/Invoke-ArsNativeNodeProbe \$node \$pair\.directory '--check server\.cjs'/);
 assert.match(body,/Get-ArsPreparedFingerprint \$pair\.directory/);
 assert.match(body,/Assert-ArsPreActivationCancellation \$binding/);
 assert.doesNotMatch(body,/Start-Process|Move-Item|Remove-Item|--business/);
});
