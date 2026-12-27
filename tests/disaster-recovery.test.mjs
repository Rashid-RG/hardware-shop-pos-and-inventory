import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {runInNewContext} from 'node:vm';
import {checkSavedRecoveryKit} from '../scripts/drive-setup.mjs';
import {prepareGuidedCloudRecovery} from '../scripts/cloud-recovery-guided.mjs';
import {describeRecoveryPreflight} from '../scripts/cloud-recovery-preflight.mjs';
import {verifiedRecoveryReview,recoveryRows} from '../src/utils/replacementRecovery.mjs';
import {sealRecoveryKeys,openRecoveryKeys,generateRecoveryCode} from '../cloud/account-broker/recovery-envelope.mjs';
import {cloudSelectionEnabled} from '../scripts/windows-cloud-selection-entry.mjs';

const keys={password:randomBytes(32).toString('hex'),salt:randomBytes(32).toString('hex'),driveAccountId:'fixture-drive'};
const ownerId=randomUUID(),deviceId=randomUUID(),code=generateRecoveryCode();
const envelope=await sealRecoveryKeys({ownerId,recoveryCode:code,...keys});
const loadRecord=()=>openRecoveryKeys(envelope,{ownerId,recoveryCode:code});
const verifyOriginal=work=>work(keys);
test('a saved code and offline keys each confirm only the current verified backup',async()=>{
 for(const mode of ['keys','code']){
  const check=await checkSavedRecoveryKit({mode,submitted:mode==='keys'?keys:null,loadRecord:mode==='code'?loadRecord:()=>assert.fail(),verifyOriginal});
  assert.deepEqual(check,{checked:true,mode,operationalRecoveryAuthorized:false});
 }
 assert.equal(cloudSelectionEnabled,false);
});
test('a missing check, stale original, wrong account or wrong offline copy never returns success',async()=>{
 const check=extra=>checkSavedRecoveryKit({mode:'code',loadRecord,verifyOriginal,...extra});
 await assert.rejects(check({verifyOriginal:async()=>{}}));
 await assert.rejects(check({verifyOriginal:async work=>{await work(keys);throw Error('Access withdrawn');}}));
 await assert.rejects(check({loadRecord:()=>openRecoveryKeys(envelope,{ownerId,recoveryCode:generateRecoveryCode()})}));
 for(const override of [{password:keys.salt},{salt:'0'.repeat(64)},{driveAccountId:'different-drive'},{driveAccountId:undefined}]){
  await assert.rejects(check({loadRecord:async()=>({...keys,...override})}));
 }
 await assert.rejects(check({mode:'keys',submitted:{password:keys.salt,salt:keys.password}}));
 await assert.rejects(check({mode:'other'}));
});

