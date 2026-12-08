import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {retainFullOutageRehearsalSettlement,prepareLiveFullOutagePublication,observeLiveFullOutagePublication,finalizeLiveFullOutagePublication,retainLiveFullOutageSettlement,observeFullOutagePublicationRehearsal,finalizeFullOutagePublicationRehearsal,rehearseFullOutagePublicationPreparation,prepareLiveIdleOperationalPublication,rehearseIdleOperationalPublication,observeIdlePublicationProtection,finalizeLiveIdleOperationalPublication,rehearseIdleOperationalFinalization,assertNoUnsettledIdlePublication,rehearseIdlePublicationSettlement,retainLiveIdlePublicationSettlement} from '../scripts/idle-operational-publication.mjs';
import {checkpointName,createDesktopSessionCheckpoint,createDisposableIdlePublicationCheckpoint,readDesktopEvidence,parseDesktopEvidence} from '../scripts/windows-desktop-session-checkpoint.mjs';
import {retainWriterLossObservation} from '../scripts/writer-loss-activity-observation.mjs';
import {validateLiveIdleIncident} from '../scripts/live-idle-incident-evidence.mjs';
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
test('live policy refuses unregistered fixture path and fixture entry refuses non-fixture path',async()=>{
 const f=fixture();try{
  await assert.rejects(prepareLiveIdleOperationalPublication(f.root,f.binding,f.scope),/not authorized for this runtime/);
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

test('actual checkpoint publication and rearm keep the durable hold, including on Windows',async()=>{
 for(const mode of ['success','protection-lost','production-locked']){
  const root=fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(),'ars-idle-publication-test-')));
  try{
   const pipe='ars-pos-'+randomUUID().replaceAll('-',''),pid=process.pid,binding={project:root,runtime:root,version:'fixture'};
   const file=path.join(root,checkpointName(pipe));
   const create=mode==='production-locked'?createDesktopSessionCheckpoint:createDisposableIdlePublicationCheckpoint;
   const c=create({file,identity:{...binding,pid,pipe},mayIdle:()=>true});
   const write=(name,record)=>{const target=path.join(root,name);fs.writeFileSync(target,JSON.stringify(record)+'\n',{flag:'wx'});return readDesktopEvidence(target);};
   c.startupFinished();
   const observed=c.observeBeforeWriterLoss();
   assert.equal(observed.activity,'idle-observed');
   c.invalidate();
   const marker=write('.ars-writer-loss.json',{schema:1,pid,reason:'writer-lease-lost',reconciliationRequired:true});
   retainWriterLossObservation(root,pid,observed);
   const activity=readDesktopEvidence(path.join(root,'writer-loss-observation-'+marker.digest+'.json'));
   const instance=write('instance.json',{schema:1,pid,pipe,project:root,startedUtc:'12345'});
   const busy=readDesktopEvidence(file);
   const evidence=validateLiveIdleIncident({incident:parseDesktopEvidence(marker),observation:parseDesktopEvidence(activity),instance:parseDesktopEvidence(instance),invalidatedCheckpoint:parseDesktopEvidence(busy),binding,pid,pipe,incidentDigest:marker.digest,observationDigest:activity.digest,instanceDigest:instance.digest,checkpointDigest:busy.digest});
   const handoffName='continuity-handoff-'+marker.digest+'-'+randomUUID()+'.json';
   const handoff=write(handoffName,{kind:'continuity-writer-handoff-observation',incidentDigest:marker.digest,writerRetained:true,transactionFenceReleased:true,...flags});
   const publication=await rehearseIdleOperationalPublication(root,{incidentDigest:marker.digest,activityDigest:activity.digest,handoffName,handoffDigest:handoff.digest},{signal:new AbortController().signal,assertProtected:async()=>true});
   const holdFile=path.join(root,'.ars-writer-recovery-pending.json'),hold=readDesktopEvidence(holdFile);
   let checks=0;
   const assertProtected=()=>readDesktopEvidence(holdFile).digest===hold.digest&&(mode!=='protection-lost'||++checks===1);
   let rearmed;
   if(mode==='success'){
    const result=c.rearmAfterProtectedIdlePublication({evidence,publication,assertProtected});
    rearmed=result;
    assert.equal(result.sequence,evidence.sequence+2);
    assert.equal(result.businessTrafficAllowed,false);
    assert.throws(()=>c.rearmAfterProtectedIdlePublication({evidence,publication,assertProtected}),/cannot be rearmed/);
   }else{
    assert.throws(()=>c.rearmAfterProtectedIdlePublication({evidence,publication,assertProtected}),mode==='production-locked'?/not authorized for this runtime/:/protection lost/);
    assert.equal(c.observeBeforeWriterLoss().activity,'unsettled-or-unknown');
   }
   assert.equal(parseDesktopEvidence(readDesktopEvidence(file)).phase,'busy');
   assert.equal(readDesktopEvidence(holdFile).digest,hold.digest);
   if(rearmed){
    const publicationBinding={incidentDigest:marker.digest,activityDigest:activity.digest,handoffName,handoffDigest:handoff.digest};
    const scope={signal:new AbortController().signal,assertProtected,assertRearmedCheckpoint:r=>readDesktopEvidence(file).digest===r.checkpointDigest};
    const finalized=rehearseIdleOperationalFinalization(root,publicationBinding,rearmed,scope);
    assert.equal(finalized.businessTrafficAllowed,false);
    assert.equal(fs.existsSync(holdFile),false);
    // Simulate process loss between hold removal and durable settlement.
    assert.throws(()=>assertNoUnsettledIdlePublication(root),/Startup blocked/);
    assert.equal(c.finishProtectedIdlePublication(rearmed,()=>!fs.existsSync(holdFile)),true);
    const saved=readDesktopEvidence(file),record=parseDesktopEvidence(saved);
    assert.equal(record.phase,'idle');
    // Even an idle checkpoint without its publication settlement is blocked.
    assert.throws(()=>assertNoUnsettledIdlePublication(root),/Startup blocked/);
    const settled={phase:record.phase,sequence:record.sequence,checkpointDigest:saved.digest};
    const verify=()=>readDesktopEvidence(file).digest===saved.digest&&!fs.existsSync(holdFile);
    assert.throws(()=>retainLiveIdlePublicationSettlement(root,finalized,rearmed,settled,verify),/not authorized for this runtime/);
    assert.throws(()=>rehearseIdlePublicationSettlement(root,finalized,rearmed,{...settled,sequence:record.sequence+1},verify),/Verified idle settlement required/);
    assert.equal(rehearseIdlePublicationSettlement(root,finalized,rearmed,settled,verify),true);
    assert.equal(assertNoUnsettledIdlePublication(root),true);
    const proof=path.join(root,'idle-publication-'+marker.digest,'publication-settled.json');
    const original=fs.readFileSync(proof);
    fs.writeFileSync(proof,JSON.stringify({...JSON.parse(original.toString()),completionDigest:'f'.repeat(64)}));
    assert.throws(()=>assertNoUnsettledIdlePublication(root),/Startup blocked/);
    fs.writeFileSync(proof,original);
    assert.equal(assertNoUnsettledIdlePublication(root),true);
    assert.equal(c.observeBeforeWriterLoss().activity,'idle-observed');
    assert.throws(()=>c.finishProtectedIdlePublication(rearmed,()=>true),/cannot settle/);
   }
  }finally{fs.rmSync(root,{recursive:true,force:true});}
 }
});

