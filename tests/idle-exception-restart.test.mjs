import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {recordWriterLoss,assertNoWriterLoss} from '../backend/maintenanceStartupGuard.ts';
import {createDesktopSessionCheckpoint,checkpointName} from '../scripts/windows-desktop-session-checkpoint.mjs';

const source=fs.readFileSync(new URL('../server.ts',import.meta.url),'utf8');
function part(from,to){
 const start=source.indexOf(from),end=source.indexOf(to,start);
 assert.ok(start>=0&&end>start);
 return source.slice(start,end);
}
const code=stripTypeScriptTypes(part('const invalidateDesktopCheckpoint=', 'const beginDesktopActivity=')+
 part("process.on('unhandledRejection'",'startServer().catch'));
const pipe='ars-pos-'+'a'.repeat(32);
function fixture(t){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ars-idle-crash-')));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const file=path.join(root,checkpointName(pipe)),marker=path.join(root,'.ars-writer-loss.json');
 const desktopCheckpoint=createDesktopSessionCheckpoint({file,identity:{pid:process.pid,pipe},mayIdle:()=>true});
 const exits=[];
 const ctx={desktopCheckpoint,process:Object.assign(new EventEmitter(),{pid:process.pid,exit:n=>exits.push(n)}),
  runtimePaths:{root},assertNoWriterLoss,assertOrdinaryStartupAllowed(){},recordWriterLoss,
  singleWriterLease:{},singleFlightWriterRead:{pending:()=>false},pendingMutationRequests:0,manualBackupRunning:false,
  backgroundMutationActive:false,writerHeartbeatRetrying:false,idleProjectionRunning:false,
  continuityIncident:null,continuityStartupRetry:null,nativeCoordinator:null,recoveryColdStart:null,
  startupGateHeld:false,shutdownRequested:false,databaseWriteHealthy:true,interruptedWriteRequiresReview:false,
  pool:{waitingCount:0,totalCount:1,idleCount:1},console:{error(){}}};
 vm.runInNewContext(code,ctx);
 desktopCheckpoint.startupFinished();
 const emit=(name='uncaughtException')=>ctx.process.emit(name,Error('synthetic failure'));
 return {file,root,marker,desktopCheckpoint,exits,ctx,emit};
}
test('idle uncaught failure exits for ordinary restart with unchanged durable proof and no invented write',t=>{
 const f=fixture(t),before=fs.readFileSync(f.file);
 f.emit();
 assert.deepEqual(f.exits,[74]);
 assert.equal(f.ctx.databaseWriteHealthy,false);
 assert.deepEqual(fs.readFileSync(f.file),before);
 assert.equal(fs.existsSync(f.marker),false);
 const report=JSON.parse(fs.readFileSync(path.join(f.root,fs.readdirSync(f.root).find(n=>n.endsWith('-uncaught-exception.json')))));
 assert.equal(report.phase,'idle');
 assert.equal(report.active,0);
 assert.equal(report.startupAllowed,false);
 assert.equal(report.automaticReplayAllowed,false);
});
for(const [name,change] of Object.entries({
 request:f=>f.desktopCheckpoint.enter('request'),
 database:f=>f.desktopCheckpoint.enter('database'),
 background:f=>f.desktopCheckpoint.enter('background'),
 failed:f=>f.desktopCheckpoint.enter('request')(false),
 intent:f=>fs.writeFileSync(path.join(f.root,'commit-intent-test'),'unknown'),
 changed:f=>fs.appendFileSync(f.file,' '),
 diagnostic:f=>f.desktopCheckpoint.recordDiagnostic('uncaught-exception'),
 shutdown:f=>f.ctx.shutdownRequested=true,
 startup:f=>f.ctx.startupGateHeld=true,
 recovery:f=>f.ctx.recoveryColdStart={},
 coordinator:f=>f.ctx.nativeCoordinator={},
 pending:f=>f.ctx.pendingMutationRequests=1,
 backup:f=>f.ctx.manualBackupRunning=true,
 scheduler:f=>f.ctx.backgroundMutationActive=true,
 projection:f=>f.ctx.idleProjectionRunning=true,
 pool:f=>f.ctx.pool.idleCount=0,
 waiting:f=>f.ctx.pool.waitingCount=1,
 heartbeat:f=>f.ctx.writerHeartbeatRetrying=true,
 probing:f=>f.ctx.singleFlightWriterRead.pending=()=>true,
 lease:f=>f.ctx.singleWriterLease=null,
 incident:f=>f.ctx.continuityIncident={},
 maintenance:f=>f.ctx.assertOrdinaryStartupAllowed=()=>{throw Error('held');},
 rejection:()=>{}
}))test('never request an idle restart during '+name,t=>{
 const f=fixture(t);change(f);
 f.emit(name==='rejection'?'unhandledRejection':'uncaughtException');
 assert.deepEqual(f.exits,[]);
 assert.equal(f.ctx.interruptedWriteRequiresReview,true);
 assert.equal(JSON.parse(fs.readFileSync(f.marker)).reason,'interrupted-write');
});
test('never replace existing incident evidence',t=>{
 const f=fixture(t);
 fs.writeFileSync(f.marker,'retained');
 f.emit();assert.deepEqual(f.exits,[]);assert.equal(fs.readFileSync(f.marker,'utf8'),'retained');
});