// Run the actual route handler with an isolated session, owner and Drive adapter.
// No HTTP listener, Google request, app database or installed config is used.
const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
const route=server.slice(server.indexOf("app.post('/api/backup/cloud-recovery-check'"),server.indexOf("app.post('/api/backup/cloud-recovery-prepare'"));
async function fixture(change={},mode='code'){
 const body={mode,currentPassword:'fixture',confirmation:'CHECK SAVED RECOVERY KIT',...(mode==='code'?{recoveryCode:code,deviceId}:{password:keys.password,salt:keys.salt})};
 const account={id:'admin',passwordHash:'fixture-hash'},owner={email:'fixture@example.invalid',revision:1};
 let live=true,checks=0,reads=0,handler;
 const context={
  app:{post:(_path,...args)=>{handler=args.at(-1);}},requireRole:()=>{},requireBusinessEmailOwner(){},accountBrokerLimiter(){},
  cloudWizardAvailable:()=>true,localCloudRecoveryAllowed:()=>true,manualBackupMode:()=>'windows-installed',
  backupChangeObservationAllowed:()=>true,accountBrokerEnabled:()=>!change.disabled,accountIdValid:id=>id===deviceId,
  accountOperation:false,manualBackupRunning:false,writerActivityEpoch:0,recoveryColdStart:false,
  ownerEmailAccount:()=>account,verifiedCloudOwner:async()=>owner,getAuthRevision:()=>5,
  pool:{query:async()=>({rowCount:live?1:0})},bcrypt:{compare:async()=>!change.password},
  recoveryOnlyConnection:async()=>!!change.readOnly,createWindowsAccountCredentialStore:()=>({}),
  accountBrokerOrigin:'fixture',process:{cwd:()=>'.'},backupRoot:'fixture',checkSavedRecoveryKit,
  createAccountBrokerClient:()=>({inspectDevice:async()=>({envelopeExists:!change.revoked}),recoverKeys:async()=>{reads++;return loadRecord();}}),
  withVerifiedManagedRecoveryKeys:async({assertCurrent,work})=>{
   if(!await assertCurrent())throw Error();
   checks++;
   await work(keys);
   if(change.signout)live=false;
   if(change.owner)owner.revision++;
   if(!await assertCurrent())throw Error();
  }
 };
 // Real queries return fresh owner rows.
 context.verifiedCloudOwner=async()=>({...owner});
 runInNewContext(stripTypeScriptTypes(route),context);
 const res={code:200,headers:{},set(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},json(v){this.value=v;}};
 await handler({body,authSessionId:'fixture'},res);
 assert.equal(res.headers['Cache-Control'],'no-store');
 assert.equal(context.accountOperation,false);assert.equal(context.manualBackupRunning,false);
 for(const secret of [code,keys.password,keys.salt,keys.driveAccountId])assert.ok(!JSON.stringify(res.value).includes(secret));
 return {res,reads,checks};
}
test('kit route requires a fresh local owner and rechecks revocation before reporting success',async()=>{
 assert.match(route,/requireRole\(\['Super Admin'\]\),requireBusinessEmailOwner,accountBrokerLimiter/);
 assert.doesNotMatch(route,/configureFreshDrive|publishEnvelope|retainCloudMaintenanceRequest|runDailyBackup/);
 const ok=await fixture();assert.equal(ok.res.value.checked,true);assert.equal(ok.reads,1);assert.equal(ok.checks,1);
 const independent=await fixture({disabled:true},'keys');assert.equal(independent.res.value.checked,true);assert.equal(independent.reads,0);
 for(const key of ['password','signout','owner','disabled','revoked','readOnly']){
  const {res}=await fixture({[key]:true});
  assert.equal(res.code,409,key);assert.equal(res.value.checked,undefined);
 }
});
const stem='ars-demo-v2-with-uploads';
async function prepare(){
 const copy={id:randomUUID(),stem,verifiedAt:new Date().toISOString(),restored:false};
 const recordCounts=Object.fromEntries(recoveryRows.map(([key])=>[key,'2']));
 const current=Object.fromEntries(recoveryRows.map(([key])=>[key,'0']));
 current.sales_transactions='3';
 const drill={success:true,target:'fixture',isolation:'separate-postgres-instance',operationalRecoveryAuthorized:false,
  drillId:randomUUID(),recordCounts,counts:{products:'2',customers:'2',sales:'2'},includesUploads:true,uploadArchiveChecked:true};
 const receipt={...drill,stem,copyId:copy.id,restoreTestPassed:true,counts:recordCounts};
 return prepareGuidedCloudRecovery({stem,stillAllowed:()=>true,download:async()=>copy,testCopy:async()=>drill,
  readReceipt:async()=>receipt,observeTarget:async()=>current,describeReview:describeRecoveryPreflight});
}
test('a retained drill reaches the comparison screen without authorizing activation',async()=>{
 const result=await prepare();
 assert.equal(verifiedRecoveryReview(stem,result),true);
 assert.equal(result.review.currentCounts.sales_transactions,'3');
 assert.equal(result.review.restoredCounts.sales_transactions,'2');
 assert.equal(result.review.handoffEvidenceReady,false);
 assert.equal(verifiedRecoveryReview('ars-another-v2-with-uploads',result),false);
});
test('mismatched or incomplete results never advance to maintenance',async()=>{
 const base=await prepare();
 for(const change of [
  r=>r.review.copyId=randomUUID(),r=>r.review.drillId=randomUUID(),r=>r.review.stem='wrong',
  r=>r.state='incomplete',r=>r.operationalRecoveryAuthorized=true,r=>r.drill.isolation='live',
  r=>r.drill.counts.sales='0',r=>r.review.existingCoreRecords=false,r=>r.review.handoffEvidenceReady=true,
  r=>r.review.currentCounts.customers='-',r=>r.review.operationalRecoveryAuthorized=true,r=>r.drill.success=false
 ]){
  const result=structuredClone(base);change(result);
  assert.equal(verifiedRecoveryReview(stem,result),false,String(change));
 }
});
