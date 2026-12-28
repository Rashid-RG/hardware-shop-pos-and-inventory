// Use rclone's real crypt backend over an empty local directory only.
// Each "PC" has an independent config, home and cache. Never inherit a remote.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,readdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const digest=b=>createHash('sha256').update(b).digest('hex');
export async function encryptedReplacement(payload,original,recover,afterRestore){
 const root=mkdtempSync(join(tmpdir(),'ars-crypt-ci-'));
 try{
  const vault=join(root,'vault');
  mkdirSync(vault);
  function machine(name,keys){
   assert.equal(keys.driveAccountId,original.driveAccountId);
   const home=join(root,name);
   mkdirSync(home);
   const config=join(home,'fixture.conf');
   const run=(args,input)=>execFileSync('rclone',['--config',config,'--retries','1','--low-level-retries','1',...args],
    {input,cwd:home,env:{HOME:home,PATH:process.env.PATH},timeout:30000,maxBuffer:32*1024*1024,stdio:'pipe'});
   const obscure=value=>run(['obscure','-'],value+'\n').toString().trim();
   writeFileSync(config,['[ars-encrypted]','type = crypt','remote = '+vault,'filename_encryption = standard',
    'directory_name_encryption = true','password = '+obscure(keys.password),'password2 = '+obscure(keys.salt),''].join('\n'),{mode:0o600});
   return run;
  }
  const remote='ars-encrypted:daily/fixture.dump';
  const send=machine('original',original);
  send(['rcat',remote],payload);
  const files=readdirSync(vault,{recursive:true,withFileTypes:true}).filter(d=>d.isFile());
  assert.equal(files.length,1);
  const encrypted=join(files[0].parentPath,files[0].name);
  assert.notEqual(files[0].name,'fixture.dump');
  const bytes=readFileSync(encrypted);
  assert.equal(bytes.subarray(0,8).toString(),'RCLONE\0\0');
  assert.notEqual(digest(bytes),digest(payload));
  rmSync(join(root,'original'),{recursive:true});
  const keys=await recover();
  const read=machine('replacement',keys);
  const restored=read(['cat',remote]);
  assert.equal(digest(restored),digest(payload));
  if(afterRestore){
   const audit=machine('independent',keys);
   await afterRestore(restored,(archive,next)=>{
    assert.match(archive,/^ars-hardware_pos_ars-[0-9-]+[a-f0-9]{32}-v2-database-only\.dump$/);
    const path='ars-encrypted:daily/'+archive;
    read(['rcat',path],next);
    const copy=audit(['cat',path]);
    const old=audit(['cat',remote]);
    assert.equal(digest(old),digest(payload));
    assert.equal(digest(copy),digest(next));
    assert.notEqual(digest(copy),digest(old));
    assert.equal(readdirSync(vault,{recursive:true,withFileTypes:true}).filter(d=>d.isFile()).length,2);
    return {copy,localHash:digest(next),remoteHash:digest(copy),priorCopyVerified:true};
   });
  }
  // Damage only the disposable copy after a successful read.
  bytes[bytes.length-1]^=1;
  writeFileSync(encrypted,bytes);
  assert.throws(()=>read(['cat',remote]),error=>error.status>0);
  return restored;
 }finally{rmSync(root,{recursive:true,force:true});}
}
