// Internal staged cloud uploads verification. The installed lifecycle retains
// the original shutdown and DB maintenance scope; never switches live storage.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {join,dirname,basename,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdir,lstat,realpath} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {fingerprintArchivedUploads,fingerprintRecoveryUploads,compareRecoveryUploads} from './uninstall-table-fingerprints.mjs';
import {verifiedDownloadedRecovery} from './cloud-recovery-download.mjs';
import {readCloudDrillReceipt,recoveryHandoffEvidenceBlockers} from './cloud-recovery-preflight.mjs';
const run=promisify(execFile),hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export function requireMatchingStagedUploads(report,expectedDigest,actual){
 if(report?.schema!==1||!hex(expectedDigest)||report.archiveDigest!==expectedDigest)throw Error('Upload archive observation mismatch.');
 const expected=fingerprintArchivedUploads(report.entries);
 if(compareRecoveryUploads(expected,actual)!=='matched')throw Error('Staged uploaded files differ from archive.');
 return Object.freeze({archiveDigest:expectedDigest,inventory:expected,stagedFilesMatched:true,operationalUploadsChanged:false,operationalRecoveryAuthorized:false});
}
export async function stageCloudRecoveryUploads(scope,{backupRoot,destination,stem,id,drillId}={}){
 if(process.platform!=='win32'||!scope?.signal||typeof scope.assertActive!=='function'||!isAbsolute(destination||'')||!isAbsolute(backupRoot||''))throw Error('Protected Windows staging scope required.');
 const check=async()=>{await scope.assertActive();scope.signal.throwIfAborted();};
 await check();
 const initial=await readCloudDrillReceipt(backupRoot,stem,id,drillId);
 if(recoveryHandoffEvidenceBlockers(initial).length)throw Error('Cloud recovery evidence incomplete.');
 const copy=await verifiedDownloadedRecovery(backupRoot,stem,id);
 const name=basename(copy.archive).slice(0,-5)+'-uploads.zip',archive=join(dirname(copy.archive),name),digest=initial.memberDigests[name];
 if(!hex(digest)||!copy.includesUploads)throw Error('Bound uploads archive required.');
 const system=process.env.SystemRoot;
 if(!isAbsolute(system||''))throw Error('Windows system directory unavailable.');
 const exe=join(system,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const inspect=fileURLToPath(new URL('./inspect-windows-archive-uploads.ps1',import.meta.url));
 const stage=fileURLToPath(new URL('./stage-windows-cloud-uploads.ps1',import.meta.url));
 for(const p of [exe,inspect,stage,archive]){
  const st=await lstat(p);
  if(!st.isFile()||st.isSymbolicLink()||(await realpath(p)).toLowerCase()!==p.toLowerCase())throw Error('Unsafe staging file.');
 }
 const invoke=(script,args)=>run(exe,['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,...args],{windowsHide:true,timeout:900000,maxBuffer:32*1024*1024,signal:scope.signal});
 const {stdout}=await invoke(inspect,['-Archive',archive,'-ExpectedDigest',digest]);
 const report=JSON.parse(stdout.replace(/^\uFEFF/,''));
 if(report.schema!==1||report.archiveDigest!==digest)throw Error('Archive evidence mismatch.');
 fingerprintArchivedUploads(report.entries);
 await check();
 const folder=join(destination,'candidate-uploads');
 await mkdir(folder,{mode:0o700});
 await invoke(stage,['-Archive',archive,'-ExpectedDigest',digest,'-Destination',folder]);
 await check();
 const actual=await fingerprintRecoveryUploads(folder,{signal:scope.signal});
 const result=requireMatchingStagedUploads(report,digest,actual);
 if(!isDeepStrictEqual(initial,await readCloudDrillReceipt(backupRoot,stem,id,drillId)))throw Error('Selected cloud copy changed.');
 await check();
 return result;
}
