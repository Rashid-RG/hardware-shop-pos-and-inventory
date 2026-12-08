import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {summarizeIdleTableFingerprints,compareIdleTableEvidence,captureIdleTableEvidence,compareIdleCatalogEvidence} from '../scripts/idle-table-content-evidence.mjs';
import {captureIdleProjection,readIdleProjectionBaseline,compareIdleProjection} from '../scripts/desktop-idle-projection-baseline.mjs';
function fixture(t){
 const control=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ars-idle-projection-')));
 t.after(()=>fs.rmSync(control,{recursive:true,force:true}));
 const checkpoint={checkpointDigest:'a'.repeat(64),sequence:2,pid:123,pipe:'ars-pos-'+'b'.repeat(32)};
 const binding={databaseBindingDigest:'c'.repeat(64),database:{database:'hardware_pos_ars',systemIdentifier:'1234',databaseOid:'16384'}};
 const writerOwner={pid:111,started:'2026-12-08 00:00:00+00'};
 const calls=[];let eligible=true;
 const client=Object.assign(new EventEmitter(),{connect:async()=>{calls.push('connect');},end:async()=>{calls.push('end');client.emit('end');},query:async sql=>{calls.push(sql);if(sql.includes('pg_control_system'))return {rows:[binding.database]};if(sql.includes(' AS owned'))return {rows:[{owned:true}]};return {rows:[]};}});
 const observation={state:'hydration-state-reconstruction-verified',queryCount:18,observationVersion:2,observationDigest:'d'.repeat(64),stateReconstructed:true,applicationHydrated:false,startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false};
 const options={control,checkpoint,binding,client,writerOwner,assertLocal:()=>eligible,reconstruct:async(_client,verify)=>{await verify();return {observation};}};
 return {options,checkpoint,binding,control,calls,observation,change:()=>{eligible=false;}};
}
test('read-only normalized projection retained against exact settled checkpoint',async t=>{
 const f=fixture(t),receipt=await captureIdleProjection(f.options);
 assert.equal(receipt.observationDigest,f.observation.observationDigest);
 assert.deepEqual(readIdleProjectionBaseline(f.options),receipt);
 assert.ok(f.calls.includes('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'));
 assert.ok(f.calls.includes('ROLLBACK'));assert.ok(!f.calls.some(s=>/pg_try_advisory_lock|LOCK TABLE|^COMMIT/.test(s)));
 assert.equal(f.calls.at(-1),'end');
 assert.equal(readIdleProjectionBaseline({...f.options,checkpoint:{...f.checkpoint,sequence:3}}),undefined);
 assert.equal(readIdleProjectionBaseline({...f.options,binding:{...f.binding,databaseBindingDigest:'e'.repeat(64)}}),undefined);
 assert.deepEqual(compareIdleProjection(receipt,f.observation.observationDigest),{status:'matched',matched:true,baselineDigest:receipt.digest});
 assert.equal(compareIdleProjection(receipt,'e'.repeat(64)).status,'different');
 assert.equal(compareIdleProjection(undefined,'e'.repeat(64)).status,'unavailable');
});
test('activity during reconstruction prevents retaining a stale snapshot and closes connection',async t=>{
 const f=fixture(t);
 await assert.rejects(captureIdleProjection({...f.options,reconstruct:async()=>{f.change();return {observation:f.observation};}}),/context changed/);
 assert.deepEqual(fs.readdirSync(f.control),[]);assert.ok(f.calls.includes('ROLLBACK'));assert.equal(f.calls.at(-1),'end');
});
test('mismatched database or lost writer does not produce a baseline',async t=>{
 const f=fixture(t);
 f.options.client.query=async sql=>({rows:[sql.includes(' AS owned')?{owned:false}:{}]});
 await assert.rejects(captureIdleProjection(f.options),/ownership not verified/);
 assert.deepEqual(fs.readdirSync(f.control),[]);
});

test('public table evidence is deterministic, includes table names and detects a changed row digest',()=>{
 const a={products:{rows:1,sha256:'a'.repeat(64)},ars_gl_lines:{rows:2,sha256:'b'.repeat(64)}};
 const b={ars_gl_lines:a.ars_gl_lines,products:a.products};
 const before=summarizeIdleTableFingerprints(a);
 assert.equal(compareIdleTableEvidence(before,summarizeIdleTableFingerprints(b)),'matched');
 assert.equal(compareIdleTableEvidence(before,summarizeIdleTableFingerprints({...a,ars_gl_lines:{rows:2,sha256:'c'.repeat(64)}})),'different');
 assert.equal(compareIdleTableEvidence(before,undefined),'unavailable');
 assert.throws(()=>summarizeIdleTableFingerprints({}),/Invalid public table fingerprint/);
});
test('same-checkpoint baseline retains public table evidence, but a changed checkpoint invalidates it',async t=>{
 const f=fixture(t),tableEvidence=summarizeIdleTableFingerprints({products:{rows:1,sha256:'a'.repeat(64)}});
 const r=await captureIdleProjection({...f.options,captureTables:async(_c,verify)=>{await verify();return tableEvidence;}});
 assert.deepEqual(r.tableEvidence,tableEvidence);assert.deepEqual(readIdleProjectionBaseline(f.options),r);
 assert.equal(readIdleProjectionBaseline({...f.options,checkpoint:{...f.checkpoint,sequence:3}}),undefined);
});
test('expired evidence budget aborts before further database queries',async()=>{
 let now=0,calls=0;
 await assert.rejects(captureIdleTableEvidence({query:async()=>{calls++;now=10;return {rows:[]};}},async()=>{},{budgetMs:10,now:()=>now}),/budget exhausted/);
 assert.equal(calls,1);
});

test('catalog and sequence evidence must both match the current registered baseline',()=>{
 const a={schema:2,catalogDigest:'a'.repeat(64),sequenceDigest:'b'.repeat(64),catalogCount:10,sequenceCount:1};
 assert.equal(compareIdleCatalogEvidence(a,{...a}),'matched');
 assert.equal(compareIdleCatalogEvidence(a,{...a,sequenceDigest:'c'.repeat(64)}),'different');
 assert.equal(compareIdleCatalogEvidence(a,{...a,catalogDigest:'c'.repeat(64)}),'different');
 assert.equal(compareIdleCatalogEvidence(undefined,a),'unavailable');
 assert.equal(compareIdleCatalogEvidence({...a,profile:'restore-portable-v1'},a),'unavailable');
});
test('catalog evidence is retained only against the exact settled checkpoint',async t=>{
 const f=fixture(t),catalogEvidence={schema:2,catalogDigest:'a'.repeat(64),sequenceDigest:'b'.repeat(64),catalogCount:10,sequenceCount:1};
 const r=await captureIdleProjection({...f.options,captureCatalog:async(_c,verify)=>{await verify();return catalogEvidence;}});
 assert.deepEqual(r.catalogEvidence,catalogEvidence);
 assert.deepEqual(readIdleProjectionBaseline(f.options),r);
 assert.equal(readIdleProjectionBaseline({...f.options,checkpoint:{...f.checkpoint,sequence:3}}),undefined);
});
