import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {launchProtectedProcess} from '../scripts/installed-protected-process.mjs';
import net from 'node:net';
const expected={database:'hardware_pos_ci',databaseOid:'12345',systemIdentifier:'1234567890123456789'};
const session={pid:4321,started:'child',database:expected.database,databaseOid:expected.databaseOid};
const digest='a'.repeat(64),version='1.2.3';
async function fixture(t,{wrong=false}={}){
 const project=await mkdtemp(join(tmpdir(),'ars-protected-process-'));t.after(()=>rm(project,{recursive:true,force:true}));
 await mkdir(join(project,'dist'));
 const source="const {createHash}=require('node:crypto');const {readFileSync}=require('node:fs');const digest=createHash('sha256').update(readFileSync(__filename)).digest('hex');const session="+JSON.stringify(session)+";process.once('disconnect',()=>process.exit(0));process.on('message',m=>{if(m.type==='challenge')process.send({schema:1,type:'proof',token:m.token,pid:process.pid,version:'1.2.3',digest,session});if(m.type==='accepted')process.send({schema:1,type:'writer-acquired',token:m.token,session});});process.send({schema:1,type:'ready-for-challenge',pid:process.pid,version:'"+(wrong?"9.9.9":version)+"',digest});";
 await writeFile(join(project,'dist','server.cjs'),source);
 const controller=new AbortController();
 const options={project,version,digest,serverDigest:createHash('sha256').update(source).digest('hex'),environment:{ARS_LISTEN_HOST:'127.0.0.1',PORT:'3000',...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{})},expected,scope:{owner:{pid:987,started:'parent'},signal:controller.signal,assertActive:async()=>true},observeSession:async pid=>pid===session.pid?{...session,systemIdentifier:expected.systemIdentifier}:null,verifyRelease:async()=>true,timeoutMs:5000};
 return options;
}
test('real private process transport authenticates executable and session, then confirms exact child exit',async t=>{
 const options=await fixture(t);const child=await launchProtectedProcess(options);
 t.after(()=>child.stop(child.binding));
 const proof=await child.authenticate(child.binding);
 assert.equal(proof.backendPid,session.pid);assert.equal(proof.digest,digest);
 const auth={pid:session.pid,started:session.started,processPid:child.binding.pid,digest};
 await assert.rejects(child.accept({...auth,pid:3}),/binding mismatch/);
 assert.equal(await child.accept(auth),true);assert.equal(await child.acknowledge(auth),true);
 assert.equal(await child.stopped(auth),false);
 await assert.rejects(child.stop({pid:1,digest}),/identity mismatch/);
 assert.equal(await child.stop(child.binding),true);
 assert.equal(await child.stopped(auth),true);assert.equal(await child.stopped({...auth,pid:3}),false);
});
test('wrong compiled release challenge fails closed',async t=>{
 const options=await fixture(t,{wrong:true});await assert.rejects(launchProtectedProcess(options),/challenge mismatch/);
});
test('wrong observed PostgreSQL cluster fails closed',async t=>{
 const options=await fixture(t);options.observeSession=async()=>({...session,systemIdentifier:'99'});
 await assert.rejects(launchProtectedProcess(options),/session mismatch/);
});
test('wrong executable digest or inherited Node preload rejected before child launch',async t=>{
 const options=await fixture(t);await assert.rejects(launchProtectedProcess({...options,serverDigest:'b'.repeat(64)}),/identity mismatch/);
 await assert.rejects(launchProtectedProcess({...options,environment:{...options.environment,NODE_OPTIONS:'--require something'}}),/Unsafe/);
});

