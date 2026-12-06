import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {verifyDetached} from '../scripts/verify-windows-signature.mjs';
test('detached verification requires no external OpenSSL and rejects tampering',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ars-signature-'));
 try{
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const m=join(dir,'manifest'),s=join(dir,'signature'),k=join(dir,'trust');
  const payload=Buffer.from('signed manifest');
  await writeFile(m,payload);await writeFile(s,sign('sha256',payload,privateKey));await writeFile(k,publicKey.export({type:'spki',format:'pem'}));
  assert.equal(await verifyDetached(m,s,k),true);
  const entry=fileURLToPath(new URL('../scripts/verify-windows-signature.mjs',import.meta.url));
  execFileSync(process.execPath,[entry,m,s,k],{env:{...process.env,PATH:'',NODE_OPTIONS:'',NODE_PATH:''}});
  await writeFile(m,'changed');assert.equal(await verifyDetached(m,s,k),false);
  assert.throws(()=>execFileSync(process.execPath,[entry,m,s,k],{stdio:'pipe'}));
  await writeFile(m,payload);const wrong=generateKeyPairSync('rsa',{modulusLength:2048}).publicKey;
  await writeFile(k,wrong.export({type:'spki',format:'pem'}));assert.equal(await verifyDetached(m,s,k),false);
  await writeFile(s,Buffer.alloc(16385));await assert.rejects(verifyDetached(m,s,k));
 }finally{await rm(dir,{recursive:true,force:true});}
});
