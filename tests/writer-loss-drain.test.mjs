import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inspectWriterLoss} from '../scripts/writer-loss-inspection.mjs';
import {drainIncidentSession,INCIDENT_DRAIN_EXIT} from '../scripts/writer-loss-drain.mjs';
async function fixture(t){
 const root=await realpath(await mkdtemp(join(tmpdir(),'ars-drain-')));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const path=join(root,'.ars-writer-loss.json'),record={schema:1,reason:'interrupted-write',pid:123,recordedAt:new Date().toISOString(),reconciliationRequired:true};
 await writeFile(path,JSON.stringify(record));
 const {incidentDigest}=await inspectWriterLoss(root);
 return {root,path,record,incidentDigest};
}
test('pool drains before dedicated session closes and retains both incident and non-authorizing receipt',async t=>{
 const f=await fixture(t),calls=[];
 const r=await drainIncidentSession(f.root,123,f.incidentDigest,{drainPool:async()=>calls.push('pool'),closeWriter:async()=>calls.push('writer')});
 assert.deepEqual(calls,['pool','writer']);assert.equal(r.startupAllowed,false);assert.equal(r.ordinaryShutdownVerified,false);assert.equal(INCIDENT_DRAIN_EXIT,23);
 assert.equal(await readFile(f.path,'utf8'),JSON.stringify(f.record));
 await assert.rejects(drainIncidentSession(f.root,123,f.incidentDigest,{drainPool:async()=>assert.fail(),closeWriter:async()=>assert.fail()}));
});
test('changed incident, wrong pid or failed pool drain never closes writer',async t=>{
 const f=await fixture(t),closeWriter=async()=>assert.fail('writer must remain');
 await assert.rejects(drainIncidentSession(f.root,124,f.incidentDigest,{drainPool:async()=>assert.fail(),closeWriter}));
 await assert.rejects(drainIncidentSession(f.root,123,f.incidentDigest,{drainPool:async()=>{throw Error('pool failed');},closeWriter}));
 await assert.rejects(drainIncidentSession(f.root,123,f.incidentDigest,{drainPool:async()=>writeFile(f.path,JSON.stringify({...f.record,pid:124})),closeWriter}));
 await assert.rejects(readFile(join(f.root,'.ars-writer-drain.json')),{code:'ENOENT'});
});
