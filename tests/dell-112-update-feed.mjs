// HTTPS is scoped to the child server and its worker. The fake offer is inert
// padding. It has no installer, release code, or trust outside this fixture.
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import {execFileSync} from 'node:child_process';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import assert from 'node:assert/strict';

export async function createLabFeed(local,state) {
 assert.equal(state,path.join(local,'RS Nextward','ARS Distributor'));
 assert.match(path.basename(local),/^ars-112-lab-[a-z0-9]+$/i);
 const openssl=path.join(process.env.ProgramFiles,'Git','usr','bin','openssl.exe');
 const cert=path.join(local,'lab-cert.pem');
 const key=path.join(local,'lab-tls.pem');
 const feed=path.join(state,'release-feed-url.txt');
 const trust=path.join(state,'release-signing-public.pem');
 execFileSync(openssl,['req','-x509','-newkey','rsa:2048','-nodes','-days','2',
  '-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert],
  {cwd:local,windowsHide:true,stdio:'pipe',timeout:30000});
 const tls={key:fs.readFileSync(key),cert:fs.readFileSync(cert)};
 fs.unlinkSync(key);
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 fs.writeFileSync(trust,publicKey.export({format:'pem',type:'spki'}),{flag:'wx'});
 const version='1.1.3'; // Synthetic offer only. Never publish or activate.
 const bytes=Buffer.alloc(1024*1024,0x41);
 const sha256=createHash('sha256').update(bytes).digest('hex');
 const manifest=Buffer.from(JSON.stringify({product:'ARS Distributor',platform:'windows',version,sha256}));
 const signature=sign('sha256',manifest,privateKey);
 let pending,downloads=0;
 const server=https.createServer(tls,(req,res)=>{
  res.on('error',()=>{});
  if(req.method==='GET'){
   if(req.url==='/test/manifest.json')return res.end(manifest);
   if(req.url==='/test/manifest.sig')return res.end(signature);
   if(req.url==='/test/release.zip' && downloads<2){
    downloads++;
    res.writeHead(200,{'Content-Length':bytes.length});
    if(downloads===2)return res.end(bytes);
    pending=res;
    // The worker coalesces progress for 200 ms. Send several chunks, then
    // keep the response incomplete while the checkout uses the same server.
    res.write(bytes.subarray(0,131072));
    let offset=131072;
    const timer=setInterval(()=>{
     if(!res.destroyed)res.write(bytes.subarray(offset,offset+32768));
     offset+=32768;
     if(offset>=524288)clearInterval(timer);
    },450);
    res.once('close',()=>clearInterval(timer));
    return;
   }
  }
  res.writeHead(404).end();
 });
 await new Promise((resolve,reject)=>{
  server.once('error',reject);
  server.listen(0,'127.0.0.1',resolve);
 });
 try{
  fs.writeFileSync(feed,'https://127.0.0.1:'+server.address().port+'/test/',{flag:'wx'});
 }catch(error){server.close();throw error;}
 return {
  cert,version,sha256,
  interrupt(){
   assert.ok(downloads===1 && pending && !pending.destroyed);
   pending.destroy();
  },
  async close(){
   const stopped=new Promise(resolve=>server.close(resolve));
   server.closeAllConnections();
   await stopped;
   fs.unlinkSync(feed);
   fs.unlinkSync(trust);
  }
 };
}
