// Windows read-only archive observation. No extraction and no caller-supplied executable.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {join,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {lstat,realpath} from 'node:fs/promises';
import {fingerprintArchivedUploads} from './uninstall-table-fingerprints.mjs';
export async function observeWindowsArchivedUploads(root,backup){
 if(!isAbsolute(root))throw Error('Absolute runtime required.');
 return observeWindowsUploadArchiveDirectory(join(root,'backups'),backup);
}
export async function observeWindowsUploadArchiveDirectory(folder,backup){
 if(process.platform!=='win32'||!isAbsolute(folder)||!/^ars-[A-Za-z0-9_-]+-with-uploads\.dump$/.test(backup?.archive??''))throw Error('Bound Windows archive required.');
 const name=backup.archive.slice(0,-5)+'-uploads.zip',expected=backup.inventory?.[name];
 if(typeof expected!=='string'||! /^[a-f0-9]{64}$/.test(expected))throw Error('Retained upload archive digest required.');
 const archive=join(folder,name),script=fileURLToPath(new URL('./inspect-windows-archive-uploads.ps1',import.meta.url));
 const system=process.env.SystemRoot;
 if(!system||!isAbsolute(system))throw Error('Windows system directory unavailable.');
 const exe=join(system,'System32','WindowsPowerShell','v1.0','powershell.exe');
 for(const p of [archive,script,exe]){
  const st=await lstat(p);
  if(!st.isFile()||(await realpath(p)).toLowerCase()!==p.toLowerCase())throw Error('Unsafe archive observation path.');
 }
 const {stdout}=await promisify(execFile)(exe,['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-Archive',archive,'-ExpectedDigest',expected],{windowsHide:true,timeout:900000,maxBuffer:32*1024*1024});
 const report=JSON.parse(stdout.replace(/^\uFEFF/,''));
 if(report?.schema!==1||report.archiveDigest!==expected)throw Error('Archive observation binding differs.');
 return fingerprintArchivedUploads(report.entries);
}
