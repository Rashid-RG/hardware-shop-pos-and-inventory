import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {withInstalledUpdateProtection} from '../scripts/installed-update-protection.mjs';
import {ProtectedChildTransportError} from '../scripts/protected-child-transport-error.mjs';
const expected={database:'hardware_pos_ci',databaseOid:'12345',systemIdentifier:'1234567890123456789'};
const binding={pid:200,digest:'a'.repeat(64)};
class Client extends EventEmitter{
 constructor(){super();this.locks=new Map();this.events=[];this.closed=false;}
 async connect(){}
 async end(){this.closed=true;this.emit('end');this.locks.clear();}
 async query(sql,args){
  if(sql.includes('pg_control_system'))return {rows:[{database:expected.database,database_oid:expected.databaseOid,system_identifier:expected.systemIdentifier}]};
  if(sql.includes('pg_try_advisory_lock')){const id=args[1],ok=!this.locks.has(id);if(ok)this.locks.set(id,100);this.events.push('lock:'+id);return {rows:[{acquired:ok}]};}
  if(sql.includes('pg_advisory_unlock')){const id=args[1],ok=this.locks.get(id)===100;if(ok)this.locks.delete(id);this.events.push('unlock:'+id);return {rows:[{released:ok}]};}
  if(sql.includes('count(DISTINCT objid)'))return {rows:[{pid:100,started:'owner',database:expected.database,database_oid:expected.databaseOid,locks:[...this.locks.values()].filter(x=>x===100).length}]};
  if(sql.includes('AS owned'))return {rows:[{owned:this.locks.get(args[1])===args[2]&&args[3]===(args[2]===100?'owner':'child')}]};
  throw Error('Unexpected SQL');
 }
}
function fixture(client,work,overrides={}){
 return withInstalledUpdateProtection(client,expected,{
  assertMaintenanceHold:async()=>true,
  authenticateChild:async b=>({authenticated:true,pid:b.pid,digest:b.digest,...expected,backendPid:300,started:'child'}),
  verifyChildStopped:async()=>{client.locks.delete(1);client.locks.delete(3);return true;},
  work,...overrides
 });
}
const accept=c=>async()=>{assert.equal(c.locks.get(2),100);assert.equal(c.locks.has(1),false);assert.equal(c.locks.has(3),false);c.locks.set(1,300);c.locks.set(3,300);return true;};
test('transition gate remains held across two authenticated transfers and reclaim',async()=>{
 const c=new Client();
 await fixture(c,async scope=>{
  for(let i=0;i<2;i++){
   assert.equal(await scope.assertActive(),true);
   await scope.transferToChild(binding,accept(c));
   assert.equal(await scope.assertActive(),true);
   await scope.reclaimAfterStop();
   assert.equal(await scope.assertActive(),true);
   assert.equal(c.locks.get(2),100);
  }
 });
 assert.deepEqual(c.events.slice(0,3),['lock:2','lock:1','lock:3']);
 assert.ok(!c.events.includes('unlock:2'));assert.equal(c.closed,true);
});
test('wrong child proof cannot release writer or fence',async()=>{
 const c=new Client();
 await assert.rejects(fixture(c,scope=>scope.transferToChild(binding,async()=>assert.fail('accept called')),{authenticateChild:async()=>({authenticated:false})}),/authentication/);
 assert.ok(!c.events.some(x=>x.startsWith('unlock:')));
});
test('unconfirmed child shutdown never reacquires or completes',async()=>{
 const c=new Client();
 await assert.rejects(fixture(c,async scope=>{await scope.transferToChild(binding,accept(c));await scope.reclaimAfterStop();},{verifyChildStopped:async()=>false}),/shutdown unconfirmed/);
 assert.deepEqual(c.events.filter(x=>x==='lock:1'),['lock:1']);
});
test('lost transition gate blocks subsequent steps',async()=>{
 const c=new Client();
 await assert.rejects(fixture(c,async scope=>{await scope.transferToChild(binding,accept(c));c.locks.delete(2);await scope.assertActive();}),/ownership not verified/);
 assert.equal(c.closed,true);
});
test('protected child cannot be treated as completed operational startup',async()=>{
 const c=new Client();
 await assert.rejects(fixture(c,scope=>scope.transferToChild(binding,accept(c))),/operational commit unavailable/);
});
test('missing durable maintenance hold blocks before lock acquisition',async()=>{
 const c=new Client();
 await assert.rejects(fixture(c,async()=>assert.fail('work called'),{assertMaintenanceHold:async()=>false}),/maintenance hold unavailable/);
 assert.deepEqual(c.events,[]);
});

