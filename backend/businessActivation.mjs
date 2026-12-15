import {createPublicKey,randomUUID} from 'node:crypto';
import {lstat,open,readFile,rename,unlink} from 'node:fs/promises';
import {basename,join} from 'node:path';
import {verifyBusinessLicense,licenseRequest,issuerFingerprint} from '../scripts/business-license.mjs';

const maxBytes=8192;
function trustedIssuer(value){
 if(typeof value!=='string'||value.length>128)return null;
 try{
  const key=createPublicKey({key:Buffer.from(value,'base64'),format:'der',type:'spki'});
  return key.asymmetricKeyType==='ed25519'&&key.export({format:'der',type:'spki'}).toString('base64')===value?key:null;
 }catch{return null;}
}

// Only a verified dedicated runtime may enter this flow. Trust material comes
// from the launcher, never from the request, the license or its filename.
export function businessActivation(root,id,issuerSpki){
 if(id===null)return null;
 licenseRequest(id);
 if(basename(root)!==id)throw Error('Business runtime mismatch.');
 return activation(root,id,issuerSpki);
}

export function windowsPilotActivation(root,config,databaseUrl,platform){
 const id=config?.RSN_WINDOWS_TEST_ID, key=config?.RSN_WINDOWS_TEST_ISSUER;
 if(id===undefined&&key===undefined)return null;
 const password=config.ARS_WINDOWS_DB_PASSWORD;
 if(platform!=='win32'||config.ARS_WINDOWS_PILOT!=='1'||!/^([a-f0-9]{96})$/.test(password)||
    config.DATABASE_URL!==databaseUrl||databaseUrl!=='postgresql://ars:'+password+'@127.0.0.1:5433/hardware_pos_ars'||
    !trustedIssuer(key))throw Error('Invalid Windows TEST binding.');
 licenseRequest(id);
 return activation(root,id,key);
}
function activation(root,id,issuerSpki){
 const issuer=trustedIssuer(issuerSpki);
 const file=join(root,'license-test.json');
 function inspect(record){
   if(!issuer)return {state:'unavailable'};
   try{
     if(!record||Object.keys(record).sort().join(',')!=='grant,signature')return {state:'invalid'};
     const verified=verifyBusinessLicense(record,id,issuer);
     if(verified.expiresAt>8640000000000000)return {state:'invalid'};
     return {state:'verified',expiresAt:verified.expiresAt};
   }catch(err){
     if(err.message==='License belongs to another business.')return {state:'mismatch'};
     if(err.message==='License is not current.')return {state:record.grant.expiresAt<=Date.now()?'expired':'future'};
     return {state:'invalid'};
   }
 }
 async function status(){
   if(!issuer)return {state:'unavailable'};
   try{
     const stat=await lstat(file);
     if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>maxBytes)return {state:'unavailable'};
     return inspect(JSON.parse(await readFile(file,'utf8')));
   }catch(err){
     if(err.code==='ENOENT')return {state:'missing'};
     return {state:err instanceof SyntaxError?'invalid':'unavailable'};
   }
 }
 // Called only under the same first-account advisory lock as registration.
 async function activate(record,beforePublish=async()=>{}){
   const result=inspect(record);
   if(result.state!=='verified')return result;
   const current=await status();
   if(current.state==='verified'||current.state==='unavailable')return current;
   const data=JSON.stringify(record);
   if(Buffer.byteLength(data)>maxBytes)return {state:'invalid'};
   const tmp=join(root,'.license-'+randomUUID()+'.tmp');
   const handle=await open(tmp,'wx',0o600);
   try{
     try{await handle.writeFile(data);await handle.sync();}finally{await handle.close();}
     await beforePublish();
     await rename(tmp,file);
     return await status();
   }finally{await unlink(tmp).catch(()=>{});}
 }
 async function setupStatus(){
   const result=await status();
   if(!issuer||result.state==='verified'||result.state==='unavailable')return result;
   return {...result,request:{...licenseRequest(id),issuerFingerprint:issuerFingerprint(issuer)}};
 }
 return {status,activate,setupStatus};
}