test('protected process transport rejects operational or missing billing-lock indicators',async t=>{
 const reserve=net.createServer();
 await new Promise((resolve,reject)=>{reserve.once('error',reject);reserve.listen(0,'127.0.0.1',resolve);});
 const port=reserve.address().port;
 await new Promise((resolve,reject)=>reserve.close(error=>error?reject(error):resolve()));
 const options=await fixture(t);
 const entry=join(options.project,'dist','server.cjs');
 const {readFile}=await import('node:fs/promises');
 const source=await readFile(entry,'utf8');
 // Exercise the real HTTP verifier through the authenticated process
 // transport, with each response bound to the child PID and build version.
 for(const flags of [{businessTrafficAllowed:true,operationalReady:true},{businessTrafficAllowed:false},{businessTrafficAllowed:false,operationalReady:false}]){
  const script=source+";require('node:http').createServer((req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ok:true,status:'ready',database:'reachable',sourceOfTruth:'normalized',buildVersion:'1.2.3',processId:process.pid,..."+JSON.stringify(flags)+"}));}).listen(Number(process.env.PORT),'127.0.0.1');";
  await writeFile(entry,script);
  const child=await launchProtectedProcess({...options,port,serverDigest:createHash('sha256').update(script).digest('hex'),environment:{...options.environment,PORT:String(port)}});
  try{
   await child.authenticate(child.binding);
   const auth={pid:session.pid,started:session.started,processPid:child.binding.pid,digest};
   await child.accept(auth);await child.acknowledge(auth);
   if(flags.businessTrafficAllowed===false&&flags.operationalReady===false){
    const proof=await child.ready();
    assert.equal(await child.verifyCommitReadiness(auth,proof),true);
   }else await assert.rejects(child.ready(),/explicit billing lock/);
  }finally{await child.stop(child.binding);}
 }
});

test('slow signed tree verification is outside legacy timed IPC handshake',async t=>{
 const options=await fixture(t);
 const entry=join(options.project,'dist','server.cjs');
 const {readFile}=await import('node:fs/promises');
 const source=await readFile(entry,'utf8');
 // A deliberately short legacy deadline exercises the real child transport.
 const script=source.replace("process.on('message',m=>{if(m.type==='challenge')","const deadline=setTimeout(()=>process.exit(1),300);process.on('message',m=>{if(m.type==='accepted')clearTimeout(deadline);if(m.type==='challenge')");
 await writeFile(entry,script);
 let scans=0;
 const child=await launchProtectedProcess({...options,serverDigest:createHash('sha256').update(script).digest('hex'),assertHandshakeBinding:()=>true,verifyRelease:async()=>{scans++;await new Promise(r=>setTimeout(r,450));return true;}});
 try{
  await child.authenticate(child.binding);
  const auth={pid:session.pid,started:session.started,processPid:child.binding.pid,digest};
  assert.equal(await child.accept(auth),true);
  assert.equal(await child.acknowledge(auth),true);
  assert.equal(scans,1);
 }finally{await child.stop(child.binding);}
});
test('fast handshake binding change fails closed before challenge',async t=>{
 const options=await fixture(t);
 await assert.rejects(launchProtectedProcess({...options,assertHandshakeBinding:()=>false}),/handshake identity mismatch/);
});
test('installed protected readiness separates slow full reviews from polling and rechecks the live binding',async t=>{
 const reserve=net.createServer();
 await new Promise((resolve,reject)=>{reserve.once('error',reject);reserve.listen(0,'127.0.0.1',resolve);});
 const port=reserve.address().port;
 await new Promise((resolve,reject)=>reserve.close(error=>error?reject(error):resolve()));
 const options=await fixture(t),entry=join(options.project,'dist','server.cjs');
 const {readFile}=await import('node:fs/promises');
 const source=await readFile(entry,'utf8');
 const script=source+";let polls=0;require('node:http').createServer((req,res)=>{if(++polls===1){res.statusCode=503;return res.end();}res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ok:true,status:'ready',database:'reachable',sourceOfTruth:'normalized',buildVersion:'1.2.3',processId:process.pid,businessTrafficAllowed:false,operationalReady:false}));}).listen(Number(process.env.PORT),'127.0.0.1');";
 await writeFile(entry,script);
 let scans=0,current=true,changeDuringReview=false;
 const child=await launchProtectedProcess({...options,port,serverDigest:createHash('sha256').update(script).digest('hex'),environment:{...options.environment,PORT:String(port)},assertHandshakeBinding:()=>current,verifyRelease:async()=>{scans++;await new Promise(r=>setTimeout(r,300));if(changeDuringReview)current=false;return true;}});
 try{
  const auth={pid:session.pid,started:session.started,processPid:child.binding.pid,digest};
  await child.authenticate(child.binding);await child.accept(auth);await child.acknowledge(auth);
  const proof=await child.ready();
  assert.equal(scans,2,'full scan once before fork and once after successful polling, not for every retry');
  assert.equal(await child.verifyCommitReadiness(auth,proof),true);
  changeDuringReview=true;
  await assert.rejects(child.ready(),/handshake identity mismatch/);
 }finally{await child.stop(child.binding);}
});
