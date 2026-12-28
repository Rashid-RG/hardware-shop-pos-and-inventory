import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import {continueReplacement} from '../scripts/replacement-continuity.mjs';
function fixture(){
 const review={recoveryId:randomUUID(),sourceHash:'1'.repeat(64),selectionApproved:true,backupApproved:true,
  database:{database:'hardware_pos_ars',system_identifier:'122',database_oid:'14'},dailyEnabled:true,
  driveAccountId:'test',ownerRevision:randomUUID()};
 const result={...review,processId:5,selection:'candidate',protectedReadinessVerified:true,status:'operational',operationalReady:true};
 const observed={...result,writerHealthy:true,billingReady:true,rollbackRetained:true,recoveryOnly:false,uploadAuthorized:true,capacityAllowed:true};
 const controller=new AbortController(),calls=[];
 let claimed=false;
 const host={reviewedCandidate:async()=>review,claimOnce:async()=>{if(claimed)return false;claimed=true;return true;},
  selectAndRestart:async()=>{calls.push('select');return result;},observeOperational:async()=>observed,
  freshArchive:async()=>{
   calls.push('archive');
   const now=new Date();
   const name=now.toISOString().replace(/[-:]/g,'').replace(/[T.]/g,'-').slice(0,-1);
   return {...review,archive:'ars-hardware_pos_ars-'+name+'-'+'0'.repeat(32)+'-v2-database-only.dump',
    phase:'verified',localHash:'a'.repeat(64),remoteHash:'a'.repeat(64),verifiedAt:now.toISOString(),priorCopyVerified:true};
  },confirmScheduled:async()=>{calls.push('schedule');return true;}};
 return {host,review,result,observed,calls,controller,run:()=>continueReplacement(host,controller.signal)};
}
test('one confirmed replacement, fresh archive and next daily capture',async()=>{
 const f=fixture();
 assert.equal((await f.run()).backup,'verified');
 await assert.rejects(f.run());
 assert.deepEqual(f.calls,['select','archive','schedule']);
});
test('opted-out daily backups stay off after billing reopens',async()=>{
 const f=fixture();
 f.review.dailyEnabled=f.observed.dailyEnabled=false;
 assert.equal((await f.run()).backup,'held');
 assert.deepEqual(f.calls,['select']);
});
for(const [area,overrides] of Object.entries({
 review:[{selectionApproved:false}],
 result:[{selection:'previous'},{protectedReadinessVerified:false},{operationalReady:false},{recoveryId:randomUUID()}],
 observed:[{processId:6},{driveAccountId:'different'},{database:{}},{ownerRevision:randomUUID()},{writerHealthy:false},
  {rollbackRetained:false},{billingReady:false},{recoveryOnly:true},{uploadAuthorized:false},{capacityAllowed:false}]
}))for(const override of overrides)test('hold on '+area+' '+Object.keys(override)[0],async()=>{
 const f=fixture();Object.assign(f[area],override);
 await assert.rejects(f.run());
 assert.deepEqual(f.calls,area==='review'?[]:['select']);
});
for(const change of [{priorCopyVerified:false},{remoteHash:'b'.repeat(64)},{archive:'old.dump'},{verifiedAt:'2099-01-01T00:00:00Z'}])
 test('reject stale or inconsistent receipt '+Object.keys(change)[0],async()=>{
  const f=fixture(),upload=f.host.freshArchive;
  f.host.freshArchive=async()=>({...await upload(),...change});
  await assert.rejects(f.run());assert.deepEqual(f.calls,['select','archive']);
 });
test('loss of power or approval after selection cannot repeat activation',async()=>{
 const f=fixture(),select=f.host.selectAndRestart;
 f.host.selectAndRestart=async()=>{const result=await select();f.controller.abort();return result;};
 await assert.rejects(f.run());
 await assert.rejects(continueReplacement(f.host,new AbortController().signal));
 assert.deepEqual(f.calls,['select']);
});
