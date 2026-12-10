// Resolve only the fixed, authenticated candidate rehearsal entry. The
// registered original supervisor remains the execution and backup root.
import {join,isAbsolute} from 'node:path';
import {lstat,realpath,open} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const fields=['project','version','digest','serverDigest'];
const members=['rehearse-windows-update-container.ps1','windows-compatibility-images.ps1','windows-prepared-fingerprint.ps1','windows-setup-destination.ps1','verify-backup.mjs','mint/compatibility-api-probe.mjs','mint/compatibility-write-probe.mjs'];
async function snapshot(path){
 const st=await lstat(path);
 if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size<1||st.size>4*1024*1024||!same(await realpath(path),path))throw Error('Invalid signed rehearsal member.');
 const fd=await open(path,'r');
 try{
  const raw=await fd.readFile();
  if(raw.length!==st.size||[await fd.stat(),await lstat(path)].some(x=>['dev','ino','size','mtimeMs','ctimeMs'].some(k=>x[k]!==st[k])))throw Error('Signed rehearsal member changed.');
  return createHash('sha256').update(raw).digest('hex');
 }finally{await fd.close();}
}
export async function selectSignedFinalRehearsal({loc,toolProject,candidate,correctedToolkit,releaseHost,assertProtected}={}){
 if(loc?.platform!=='win32'||!isAbsolute(toolProject||'')||!isAbsolute(loc.state||'')||typeof releaseHost?.verifyRelease!=='function'||typeof assertProtected!=='function')throw Error('Protected Windows rehearsal selection required.');
 if(await assertProtected()!==true)throw Error('Final rehearsal protection lost.');
 // Ordinary installed coordinator still uses its own fixed entry.
 if(correctedToolkit===undefined)return Object.freeze({script:join(toolProject,'scripts',members[0]),async assertCurrent(){if(await assertProtected()!==true)throw Error('Final rehearsal protection lost.');return true;}});
 if(!candidate||!correctedToolkit||!fields.every(k=>candidate[k]===correctedToolkit[k])||!hex(candidate.digest)||!hex(candidate.serverDigest)||!/^1\.0\.(1[5-9]|[2-9][0-9]|[1-9][0-9]{2,8})$/.test(candidate.version||'')||!same(candidate.project,join(loc.state,'prepared-releases',candidate.version))||same(candidate.project,toolProject))throw Error('Exact corrected signed rehearsal candidate required.');
 const selected=Object.freeze(Object.fromEntries(fields.map(k=>[k,candidate[k]])));
 const root=join(selected.project,'scripts');
 async function inventory(){
  const values=[];
  for(const name of members)values.push(await snapshot(join(root,name)));
  return values;
 }
 if(await releaseHost.verifyRelease(selected)!==true||await assertProtected()!==true)throw Error('Signed rehearsal release not verified.');
 const before=await inventory();
 async function assertCurrent(){
  if(await assertProtected()!==true||await releaseHost.verifyRelease(selected)!==true)throw Error('Signed rehearsal protection or release changed.');
  const after=await inventory();
  if(before.some((v,i)=>v!==after[i])||await assertProtected()!==true)throw Error('Signed rehearsal members changed.');
  return true;
 }
 await assertCurrent();
 return Object.freeze({script:join(root,members[0]),assertCurrent});
}
