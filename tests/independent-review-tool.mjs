// Offline reviewer tool. No private key input. The independent signer signs
// only the displayed request's canonical bytes on their own signing device.
import {readFileSync,writeFileSync,lstatSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {supportRequestDigest,supportApprovalPayload,verifyConfiguredSupportApproval} from '../scripts/writer-loss-support-approval.mjs';
const read=p=>{
 const s=lstatSync(p);
 if(!s.isFile()||s.size<1||s.size>8192)throw Error('Invalid review file.');
 return readFileSync(p);
};
function requestAt(file,digest){
 const request=JSON.parse(read(file));
 const keys='schema kind requestId incidentDigest evidenceDigest archiveSha256 backupInventoryDigest releaseDigest database operatorIdDigest operatorRevisionDigest createdAt startupAllowed recoveryAllowed accountingVerified'.split(' ');
 if(Object.keys(request).length!==keys.length||!keys.every(k=>Object.hasOwn(request,k))||
    Object.keys(request.database).length!==3||supportRequestDigest(request)!==digest||
    Date.parse(request.createdAt)>Date.now())throw Error('Request mismatch.');
 return request;
}
export function prepare(file,digest,reference,payloadFile){
 const r=requestAt(file,digest),now=Date.now();
 const a={schema:1,kind:'rs-nextward-recovery-review-approval',requestId:r.requestId,requestDigest:digest,
  decision:'approve-independent-review',reviewReference:reference,issuedAt:new Date(now).toISOString(),
  expiresAt:new Date(now+3600000).toISOString()};
 const bytes=supportApprovalPayload(a);
 writeFileSync(payloadFile,bytes,{mode:0o600,flag:'wx'});
 return {requestId:r.requestId,requestDigest:digest,reviewReference:reference,expiresAt:a.expiresAt};
}
export function assemble(file,digest,payloadFile,signatureFile,output){
 const r=requestAt(file,digest),bytes=read(payloadFile);
 const [,schema,kind,requestId,requestDigest,decision,reviewReference,issuedAt,expiresAt]=JSON.parse(bytes);
 const a={schema,kind,requestId,requestDigest,decision,reviewReference,issuedAt,expiresAt,signature:read(signatureFile).toString('base64')};
 if(!bytes.equals(supportApprovalPayload(a))||verifyConfiguredSupportApproval(r,a).state!=='support-signature-matched')
  throw Error('Expired, changed or untrusted review.');
 requestAt(file,digest);
 writeFileSync(output,JSON.stringify(a)+'\n',{mode:0o600,flag:'wx'});
 return {requestId,requestDigest,expiresAt,startupAllowed:false,recoveryAllowed:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  const [mode,...args]=process.argv.slice(2);
  if(mode==='prepare'&&args.length===4)console.log(prepare(...args));
  else if(mode==='assemble'&&args.length===5)console.log(assemble(...args));
  else throw Error();
 }catch{console.error('Review stopped. Check the original request, independent fingerprint, approval, expiry and fresh output path.');process.exitCode=1;}
}
