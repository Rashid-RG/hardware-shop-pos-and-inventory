import test from 'node:test';import assert from 'node:assert/strict';
import {createInstalledProcessLifecycle} from '../scripts/installed-process-lifecycle.mjs';
import {ProtectedChildExitUnconfirmedError} from '../scripts/installed-protected-process.mjs';
const digest='a'.repeat(64),binding={pid:123,digest},auth={processPid:123,pid:456,digest,started:'session'};
const j={schema:1,id:'c'.repeat(32),phase:'candidate-selected',revision:'f'.repeat(64),candidate:digest,previous:'b'.repeat(64)};
function fixture({launchFailure}={}){
 const events=[];let stopped=false,adapter;
 const child={binding,async authenticate(b){assert.deepEqual(b,binding);events.push('auth');return auth;},async accept(a){assert.deepEqual(a,auth);events.push('accept');return true;},async acknowledge(a){assert.deepEqual(a,auth);events.push('ack');return true;},async ready(){events.push('ready');return binding;},async stop(b){assert.deepEqual(b,binding);events.push('stop');stopped=true;return true;},async stopped(a){assert.deepEqual(a,auth);return stopped;},async verifyCommitReadiness(){return !stopped;}};
 const scope={signal:new AbortController().signal,assertActive:async()=>true,async transferToChild(b,accept){assert.deepEqual(await adapter.authenticateChild(b),auth);await accept(auth);},async allowChildInitialization(ack){await ack(auth);}};
 adapter=createInstalledProcessLifecycle({expected:{database:'hardware_pos_ars'},resolveRelease:async()=>({project:'/fixture',version:'1.2.3',digest,serverDigest:'d'.repeat(64)}),verifyRelease:async()=>true,observeSession:async()=>null,environmentForRelease:async()=>({}),locations:()=>({}),recordAttempt:async()=>{events.push('record');},launch:async options=>{assert.equal(options.revision,j.revision);events.push('launch');if(launchFailure)throw launchFailure;return child;}});
 return {adapter,scope,events};
}
test('selected startup persists evidence before authenticating real child adapter and requires exact stopped proof',async()=>{
 const {adapter:a,scope,events}=fixture();
 await assert.rejects(a.startProtected(digest,{...j,phase:'prepared'},scope),/Selected journal/);
 assert.equal(await a.noProtectedChild(),true);
 assert.deepEqual(await a.startProtected(digest,j,scope),binding);
 assert.deepEqual(events,['record','launch','auth','accept','ack','ready']);
 assert.equal(await a.verifyReadiness(binding),true);
 assert.equal(await a.verifyCommitReadiness(auth,binding),true);
 assert.equal(await a.stopProtectedChild({...binding,pid:999}),false);
 assert.equal(await a.verifyChildStopped(auth),false);
 assert.equal(await a.stopFailedChild(auth),true);
 assert.equal(await a.verifyChildStopped(auth),true);
 assert.equal(await a.noProtectedChild(),true);
});

test('an unauthenticated candidate with unconfirmed exit permanently blocks pointer reversal',async()=>{
 const {adapter,scope,events}=fixture({launchFailure:new ProtectedChildExitUnconfirmedError(new Error('exit timeout'))});
 await assert.rejects(adapter.startProtected(digest,j,scope),/shutdown is unconfirmed/);
 assert.equal(await adapter.noProtectedChild(),false);
 assert.equal(await adapter.stopFailedChild(auth),false);
 assert.equal(await adapter.verifyChildStopped(auth),false);
 await assert.rejects(adapter.startProtected(digest,j,scope),/already exists or startup invalid/);
 assert.deepEqual(events,['record','launch']);
});
test('a rejected handshake with confirmed child exit permits protected previous-version recovery',async()=>{
 const {adapter,scope}=fixture({launchFailure:Error('Protected process release challenge mismatch.')});
 await assert.rejects(adapter.startProtected(digest,j,scope),/challenge mismatch/);
 assert.equal(await adapter.noProtectedChild(),true);
});
