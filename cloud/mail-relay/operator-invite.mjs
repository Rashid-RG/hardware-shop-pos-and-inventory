// Trusted staging operator only; never installed as a public worker route.
// Cloudflare credentials are read by the operator CLI, not by the POS.
import {prepareMailEnrollmentInvite,publishPreparedMailEnrollmentInvite} from './enrollment.mjs';
import {open,lstat,realpath,link,unlink} from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const accountPattern=/^[a-f0-9]{32}$/i;
const databasePattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const ownerPattern=/^[A-Za-z0-9_-]{1,128}$/;
export function createStagingOperatorDatabase({mode,accountId,databaseId,apiToken,fetchImpl=globalThis.fetch}={}){
 if(mode!=='staging'||typeof accountId!=='string'||!accountPattern.test(accountId)||typeof databaseId!=='string'||!databasePattern.test(databaseId)||typeof apiToken!=='string'||!apiToken||/\s/.test(apiToken)||typeof fetchImpl!=='function')throw Error('Explicit staging database configuration required.');
 const url='https://api.cloudflare.com/client/v4/accounts/'+accountId+'/d1/database/'+databaseId+'/query';
 // This adapter is internal to the trusted operator process, not an HTTP
 // proxy. The caller is the reviewed enrollment module. No token or response
 // body is included in errors, and there is no automatic retry.
 return Object.freeze({prepare(sql){
  return Object.freeze({bind(...params){
   return Object.freeze({async first(){
    try{
     const res=await fetchImpl(url,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+apiToken,'Content-Type':'application/json'},body:JSON.stringify({sql,params:params.map(String)}),signal:AbortSignal.timeout(20000)});
     if(!res.ok)throw Error();
     const data=await res.json();
     if(data?.success!==true||!Array.isArray(data.result)||data.result.length!==1||data.result[0]?.success!==true||!Array.isArray(data.result[0].results)||data.result[0].results.length>1)throw Error();
     const row=data.result[0].results[0];
     if(row!==undefined&&(!row||typeof row!=='object'||Array.isArray(row)))throw Error();
     return row??null;
    }catch{throw Error('Staging database operation not confirmed. Review or resume the same prepared invitation.');}
   }});
  }});
 }});
}
async function privateDirectory(directory){
 if(typeof process.getuid!=='function'||typeof directory!=='string'||!path.isAbsolute(directory))throw Error('Use an absolute private directory on a trusted POSIX operator host.');
 const resolved=path.resolve(directory),stat=await lstat(resolved);
 if(!stat.isDirectory()||stat.isSymbolicLink()||stat.uid!==process.getuid()||(stat.mode&0o077)!==0||await realpath(resolved)!==resolved)throw Error('Private owner-only directory required.');
 return resolved;
}
async function syncDirectory(directory){
 const handle=await open(directory,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
 try{await handle.sync();}finally{await handle.close();}
}
async function readPrepared(filename){
 const handle=await open(filename,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{
  const stat=await handle.stat();
  if(!stat.isFile()||stat.uid!==process.getuid()||(stat.mode&0o077)!==0||stat.nlink!==1||stat.size<1||stat.size>2048)throw Error('Protected pending file unavailable.');
  return JSON.parse(await handle.readFile('utf8'));
 }finally{await handle.close();}
}
async function requireAbsent(filename){
 try{await lstat(filename);}catch(e){if(e?.code==='ENOENT')return;throw e;}
 throw Error('Invitation output already exists; do not overwrite it.');
}
// One pending package is durably retained before the D1 write. Explicit
// resume reuses it; a lost response cannot cause a replacement invitation.
// Only the ready file is approved for confidential delivery to the owner.
export async function runTrustedInvitation({db,action,ownerId,email,directory}={}){
 if(!db||!['issue','resume'].includes(action)||typeof ownerId!=='string'||!ownerPattern.test(ownerId))throw Error('Trusted issue or resume operation required.');
 const dir=await privateDirectory(directory),pending=path.join(dir,ownerId+'.pending.json'),ready=path.join(dir,ownerId+'.ready.json');
 await requireAbsent(ready);
 let prepared;
 if(action==='issue'){
  prepared=prepareMailEnrollmentInvite({ownerId,expectedEmail:email});
  const handle=await open(pending,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  try{await handle.writeFile(JSON.stringify(prepared)+'\n','utf8');await handle.sync();}finally{await handle.close();}
  await syncDirectory(dir);
 }else{
  prepared=await readPrepared(pending);
  if(prepared?.ownerId!==ownerId||prepared?.email!==email)throw Error('Pending owner differs.');
 }
 const confirmed=await publishPreparedMailEnrollmentInvite(db,prepared);
 // Atomic publication in the same private directory; never clobber output.
 // A crash before publication leaves only the exact pending package.
 await link(pending,ready);
 await syncDirectory(dir);
 await unlink(pending);
 await syncDirectory(dir);
 return Object.freeze({state:'ready',ownerId:confirmed.ownerId,installationId:confirmed.installationId,expiresAt:confirmed.expiresAt});
}
async function main(){
 const [action,ownerId,email,directory,...extra]=process.argv.slice(2);
 if(extra.length||!action||!ownerId||!email||!directory)throw Error('Usage: node cloud/mail-relay/operator-invite.mjs issue|resume OWNER EMAIL PRIVATE_DIRECTORY');
 const db=createStagingOperatorDatabase({mode:process.env.ARS_MAIL_OPERATOR_MODE,accountId:process.env.ARS_MAIL_OPERATOR_ACCOUNT_ID,databaseId:process.env.ARS_MAIL_OPERATOR_STAGING_DATABASE_ID,apiToken:process.env.CLOUDFLARE_API_TOKEN});
 const result=await runTrustedInvitation({db,action,ownerId,email,directory});
 // Do not print the invitation, email address, API credential, or raw errors.
 console.log(JSON.stringify(result));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 main().catch(()=>{console.error('Invitation operation not confirmed. Review the private output files; resume only the same pending package. Never replace an issued invitation automatically.');process.exitCode=1;});
}
