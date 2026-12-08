// Client-side encryption for the original managed rclone keys.
// The recovery code is 256 random bits, never a password, email or OAuth token.
// Only the authenticated ciphertext and public binding are sent to the broker.
import {b64url,randomSecret} from './google-identity.mjs';
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
const ownerOk=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const driveOk=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(x);
const keyOk=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
function decode(s,len){
 if(typeof s!=='string'||s.length!==Math.ceil(len*8/6)||!/^[A-Za-z0-9_-]+$/.test(s))throw Error('Invalid recovery encoding.');
 const raw=Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
 if(raw.length!==len||b64url(raw)!==s)throw Error('Invalid recovery encoding.');
 return raw;
}
const fields=['schema','kind','ownerId','algorithm','salt','iv','ciphertext'];
const cipherLength=16+64+64+2+256; // fixed-length payload; do not expose Drive identity length
const aad=e=>enc.encode(JSON.stringify(['ARS recovery envelope',e.schema,e.kind,e.ownerId,e.algorithm,e.salt,e.iv]));
export function validateRecoveryEnvelope(e){
 if(!e||typeof e!=='object'||Array.isArray(e)||Object.keys(e).length!==fields.length||!fields.every(k=>Object.hasOwn(e,k))||e.schema!==1||e.kind!=='ars-drive-recovery-keys'||!ownerOk(e.ownerId)||e.algorithm!=='HKDF-SHA256/AES-256-GCM')throw Error('Invalid recovery envelope.');
 decode(e.salt,32);decode(e.iv,12);decode(e.ciphertext,cipherLength);
 return Object.freeze(Object.fromEntries(fields.map(k=>[k,e[k]])));
}
export const generateRecoveryCode=randomSecret;
async function derive(code,salt,ownerId){
 const raw=decode(code,32);
 try{
  const material=await crypto.subtle.importKey('raw',raw,'HKDF',false,['deriveKey']);
  return await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:decode(salt,32),info:enc.encode('ARS recovery envelope v1:'+ownerId)},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
 }finally{raw.fill(0);}
}
export async function sealRecoveryKeys({ownerId,recoveryCode,password,salt,driveAccountId}={}){
 if(!ownerOk(ownerId)||!keyOk(password)||!keyOk(salt)||password===salt||!driveOk(driveAccountId))throw Error('Invalid managed backup keys.');
 const envelope={schema:1,kind:'ars-drive-recovery-keys',ownerId,algorithm:'HKDF-SHA256/AES-256-GCM',salt:randomSecret(),iv:b64url(crypto.getRandomValues(new Uint8Array(12)))};
 const payload=new Uint8Array(cipherLength-16);
 payload.set(enc.encode(password),0);payload.set(enc.encode(salt),64);
 new DataView(payload.buffer).setUint16(128,driveAccountId.length);
 payload.set(enc.encode(driveAccountId),130);
 try{
  const key=await derive(recoveryCode,envelope.salt,ownerId);
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv:decode(envelope.iv,12),additionalData:aad(envelope),tagLength:128},key,payload);
  return validateRecoveryEnvelope({...envelope,ciphertext:b64url(cipher)});
 }finally{payload.fill(0);}
}
export async function openRecoveryKeys(envelope,{ownerId,recoveryCode}={}){
 const e=validateRecoveryEnvelope(envelope);
 if(!ownerOk(ownerId)||e.ownerId!==ownerId)throw Error('Recovery owner differs.');
 let payload;
 try{
  const key=await derive(recoveryCode,e.salt,ownerId);
  payload=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(e.iv,12),additionalData:aad(e),tagLength:128},key,decode(e.ciphertext,cipherLength)));
  const n=new DataView(payload.buffer).getUint16(128);
  const password=dec.decode(payload.subarray(0,64)),salt=dec.decode(payload.subarray(64,128)),driveAccountId=dec.decode(payload.subarray(130,130+n));
  if(n<1||n>256||!keyOk(password)||!keyOk(salt)||password===salt||!driveOk(driveAccountId)||payload.subarray(130+n).some(v=>v!==0))throw Error('Invalid decrypted payload.');
  return Object.freeze({password,salt,driveAccountId});
 }catch{throw Error('Recovery code or encrypted key record is invalid.');}
 finally{payload?.fill(0);}
}
