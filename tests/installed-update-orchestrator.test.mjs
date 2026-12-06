import test from 'node:test';import assert from 'node:assert/strict';import {orchestrateInstalledUpdate} from '../scripts/installed-update-orchestrator.mjs';
const previous={project:'/previous',version:'1.0.0',digest:'a'.repeat(64),serverDigest:'c'.repeat(64)},candidate={project:'/candidate',version:'2.0.0',digest:'b'.repeat(64),serverDigest:'d'.repeat(64)},expected={database:'hardware_pos_ars',databaseOid:'123',systemIdentifier:'456'};
const args={loc:{platform:'linux'},previous,candidate,expected,confirmation:'INSTALL VERIFIED UPDATE'};
test('orchestration cannot be called with arbitrary host or incomplete native operations',async()=>{
 await assert.rejects(orchestrateInstalledUpdate(args),/Trusted installed update host/);
 const host=Object.fromEntries(['withMutex','assertMutex','assertInstallation','verifyRelease','ensureMaintenanceShutdown','assertStopped','createClient','observeSession','environmentForRelease','restartAndVerify'].map(k=>[k,async()=>assert.fail('unexpected host action')]));
 await assert.rejects(orchestrateInstalledUpdate({...args,host}),/Trusted installed update host/);
 await assert.rejects(orchestrateInstalledUpdate({...args,host:{...host,verifyFinalCompatibility:async()=>true},confirmation:'no'}),/Trusted installed update host/);
});
