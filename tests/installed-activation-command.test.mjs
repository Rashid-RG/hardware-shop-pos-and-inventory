import test from 'node:test';import assert from 'node:assert/strict';import {parseActivationCommand,executeActivationCommand} from '../scripts/installed-activation-command.mjs';
test('explicit exact candidate and approval required',()=>{
 assert.deepEqual(parseActivationCommand(['--install','2.0.0','--confirmation','INSTALL VERIFIED UPDATE']),{mode:'install',candidateVersion:'2.0.0',confirmation:'INSTALL VERIFIED UPDATE'});
 for(const args of [['--install','2.0.0'],['--install','../x','--confirmation','INSTALL VERIFIED UPDATE'],['--install','2.0.0','--confirmation','yes']])assert.throws(()=>parseActivationCommand(args));
});
test('release acceptance lock blocks installation before native host executes',async()=>{
 const events=[];let invoked=false;
 const host={emit:x=>events.push(x),run:async()=>{invoked=true;}};
 await executeActivationCommand(['--capabilities'],host);
 assert.equal(events[0].installationEnabled,false);
 await assert.rejects(executeActivationCommand(['--install','2.0.0','--confirmation','INSTALL VERIFIED UPDATE'],host),/acceptance/);
 assert.equal(invoked,false);
});
test('read-only review emits progress and never claims billing readiness',async()=>{
 const events=[];
 await executeActivationCommand(['--review','2.0.0'],{emit:x=>events.push(x),run:async options=>{
  assert.equal(options.reviewOnly,true);options.onProgress({stage:'checking-prerequisites'});
  return {preflightPassed:true,activationAllowed:false,operationalReady:false};
 }});
 assert.equal(events[0].type,'progress');assert.equal(events[1].operationalReady,false);
});
