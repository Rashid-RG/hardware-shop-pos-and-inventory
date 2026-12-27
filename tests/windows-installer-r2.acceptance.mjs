// Dell TEST. Use the actual Windows component and disposable test files only.
// These helpers are the same checks as in the standalone 1.1.8 R2 package.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {join,resolve,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
class Stop extends Error{}
function check(ok,hint='Verification did not complete. Keep all existing files.'){if(!ok)throw new Stop(hint);}
function plain(p,dir=false,max=65536){
 check(isAbsolute(p)&&same(resolve(p),p),'P01 - Expected an absolute, normalized path.');
 const info=fs.lstatSync(p);
 check(!info.isSymbolicLink(),'P02 - The path is a symbolic link or junction.');
 check(same(fs.realpathSync.native(p),p),'P03 - Windows resolved the path to a different location.');
 if(dir)check(info.isDirectory(),'P04 - Expected a folder.');
 else{
  check(info.isFile(),'P05 - Expected a regular file.');
  check(info.nlink===1,'P06 - An ERP file has more than one directory entry.');
  check(info.size>0&&info.size<=max,'P07 - File length is outside the expected range.');
 }
 return p;
}
// A Windows component may have a hard link in the component store.
// This exception is only for the fixed inbox PowerShell executable.
// Update inputs, manifests, receipts and ERP binaries still use plain().
function systemPowerShell(win){
 const bin=join(win,'System32','WindowsPowerShell','v1.0');
 plain(bin,true);
 const exe=join(bin,'powershell.exe'),info=fs.lstatSync(exe);
 check(info.isFile()&&!info.isSymbolicLink(),'W05a - Expected a regular Windows PowerShell executable.');
 check(same(fs.realpathSync.native(exe),exe),'W05b - The PowerShell path was redirected.');
 check(info.size>0&&info.size<=16*1024*1024&&info.nlink>=1,'W05c - Unexpected PowerShell file metadata.');
 return exe;
}
function localPath(p){
 check(typeof p==='string'&&/^[A-Za-z]:\\/.test(p)&&!p.slice(2).includes(':')&&same(resolve(p),p),'Expected a local Windows installation.');
 return plain(p,true);
}
function priorCheck(p,dir=false,max=65536){
 check(isAbsolute(p)&&same(resolve(p),p));
 const info=fs.lstatSync(p);
 check(!info.isSymbolicLink()&&same(fs.realpathSync.native(p),p));
 check(dir?info.isDirectory():info.isFile()&&info.nlink===1&&info.size>0&&info.size<=max);
 return p;
}

assert.equal(process.platform,'win32');
localPath(process.env.LOCALAPPDATA);
localPath(process.env.USERPROFILE);
const system=localPath(process.env.SystemRoot);
const exe=systemPowerShell(system);
const links=fs.lstatSync(exe).nlink;
console.log('Windows PowerShell link count',links);
if(links>1){
 assert.throws(()=>priorCheck(exe,false,16*1024*1024),/Verification did not complete/);
 console.log('Original Windows false stop reproduced on the system executable.');
}
assert.equal(execFileSync(exe,['-NoProfile','-NonInteractive','-Command',"'PowerShell ready'"],{encoding:'utf8'}).trim(),'PowerShell ready');
console.log('R2 confirmed the system path and started PowerShell successfully.');
const t=fs.mkdtempSync(join(tmpdir(),'ars-local-check-'));
try {
 const root=fs.realpathSync.native(t);
 const sample=join(root,'System32','WindowsPowerShell','v1.0','powershell.exe');
 fs.mkdirSync(join(sample,'..'),{recursive:true});
 fs.writeFileSync(sample,'fixture');
 const second=join(root,'shared');
 assert.equal(systemPowerShell(root),sample);
 fs.linkSync(sample,second);
 assert.throws(()=>priorCheck(sample,false,16*1024*1024));
 assert.equal(systemPowerShell(root),sample);
 assert.throws(()=>plain(second),/P06/);
 fs.unlinkSync(sample);
 fs.mkdirSync(sample);
 assert.throws(()=>systemPowerShell(root),/W05a/);
 fs.rmdirSync(sample);
 fs.writeFileSync(sample,'');
 assert.throws(()=>systemPowerShell(root),/W05c/);
 fs.unlinkSync(sample);
 assert.throws(()=>systemPowerShell(root),{code:'ENOENT'});
 console.log('Windows component links accepted, ERP links, empty and missing files rejected.');
} finally {fs.rmSync(t,{recursive:true,force:true});}
