import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {launchProtectedProcess} from '../scripts/installed-protected-process.mjs';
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
