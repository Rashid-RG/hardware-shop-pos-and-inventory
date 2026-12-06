import test from 'node:test';
import assert from 'node:assert/strict';
import {validDrain,createVerifiedIncidentBackup} from '../scripts/writer-loss-final-backup.mjs';
const incident={state:'reconciliation-required',pid:123,incidentDigest:'a'.repeat(64)};
const drain={schema:1,kind:'incident-session-drained',pid:123,incidentDigest:incident.incidentDigest,poolDrained:true,writerSessionClosed:true,ordinaryShutdownVerified:false,startupAllowed:false,recoveryAllowed:false};
test('fresh backup requires an exact non-authorizing drain receipt',()=>{
 assert.equal(validDrain(drain,incident),true);
 for(const change of [{pid:124},{incidentDigest:'b'.repeat(64)},{poolDrained:false},{writerSessionClosed:false},{startupAllowed:true},{ordinaryShutdownVerified:true}])assert.equal(validDrain({...drain,...change},incident),false);
});
test('incorrect confirmation cannot connect or create an archive',async()=>{
 await assert.rejects(createVerifiedIncidentBackup('/missing',{},'START POS'),/Explicit/);
});
