// Manual release acceptance: anonymous HTTPS access to the exact approved logos.
// No email delivery, credentials, database access, or production activation.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {businessEmailLogos} from '../backend/services/businessEmail.mjs';

import {setTimeout as delay} from 'node:timers/promises';
// Retry only temporary HTTP failures. Redirects, invalid content, permanent
// errors and an exhausted attempt budget still fail the release check.
async function artwork(url){
 for(const wait of [0,2000,8000]){
  if(wait)await delay(wait);
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(15000),headers:{Accept:'image/png'}});
  if(![502,503,504].includes(res.status)||wait===8000)return res;
  await res.body?.cancel();
  console.warn('Temporary artwork service error '+res.status+'. Retrying the pinned URL.');
 }
}
const assets=[
 ['ARS Distributors',businessEmailLogos.ars,'ars-distributors.png',160,160],
 ['RS Nextward',businessEmailLogos.rsNextward,'rs-nextward.png',350,72]
];
const signature=Buffer.from([137,80,78,71,13,10,26,10]);
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
let failed=false;
for(const [name,url,file,width,height] of assets){
 try{
  const parsed=new URL(url);
  if(parsed.origin!=='https://raw.githubusercontent.com'||parsed.search||parsed.hash||
    !new RegExp('^/Rashid-RG/hardware-shop-pos-and-inventory/[a-f0-9]{40}/public/email/'+file.replace('.','\\.')+'$').test(parsed.pathname))throw Error('Unexpected public artwork URL');
  const local=await readFile(new URL('../public/email/'+file,import.meta.url));
  if(local.length<24||!local.subarray(0,8).equals(signature)||local.readUInt32BE(16)!==width||local.readUInt32BE(20)!==height)throw Error('Local PNG dimensions or signature mismatch');
  const res=await artwork(url);
  if(res.status!==200||!res.body)throw Error('Anonymous HTTPS response '+res.status);
  if((res.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()!=='image/png')throw Error('Unexpected public response content type');
  const reader=res.body.getReader();
  const parts=[];let size=0;
  try{
   for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    size+=value.byteLength;
    if(size>256*1024){await reader.cancel();throw Error('Public artwork exceeds size limit');}
    parts.push(Buffer.from(value));
   }
  }finally{reader.releaseLock();}
  const remote=Buffer.concat(parts);
  if(!remote.equals(local))throw Error('Public artwork differs from approved local bytes');
  console.log('PASS '+name+' '+width+'x'+height+' SHA256 '+digest(remote));
 }catch(error){
  failed=true;
  console.error('FAIL '+name+': '+(error instanceof Error?error.message:'Verification failed'));
 }
}
if(failed){console.error('Public email artwork acceptance failed. Do not approve live email branding.');process.exitCode=1;}
else console.log('Both public logos verified. Actual Gmail/Outlook display and live delivery still require separate acceptance.');
