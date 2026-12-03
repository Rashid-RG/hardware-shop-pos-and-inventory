// Disposable process used by the Windows switch journal rehearsal.
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {waitForInstalledRelease} from './verify-installed-release-readiness.mjs';

if(process.send){
 const mode=process.argv[3]||'normal';
 if(mode==='exit-before-ready')process.exit(12);
 const {createServer}=await import('node:http');
 const server=createServer((_request,response)=>response.end(JSON.stringify({
  ok:true,status:'ready',database:'reachable',sourceOfTruth:'normalized',
  buildVersion:process.argv[2],processId:process.pid
 })));
 process.once('disconnect',()=>server.close());
 server.listen(0,'127.0.0.1',()=>process.send(server.address().port));
}else{
 const [actual,expected,mode='normal',...extra]=process.argv.slice(2);
 if(extra.length||!['normal','exit-before-ready'].includes(mode)||![actual,expected].every(v=>typeof v==='string'&&/^[0-9]+\.[0-9]+\.[0-9]+$/.test(v)))throw Error('Invalid disposable readiness fixture.');
 const child=fork(new URL(import.meta.url),[actual,mode],{stdio:['ignore','ignore','ignore','ipc']});
 const closed=once(child,'close');
 const startup=AbortSignal.timeout(5000);
 try{
  const first=await Promise.race([
   once(child,'message',{signal:startup}).then(([port])=>({port})),
   closed.then(([code,signal])=>({code,signal}))
  ]);
  if(mode==='exit-before-ready'){
   if(first.code!==12||first.signal!==null)throw Error('Expected candidate process exit not observed.');
   process.exitCode=2;
  }else{
   if(!Number.isInteger(first.port)||first.port<1||first.port>65535)throw Error('Fixture exited before reporting its endpoint.');
   await waitForInstalledRelease(expected,child.pid,{port:first.port,timeoutMs:3000,assertActive:async()=>{
    if(child.exitCode!==null||child.signalCode!==null)throw Error('Fixture exited.');
   }});
  }
 }catch(error){
  if(!error.message.includes('does not match'))console.error(error.message);
  process.exitCode=error.message.includes('does not match')?2:1;
 }finally{
  if(child.exitCode===null&&child.signalCode===null)child.kill();
  await closed;
 }
}
