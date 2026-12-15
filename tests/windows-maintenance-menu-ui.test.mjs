import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
test('native Windows Forms maintenance menus open and close safely in STA', {skip:process.platform!=='win32'},()=>{
 const shell=join(process.env.WINDIR,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const script=fileURLToPath(new URL('../scripts/test-windows-maintenance-menu-ui.ps1',import.meta.url));
 const run=spawnSync(shell,['-NoProfile','-STA','-ExecutionPolicy','Bypass','-File',script],{encoding:'utf8',timeout:30000,windowsHide:true});
 assert.ifError(run.error);
 assert.equal(run.status,0,run.stdout+'\n'+run.stderr);
 assert.match(run.stdout,/NORMAL AND STOPPED MAINTENANCE MENUS VERIFIED/);
});
test('Windows setup retains invalid paths for correction and respects Open later', {skip:process.platform!=='win32'},()=>{
 const shell=join(process.env.WINDIR,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const script=fileURLToPath(new URL('../scripts/test-windows-setup-choices.ps1',import.meta.url));
 const run=spawnSync(shell,['-NoProfile','-STA','-ExecutionPolicy','Bypass','-File',script],{encoding:'utf8',timeout:30000,windowsHide:true});
 assert.ifError(run.error);
 assert.equal(run.status,0,run.stdout+'\n'+run.stderr);
 assert.match(run.stdout,/WINDOWS SETUP CHOICES VERIFIED/);
});
