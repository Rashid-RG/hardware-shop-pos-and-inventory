// Synthetic files only. Stub receipt retrieval, never launch the app or contact a database.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const sha=x=>createHash('sha256').update(x).digest('hex');
const source=name=>fs.readFileSync(new URL('../scripts/'+name,import.meta.url),'utf8');
async function fixture(t){
 const temp=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ars fixture ')));
 t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 const runtime=path.join(temp,'runtime'),project=path.join(temp,'release'),control=path.join(temp,'desktop-control');
 for(const d of [runtime,project,control,path.join(project,'dist')]) fs.mkdirSync(d);
 const cfg=path.join(runtime,'.env.local'),receiptPath=path.join(temp,'receipt.json');
 const original='EXAMPLE=fixture\r\n';
 fs.writeFileSync(cfg,original);
 fs.writeFileSync(path.join(project,'package.json'),'{"version":"1.0.31"}');
 fs.writeFileSync(path.join(project,'dist','server.cjs'),'fixture');
 const receipt={release:{project,version:'1.0.31',serverDigest:sha('fixture'),digest:sha('build')},runtime,runtimeConfigDigest:sha(original)};
 const save=()=>fs.writeFileSync(receiptPath,JSON.stringify(receipt));save();
 const entry=path.join(temp,'resolve-installed-operational-release.mjs');
 fs.writeFileSync(entry,source('resolve-installed-operational-release.mjs'));
 fs.writeFileSync(path.join(temp,'installed-startup-evidence.mjs'),'export const installedStartupLocations=()=>{throw Error()}');
 fs.writeFileSync(path.join(temp,'installed-operational-restart.mjs'),"import fs from 'node:fs'; export async function inspectOperationalRelease(loc){return JSON.parse(fs.readFileSync(loc.receiptPath))}");
 const {resolveWindowsLaunchSelection:select}=await import(pathToFileURL(entry));
 const run=opts=>select({platform:'win32',state:temp,control,runtime,receiptPath},opts);
 return {cfg,control,original,run,receipt,save,project};
}
const blocked={code:'ARS_CONFIG_REVIEW'};
test('original configuration accepted, review remains non-authorizing',async t=>{
 const f=await fixture(t); assert.equal((await f.run()).managed,true);
 assert.equal((await f.run({maintenance:true})).executionAllowed,false);
});
test('31C-style addition refused before launch, external restoration accepted',async t=>{
 const f=await fixture(t);fs.appendFileSync(f.cfg,'\r\n# ARS Dell TEST enrollment 31C\r\nARS_MANAGED_MAIL_STAGING=true\r\n');
 await assert.rejects(f.run(),blocked); await assert.rejects(f.run({maintenance:true}),blocked);
 assert.deepEqual(fs.readdirSync(f.control),[]);
 fs.writeFileSync(f.cfg,f.original);assert.equal((await f.run()).managed,true);
});
test('missing file refused',async t=>{const f=await fixture(t);fs.unlinkSync(f.cfg);await assert.rejects(f.run(),blocked)});
test('missing receipt hash refused',async t=>{const f=await fixture(t);delete f.receipt.runtimeConfigDigest;f.save();await assert.rejects(f.run(),blocked)});
test('hard-linked file refused',async t=>{const f=await fixture(t);fs.linkSync(f.cfg,f.cfg+'.linked');await assert.rejects(f.run(),blocked)});
test('late edit caught by the second check',async t=>{
 const f=await fixture(t);let count=0;
 await assert.rejects(f.run({assertProtected:async()=>{if(++count===3)fs.appendFileSync(f.cfg,'changed');return true}}),blocked);
});
test('refusal preserves retained session and writes no checkpoint',async t=>{
 const f=await fixture(t); const p=path.join(f.control,'instance.json');
 fs.writeFileSync(p,'fixture-session');fs.appendFileSync(f.cfg,'changed');
 await assert.rejects(f.run(),blocked);assert.equal(fs.readFileSync(p,'utf8'),'fixture-session');
 assert.deepEqual(fs.readdirSync(f.control),['instance.json']);
});
test('existing server check still rejects changed executable',async t=>{
 const f=await fixture(t);fs.appendFileSync(path.join(f.project,'dist','server.cjs'),'changed');
 await assert.rejects(f.run(),/executable digest differs/);
});
test('static launcher ordering and error routing',()=>{
 const s=source('start-local.ps1');
 const parts=['[IO.FileShare]::Read','& $arsNode $resolver','Get-FileHash -InputStream $arsConfigGuard','$process = Start-Process -FilePath $arsNode','$stream=[IO.File]::Open($recordPath,[IO.FileMode]::CreateNew)'];
 let pos=-1;for(const part of parts){const next=s.indexOf(part,pos+1);assert.ok(next>pos,part);pos=next;}
 assert.match(s,/ARS-DESKTOP-CHECKPOINT-MISSING'\)\s*\{\s*\$arsFailureStage='missing-checkpoint'\s*throw/);
 assert.match(source('windows-desktop-restart-review.ps1'),/ARS-DESKTOP-CHECKPOINT-MISSING'[\s\r\n]*throw \$failure/);
 const log=source('windows-setup-destination.ps1');
 for(const match of s.matchAll(/\$arsFailureStage='([^']+)'/g))assert.ok(log.includes("'"+match[1]+"'"));
});
