import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createAutomaticDesktopUpdate} from '../scripts/automatic-desktop-update.mjs';
function fixture(){
 let state={phase:'idle'},enabled=true;const calls=[];
 const coordinator=createAutomaticDesktopUpdate({allowed:()=>enabled,download:{status:()=>state,prepareOneClick:version=>{calls.push(version);state={phase:'downloading',version};return true;}}});
 return {coordinator,calls,set:next=>state=next,disable:()=>enabled=false};
}
const offer={state:'available',version:'1.0.18'};
test('signed offer starts background preparation once, never starts installation',()=>{
 const f=fixture();
 for(const value of [{state:'unavailable'},null,{state:'available',version:'1.0.18;bad'}])assert.equal(f.coordinator.observe(value),false);
 assert.equal(f.coordinator.observe(offer),true);
 assert.equal(f.coordinator.readyVersion(offer),null);
 f.set({phase:'cancelled',version:offer.version});assert.equal(f.coordinator.observe(offer),false);
 f.set({phase:'idle'});assert.equal(f.coordinator.observe(offer),false);
 assert.deepEqual(f.calls,['1.0.18']);
});
test('unhealthy, manually busy, stale or failed prepared releases cannot offer install-on-close',()=>{
 const f=fixture();
 for(const phase of ['downloading','building','failed','backup-failed','cancelled']){
  f.set({phase,version:offer.version});assert.equal(f.coordinator.observe(offer),false);assert.equal(f.coordinator.readyVersion(offer),null);
 }
 f.set({phase:'build-staged',version:'1.0.19'});assert.equal(f.coordinator.readyVersion(offer),null);
 f.set({phase:'build-staged',version:offer.version});assert.equal(f.coordinator.readyVersion(offer),offer.version);
 assert.equal(f.coordinator.readyVersion({state:'current'}),null);
 f.disable();assert.equal(f.coordinator.observe(offer),false);assert.equal(f.coordinator.readyVersion(offer),null);
});
test('native close offers only after draft checks and delegates to verified graphical installer',()=>{
 const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 const host=read('scripts/windows-desktop-host.cs'),bridge=read('scripts/open-windows-registered-maintenance.ps1'),installer=read('scripts/show-windows-installed-update.ps1'),server=read('server.ts');
 assert.match(host,/if\(proceed&&!IsDisposed&&!boundServerExited\)FinishCloseWithPreparedUpdate\(\)/);
 assert.match(host,/if\(windowsSessionEnding\|\|version==null\)\{FinishGracefulShutdown\(\);return;\}/);
 assert.match(host,/if\(code==10\)\{closing=true;FinishGracefulShutdown\(\);return;\}/);
 assert.match(bridge,/ExpectedPreparedVersion/);
 assert.match(bridge,/Original update entry differs/);
 assert.match(bridge,/Selected update entry differs/);
 assert.match(installer,/\$status\.version -cne \$ExpectedPreparedVersion/);
 assert.match(installer,/Dialog|MessageBox/);
 assert.match(installer,/INSTALL VERIFIED UPDATE/);
 // Managed selected releases retain their existing non-automatic feed path.
 assert.match(server,/if\(platform==='windows'&&desktopCheckpoint&&!managedDesktopCheckpoint\)automaticDesktopUpdate=createAutomaticDesktopUpdate/);
 assert.match(server,/connectOfficial:platform==='windows'&&!!desktopCheckpoint&&!managedDesktopCheckpoint/);
 assert.match(server,/if\(!signal\.aborted\)automaticDesktopUpdate\?\.observe\(offer\)/);
});
