import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {transformSync} from 'esbuild';
const source=readFileSync(new URL('../backend/maintenanceStartupGuard.ts',import.meta.url),'utf8');
const compiled=transformSync(source,{loader:'ts',format:'esm'}).code;
const {assertNoMaintenanceEvidence}=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));
test('persistent maintenance evidence blocks ordinary startup even when malformed',()=>{
 const dir=mkdtempSync(join(tmpdir(),'ars-maintenance-'));
 try{
  const names=['maintenance.json','handoff-pending.json'];
  assert.doesNotThrow(()=>assertNoMaintenanceEvidence(dir,names));
  for(const name of names){
   const marker=join(dir,name);
   writeFileSync(marker,'interrupted partial record');
   assert.throws(()=>assertNoMaintenanceEvidence(dir,names),/Startup blocked/);
   rmSync(marker);
   mkdirSync(marker);
   assert.throws(()=>assertNoMaintenanceEvidence(dir,names),/Startup blocked/);
   rmSync(marker,{recursive:true});
  }
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('startup guard runs under handoff gate before writer lease',()=>{
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const section=s.slice(s.indexOf('const acquireSingleWriterLease'),s.indexOf('const releaseSingleWriterLease'));
 assert.ok(section.indexOf('assertOrdinaryStartupAllowed()')>section.indexOf('DATABASE_HANDOFF_GATE_ID'));
 assert.ok(section.indexOf('assertOrdinaryStartupAllowed()')<section.indexOf('[SINGLE_WRITER_LOCK_CLASS, SINGLE_WRITER_LOCK_ID]'));
});

test('Windows journal fragments block both startup paths before Docker is accessed', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ars-windows-switch-'));
  try {
    const prefix = /^(?:runtime-switch-pending-|journal-history-)/i;
    assert.doesNotThrow(() => assertNoMaintenanceEvidence(directory, [], prefix));
    mkdirSync(join(directory, 'Runtime-Switch-Pending-test'));
    assert.throws(() => assertNoMaintenanceEvidence(directory, [], prefix), /Startup blocked/);
    const launcher = readFileSync(new URL('../scripts/start-local.ps1', import.meta.url), 'utf8');
    const preflight = launcher.slice(0, launcher.indexOf("if (-not (Test-Path '.env.local'))"));
    for (const marker of ['runtime-switch-journal.json', 'runtime-previous.json', 'runtime-failed-candidate.json',
      'runtime-switch-pending-*', 'journal-history-*']) {
      assert.ok(preflight.includes(marker), marker);
    }
  } finally {
    rmSync(directory, {recursive: true, force: true});
  }
});


test('Windows ordinary server startup, launcher and lifecycle adapter block the same unresolved handoff records',()=>{
 const windows=source.slice(source.indexOf("if (process.platform === 'win32')"),source.indexOf("} else if (process.platform === 'linux')"));
 const launcher=readFileSync(new URL('../scripts/start-local.ps1',import.meta.url),'utf8');
 const adapter=readFileSync(new URL('../scripts/windows-installed-lifecycle.ps1',import.meta.url),'utf8');
 const start=adapter.slice(adapter.indexOf('function Assert-ArsInstalledLifecycleStart'),adapter.indexOf('function Assert-ArsAdapterDefaultControl'));
 const preflight=launcher.slice(0,launcher.indexOf("if (-not (Test-Path '.env.local'))"));
 const names=['maintenance-shutdown.json','activation.json','handoff-pending.json','runtime-switch-intent.json','runtime-switch-journal.json','runtime-active.json','runtime-previous.json','runtime-failed-candidate.json','release-selection.json','repair-interrupted.json','runtime-activation-interrupted.json','switch-journal.json','runtime-migration-interrupted.json'];
 for(const name of names)for(const body of [windows,preflight,start])assert.ok(body.includes("'"+name+"'"),name);
 const prefix=/^(?:runtime-switch-pending-|journal-history-|handoff-stage-|handoff-closure)/i;
 assert.ok(windows.includes(prefix.toString()));
 const dir=mkdtempSync(join(tmpdir(),'ars-win-handoff-blockers-'));
 try{
  for(const name of names){
   writeFileSync(join(dir,name),'partial record');
   assert.throws(()=>assertNoMaintenanceEvidence(dir,names,prefix),/Startup blocked/);
   rmSync(join(dir,name));
  }
  for(const fragment of ['runtime-switch-pending-','journal-history-','handoff-stage-','handoff-closure']){
   for(const body of [preflight,start])assert.ok(body.includes("'"+fragment+"*'"));
   const file=join(dir,fragment.toUpperCase()+'partial');
   writeFileSync(file,'');
   assert.throws(()=>assertNoMaintenanceEvidence(dir,names,prefix),/Startup blocked/);
   rmSync(file);
  }
  assert.doesNotThrow(()=>assertNoMaintenanceEvidence(dir,names,prefix));
 }finally{rmSync(dir,{recursive:true,force:true});}
});
