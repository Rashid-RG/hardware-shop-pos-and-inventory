// First-stage support artifact verification only. Never executes payload code.
// The registered publisher key is independently pinned to the setup trust root.
import {createHash,createPublicKey,verify} from 'node:crypto';
import {lstat,realpath,open,readdir} from 'node:fs/promises';
import {join,resolve,isAbsolute,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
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
export async function reviewRegisteredSupport(directory){
 if(process.platform!=='win32'||!process.env.LOCALAPPDATA||!isAbsolute(process.env.LOCALAPPDATA))throw Error('Registered Windows support review required.');
 const trust=join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor','release-signing-public.pem');
 const bytes=await snapshot(trust,65536),key=createPublicKey(bytes);
 if(key.asymmetricKeyType!=='rsa'||sha(key.export({type:'spki',format:'der'}))!==publisher)throw Error('Registered publisher key mismatch.');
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
