import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {frequentBackupDecision,recentCloudAttemptCount} from '../scripts/installed-frequent-backup-policy.mjs';
const now=Date.parse('2026-12-08T12:00:00Z'),status={phase:'verified',archive:'ars-hardware_pos_ars-20261208-110000-000-'+ 'a'.repeat(32)+'-with-uploads.dump',verifiedAt:'2026-12-08T11:02:00Z'};
const input={enabled:true,status,change:'tracked-change',attemptCount:2,now};
test('optional backup needs detected change, interval, opt-in and attempt budget',()=>{
 assert.equal(frequentBackupDecision(input),true);
 for(const patch of [{enabled:false},{change:'no-tracked-change'},{change:'unavailable'},{attemptCount:null},{attemptCount:4},{now:Date.parse('2026-12-08T11:10:00Z')},{status:{phase:'upload-failed'}},{now:now+86400000}])assert.equal(frequentBackupDecision({...input,...patch}),false);
});
test('rolling attempt budget survives restarts and counts failed attempts',async t=>{
 const root=await mkdtemp(join(tmpdir(),'ars-frequent-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const history=join(root,'drive-history');await mkdir(history);
 for(let i=0;i<3;i++){
  const id='00000000-0000-4000-8000-00000000000'+i;
  await writeFile(join(history,id+'.json'),JSON.stringify({attemptId:id,attemptedAt:new Date(now-(i===2?90000000:10000+i)).toISOString(),phase:'upload-failed'}));
 }
 assert.equal(await recentCloudAttemptCount(root,now),2);
 await writeFile(join(history,'00000000-0000-4000-8000-000000000009.json'),'bad');
 assert.equal(await recentCloudAttemptCount(root,now),null);
});
