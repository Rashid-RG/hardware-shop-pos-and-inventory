// Trusted staging operator only; never installed as a public worker route.
// Cloudflare credentials are read by the operator CLI, not by the POS.
import {prepareMailEnrollmentInvite,publishPreparedMailEnrollmentInvite} from './enrollment.mjs';
import {approveStagingOwner,replaceExpiredInvitation,reissueExpiredSetup} from './enrollment-lifecycle.mjs';
import {open,lstat,realpath,link,unlink} from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const accountPattern=/^[a-f0-9]{32}$/i;
const databasePattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const ownerPattern=/^[A-Za-z0-9_-]{1,128}$/;
const installationPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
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
export async function runTrustedInvitation({db,action,ownerId,email,directory,previousInstallationId,setupId,previousIssuedAt}={}){
 if(!db||!['issue','resume','replace','resume-replacement','reissue','resume-reissue'].includes(action)||typeof ownerId!=='string'||!ownerPattern.test(ownerId))throw Error('Trusted invitation operation required.');
 const reissue=action==='reissue'||action==='resume-reissue';
 if(reissue?(!installationPattern.test(setupId)||!Number.isSafeInteger(previousIssuedAt)||previousIssuedAt<=0||previousIssuedAt+900>Math.floor(Date.now()/1000)):previousIssuedAt!==undefined)throw Error('Reviewed expired issue time required.');
 const replacement=action==='replace'||action==='resume-replacement';
 if(replacement?(typeof previousInstallationId!=='string'||!installationPattern.test(previousInstallationId)):previousInstallationId!==undefined)throw Error('Exact reviewed previous installation UUID required for replacement only.');
 if(setupId!==undefined&&(typeof setupId!=='string'||!installationPattern.test(setupId)||setupId===previousInstallationId||!reissue&&!['issue','replace'].includes(action)))throw Error('Fresh setup identity required.');
 const stem=reissue?ownerId+'.reissue-'+setupId+'-'+previousIssuedAt:replacement?ownerId+'.replacement-'+previousInstallationId:ownerId;
 const dir=await privateDirectory(directory),pending=path.join(dir,stem+'.pending.json'),ready=path.join(dir,stem+'.ready.json');
 await requireAbsent(ready);
 let prepared;
 if(action==='issue'||action==='replace'||action==='reissue'){
  prepared=prepareMailEnrollmentInvite({ownerId,expectedEmail:email});
  // Only the trusted operator can bind an independently reviewed fresh installer ID.
  if(setupId!==undefined)prepared=Object.freeze({...prepared,installationId:setupId});
  const handle=await open(pending,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  try{await handle.writeFile(JSON.stringify(prepared)+'\n','utf8');await handle.sync();}finally{await handle.close();}
  await syncDirectory(dir);
 }else{
  prepared=await readPrepared(pending);
  if(prepared?.ownerId!==ownerId||prepared?.email!==email)throw Error('Pending owner differs.');
 }
 const confirmed=reissue?await reissueExpiredSetup(db,{setupId,previousIssuedAt,prepared}):replacement?await replaceExpiredInvitation(db,{previousInstallationId,prepared}):await publishPreparedMailEnrollmentInvite(db,prepared);
 // Atomic publication in the same private directory; never clobber output.
 // A crash before publication leaves only the exact pending package.
 await link(pending,ready);
 await syncDirectory(dir);
 await unlink(pending);
 await syncDirectory(dir);
 return Object.freeze({state:'ready',ownerId:confirmed.ownerId,installationId:confirmed.installationId,expiresAt:confirmed.expiresAt});
}
// Approval remains an explicitly reviewed administrative action. The marker
// records operator intent, not identity proof. No request can invoke this CLI.
export async function runTrustedOperatorCommand({db,args}={}){
 if(!Array.isArray(args)||args.some(x=>typeof x!=='string'))throw Error('Invalid operator arguments.');
 const [action,ownerId,email,fourth,fifth,sixth,...extra]=args;
 if(!ownerId||!email)throw Error('Invalid operator arguments.');
 if(action==='reissue-for-setup'||action==='resume-reissue'){
  if(args.length!==7||args[6]!=='--reviewed'||!installationPattern.test(fourth)||!fifth||!(/^[1-9][0-9]{0,10}$/).test(sixth))throw Error('Review the exact setup and expired issue time.');
  return runTrustedInvitation({db,action:action==='resume-reissue'?action:'reissue',ownerId,email,setupId:fourth,directory:fifth,previousIssuedAt:Number(sixth)});
 }
 if(action==='issue-for-setup'||action==='replace-for-setup'){
  const replacement=action==='replace-for-setup';
  const [,,,setupId,directory]=args;
  const previousInstallationId=replacement?sixth:undefined;
  if(args.length!==(replacement?7:6)||args.at(-1)!=='--reviewed'||!directory||!installationPattern.test(setupId))throw Error('Reviewed setup identity required.');
  return runTrustedInvitation({db,action:replacement?'replace':'issue',ownerId,email,setupId,directory,previousInstallationId});
 }
 if(extra.length)throw Error('Invalid operator arguments.');
 if(action==='approve'){
  if(sixth!=='--reviewed'||typeof fifth!=='string'||!/^[1-9]\d{0,3}$/.test(fifth))throw Error('Reviewed approval and explicit daily quota required.');
  return approveStagingOwner(db,{ownerId,email,evidenceRef:fourth,dailyLimit:Number(fifth)});
 }
 if(action==='issue'||action==='resume'){
  if(!fourth||fifth!==undefined||sixth!==undefined)throw Error('Unexpected invitation arguments.');
  return runTrustedInvitation({db,action,ownerId,email,directory:fourth});
 }
 if(action==='replace'||action==='resume-replacement'){
  if(!fourth||!fifth||sixth!=='--reviewed')throw Error('Reviewed predecessor and private directory required.');
  return runTrustedInvitation({db,action,ownerId,email,previousInstallationId:fourth,directory:fifth});
 }
 throw Error('Unsupported operator action.');
}
async function main(){
 const db=createStagingOperatorDatabase({mode:process.env.ARS_MAIL_OPERATOR_MODE,accountId:process.env.ARS_MAIL_OPERATOR_ACCOUNT_ID,databaseId:process.env.ARS_MAIL_OPERATOR_STAGING_DATABASE_ID,apiToken:process.env.CLOUDFLARE_API_TOKEN});
 const result=await runTrustedOperatorCommand({db,args:process.argv.slice(2)});
 // Do not print the invitation, email address, API credential, or raw errors.
 console.log(JSON.stringify(result));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 main().catch(()=>{console.error('Invitation operation not confirmed. Review the private output files; resume only the same pending package. Never replace an issued invitation automatically. Approval and expired replacement require explicit review.');process.exitCode=1;});
}
