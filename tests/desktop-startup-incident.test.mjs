import test from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {inspectDesktopStartupIncident} from '../scripts/desktop-startup-incident.mjs';
const root=tmpdir(),pid=123;
const good={state:'reconciliation-required',pid,requiresReview:true,startupAllowed:false,recoveryAllowed:false,incidentDigest:'a'.repeat(64)};
test('verified incident routes to review without granting startup',async()=>{
 const r=await inspectDesktopStartupIncident(root,pid,async()=>good);
 assert.deepEqual(r,{schema:1,state:'desktop-incident-navigation',pid,incidentDigest:good.incidentDigest,startupAllowed:false,recoveryAllowed:false});
});
test('temporary unavailability and mismatched or unsafe incident evidence cannot route',async()=>{
 for(const change of [{state:'absent'},{state:'unreadable-or-invalid'},{pid:124},{requiresReview:false},{startupAllowed:true},{recoveryAllowed:true},{incidentDigest:'bad'}])assert.equal(await inspectDesktopStartupIncident(root,pid,async()=>({...good,...change})),null);
});
test('invalid identity is rejected before inspecting disk',async()=>{
 for(const [p,n] of [['relative',pid],[root,0],[root,'123']])assert.equal(await inspectDesktopStartupIncident(p,n,async()=>{throw Error('must not inspect')}),null);
});
