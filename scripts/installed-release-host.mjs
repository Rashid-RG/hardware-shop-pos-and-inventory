// Coordinator-facing release identity contract. Native review supplies the
// platform-specific signed-source and build provenance; this module binds
// the exact descriptors and checks the current executable independently.
import {lstat,realpath,open} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const versionOk=v=>typeof v==='string'&&/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(v);
const samePath=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
export function validateReleaseReview(review,{project,version,role}){
 if(!['previous','candidate'].includes(role)||!versionOk(version)||!isAbsolute(project)||review?.schema!==1||review.activationAllowed!==false||!samePath(review.project,project)||review.version!==version||!hex(review.digest)||!hex(review.serverDigest)||!(role==='candidate'?review.provenance==='signed-source-and-local-build':['signed-source-and-local-build','retained-initial-installation'].includes(review.provenance)))throw Error('Native release provenance mismatch.');
 return Object.freeze({project,version,digest:review.digest,serverDigest:review.serverDigest});
}
async function serverDigest(project){
 const path=join(project,'dist','server.cjs'),st=await lstat(path);
 if(!st.isFile()||st.size<1||st.size>256*1024*1024||!samePath(await realpath(path),path))throw Error('Invalid installed executable.');
 const fd=await open(path,'r');
 try{
  const hash=createHash('sha256');
  for await(const chunk of fd.createReadStream({autoClose:false}))hash.update(chunk);
  for(const after of [await fd.stat(),await lstat(path)])if(['dev','ino','size','mtimeMs','ctimeMs'].some(k=>st[k]!==after[k]))throw Error('Installed executable changed.');
  return hash.digest('hex');
 }finally{await fd.close();}
}
export function createInstalledReleaseHost({loc,native,previousProject,previousVersion,candidateVersion}={}){
 if(!loc||!['win32','linux'].includes(loc.platform)||typeof native?.assertMutex!=='function'||typeof native?.reviewNativeRelease!=='function'||typeof previousProject!=='string'||!isAbsolute(previousProject)||![previousVersion,candidateVersion].every(versionOk))throw Error('Trusted installed release host required.');
 const newer=candidateVersion.split('.').map(Number),older=previousVersion.split('.').map(Number);
 const delta=newer.map((n,i)=>n-older[i]).find(n=>n!==0);
 if(!(delta>0))throw Error('Candidate must be newer than previous release.');
 const candidateProject=join(loc.state,loc.platform==='win32'?'prepared-releases':'staged-releases',candidateVersion);
 const requests={previous:{project:previousProject,version:previousVersion,role:'previous'},candidate:{project:candidateProject,version:candidateVersion,role:'candidate'}};
 let retained;
 async function inspect(role){
  if(await native.assertMutex()!==true)throw Error('Native update mutex required.');
  const request=requests[role];
  if(!samePath(await realpath(request.project),request.project))throw Error('Invalid release directory.');
  const result=validateReleaseReview(await native.reviewNativeRelease(request.project,request.version,role),request);
  if(await serverDigest(result.project)!==result.serverDigest||await native.assertMutex()!==true)throw Error('Release executable or mutex changed.');
  return result;
 }
 return Object.freeze({
  async resolvePair(){
   if(retained)throw Error('Release pair already bound.');
   const previous=await inspect('previous'),candidate=await inspect('candidate');
   if(previous.digest===candidate.digest||samePath(previous.project,candidate.project))throw Error('Distinct release pair required.');
   retained=Object.freeze({previous,candidate});return retained;
  },
  async verifyRelease(release){
   if(!retained)throw Error('Release pair not yet bound.');
   const role=['previous','candidate'].find(k=>retained[k].digest===release?.digest);
   if(!role)return false;
   const expected=retained[role],actual=await inspect(role);
   return ['project','version','digest','serverDigest'].every(k=>release[k]===expected[k]&&actual[k]===expected[k]);
  }
 });
}