test('publication protection follows the exact incident and hold across preparation',async()=>{
 const f=fixture();try{
  assert.equal(observeIdlePublicationProtection(f.root,f.binding).state,'incident-retained');
  f.scope.assertProtected=async stage=>{
   const p=observeIdlePublicationProtection(f.root,f.binding);
   assert.equal(p.state,stage==='before-hold'?'incident-retained':stage==='after-marker-removal'?'publication-hold-retained':'incident-and-hold');
   return true;
  };
  const publication=await rehearseIdleOperationalPublication(f.root,f.binding,f.scope);
  assert.equal(observeIdlePublicationProtection(f.root,f.binding).receiptDigest,publication.receiptDigest);
  fs.appendFileSync(path.join(f.archive,'incident.json'),' ');
  assert.throws(()=>observeIdlePublicationProtection(f.root,f.binding),/archive changed/);
  assert.equal(fs.existsSync(f.hold),true);
 }finally{f.close();}
});
test('finalization refuses changed protection or checkpoint and remains locked in production',async()=>{
 for(const mode of ['lost-protection','changed-checkpoint','changed-receipt','production-locked','success']){
  const f=fixture();try{
   const p=await rehearseIdleOperationalPublication(f.root,f.binding,f.scope);
   const rearmed={state:'idle-checkpoint-rearmed-busy',incidentDigest:f.binding.incidentDigest,publicationReceiptDigest:p.receiptDigest,checkpointDigest:'c'.repeat(64),sequence:4,...flags};
   let checks=0;
   const scope={signal:new AbortController().signal,assertProtected:()=>mode!=='lost-protection'||++checks===1,assertRearmedCheckpoint:r=>mode!=='changed-checkpoint'&&r.checkpointDigest===rearmed.checkpointDigest};
   if(mode==='changed-receipt')fs.appendFileSync(path.join(f.archive,'publication-prepared.json'),' ');
   if(mode==='success'){
    const result=rehearseIdleOperationalFinalization(f.root,f.binding,rearmed,scope);
    assert.equal(result.state,'idle-publication-finalized');
    for(const k of Object.keys(flags))assert.equal(result[k],false);
    assert.equal(fs.existsSync(f.marker),false);
    assert.equal(fs.existsSync(f.hold),false);
    assert.equal(hash(fs.readFileSync(path.join(f.archive,'publication-completed.json'))),result.completionDigest);
    assert.throws(()=>rehearseIdleOperationalFinalization(f.root,f.binding,rearmed,scope),/No durable publication protection/);
   }else{
    const finalize=mode==='production-locked'?finalizeLiveIdleOperationalPublication:rehearseIdleOperationalFinalization;
    assert.throws(()=>finalize(f.root,f.binding,rearmed,scope));
    assert.equal(fs.existsSync(f.hold),true);
    assert.equal(fs.existsSync(path.join(f.archive,'incident.json')),true);
   }
  }finally{f.close();}
 }
});

