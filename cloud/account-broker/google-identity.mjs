// Fixed-provider OpenID Connect verification for the account broker.
// No caller-controlled issuer, key endpoint, or algorithm.
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
export const b64url=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
function bytes(value,max=16384){
 if(typeof value!=='string'||!value.length||value.length>max||! /^[A-Za-z0-9_-]+$/.test(value)||value.length%4===1)throw Error('Invalid identity encoding.');
 const raw=Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
 if(b64url(raw)!==value)throw Error('Noncanonical identity encoding.');
 return raw;
}
export const randomSecret=()=>b64url(crypto.getRandomValues(new Uint8Array(32)));
export const secretValid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{43}$/.test(v)&&bytes(v,43).length===32;
export const sha256=async v=>b64url(await crypto.subtle.digest('SHA-256',enc.encode(v)));
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const jsonPart=v=>{const out=JSON.parse(dec.decode(bytes(v)));if(!object(out))throw Error('Invalid identity claims.');return out;};
export function normalizedEmail(v){
 if(typeof v!=='string'||v.length>254||! /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(v))throw Error('Invalid owner email.');
 return v.toLowerCase();
}
export async function verifyGoogleIdentity(token,{clientId,nonce,now=Math.floor(Date.now()/1000),fetchKeys}={}){
 if(typeof clientId!=='string'||! /^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(clientId)||!secretValid(nonce)||!Number.isSafeInteger(now)||typeof fetchKeys!=='function'||typeof token!=='string'||token.length>16384)throw Error('Bound Google identity verification required.');
 const parts=token.split('.');
 if(parts.length!==3)throw Error('Invalid identity token.');
 const [h,p,s]=parts,header=jsonPart(h),claims=jsonPart(p);
 if(header.alg!=='RS256'||typeof header.kid!=='string'||! /^[A-Za-z0-9_-]{1,128}$/.test(header.kid)||header.crit!==undefined||header.jku!==undefined||header.jwk!==undefined||header.x5u!==undefined)throw Error('Unsupported identity signature.');
 const keySet=await fetchKeys();
 if(!Array.isArray(keySet?.keys)||keySet.keys.length>32)throw Error('Google keys unavailable.');
 const keys=keySet.keys.filter(k=>k?.kid===header.kid&&k.kty==='RSA'&&k.alg==='RS256'&&k.use==='sig');
 if(keys.length!==1)throw Error('Unknown Google signing key.');
 const key=keys[0];
 if(bytes(key.n,1024).length<256||key.e!=='AQAB')throw Error('Invalid Google signing key.');
 const imported=await crypto.subtle.importKey('jwk',{kty:'RSA',n:key.n,e:key.e,alg:'RS256',ext:true},{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
 if(!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',imported,bytes(s,1024),enc.encode(h+'.'+p)))throw Error('Invalid identity signature.');
 if(!['https://accounts.google.com','accounts.google.com'].includes(claims.iss)||claims.aud!==clientId||(claims.azp!==undefined&&claims.azp!==clientId)||claims.nonce!==nonce||!Number.isSafeInteger(claims.exp)||!Number.isSafeInteger(claims.iat)||claims.exp<=now||claims.iat>now+60||claims.iat<now-600||claims.exp<=claims.iat||(claims.nbf!==undefined&&(!Number.isSafeInteger(claims.nbf)||claims.nbf>now))||claims.email_verified!==true||typeof claims.sub!=='string'||! /^[A-Za-z0-9_-]{1,255}$/.test(claims.sub))throw Error('Google identity claims rejected.');
 return Object.freeze({subject:claims.sub,email:normalizedEmail(claims.email)});
}
export async function googlePublicKeys(){
 // Never follow a redirect from the fixed signing-key endpoint.
 const r=await globalThis.fetch('https://www.googleapis.com/oauth2/v3/certs',{redirect:'manual',headers:{Accept:'application/json'},signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('Google signing keys unavailable.');
 const raw=await r.text();if(raw.length>65536)throw Error('Google signing keys exceed limit.');return JSON.parse(raw);
}
