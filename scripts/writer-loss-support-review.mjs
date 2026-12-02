// Incident-bound signed support observation. No clearance or dual-account substitution.
import {open,lstat,realpath} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {supportRequestMatchesCurrent,verifyConfiguredSupportApproval,supportRequestDigest} from './writer-loss-support-approval.mjs';
import {verifySupportOperator} from './writer-loss-authenticated-review.mjs';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const hash=b=>createHash('sha256').update(b).digest('hex');
const blocked={startupAllowed:false,recoveryAllowed:false,accountingVerified:false};
export async function readSupportApprovalFile(p,limit=8192){
 if(!isAbsolute(p)||!same(await realpath(p),p))throw Error('Plain approval file required.');
 const st=await lstat(p);
 if(!st.isFile()||st.size<1||st.size>limit)throw Error('Invalid approval file.');
 const f=await open(p,'r');
 try{
  const raw=await f.readFile(),after=await f.stat(),last=await lstat(p);
  if(raw.length!==st.size||['dev','ino','size','mtimeMs','ctimeMs'].some(k=>st[k]!==after[k]||st[k]!==last[k]))throw Error('Approval changed.');
  return raw.toString('utf8').replace(/^\uFEFF/,'');
 }finally{await f.close();}
}
async function evidenceFolder(root,incident){
 if(!/^[a-f0-9]{64}$/.test(incident?.incidentDigest??''))throw Error('Incident required.');
 const p=join(root,'writer-loss-evidence',incident.incidentDigest);
 if(!same(await realpath(p),p)||!(await lstat(p)).isDirectory())throw Error('Invalid evidence folder.');
 return p;
}
export async function verifyBoundSupportReview(root,context,credential,approval){
 try{
  if(!uuid(approval?.requestId))throw Error('Invalid approval request ID.');
  const folder=await evidenceFolder(root,context.incident),p=join(folder,'support-request-'+approval.requestId+'.json'),raw=await readSupportApprovalFile(p),request=JSON.parse(raw);
  const verified=verifyConfiguredSupportApproval(request,approval);
  if(verified.state!=='support-signature-matched')throw Error('Untrusted approval.');
  const auth=await verifySupportOperator(root,context.expected,credential);
  if(auth.state!=='single-admin-credential-verified'||auth.credentialsVerified!==true||!supportRequestMatchesCurrent(request,{...context,operator:auth.operator})||await readSupportApprovalFile(p)!==raw||verifyConfiguredSupportApproval(request,approval).state!=='support-signature-matched')throw Error('Current support review unavailable.');
  return {state:'support-review-matched',requestId:request.requestId,requestDigest:supportRequestDigest(request),reviewDigest:hash(JSON.stringify([supportRequestDigest(request),approval.signature])),expiresAt:approval.expiresAt,...blocked};
 }catch{return {state:'support-review-unavailable',...blocked};}
}
export async function retainSupportApproval(root,incident,approval,verified){
 if(verified?.state!=='support-review-matched'||verified.requestId!==approval?.requestId||!uuid(approval.requestId)||verified.reviewDigest!==hash(JSON.stringify([verified.requestDigest,approval.signature])))throw Error('Verified response required.');
 const folder=await evidenceFolder(root,incident),p=join(folder,'support-request-'+approval.requestId+'.json'),request=JSON.parse(await readSupportApprovalFile(p));
 if(verifyConfiguredSupportApproval(request,approval).state!=='support-signature-matched'||supportRequestDigest(request)!==verified.requestDigest)throw Error('Support signature expired or changed.');
 // Keep only signed fields; never persist arbitrary response metadata.
 const record=Object.fromEntries(['schema','kind','requestId','requestDigest','decision','reviewReference','issuedAt','expiresAt','signature'].map(k=>[k,approval[k]]));
 const raw=JSON.stringify(record)+'\n',target=join(folder,'support-approval-'+approval.requestId+'.json');
 try{
  const f=await open(target,'wx',0o600);
  try{await f.writeFile(raw);await f.sync();}finally{await f.close();}
  if(process.platform!=='win32'){const d=await open(folder,'r');try{await d.sync();}finally{await d.close();}}
 }catch(e){if(e.code!=='EEXIST')throw e;}
 if(await readSupportApprovalFile(target)!==raw)throw Error('Different retained response requires review.');
 return {state:'support-approval-retained',...blocked};
}
