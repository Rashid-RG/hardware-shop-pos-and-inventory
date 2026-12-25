import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,rmSync,realpathSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createDesktopSessionCheckpoint,checkpointName} from '../scripts/windows-desktop-session-checkpoint.mjs';
import {idleExceptionReported,readWriterLossObservation} from '../scripts/writer-loss-activity-observation.mjs';
import {prepareIdleRecovery} from '../scripts/idle-recovery-preparation.mjs';
import {inspectWriterLoss} from '../scripts/writer-loss-inspection.mjs';

function setup(t,busy=false){
 const state=realpathSync(mkdtempSync(join(tmpdir(),'ars-exception-')));
 t.after(()=>rmSync(state,{recursive:true,force:true}));
 const root=join(state,'runtime'),control=join(state,'desktop-control');
 mkdirSync(root);mkdirSync(control);
 const pid=process.pid,pipe='ars-pos-'+'1'.repeat(32);
 const paths={
  marker:join(root,'.ars-writer-loss.json'),instance:join(control,'instance.json'),
  drain:join(root,'.ars-writer-drain.json'),checkpoint:join(control,checkpointName(pipe)),
  report:join(control,'session-diagnostic-'+pipe.slice(8)+'-uncaught-exception.json')
 };
 const put=(key,data)=>writeFileSync(paths[key],JSON.stringify(data)+'\n');
 const get=key=>JSON.parse(readFileSync(paths[key],'utf8'));
 put('instance',{schema:1,pid,pipe});
 const cp=createDesktopSessionCheckpoint({identity:{pid,pipe},file:paths.checkpoint,mayIdle:()=>true});
 cp.startupFinished();
 if(busy)cp.enter('request');
 cp.recordDiagnostic('uncaught-exception');
 cp.invalidate();
 put('marker',{schema:1,reason:'interrupted-write',recordedAt:new Date().toISOString(),pid,reconciliationRequired:true});
 const digest=createHash('sha256').update(readFileSync(paths.marker)).digest('hex');
 put('drain',{schema:1,kind:'incident-session-drained',pid,incidentDigest:digest,poolDrained:true,writerSessionClosed:true,startupAllowed:false,recoveryAllowed:false});
 return {root,control,get,paths,digest,hint:()=>idleExceptionReported(root,digest),edit:(key,patch)=>put(key,{...get(key),...patch})};
}

test('idle exception is a support hint only, never idle recovery or activation',async t=>{
 const {root,paths,hint,get,control}=setup(t);
 const snapshot=()=>[...readdirSync(control),...readdirSync(root),...Object.keys(paths).map(get)];
 const before=snapshot();
 assert.equal(hint(),true);
 assert.equal(readWriterLossObservation(root).activity,'unsettled-or-unknown');
 let progressed=false;
 const result=await prepareIdleRecovery({inspect:()=>inspectWriterLoss(root),observe:()=>readWriterLossObservation(root),
  verifyDrain:()=>{progressed=true;},review:()=>{progressed=true;}});
 assert.equal(result.stage,'idle-evidence');
 assert.equal(progressed,false);
 for(const k of ['startupAllowed','recoveryAllowed','operationalReady','accountingVerified'])assert.equal(result[k],false);
 assert.deepEqual(snapshot(),before);
});

test('no idle hint for a real request in progress',t=>assert.equal(setup(t,true).hint(),false));
test('no idle hint with an outstanding commit intent',t=>{
 const {control,hint}=setup(t);
 writeFileSync(join(control,'commit-intent-private.json'),'{}');
 assert.equal(hint(),false);
});
for(const [name,key,patch] of [
 ['different instance','instance',{pipe:'ars-pos-'+'2'.repeat(32)}],
 ['missing session close','drain',{writerSessionClosed:false}],
 ['unrelated shutdown','drain',{incidentDigest:'a'.repeat(64)}],
 ['changed busy checkpoint','checkpoint',{sequence:501}],
 ['different checkpoint digest','report',{checkpointDigest:'f'.repeat(64)}],
 ['active background work','report',{backgroundStage:'local-backup'}],
 ['stale diagnostic','report',{sequence:1}],
 ['fault','report',{fault:true}],
 ['unknown activity','report',{activeByCategory:{}}],
 ['different incident','marker',{reason:'writer-lease-lost'}],
 ['contradictory authority','report',{recoveryAllowed:true}]
])test('no idle hint for '+name,t=>{
 const {edit,hint}=setup(t);edit(key,patch);assert.equal(hint(),false);
});
