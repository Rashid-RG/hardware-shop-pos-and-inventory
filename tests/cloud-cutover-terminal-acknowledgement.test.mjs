import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readdir,readFile,realpath} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {executeCloudCutoverRehearsal,inspectCloudCutoverJournal} from '../scripts/cloud-recovery-cutover-rehearsal.mjs';

// Only the disposable coordinator and a private journal are exercised.
// The database, uploads, registration and protected admission are simulated.
const bindingDigest='a'.repeat(64);
async function fixture(work){
 const directory=await realpath(await mkdtemp(path.join(tmpdir(),'ars-cutover-terminal-')));
 const previous=Object.fromEntries(['GITHUB_ACTIONS','RUNNER_ENVIRONMENT','ARS_CLOUD_CUTOVER_CI'].map(k=>[k,process.env[k]]));
 Object.assign(process.env,{GITHUB_ACTIONS:'true',RUNNER_ENVIRONMENT:'github-hosted',ARS_CLOUD_CUTOVER_CI:'disposable-postgres'});
 try{
  const selected={database:'previous',uploads:'previous',binding:'previous'},events=[];
  let terminalFailure=false;
  const phase=async()=>{
   const files=(await readdir(directory)).filter(n=>/^cloud-cutover-/.test(n)).sort();
   return files.length?JSON.parse(await readFile(path.join(directory,files.at(-1)),'utf8')).phase:null;
  };
  const switcher=key=>async direction=>{
   events.push(key+':'+direction);selected[key]=direction;
   return {selection:direction,startupAllowed:false,operationalRecoveryAuthorized:false};
  };
  const args={directory,bindingDigest,signal:new AbortController().signal,
   async assertProtected(){
    if(await phase()==='candidate-verified'&&!terminalFailure){
     terminalFailure=true;
     throw Error('Simulated lost terminal acknowledgement');
    }
    return true;
   },
   switchDatabase:switcher('database'),switchUploads:switcher('uploads'),switchBinding:switcher('binding'),
   async verifySelection(direction){return Object.values(selected).every(v=>v===direction);}
  };
  await work({args,selected,events,phase});
 }finally{
  for(const [k,v] of Object.entries(previous))if(v===undefined)delete process.env[k];else process.env[k]=v;
  await rm(directory,{recursive:true,force:true});
 }
}
test('lost terminal candidate acknowledgement rolls back all three selections under valid protection',async()=>{
 await fixture(async({args,selected,events})=>{
  const r=await executeCloudCutoverRehearsal(args);
  assert.equal(r.phase,'previous-verified');
  assert.equal(r.selection,'previous');
  assert.equal(r.startupAllowed,false);
  assert.equal(r.operationalRecoveryAuthorized,false);
  assert.deepEqual(selected,{database:'previous',uploads:'previous',binding:'previous'});
  assert.deepEqual(events,['database:candidate','uploads:candidate','binding:candidate','database:previous','uploads:previous','binding:previous']);
  const journal=await inspectCloudCutoverJournal(args.directory,bindingDigest);
  assert.equal(journal.phase,'previous-verified');
  assert.equal(journal.sequence,11);
 });
});
test('persistent protection loss at terminal boundary retains evidence and performs no rollback mutations',async()=>{
 await fixture(async({args,selected,events,phase})=>{
  args.assertProtected=async()=>await phase()!=='candidate-verified';
  await assert.rejects(executeCloudCutoverRehearsal(args),/protection lost/i);
  assert.deepEqual(events,['database:candidate','uploads:candidate','binding:candidate']);
  assert.deepEqual(selected,{database:'candidate',uploads:'candidate',binding:'candidate'});
  const journal=await inspectCloudCutoverJournal(args.directory,bindingDigest);
  assert.equal(journal.phase,'candidate-verified');
  assert.equal(journal.startupAllowed,false);
  assert.equal(journal.operationalRecoveryAuthorized,false);
 });
});
