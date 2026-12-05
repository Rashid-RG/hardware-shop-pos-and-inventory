import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {classifyWriterLossObservation,retainWriterLossObservation,readWriterLossObservation} from '../scripts/writer-loss-activity-observation.mjs';
import {checkpointName,createDesktopSessionCheckpoint} from '../scripts/windows-desktop-session-checkpoint.mjs';
const unknown={activity:'unsettled-or-unknown'};
function fixture(t){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ars-loss-')));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const pipe='ars-pos-'+'a'.repeat(32),file=path.join(root,checkpointName(pipe));
 const checkpoint=createDesktopSessionCheckpoint({file,identity:{pipe,pid:123},mayIdle:()=>true});
 return {root,file,checkpoint};
}
test('only a settled durable idle checkpoint produces idle observation',t=>{
 const {checkpoint:c}=fixture(t);
 assert.deepEqual(classifyWriterLossObservation(c,{eligible:true}),unknown);
 c.startupFinished();
 assert.equal(classifyWriterLossObservation(c,{eligible:true}).activity,'idle-observed');
 assert.deepEqual(classifyWriterLossObservation(c,{eligible:false}),unknown);
 const finish=c.enter();
 assert.deepEqual(classifyWriterLossObservation(c,{eligible:true}),unknown);
 finish(false);
 assert.deepEqual(classifyWriterLossObservation(c,{eligible:true}),unknown);
});
test('changed checkpoint remains unknown',t=>{
 const {file,checkpoint:c}=fixture(t);
 c.startupFinished();fs.appendFileSync(file,' ');
 assert.deepEqual(classifyWriterLossObservation(c,{eligible:true}),unknown);
});
test('incident observation is retained without authority and rejects reuse',t=>{
 const {root,checkpoint:c}=fixture(t);
 c.startupFinished();
 const marker=path.join(root,'.ars-writer-loss.json');
 const record={schema:1,reason:'writer-lease-lost',pid:123,reconciliationRequired:true,recordedAt:new Date().toISOString()};
 fs.writeFileSync(marker,JSON.stringify(record));
 assert.equal(readWriterLossObservation(root).activity,'unsettled-or-unknown');
 const observation=classifyWriterLossObservation(c,{eligible:true});
 retainWriterLossObservation(root,123,observation);
 assert.deepEqual(readWriterLossObservation(root),{activity:'idle-observed',startupAllowed:false,recoveryAllowed:false});
 assert.throws(()=>retainWriterLossObservation(root,123,observation));
 fs.writeFileSync(marker,JSON.stringify({...record,reason:'interrupted-write'}));
 assert.deepEqual(readWriterLossObservation(root),{...unknown,startupAllowed:false,recoveryAllowed:false});
});

test('digest-only and altered snapshots cannot prove idle',t=>{
 const {root,checkpoint:c}=fixture(t);
 c.startupFinished();
 const marker=path.join(root,'.ars-writer-loss.json');
 const record={schema:1,reason:'writer-lease-lost',pid:123,reconciliationRequired:true,recordedAt:new Date().toISOString()};
 fs.writeFileSync(marker,JSON.stringify(record));
 const observation=classifyWriterLossObservation(c,{eligible:true});
 const saved=retainWriterLossObservation(root,123,observation);
 const file=path.join(root,'writer-loss-observation-'+saved.incidentDigest+'.json');
 assert.equal(readWriterLossObservation(root).activity,'idle-observed');
 const {checkpointSnapshot,...legacy}=saved;
 fs.writeFileSync(file,JSON.stringify(legacy));
 assert.equal(readWriterLossObservation(root).activity,'unsettled-or-unknown');
 fs.writeFileSync(file,JSON.stringify({...saved,checkpointSnapshot:Buffer.from('changed').toString('base64')}));
 assert.equal(readWriterLossObservation(root).activity,'unsettled-or-unknown');
});
