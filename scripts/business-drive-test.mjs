// Separate TEST namespace. Never scan, rotate or modify installed daily archives.
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {resolveBackupRcloneArgs,assertCloudUploadAllowed} from './backup-rclone.mjs';
import {verifyBusinessDriveConnection} from './drive-setup.mjs';
import {withDriveBackupLock} from './drive-backup-lock.mjs';
import {openBusinessDump} from './business-backup-envelope.mjs';
const exec=promisify(execFile);
const sha=data=>createHash('sha256').update(data).digest('hex');
function remote(id,digest){
 if(typeof id!=='string'||!/^rsn_biz_[0-9a-f]{32}$/.test(id)||typeof digest!=='string'||!(/^[0-9a-f]{64}$/.test(digest)))
   throw Error('Invalid business backup reference.');
 return 'ars-encrypted:rsn-test/v1/'+id+'/'+digest+'.enc';
}
export async function fetchBusinessCopy({id,key,digest,transport}){
 const file=remote(id,digest);
 if(await transport.verifyOwner()!==true)throw Error("Drive owner not verified.");
 const data=await transport.read(file);
 if(!Buffer.isBuffer(data)||sha(data)!==digest)throw Error('Business backup download mismatch.');
 const dump=openBusinessDump(id,key,data);
 if(await transport.verifyOwner()!==true)throw Error("Drive owner not verified.");
 return dump;
}
export async function publishBusinessCopy({id,key,archive,transport}){
 const data=Buffer.from(archive);
 openBusinessDump(id,key,data);
 const digest=sha(data),file=remote(id,digest);
 if(await transport.verifyOwner()!==true)throw Error("Drive owner not verified.");
 await transport.write(file,data);
 await fetchBusinessCopy({id,key,digest,transport});
 return Object.freeze({schema:1,businessId:id,digest});
}

// Internal entry point only. Owner identity and key must come from verified
// business recovery context, never untrusted request fields or an email alone.
export async function managedBusinessCopy({project,backupRoot,ownerEmail,accountId,assertCurrent,id,key,archive,digest}){
 if((archive===undefined)===(digest===undefined))throw Error('Choose one archive operation.');
 return withDriveBackupLock(backupRoot,async root=>{
   let binding;
   async function verifyOwner(){
     if(await assertCurrent(id)!==true)throw Error('Business context changed.');
     const hash=await verifyBusinessDriveConnection(project,ownerEmail,accountId);
     if(binding!==undefined&&binding!==hash)throw Error('Drive connection changed.');
     binding=hash;return true;
   }
   async function command(args){
     const ctx=await resolveBackupRcloneArgs(project);
     if(!ctx.args.length)throw Error('Protected configuration required.');
     try{
       return (await exec(ctx.exe,[...ctx.args,...args],{windowsHide:true,timeout:180000,maxBuffer:65*1024*1024,encoding:'buffer'})).stdout;
     }catch{throw Error('Drive transfer could not be verified.');}
   }
   const transport={verifyOwner,read:file=>command(['cat',file]),write:async(file,data)=>{
     const stage=await mkdtemp(join(root,'.rsn-test-'));
     try{
       const local=join(stage,'archive.enc');
       await writeFile(local,data,{flag:'wx',mode:0o600});
       await assertCloudUploadAllowed();
       await verifyOwner();
       await command(['copyto',local,file,'--immutable']);
     }finally{await rm(stage,{recursive:true,force:true});}
   }};
   return archive===undefined?fetchBusinessCopy({id,key,digest,transport}):publishBusinessCopy({id,key,archive,transport});
 });
}
