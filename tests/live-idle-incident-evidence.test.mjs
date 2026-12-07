import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {validateLiveIdleIncident,assertLiveIdleIncidentUnchanged} from '../scripts/live-idle-incident-evidence.mjs';
const digest='a'.repeat(64),pid=42,pipe='ars-pos-'+'b'.repeat(32);
function fixture(){
 const binding={project:'C:/ARS',runtime:'C:/Runtime',version:'1.0.10',serverDigest:digest,database:{database:'hardware_pos_ars',databaseOid:'42',systemIdentifier:'123'}};
 const idle={schema:1,kind:'windows-desktop-session-checkpoint',...binding,pid,pipe,sequence:3,phase:'idle',activationAllowed:false};
 const raw=Buffer.from(JSON.stringify(idle)+'\n');
 return {incident:{schema:1,reason:'writer-lease-lost',pid,reconciliationRequired:true},observation:{schema:1,kind:'writer-loss-activity-observation',activity:'idle-observed',pid,incidentDigest:digest,checkpointDigest:createHash('sha256').update(raw).digest('hex'),checkpointSnapshot:raw.toString('base64'),sequence:3,startupAllowed:false,recoveryAllowed:false},instance:{schema:1,pid,pipe,project:binding.project,startedUtc:'12345'},invalidatedCheckpoint:{...idle,phase:'busy',sequence:4},binding,pid,pipe,incidentDigest:digest,observationDigest:digest,instanceDigest:digest,checkpointDigest:digest};
}
test('matching live idle evidence remains non-authorizing',()=>{
 const f=fixture(),r=validateLiveIdleIncident(f);
 assert.equal(r.state,'live-idle-evidence-matched');
 assert.equal(r.sequence,3);
 for(const k of ['startupAllowed','recoveryAllowed','operationalReady','businessTrafficAllowed'])assert.equal(r[k],false);
 assert.equal(assertLiveIdleIncidentUnchanged(r,validateLiveIdleIncident(f)),true);
});
test('changed incident identity or invalid idle observation rejects review',()=>{
 for(const mutate of [f=>f.incident.reason='interrupted-write',f=>f.incident.pid=99,f=>f.observation.activity='unsettled-or-unknown',f=>f.observation.checkpointDigest='c'.repeat(64),f=>f.observation.checkpointSnapshot+='=',f=>f.observation.recoveryAllowed=true]){
  const f=fixture();mutate(f);assert.throws(()=>validateLiveIdleIncident(f));
 }
});
test('wrong registered installation or process blocks recovery',()=>{
 for(const mutate of [f=>f.instance.pid=99,f=>f.instance.pipe='bad',f=>f.instance.startedUtc='',f=>f.instance.project='C:/Other',f=>f.binding.version='1.0.11']){
  const f=fixture();mutate(f);assert.throws(()=>validateLiveIdleIncident(f));
 }
});
test('missing, torn or unrelated durable busy transition is rejected',()=>{
 for(const mutate of [f=>f.invalidatedCheckpoint=null,f=>f.invalidatedCheckpoint.phase='idle',f=>f.invalidatedCheckpoint.sequence=5,f=>f.invalidatedCheckpoint.serverDigest='c'.repeat(64),f=>f.invalidatedCheckpoint.activationAllowed=true]){
  const f=fixture();mutate(f);assert.throws(()=>validateLiveIdleIncident(f));
 }
});
test('later evidence replacement cannot be mistaken for original matched incident',()=>{
 const f=fixture(),r=validateLiveIdleIncident(f);
 for(const key of ['observationDigest','instanceDigest','checkpointDigest']){
  const changed=validateLiveIdleIncident({...f,[key]:'c'.repeat(64)});
  assert.throws(()=>assertLiveIdleIncidentUnchanged(r,changed),/changed/);
 }
 assert.throws(()=>assertLiveIdleIncidentUnchanged({...r,operationalReady:true},r),/changed/);
});
