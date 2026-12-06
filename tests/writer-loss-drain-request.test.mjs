import test from 'node:test';
import assert from 'node:assert/strict';
import {matchesDrainRequest} from '../scripts/writer-loss-drain-request.mjs';
const incident={state:'reconciliation-required',pid:123,incidentDigest:'a'.repeat(64)};
const req={schema:1,kind:'mint-incident-drain-request',pid:123,incidentDigest:incident.incidentDigest,requestedAt:new Date().toISOString(),startupAllowed:false,recoveryAllowed:false};
test('request is limited to matching incident and process and cannot authorize restart',()=>{
 assert.equal(matchesDrainRequest(req,incident,123),true);
 for(const change of [{pid:124},{incidentDigest:'b'.repeat(64)},{startupAllowed:true},{recoveryAllowed:true},{requestedAt:'invalid'}])assert.equal(matchesDrainRequest({...req,...change},incident,123),false);
 assert.equal(matchesDrainRequest(req,{...incident,state:'absent'},123),false);
 assert.equal(matchesDrainRequest(req,incident,124),false);
});