test('initialization requires independently observed exclusive fence before acknowledgement',async()=>{
 const c=new Client();
 await fixture(c,async scope=>{
  await scope.transferToChild(binding,accept(c));
  await scope.allowChildInitialization(async child=>{
   assert.equal(child.pid,300);assert.equal(c.locks.get(1),300);assert.equal(c.locks.get(3),300);assert.equal(c.locks.get(2),100);
   c.locks.delete(3);return true;
  });
  assert.equal(await scope.assertActive(),true);
  await scope.reclaimAfterStop();
  assert.equal(await scope.assertActive(),true);
 });
 assert.ok(!c.events.includes('unlock:2'));
});
test('premature fence loss prevents initialization acknowledgement',async()=>{
 const c=new Client();
 await assert.rejects(fixture(c,async scope=>{
  await scope.transferToChild(binding,accept(c));
  c.locks.delete(3);
  await scope.allowChildInitialization(async()=>assert.fail('premature acknowledgement'));
 }),/ownership not verified/);
});
test('writer loss during initialization invalidates protection',async()=>{
 const c=new Client();
 await assert.rejects(fixture(c,async scope=>{
  await scope.transferToChild(binding,accept(c));
  await scope.allowChildInitialization(async()=>{c.locks.delete(3);return true;});
  c.locks.delete(1);
  await scope.assertActive();
 }),/ownership not verified/);
});
test('failed acknowledgement never grants initialization',async()=>{
 const c=new Client();
 await assert.rejects(fixture(c,async scope=>{
  await scope.transferToChild(binding,accept(c));
  await scope.allowChildInitialization(async()=>false);
 }),/acknowledgement unconfirmed/);
});

function commitFixture(overrides={}){
 const before={schema:1,id:'d'.repeat(32),previous:'b'.repeat(64),candidate:binding.digest,backup:'c'.repeat(64),phase:'committing',prior:'candidate-ready',sequence:5,revision:'e'.repeat(64)};
 const terminal={...before,phase:'completed',prior:'committing',sequence:6,revision:'f'.repeat(64)};
 return {before,terminal,readJournal:async()=>terminal,selectedDigest:async()=>binding.digest,verifyReadiness:async c=>c.processPid===binding.pid,...overrides};
}
async function initialized(c,scope){
 await scope.transferToChild(binding,accept(c));
 await scope.allowChildInitialization(async()=>{c.locks.delete(3);return true;});
}
test('durable child commit is verified while writer and gate remain held, without granting activation',async()=>{
 const c=new Client();
 await fixture(c,async scope=>{
  await initialized(c,scope);
  const evidence=await scope.verifyChildCommit(commitFixture());
  assert.equal(evidence.activationAllowed,false);
  assert.equal(evidence.status,'completed');assert.equal(evidence.digest,binding.digest);
  assert.equal(c.locks.get(2),100);assert.equal(c.locks.get(1),300);
  assert.equal(await scope.assertActive(),true);
  await scope.reclaimAfterStop();
 });
});
test('commit evidence cannot authorize a different selected release',async()=>{
 const c=new Client();
 await assert.rejects(fixture(c,async scope=>{
  await initialized(c,scope);
  await scope.verifyChildCommit(commitFixture({selectedDigest:async()=> 'b'.repeat(64)}));
 }),/selection mismatch/);
});
test('a changed terminal journal prevents commit confirmation',async()=>{
 const c=new Client();
 await assert.rejects(fixture(c,async scope=>{
  await initialized(c,scope);
  const evidence=commitFixture();let reads=0;
  evidence.readJournal=async()=>++reads===1?evidence.terminal:{...evidence.terminal,revision:'9'.repeat(64)};
  await scope.verifyChildCommit(evidence);
 }),/journal not verified/);
});
test('verified terminal evidence alone does not allow operational child to remain running',async()=>{
 const c=new Client();
 await assert.rejects(fixture(c,async scope=>{
  await initialized(c,scope);
  await scope.verifyChildCommit(commitFixture());
 }),/operational commit unavailable/);
});

test('commit archive receives a live observation guard that expires after each read',async()=>{
 const c=new Client();let retained,reads=0;
 await fixture(c,async scope=>{
  await initialized(c,scope);
  const evidence=commitFixture();
  evidence.readJournal=async guard=>{
   if(retained)await assert.rejects(retained(),/observation scope unavailable/);
   assert.equal(await guard(),true);retained=guard;reads++;
   assert.equal(c.locks.get(2),100);assert.equal(c.locks.get(1),300);
   return evidence.terminal;
  };
  await scope.verifyChildCommit(evidence);
  assert.equal(reads,2);
  await assert.rejects(retained(),/observation scope unavailable/);
  await scope.reclaimAfterStop();
 });
});
test('writer loss during a guarded terminal archive read invalidates commit',async()=>{
 const c=new Client();
 await assert.rejects(fixture(c,async scope=>{
  await initialized(c,scope);
  const evidence=commitFixture();
  evidence.readJournal=async guard=>{await guard();c.locks.delete(1);await guard();return evidence.terminal;};
  await scope.verifyChildCommit(evidence);
 }),/ownership not verified/);
});

