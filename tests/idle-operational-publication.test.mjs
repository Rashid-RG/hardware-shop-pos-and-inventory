import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {prepareLiveIdleOperationalPublication,rehearseIdleOperationalPublication} from '../scripts/idle-operational-publication.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const flags={startupAllowed:false,recoveryAllowed:false,operationalReady:false,businessTrafficAllowed:false,automaticReplayAllowed:false};
function fixture(){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(),'ars-idle-publication-test-')));
 const marker=path.join(root,'.ars-writer-loss.json'),hold=path.join(root,'.ars-writer-recovery-pending.json');
 const write=(p,r)=>{const b=Buffer.from(JSON.stringify(r)+'\n');fs.writeFileSync(p,b,{flag:'wx'});return hash(b);};
 const incidentDigest=write(marker,{schema:1,pid:42,reason:'writer-lease-lost',reconciliationRequired:true});
 const activity=path.join(root,'writer-loss-observation-'+incidentDigest+'.json');
 const activityDigest=write(activity,{schema:1,activity:'idle-observed',incidentDigest,...flags});
 const handoffName='continuity-handoff-'+incidentDigest+'-'+randomUUID()+'.json',handoff=path.join(root,handoffName);
 const handoffDigest=write(handoff,{kind:'continuity-writer-handoff-observation',incidentDigest,writerRetained:true,transactionFenceReleased:true,...flags});
 const binding={incidentDigest,activityDigest,handoffDigest,handoffName};
 const archive=path.join(root,'idle-publication-'+incidentDigest);
 const scope={signal:new AbortController().signal,assertProtected:async()=>true};
 return {root,marker,hold,activity,handoff,binding,archive,scope,close:()=>fs.rmSync(root,{recursive:true,force:true})};
}
test('publication retains exact archived evidence and independent startup hold',async()=>{
 const f=fixture();try{
  const original=fs.readFileSync(f.marker);
  const r=await rehearseIdleOperationalPublication(f.root,f.binding,f.scope);
  assert.equal(r.state,'idle-publication-prepared');assert.equal(r.startupHoldRetained,true);
  for(const k of Object.keys(flags))assert.equal(r[k],false);
  assert.equal(fs.existsSync(f.marker),false);assert.equal(fs.existsSync(f.hold),true);
  assert.deepEqual(fs.readFileSync(path.join(f.archive,'incident.json')),original);
  assert.deepEqual(fs.readFileSync(path.join(f.archive,'activity.json')),fs.readFileSync(f.activity));
  assert.deepEqual(fs.readFileSync(path.join(f.archive,'handoff.json')),fs.readFileSync(f.handoff));
  assert.equal(hash(fs.readFileSync(path.join(f.archive,'publication-prepared.json'))),r.receiptDigest);
 }finally{f.close();}
});
test('interruption at each stage always leaves incident or durable hold',async()=>{
 for(const stage of ['before-hold','archive-marker','archive-activity','archive-handoff','before-marker-removal','after-marker-removal']){
  const f=fixture();try{
   const original=fs.readFileSync(f.marker);
   f.scope.assertProtected=async s=>s!==stage;
   await assert.rejects(rehearseIdleOperationalPublication(f.root,f.binding,f.scope),/protection unavailable/);
   assert.ok(fs.existsSync(f.marker)||fs.existsSync(f.hold),stage);
   if(stage==='after-marker-removal')assert.deepEqual(fs.readFileSync(path.join(f.archive,'incident.json')),original);
   else assert.deepEqual(fs.readFileSync(f.marker),original);
  }finally{f.close();}
 }
});
test('changed original evidence or concurrent recovery marker never clears incident',async()=>{
 for(const mode of ['changed','other']){
  const f=fixture();try{
   f.scope.assertProtected=async stage=>{
    if(stage==='before-marker-removal'){
     if(mode==='changed')fs.appendFileSync(f.activity,' ');
     else fs.writeFileSync(path.join(f.root,'.ars-writer-drain.json'),'{}');
    }
    return true;
   };
   await assert.rejects(rehearseIdleOperationalPublication(f.root,f.binding,f.scope));
   assert.equal(fs.existsSync(f.marker),true);
   assert.equal(fs.existsSync(f.hold),true);
  }finally{f.close();}
 }
});
test('live policy is locked and fixture entry refuses non-fixture path',async()=>{
 const f=fixture();try{
  await assert.rejects(prepareLiveIdleOperationalPublication(f.root,f.binding,f.scope),/awaits native acceptance/);
  await assert.rejects(rehearseIdleOperationalPublication(fs.realpathSync(tmpdir()),f.binding,f.scope),/Disposable/);
  assert.equal(fs.existsSync(f.marker),true);assert.equal(fs.existsSync(f.hold),false);
 }finally{f.close();}
});
test('duplicate attempt and mismatched receipt fail without replacing evidence',async()=>{
 const f=fixture();try{
  await assert.rejects(rehearseIdleOperationalPublication(f.root,{...f.binding,handoffDigest:'a'.repeat(64)},f.scope),/mismatch/);
  assert.equal(fs.existsSync(f.hold),false);
  f.scope.assertProtected=async s=>s!=='archive-activity';
  await assert.rejects(rehearseIdleOperationalPublication(f.root,f.binding,f.scope));
  const retained=fs.readFileSync(f.hold);
  f.scope.assertProtected=async()=>true;
  await assert.rejects(rehearseIdleOperationalPublication(f.root,f.binding,f.scope),/Other recovery evidence/);
  assert.deepEqual(fs.readFileSync(f.hold),retained);
  assert.equal(fs.existsSync(f.marker),true);
 }finally{f.close();}
});
