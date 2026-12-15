// Offline only. No default configuration, inherited rclone credentials or Drive.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {publishBusinessCopy,fetchBusinessCopy} from '../scripts/business-drive-test.mjs';
import {sealBusinessDump} from '../scripts/business-backup-envelope.mjs';
test('two businesses round-trip encrypted TEST archives through one local rclone crypt store',async()=>{
 const root=await mkdtemp(join(tmpdir(),'rsn-local-crypt-'));
 try{
   const config=join(root,'rclone.conf'),folder=join(root,'storage');
   await mkdir(folder);
   const run=(args,input)=>execFileSync('rclone',['--config',config,...args],{input,env:{HOME:root,PATH:process.env.PATH},timeout:20000,stdio:['pipe','pipe','pipe']});
   const secret=()=>run(['obscure','-'],randomBytes(32).toString('hex')).toString().trim();
   await writeFile(config,'[ars-encrypted]\ntype = crypt\nremote = '+folder+'\npassword = '+secret()+'\npassword2 = '+secret()+'\n',{mode:0o600,flag:'wx'});
   const transport={verifyOwner:async()=>true,read:async file=>run(['cat',file]),write:async(file,data)=>{
     const local=join(root,'archive.enc');
     await writeFile(local,data,{mode:0o600});
     run(['copyto',local,file,'--immutable']);
   }};
   const copies=[];
   for(let i=0;i<2;i++){
     const id='rsn_biz_'+randomBytes(16).toString('hex'),key=randomBytes(32);
     const dump=Buffer.from('PGDMPbusiness-'+i);
     const archive=sealBusinessDump(id,key,dump);
     const {digest}=await publishBusinessCopy({id,key,archive,transport});
     copies.push({id,key,dump,digest,transport});
   }
   for(const copy of copies)assert.deepEqual(await fetchBusinessCopy(copy),copy.dump);
   const paths=run(['lsf','ars-encrypted:rsn-test/v1','--dirs-only']).toString().trim().split(/\r?\n/).sort();
   assert.deepEqual(paths,copies.map(x=>x.id+'/').sort());
 }finally{await rm(root,{recursive:true,force:true});}
});
