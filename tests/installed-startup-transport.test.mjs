import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import test from 'node:test';
import {bindInstalledStartup} from '../scripts/installed-startup-transport.mjs';

const identity = {pid:42, version:'1.0.1', digest:'b'.repeat(64)};
const session = {pid:51, started:'2026-12-03T01:02:03Z', database:'hardware_pos_ci', databaseOid:'123'};
for (const fault of ['none','wrong-token','wrong-session','wrong-writer','disconnect','timeout']) {
 test('private application transport: '+fault, async () => {
  const child = Object.assign(new EventEmitter(), {pid:42, connected:true, exitCode:null, signalCode:null});
  const sent = [];
  child.send = (message, callback) => {
   sent.push(message.type);
   callback(null);
   if (message.type === 'challenge') {
    const proof = {schema:1,type:'proof',token:message.token,...identity,session};
    if (fault === 'wrong-token') proof.token = '0'.repeat(64);
    if (fault === 'disconnect') child.emit('disconnect');
    else if (fault !== 'timeout') child.emit('message',proof);
   } else if (message.type === 'accepted') {
    child.emit('message',{schema:1,type:'writer-acquired',token:message.token,
     session:fault === 'wrong-writer' ? {...session,pid:99} : session});
   }
  };
  const observer = {query:async () => ({rows:[{...session,started:fault === 'wrong-session' ? 'other' : session.started,systemIdentifier:'1234'}]})};
  const transport = bindInstalledStartup(child,{...identity,observer,signal:new AbortController().signal,timeoutMs:fault === 'timeout' ? 50 : 2000});
  const scope = {
   owner:{pid:61,started:session.started},
   async transferToChild(binding,accept) {
    const proof = await transport.authenticate(binding);
    assert.equal(proof.backendPid,session.pid);
    assert.equal(proof.systemIdentifier,'1234');
    assert.equal(await accept({pid:proof.backendPid,started:proof.started}),true);
   },
   async allowChildInitialization(acknowledge) {assert.equal(await acknowledge(),true);}
  };
  try {
   child.emit('message',{schema:1,type:'ready-for-challenge',...identity});
   if (fault === 'none') {
    assert.deepEqual(await transport.transfer(scope),{pid:identity.pid,digest:identity.digest});
    assert.deepEqual(sent,['challenge','accepted','writer-confirmed']);
   } else {
    await assert.rejects(transport.transfer(scope),/proof|session|acquisition|disconnected|timed out/);
    assert.ok(!sent.includes('writer-confirmed'));
    if (fault !== 'wrong-writer') assert.ok(!sent.includes('accepted'));
   }
  } finally {transport.close();}
 });
}
