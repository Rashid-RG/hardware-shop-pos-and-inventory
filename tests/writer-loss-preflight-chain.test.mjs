import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {assertRetainedRecoveryPreflight} from '../scripts/writer-loss-protected-startup.mjs';
const h=x=>x.repeat(64),hash=b=>createHash('sha256').update(b).digest('hex');
function fixture(t){
 const runtime=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ars-preflight-chain-')));
 t.after(()=>fs.rmSync(runtime,{recursive:true,force:true}));
 const control=path.join(runtime,'control'),project=path.join(runtime,'release'),folder=path.join(runtime,'writer-loss-closed',h('a'));
 fs.mkdirSync(control);fs.mkdirSync(project);fs.mkdirSync(folder,{recursive:true});
 const loc={runtime,control,platform:process.platform==='win32'?'win32':'linux'};
 const database={database:'hardware_pos_ars',databaseOid:'123',systemIdentifier:'456'};
 const write=(file,record)=>{const raw=JSON.stringify(record)+'\n';fs.writeFileSync(file,raw);return hash(raw);};
 const databaseBindingDigest=write(path.join(control,'database-binding.json'),{schema:1,activationAllowed:false,...database,port:loc.platform==='win32'?5433:5434,volume:loc.platform==='win32'?'ars-windows-pilot_pilot_pgdata':'ars-mint_data'});
 const runtimeConfigDigest=write(path.join(runtime,'.env.local'),{fixture:true});
 const authorization={binding:{incidentDigest:h('a'),releaseDigest:h('b'),database},serverDigest:h('c'),version:'1.0.6',project};
 const authorizationDigest=h('d'),pendingDigest=h('e');
 const attempt={schema:1,kind:'writer-loss-protected-startup',incidentDigest:h('a'),authorizationDigest,pendingDigest,releaseDigest:h('b'),serverDigest:h('c'),version:'1.0.6',project,runtime,owner:{pid:123,started:'fixture'},database,databaseBindingDigest,runtimeConfigDigest,createdAt:new Date().toISOString(),activationAllowed:false,businessTrafficAllowed:false};
 const attemptDigest=hash(JSON.stringify(attempt)+'\n'),attemptFile=path.join(folder,'protected-startup-'+attemptDigest+'.json');
 write(attemptFile,attempt);
 const spawnFile=path.join(folder,'startup-spawn-'+attemptDigest+'.json'),spawn={schema:1,kind:'writer-loss-startup-spawn',attemptDigest,authorizationDigest,pid:456,activationAllowed:false};
 const spawnDigest=write(spawnFile,spawn);
 const receiptFile=path.join(folder,'startup-preflight-'+attemptDigest+'.json'),receipt={schema:1,kind:'writer-loss-startup-preflight',incidentDigest:h('a'),authorizationDigest,attemptDigest,spawnDigest,pid:456,releaseDigest:h('b'),privatePreflightVerified:true,processExited:true,writerReclaimed:true,businessTrafficAllowed:false,operationalReady:false,recordedAt:new Date().toISOString()};
 const preflightDigest=write(receiptFile,receipt);
 const context={authorization,authorizationDigest,pendingDigest,attemptDigest,preflightDigest};
 return {loc,folder,context,attemptFile,attempt,spawnFile,spawn,receiptFile,receipt,write};
}
test('exact retained attempt, spawn and stopped receipt match without authorizing startup',t=>{
 const f=fixture(t),r=assertRetainedRecoveryPreflight(f.loc,f.folder,f.context);
 assert.equal(r.pid,456);assert.equal(r.startupAllowed,false);assert.equal(r.recoveryAllowed,false);assert.equal(r.operationalReady,false);
 assert.deepEqual(assertRetainedRecoveryPreflight(f.loc,f.folder,f.context),r);
});
test('changed attempt, spawn, receipt or configuration rejects continuation',t=>{
 const f=fixture(t),verify=()=>assertRetainedRecoveryPreflight(f.loc,f.folder,f.context);
 for(const [file,record,change] of [[f.attemptFile,f.attempt,{businessTrafficAllowed:true}],[f.spawnFile,f.spawn,{pid:457}],[f.receiptFile,f.receipt,{writerReclaimed:false}]]){
  f.write(file,{...record,...change});assert.throws(verify,/differs/);f.write(file,record);assert.equal(verify().pid,456);
 }
 fs.appendFileSync(path.join(f.loc.runtime,'.env.local'),'changed');
 assert.throws(verify,/differs/);
});
test('even a freshly hashed preflight with authorizing or invalid flags is refused',t=>{
 const f=fixture(t);
 for(const change of [{businessTrafficAllowed:true},{operationalReady:true},{processExited:false},{privatePreflightVerified:false},{pid:999},{recordedAt:'invalid'},{spawnDigest:h('f')}]){
  const preflightDigest=f.write(f.receiptFile,{...f.receipt,...change});
  assert.throws(()=>assertRetainedRecoveryPreflight(f.loc,f.folder,{...f.context,preflightDigest}),/differs/);
 }
});