test('partial publication and malformed archive names cannot authorize startup',async()=>{
 const f=fixture();
 try{
  assert.equal(assertNoUnsettledIdlePublication(f.root),true);
  await rehearseIdleOperationalPublication(f.root,f.binding,f.scope);
  assert.throws(()=>assertNoUnsettledIdlePublication(f.root),/Startup blocked/);
 }finally{f.close();}
 const other=fixture();
 try{
  fs.mkdirSync(path.join(other.root,'idle-publication-invalid'));
  assert.throws(()=>assertNoUnsettledIdlePublication(other.root),/Startup blocked/);
 }finally{other.close();}
});

function fullOutageFixture(){
 const f=fixture(),d='d'.repeat(64),c='c'.repeat(64);
 const handoffName='full-outage-handoff-'+f.binding.incidentDigest+'-'+randomUUID()+'.json';
 const handoff=path.join(f.root,handoffName);
 const record={schema:1,kind:'full-outage-writer-handoff-observation',incidentDigest:f.binding.incidentDigest,
 continuousWitnessVerified:false,newGuardianEstablished:true,writerRetained:true,transactionFenceReleased:true,accountingVerified:false,
 databaseIdentityMatched:true,exclusiveReviewCompleted:true,reconstructionMatched:true,preOutageProjectionMatched:true,
 publicTableBaselineStatus:'matched',catalogBaselineStatus:'matched',observationDigest:d,projectionBaselineDigest:c,
 publicTableBaselineDigest:d,returnedTableDigest:d,preOutageCatalog:{catalogDigest:c,sequenceDigest:d},returnedCatalog:{catalogDigest:c,sequenceDigest:d},
 structuralReview:{state:'structural-checks-matched'},...flags};
 const write=r=>{const raw=Buffer.from(JSON.stringify(r)+'\n');fs.writeFileSync(handoff,raw);return {...f.binding,handoffName,handoffDigest:hash(raw)};};
 return {...f,record,write,binding:write(record)};
}
test('full outage preparation keeps a distinct durable hold and cannot be finalized through continuity',async()=>{
 const f=fullOutageFixture();
 try{
  await assert.rejects(rehearseIdleOperationalPublication(f.root,f.binding,f.scope),/Bound handoff receipt/);
  const r=await rehearseFullOutagePublicationPreparation(f.root,f.binding,f.scope);
  assert.equal(r.startupHoldRetained,true);
  assert.equal(fs.existsSync(f.marker),false);
  assert.equal(JSON.parse(fs.readFileSync(f.hold,'utf8')).kind,'full-outage-publication-rehearsal-pending');
  assert.throws(()=>observeIdlePublicationProtection(f.root,f.binding),/Bound publication evidence/);
  assert.throws(()=>assertNoUnsettledIdlePublication(f.root),/Startup blocked/);
  for(const k of Object.keys(flags))assert.equal(r[k],false);
 }finally{f.close();}
});
test('full outage preparation rejects changed evidence and retains a hold across interruptions',async()=>{
 for(const change of [{catalogBaselineStatus:'different'},{continuousWitnessVerified:true},{businessTrafficAllowed:true},{returnedTableDigest:'0'.repeat(64)}]){
  const f=fullOutageFixture();
  try{await assert.rejects(rehearseFullOutagePublicationPreparation(f.root,f.write({...f.record,...change}),f.scope),/evidence mismatch/);assert.equal(fs.existsSync(f.marker),true);assert.equal(fs.existsSync(f.hold),false);}
  finally{f.close();}
 }
 for(const stage of ['before-hold','archive-marker','archive-activity','archive-handoff','before-marker-removal','after-marker-removal']){
  const f=fullOutageFixture();
  try{f.scope.assertProtected=async s=>s!==stage;await assert.rejects(rehearseFullOutagePublicationPreparation(f.root,f.binding,f.scope),/protection unavailable/);assert.ok(fs.existsSync(f.marker)||fs.existsSync(f.hold),stage);}
  finally{f.close();}
 }
});

