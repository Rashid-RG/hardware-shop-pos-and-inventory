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
 async function status(details=false){
   if(!issuer)return {state:'unavailable'};
   try{
     const stat=await lstat(file);
     if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>maxBytes)return {state:'unavailable'};
     const record=JSON.parse(await readFile(file,'utf8'));
     const result=inspect(record);
     if(details&&(result.state==='verified'||result.state==='expired')){
       if(record.grant.expiresAt>8640000000000000)return {state:'invalid'};
       return {...result,businessId:id,serial:record.grant.serial,expiresAt:record.grant.expiresAt};
     }
     return result;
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
   return publish(record,beforePublish);
 }
 async function publish(record,beforePublish){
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
 // Only local authenticated owners can review. Publication is serialized
 // with first-account setup by the caller's database advisory lock.
 async function renewal(record,expectedSerial,beforePublish=null){
   const prior=await status(true);
   if(!prior.serial||prior.serial!==expectedSerial)return {state:'changed'};
   const candidate=inspect(record);
   if(candidate.state!=='verified')return candidate;
   if(record.grant.serial===prior.serial||candidate.expiresAt<=prior.expiresAt)return {state:'not-longer'};
   if(!beforePublish)return {state:'preview',businessId:id,serial:record.grant.serial,expiresAt:candidate.expiresAt};
   await publish(record,async()=>{
    const latest=await status(true);
    if(latest.serial!==prior.serial||latest.expiresAt!==prior.expiresAt||inspect(record).state!=='verified')
     throw Error('License changed before publication.');
    await beforePublish();
   });
   const saved=await status(true);
   if(saved.serial!==record.grant.serial||saved.state!=='verified')throw Error('Check installed license.');
   return saved;
 }
 return {status,activate,setupStatus,subscription:()=>status(true),renewal};
}
