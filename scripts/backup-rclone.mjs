import {lstat,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {resolve,join} from 'node:path';
const relative='installer-runtime/rclone-windows-x64/rclone.exe';
async function plain(p,directory){
 const s=await lstat(p);
 if(s.isSymbolicLink()||(directory?!s.isDirectory():!s.isFile()))throw Error('Invalid bundled backup utility path.');
 return s;
}
/** New packaged Windows releases use an explicit, release-verified executable.
 * Legacy installations and non-Windows hosts keep their existing system tool.
 * Never fall back from a present but incomplete or corrupted bundled payload. */
export async function resolveBackupRclone(project,platform=process.platform){
 if(platform!=='win32')return 'rclone';
 const root=resolve(project),runtime=join(root,'installer-runtime'),folder=join(runtime,'rclone-windows-x64'),exe=join(root,relative),manifest=join(root,'PILOT-FILES.json');
 let records;
 try{await plain(manifest,false);records=JSON.parse(await readFile(manifest,'utf8'));}
 catch(e){if(e.code!=='ENOENT')throw e;}
 const expected=records?.[relative]?.sha256;
 if(expected===undefined){
  try{await lstat(folder);throw Error('Unregistered bundled backup utility.');}
  catch(e){if(e.code!=='ENOENT')throw e;}
  return 'rclone';
 }
 if(typeof expected!=='string'||!/^[a-f0-9]{64}$/.test(expected))throw Error('Invalid backup utility manifest.');
 await plain(root,true);await plain(runtime,true);await plain(folder,true);
 const before=await plain(exe,false);
 if(before.size<1||before.size>200*1024*1024)throw Error('Invalid backup utility size.');
 const hash=createHash('sha256');for await(const chunk of createReadStream(exe))hash.update(chunk);
 const after=await plain(exe,false);
 if(hash.digest('hex')!==expected||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ino!==after.ino)throw Error('Bundled backup utility integrity verification failed.');
 return exe;
}
