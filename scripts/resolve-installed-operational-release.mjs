// Read-only Windows desktop launcher resolver. The backend re-verifies the
// terminal receipt and actual database under its own startup gate.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {pathToFileURL} from 'node:url';
import {inspectOperationalRelease} from './installed-operational-restart.mjs';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
const versionOk=v=>typeof v==='string'&&/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(v);
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
function readBoundFile(p,limit){
 if(!same(fs.realpathSync(p),p))throw Error('Selected release file path differs.');
 const before=fs.lstatSync(p);
 if(!before.isFile()||before.size<1||before.size>limit)throw Error('Invalid selected release file.');
 const fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
 try{
  if(!stable(before,fs.fstatSync(fd)))throw Error('Selected release file replaced.');
  const raw=fs.readFileSync(fd);
  if(raw.length!==before.size||!stable(before,fs.fstatSync(fd))||!stable(before,fs.lstatSync(p)))throw Error('Selected release file changed.');
  return raw;
 }finally{fs.closeSync(fd);}
}
// No process launch, selection edit, database contact, or activation grant.
// The native launcher and backend still enforce their own startup gates.
export async function resolveWindowsLaunchSelection(loc,{maintenance=false,coldAuthorizationDigest,assertProtected=async()=>true}={}){
 if(loc?.platform!=='win32'||typeof maintenance!=='boolean'||typeof assertProtected!=='function'||(maintenance&&coldAuthorizationDigest!==undefined))throw Error('Windows launch selection review required.');
 const check=async()=>{if(await assertProtected()!==true)throw Error('Windows launch selection protection lost.');return true;};
 const inspect=()=>inspectOperationalRelease(loc,check,coldAuthorizationDigest);
 await check();
 const r=await inspect();
 await check();
 if(!r)return maintenance?{schema:1,kind:'maintenance-release-observation',managed:false,executionAllowed:false}:{managed:false};
 const {project,version,digest,serverDigest}=r.release;
 if(!versionOk(version)||!path.isAbsolute(project)||!same(path.resolve(project),project)||!same(fs.realpathSync(project),project)||!fs.lstatSync(project).isDirectory())throw Error('Invalid selected release directory.');
 // Compare the same bytes as the managed desktop binding before launching.
 // Cloud and repair runtimes have separate binding policies.
 const verifyConfiguration=()=>{
  if(r.cloudRecoveryId||fs.existsSync(path.join(loc.control,'repair-operational-authorization.json')))return;
  const config=path.join(loc.runtime,'.env.local');
  try{
   if(!same(loc.runtime,r.runtime)||!(/^[a-f0-9]{64}$/).test(r.runtimeConfigDigest)||fs.lstatSync(config).nlink!==1||
      createHash('sha256').update(readBoundFile(config,65536)).digest('hex')!==r.runtimeConfigDigest)throw Error();
  }catch{throw Object.assign(Error('Managed configuration does not match the installed release.'),{code:'ARS_CONFIG_REVIEW'});}
 };
 verifyConfiguration();
 const pkg=path.join(project,'package.json'),server=path.join(project,'dist','server.cjs');
 const metadata=readBoundFile(pkg,65536);
 if(JSON.parse(metadata.toString('utf8')).version!==version)throw Error('Selected package version differs.');
 const hash=()=>createHash('sha256').update(readBoundFile(server,256*1024*1024)).digest('hex');
 if(hash()!==serverDigest)throw Error('Selected executable digest differs.');
 if(!isDeepStrictEqual(await inspect(),r)||!readBoundFile(pkg,65536).equals(metadata)||hash()!==serverDigest)throw Error('Selected release changed during review.');
 await check();
 verifyConfiguration();
 return maintenance?{schema:1,kind:'maintenance-release-observation',managed:true,project,runtime:r.runtime,version,digest,serverDigest,executionAllowed:false}:{managed:true,project,runtime:r.runtime,version,serverDigest};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  if(process.platform!=='win32'||process.argv.length>3)throw Error('Windows launcher required.');
  const maintenance=process.argv[2]==='--maintenance-review';
  console.log(JSON.stringify(await resolveWindowsLaunchSelection(installedStartupLocations(),{maintenance,coldAuthorizationDigest:maintenance?undefined:process.argv[2]})));
 }catch(error){
  if(error?.code==='ARS_CONFIG_REVIEW'){console.error('ARS_CONFIG_REVIEW');process.exitCode=23;}
  else{console.error('Installed release selection blocked. Contact RS Nextward support.');process.exitCode=1;}
 }
}