test('full outage finalization retains distinct evidence and never authorizes ordinary startup',async()=>{
 for(const mode of ['success','lost-protection','changed-checkpoint','changed-archive']){
  const f=fullOutageFixture();
  try{
   const p=await rehearseFullOutagePublicationPreparation(f.root,f.binding,f.scope);
   assert.equal(observeFullOutagePublicationRehearsal(f.root,f.binding).receiptDigest,p.receiptDigest);
   const rearmed={state:'idle-checkpoint-rearmed-busy',incidentDigest:f.binding.incidentDigest,publicationReceiptDigest:p.receiptDigest,checkpointDigest:'e'.repeat(64),sequence:4,...flags};
   let count=0;
   const scope={signal:new AbortController().signal,assertProtected:()=>mode!=='lost-protection'||++count===1,assertRearmedCheckpoint:r=>mode!=='changed-checkpoint'&&r.checkpointDigest===rearmed.checkpointDigest};
   if(mode==='changed-archive')fs.appendFileSync(path.join(f.archive,'handoff.json'),' ');
   assert.throws(()=>rehearseIdleOperationalFinalization(f.root,f.binding,rearmed,scope));
   if(mode==='success'){
    const r=finalizeFullOutagePublicationRehearsal(f.root,f.binding,rearmed,scope);
    assert.equal(r.state,'full-outage-rehearsal-finalized');
    assert.equal(fs.existsSync(f.hold),false);
    const completion=path.join(f.archive,'publication-completed.json');
    assert.equal(hash(fs.readFileSync(completion)),r.completionDigest);
    assert.equal(JSON.parse(fs.readFileSync(completion,'utf8')).kind,'full-outage-rehearsal-completion');
    for(const k of Object.keys(flags))assert.equal(r[k],false);
    // Even the completed rehearsal cannot enter the continuity settlement path.
    assert.throws(()=>rehearseIdlePublicationSettlement(f.root,{...r,state:'idle-publication-finalized'},rearmed,{phase:'idle',sequence:5,checkpointDigest:'f'.repeat(64)},()=>true),/Invalid publication completion/);
   }else{
    assert.throws(()=>finalizeFullOutagePublicationRehearsal(f.root,f.binding,rearmed,scope));
    assert.equal(fs.existsSync(f.hold),true);
   }
   assert.throws(()=>assertNoUnsettledIdlePublication(f.root),/Startup blocked/);
  }finally{f.close();}
 }
});

test('full outage settlement is distinct, archive-bound and never admits rehearsal startup',async()=>{
 for(const mode of ['success','changed-archive']){
  const f=fullOutageFixture();
  try{
   await assert.rejects(prepareLiveFullOutagePublication(f.root,f.binding,f.scope),/not authorized/);
   assert.throws(()=>observeLiveFullOutagePublication(f.root,f.binding),/not authorized/);
   const p=await rehearseFullOutagePublicationPreparation(f.root,f.binding,f.scope);
   const rearmed={state:'idle-checkpoint-rearmed-busy',incidentDigest:f.binding.incidentDigest,publicationReceiptDigest:p.receiptDigest,checkpointDigest:'e'.repeat(64),sequence:4,...flags};
   const scope={signal:new AbortController().signal,assertProtected:()=>true,assertRearmedCheckpoint:()=>true};
   assert.throws(()=>finalizeLiveFullOutagePublication(f.root,f.binding,rearmed,scope),/not authorized/);
   const result=finalizeFullOutagePublicationRehearsal(f.root,f.binding,rearmed,scope);
   const settled={phase:'idle',sequence:5,checkpointDigest:'f'.repeat(64)};
   assert.throws(()=>retainLiveFullOutageSettlement(f.root,result,rearmed,settled,()=>true),/not authorized/);
   if(mode==='changed-archive'){
    fs.appendFileSync(path.join(f.archive,'handoff.json'),' ');
    assert.throws(()=>retainFullOutageRehearsalSettlement(f.root,result,rearmed,settled,()=>true),/archived evidence changed/);
   }else{
    assert.equal(retainFullOutageRehearsalSettlement(f.root,result,rearmed,settled,()=>true),true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(f.archive,'publication-settled.json'),'utf8')).kind,'full-outage-rehearsal-settled');
   }
   assert.throws(()=>assertNoUnsettledIdlePublication(f.root),/Startup blocked/);
  }finally{f.close();}
 }
});
