// Actual Windows mutex and stopped-process boundary acceptance.
// Runs only on a disposable GitHub-hosted Windows runner. No database changes.
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,realpath} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createWindowsNativeHost} from '../scripts/windows-installed-native-host.mjs';
import {cloudSelectionEnabled} from '../scripts/windows-cloud-selection-entry.mjs';
const env=process.env;
assert.equal(process.platform,'win32');
assert.equal(env.GITHUB_ACTIONS,'true');
assert.equal(env.RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(env.RUNNER_OS,'Windows');
assert.equal(cloudSelectionEnabled,false);
assert.ok(env.RUNNER_TEMP);
const temp=await realpath(env.RUNNER_TEMP);
const local=await realpath(await mkdtemp(join(temp,'ars-cloud-native-gate-')));
assert.equal(dirname(local).toLowerCase(),temp.toLowerCase());
const project=await realpath(fileURLToPath(new URL('../',import.meta.url)));
const state=join(local,'RS Nextward','ARS Distributor'),control=join(state,'desktop-control'),runtime=join(state,'runtime');
const loc={platform:'win32',state,control,runtime};
const original=env.LOCALAPPDATA;
const host=()=>createWindowsNativeHost({loc,toolProject:project});
const powershell=join(env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
const probe=()=>{
 const cmd="$m=New-Object Threading.Mutex($false,'Local\\ARSDistributorPOSLauncher'); try {if ($m.WaitOne(0)) {try {[Console]::WriteLine('free')} finally {$m.ReleaseMutex()}} else {[Console]::WriteLine('held')}} finally {$m.Dispose()}";
 const result=spawnSync(powershell,['-NoProfile','-NonInteractive','-Command',cmd],{encoding:'utf8',timeout:15000,windowsHide:true});
 assert.equal(result.status,0,result.stderr);
 return result.stdout.trim();
};
try{
 await mkdir(control,{recursive:true});await mkdir(runtime,{recursive:true});
 env.LOCALAPPDATA=local;
 assert.equal(probe(),'free');
 const native=host();
 await native.withMutex(async()=>{
  assert.equal(await native.assertMutex(),true);
  assert.equal(probe(),'held');
  assert.equal(await native.assertStopped(),true);
  assert.equal(await native.assertMutex(),true);
 });
 assert.equal(probe(),'free');
 const marker=join(control,'instance.json'),raw='{"fixture":true}\n';
 await writeFile(marker,raw,{flag:'wx'});
 const blocked=host();
 await assert.rejects(blocked.withMutex(async()=>{
  assert.equal(await blocked.assertMutex(),true);
  await blocked.assertStopped();
 }));
 assert.equal(await readFile(marker,'utf8'),raw);
 assert.equal(probe(),'free');
 const entry=join(project,'scripts','windows-cloud-selection-entry.mjs');
 const policy=spawnSync(process.execPath,[entry,'--status'],{encoding:'utf8',timeout:15000});
 assert.equal(policy.status,0);
 assert.equal(JSON.parse(policy.stdout).enabled,false);
 console.log('Windows cloud native mutex, stopped boundary, retained instance rejection and disabled activation policy passed.');
}finally{
 if(original===undefined)delete env.LOCALAPPDATA;else env.LOCALAPPDATA=original;
 await rm(local,{recursive:true,force:true});
}