test('a swallowed observation error still irrevocably invalidates the scope',async()=>{
 const c=new Client();
 await assert.rejects(fixture(c,async scope=>{
  await initialized(c,scope);
  const evidence=commitFixture();
  evidence.readJournal=async guard=>{c.locks.delete(1);await assert.rejects(guard(),/ownership not verified/);c.locks.set(1,300);return evidence.terminal;};
  await scope.verifyChildCommit(evidence);
 }),/protection lost/);
});

test('candidate exit with gate intact can reclaim only after independently verified shutdown',async()=>{
 const c=new Client();await fixture(c,async scope=>{
  await initialized(c,scope);c.locks.delete(1);
  await assert.rejects(scope.assertActive(),/ownership not verified/);
  assert.equal(scope.signal.aborted,false);
  await assert.rejects(scope.assertActive(),/requires verified shutdown/);
  assert.equal(await scope.recoverFailedCandidate(async child=>{assert.equal(child.processPid,binding.pid);assert.equal(c.locks.get(2),100);return true;}),true);
  assert.equal(await scope.assertActive(),true);assert.equal(c.locks.get(2),100);
 });
});
test('candidate failure after losing gate cannot stop or reclaim through recovery callback',async()=>{
 const c=new Client();await assert.rejects(fixture(c,async scope=>{
  await initialized(c,scope);c.locks.delete(2);
  await assert.rejects(scope.assertActive(),/ownership not verified/);
  assert.equal(scope.signal.aborted,true);
  await scope.recoverFailedCandidate(async()=>assert.fail('stop without gate'));
 }),/protection lost/);
});
test('candidate recovery refuses unconfirmed exit and surviving transactions',async()=>{
 for(const scenario of ['unconfirmed','fence']){
  const c=new Client();await assert.rejects(fixture(c,async scope=>{
   await initialized(c,scope);c.locks.delete(1);
   await scope.recoverFailedCandidate(async()=>true);
  },{verifyChildStopped:async()=>{if(scenario==='unconfirmed')return false;c.locks.set(3,999);return true;}}),scenario==='unconfirmed'?/shutdown unconfirmed/:/lease|fence unavailable/);
  assert.ok(!c.events.includes('unlock:2'));
 }
});

test('private transport failure during transfer can reclaim only after exact stopped proof',async()=>{
 const c=new Client();await fixture(c,async scope=>{
  await assert.rejects(scope.transferToChild(binding,async child=>{
   assert.equal(child.processPid,binding.pid);c.locks.set(1,300);c.locks.set(3,300);
   throw new ProtectedChildTransportError('IPC disconnected');
  }),/IPC disconnected/);
  assert.equal(scope.signal.aborted,false);
  await assert.rejects(scope.assertActive(),/requires verified shutdown/);
  assert.equal(await scope.recoverFailedCandidate(async child=>{
   assert.equal(child.processPid,binding.pid);assert.equal(c.locks.get(2),100);return true;
  }),true);
  assert.equal(await scope.assertActive(),true);
 });
 assert.ok(!c.events.includes('unlock:2'));
});
test('private transport failure during initialization can recover under the same gate',async()=>{
 const c=new Client();await fixture(c,async scope=>{
  await scope.transferToChild(binding,accept(c));
  await assert.rejects(scope.allowChildInitialization(async()=>{
   c.locks.delete(3);throw new ProtectedChildTransportError('IPC timeout');
  }),/IPC timeout/);
  assert.equal(scope.signal.aborted,false);
  assert.equal(await scope.recoverFailedCandidate(async()=>true),true);
  assert.equal(await scope.assertActive(),true);
 });
});
test('SQL failure, lost gate and false acknowledgement never grant transport recovery',async()=>{
 for(const scenario of ['sql','gate','false']){
  const c=new Client();
  await assert.rejects(fixture(c,async scope=>{
   await assert.rejects(scope.transferToChild(binding,async()=>{
    if(scenario==='false')return false;
    if(scenario==='gate'){c.locks.delete(2);throw new ProtectedChildTransportError('IPC disconnected');}
    throw Error('SQL observation failed');
   }));
   assert.equal(scope.signal.aborted,true);
   await scope.recoverFailedCandidate(async()=>assert.fail('stop callback invoked after protection loss'));
  }),/protection lost/);
 }
});
test('transport recovery never reclaims if exact stopped proof is missing',async()=>{
 const c=new Client();
 await assert.rejects(fixture(c,async scope=>{
  await assert.rejects(scope.transferToChild(binding,async()=>{throw new ProtectedChildTransportError('IPC disconnected');}));
  await scope.recoverFailedCandidate(async()=>true);
 },{verifyChildStopped:async()=>false}),/shutdown unconfirmed/);
 assert.deepEqual(c.events.filter(x=>x==='lock:1'),['lock:1']);
});
