// First-stage support artifact verification only. Never executes payload code.
// The registered publisher key is independently pinned to the setup trust root.
import {createHash,createPublicKey,verify} from 'node:crypto';
import {lstat,realpath,open,readdir} from 'node:fs/promises';
import {join,resolve,isAbsolute,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {assertScopedMigrationAcceptance} from './windows-coordinator-migration-execution-policy.mjs';
const publisher='5585a52128cf936b283116885a9c6f47555827ea1f092e9e82651ef77a0a9fb6';
const payload='windows-compatibility-images.ps1';
const inventory=['manifest.json','manifest.sig',payload].sort();
const sha=b=>createHash('sha256').update(b).digest('hex');
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
async function plain(path,directory){
 if(!isAbsolute(path)||!same(resolve(path),path))throw Error('Absolute canonical support path required.');
 for(let cursor=path;;cursor=dirname(cursor)){
  const s=await lstat(cursor);
  if(s.isSymbolicLink()||!same(await realpath(cursor),cursor)||(cursor===path&&!directory?!s.isFile():!s.isDirectory()))throw Error('Linked or invalid support path.');
  if(dirname(cursor)===cursor)break;
 }
 return lstat(path);
}
async function snapshot(path,limit){
 const first=await plain(path,false);
 if(first.size<1||first.size>limit)throw Error('Support asset size invalid.');
 const fd=await open(path,'r');
 try{
  const before=await fd.stat();
  if(!stable(first,before))throw Error('Support asset changed.');
  const bytes=Buffer.alloc(before.size);
  let pos=0;
  while(pos<bytes.length){const {bytesRead}=await fd.read(bytes,pos,bytes.length-pos,pos);if(!bytesRead)throw Error('Support asset truncated.');pos+=bytesRead;}
  if(!stable(before,await fd.stat())||!stable(before,await plain(path,false)))throw Error('Support asset changed.');
  return bytes;
 }finally{await fd.close();}
}
function verifyManifest(raw,signature,key,bytes){
 if(!verify('sha256',raw,key,signature))throw Error('Support manifest signature invalid.');
 const m=JSON.parse(raw.toString('utf8'));
 const keys=['schema','kind','product','platform','originalVersion','sourceCommit','file','sha256'];
 if(!m||Object.keys(m).length!==keys.length||!keys.every(k=>Object.hasOwn(m,k))||
 m.schema!==1||m.kind!=='windows-coordinator-executor-support'||m.product!=='ARS Distributor'||m.platform!=='windows'||
 m.originalVersion!=='1.0.12'||typeof m.sourceCommit!=='string'||!/^[a-f0-9]{40}$/.test(m.sourceCommit)||
 m.file!==payload||m.sha256!==sha(bytes))throw Error('Support manifest scope or payload digest mismatch.');
 return m;
}
// Pure validation with a supplied key for isolated test fixtures. This does
// not confer production trust. Only reviewRegisteredSupport uses the pin.
export async function inspectSupportArtifact(directory,key){
 await plain(directory,true);
 const names=async()=>JSON.stringify((await readdir(directory)).sort());
 if(await names()!==JSON.stringify(inventory))throw Error('Unexpected support inventory.');
 const paths=[join(directory,'manifest.json'),join(directory,'manifest.sig'),join(directory,payload)];
 const limits=[65536,16384,1048576];
 const bytes=await Promise.all(paths.map((p,i)=>snapshot(p,limits[i])));
 const m=verifyManifest(bytes[0],bytes[1],key,bytes[2]);
 for(let i=0;i<paths.length;i++)if(!bytes[i].equals(await snapshot(paths[i],limits[i])))throw Error('Support artifact changed during review.');
 if(await names()!==JSON.stringify(inventory))throw Error('Support inventory changed.');
 return Object.freeze({schema:1,kind:'windows-coordinator-support-observation',sourceCommit:m.sourceCommit,originalVersion:m.originalVersion,payloadDigest:m.sha256,manifestDigest:sha(bytes[0]),signatureVerified:true,executionAllowed:false,migrationAllowed:false,activationAllowed:false});
}
async function readRegisteredKey(){
 if(process.platform!=='win32'||!process.env.LOCALAPPDATA||!isAbsolute(process.env.LOCALAPPDATA))throw Error('Registered Windows support review required.');
 const trust=join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor','release-signing-public.pem');
 const bytes=await snapshot(trust,65536),key=createPublicKey(bytes);
 if(key.asymmetricKeyType!=='rsa'||sha(key.export({type:'spki',format:'der'}))!==publisher)throw Error('Registered publisher key mismatch.');
 return {trust,bytes,key};
}
export async function inspectSignedMigrationOffer(feed,key,fetcher=fetch){
 const base=new URL(feed);
 if(base.protocol!=='https:'||base.username||base.password||base.search||base.hash||!base.pathname.endsWith('/'))throw Error('Invalid registered release feed.');
 async function asset(name,limit){
  const r=await fetcher(new URL(name,base),{redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!r.ok||!r.body){await r.body?.cancel();throw Error('Signed migration offer unavailable.');}
  const chunks=[];let size=0;
  for await(const chunk of r.body){size+=chunk.length;if(size>limit)throw Error('Signed migration offer too large.');chunks.push(chunk);}
  if(!size)throw Error('Signed migration offer empty.');
  return Buffer.concat(chunks,size);
 }
 const [raw,signature]=await Promise.all([asset('manifest.json',65536),asset('manifest.sig',16384)]);
 return verifyOffer(raw,signature,key);
}
function verifyOffer(raw,signature,key){
 if(!verify('sha256',raw,key,signature))throw Error('Current offer signature invalid.');
 const m=JSON.parse(raw.toString('utf8'));
 if(m?.product!=='ARS Distributor'||m.platform!=='windows'||typeof m.version!=='string'||!/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(m.version)||typeof m.commit!=='string'||!/^[a-f0-9]{40}$/.test(m.commit)||typeof m.sha256!=='string'||!/^[a-f0-9]{64}$/.test(m.sha256))throw Error('Current offer scope invalid.');
 return Object.freeze({signatureVerified:true,version:m.version,sourceCommit:m.commit,archiveDigest:m.sha256});
}
export async function reviewRegisteredMigrationOffer(){
 const {trust,bytes,key}=await readRegisteredKey();
 const path=join(dirname(trust),'release-feed-url.txt');
 const config=await snapshot(path,2048);
 const result=await inspectSignedMigrationOffer(config.toString('utf8').trim(),key);
 if(!config.equals(await snapshot(path,2048))||!bytes.equals(await snapshot(trust,65536)))throw Error('Registered feed or key changed.');
 return result;
}
// Only the explicitly scoped acceptance route may use a locally retained
// signed offer. No feed URL or publisher trust is changed.
export async function reviewScopedMigrationOffer(version){
 const loc=installedStartupLocations();
 if(loc.platform!=='win32'||version!=='1.0.17')throw Error('Exact scoped Windows acceptance offer required.');
 const registration=await snapshot(join(loc.state,'runtime-registration.json'),65536);
 const toolProject=JSON.parse(registration.toString('utf8')).project;
 const scope={loc,toolProject,version};
 assertScopedMigrationAcceptance(scope);
 const {trust,bytes,key}=await readRegisteredKey();
 const folder=join(loc.state,'prepared-releases',version);
 const mp=join(folder,'.ars-release-manifest.json'),sp=join(folder,'.ars-release-manifest.sig');
 const raw=await snapshot(mp,65536),sig=await snapshot(sp,16384);
 const offer=verifyOffer(raw,sig,key);
 if(offer.version!==version||!raw.equals(await snapshot(mp,65536))||!sig.equals(await snapshot(sp,16384))||!bytes.equals(await snapshot(trust,65536))||!registration.equals(await snapshot(join(loc.state,'runtime-registration.json'),65536)))throw Error('Scoped signed offer changed.');
 assertScopedMigrationAcceptance(scope);
 return Object.freeze({...offer,acceptanceOnly:true});
}
export async function reviewRegisteredSupport(directory){
 const {trust,bytes,key}=await readRegisteredKey();
 const result=await inspectSupportArtifact(directory,key);
 if(!bytes.equals(await snapshot(trust,65536)))throw Error('Registered publisher key changed.');
 return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  if(process.argv.length!==3)throw Error('Exact support artifact directory required.');
  console.log(JSON.stringify(await reviewRegisteredSupport(process.argv[2])));
 }catch(error){console.error('Support review blocked: '+error.message);process.exitCode=1;}
}
