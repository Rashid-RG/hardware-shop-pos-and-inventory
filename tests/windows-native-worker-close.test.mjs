import test from 'node:test';
import assert from 'node:assert/strict';
import {closeNativeWorker} from '../scripts/windows-native-worker-close.mjs';
function fixture({exitOnEnd=false,exitOnKill=false}={}){
 let finish,ended=0,killed=0;
 const exit=new Promise(resolve=>{finish=resolve;});
 const child={stdin:{end(){ended++;if(exitOnEnd)finish({code:0});}},kill(){killed++;if(exitOnKill)finish({signal:'SIGTERM'});}};
 return {child,exit,counts:()=>({ended,killed})};
}
test('normal initialization cleanup uses EOF without terminating',async()=>{
 const f=fixture({exitOnEnd:true});
 assert.deepEqual(await closeNativeWorker({...f,initializing:true,graceMs:5,killMs:5}),{code:0});
 assert.deepEqual(f.counts(),{ended:1,killed:0});
});
test('stalled pre-handshake worker is terminated only after EOF grace',async()=>{
 const f=fixture({exitOnKill:true});
 assert.deepEqual(await closeNativeWorker({...f,initializing:true,graceMs:5,killMs:5}),{signal:'SIGTERM'});
 assert.deepEqual(f.counts(),{ended:1,killed:1});
});
test('unconfirmed termination fails closed',async()=>{
 const f=fixture();
 await assert.rejects(closeNativeWorker({...f,initializing:true,graceMs:5,killMs:5}),/termination unconfirmed/);
 assert.deepEqual(f.counts(),{ended:1,killed:1});
});
test('post-handshake worker is never forcibly terminated',async()=>{
 const f=fixture({exitOnKill:true});
 await assert.rejects(closeNativeWorker({...f,initializing:false,graceMs:5,killMs:5}),/mutex release unconfirmed/);
 assert.deepEqual(f.counts(),{ended:1,killed:0});
});
