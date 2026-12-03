import {readFile,lstat} from 'node:fs/promises';
import {verify} from 'node:crypto';
import {pathToFileURL} from 'node:url';
export async function verifyDetached(manifest,signature,trust){
 for(const [path,limit] of [[manifest,65536],[signature,16384],[trust,65536]]){
  const s=await lstat(path);
  if(!s.isFile()||s.isSymbolicLink()||s.size<1||s.size>limit)throw Error('Invalid signature input.');
 }
 return verify('sha256',await readFile(manifest),await readFile(trust),await readFile(signature));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{if(process.argv.length!==5||!await verifyDetached(...process.argv.slice(2)))throw Error('Invalid signature.');}
 catch{console.error('ARS_SIGNATURE_INVALID');process.exitCode=1;}
}
