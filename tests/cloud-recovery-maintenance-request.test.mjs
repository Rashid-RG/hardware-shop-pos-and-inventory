import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {recoveryMembers,verifiedDownloadedRecovery} from '../scripts/cloud-recovery-download.mjs';
import {recoveryCopyDigests,retainCloudDrillReceipt} from '../scripts/cloud-recovery-preflight.mjs';
import {retainCloudMaintenanceRequest,readCloudMaintenanceRequest,claimCloudMaintenanceRequest,recoveryHandoffIdentity,inspectUnclaimedCloudMaintenanceRequest} from '../scripts/cloud-recovery-maintenance-request.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const identity={database:'hardware_pos_ars',system_identifier:'1234567890',database_oid:'1234'};
async function fixture(t){
 const root=await realpath(await mkdtemp(join(tmpdir(),'ars-handoff-')));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const stem='ars-fixture-v2-with-uploads',id=randomUUID(),folder=join(root,'downloaded-recovery',stem+'-'+id);
 await mkdir(folder,{recursive:true});
 const counts=Object.fromEntries(['products','customers','sales_transactions','sales_transaction_items','purchase_orders','purchase_order_items','supplier_payments','customer_credit_payments'].map(n=>[n,'1']));
 const data='synthetic database',dumpSha256=hash(data);
 const manifest=JSON.stringify({version:1,archive:stem+'.dump',dumpSha256,tables:{products:{rows:1,sha256:dumpSha256}}});
 const contents={[stem+'.dump']:data,[stem+'.manifest.json']:manifest,[stem+'-uploads.zip']:'synthetic uploads'};
 const checksums={};let bytes=0;
 for(const n of recoveryMembers(stem)){
  const value=n.endsWith('.sha256')?hash(contents[n.slice(0,-7)]):contents[n];
  if(n.endsWith('.sha256'))checksums[n]=value;
  bytes+=Buffer.byteLength(value);await writeFile(join(folder,n),value);
 }
 await writeFile(join(folder,'recovery-receipt.json'),JSON.stringify({schema:1,stem,id,verifiedAt:'2020-01-01T00:00:00Z',bytes,checksums}));
 const copy=await verifiedDownloadedRecovery(root,stem,id);
 const digests=await recoveryCopyDigests(copy);
 const businessIntegrity={packaging:{status:'structural-check-passed',negativeStock:'0',invalidSaleSnapshots:'0',invalidPurchaseSnapshots:'0',mixedStockModes:'0',invalidConfigurations:0,checkedConfigurations:0},accounting:{status:'structural-check-passed',journals:'0',unbalancedJournals:'0',orphanLines:'0'}};
 const sourceEvidence={schema:1,sourceComparison:'all-public-tables-matched',tableCount:8,tableDigest:dumpSha256,portableCatalog:{schema:2,profile:'restore-portable-v1',catalogDigest:dumpSha256,sequenceDigest:dumpSha256,catalogCount:20,sequenceCount:1}};
 const drillId=await retainCloudDrillReceipt(root,copy,{success:true,operationalRecoveryAuthorized:false,isolation:'separate-postgres-instance',verifiedAt:'2020-01-01T01:00:00Z',recordCounts:counts,uploadArchiveChecked:true,businessIntegrity,sourceEvidence},digests,()=>true);
 const args={backupRoot:root,stem,copyId:id,drillId,readIdentity:async()=>identity,assertCurrent:async()=>true};
 return {root,args,drillPath:join(root,'cloud-recovery-drills',drillId+'.json')};
}
test('handoff is durable and exact, never authorizes shutdown or startup, and can only be claimed once',async t=>{
 const f=await fixture(t),r=await retainCloudMaintenanceRequest(f.args),db=recoveryHandoffIdentity(identity);
 assert.equal(r.operationalRecoveryAuthorized,false);assert.equal(r.shutdownAuthorized,false);assert.equal(r.startupAllowed,false);
 const observed=await readCloudMaintenanceRequest(f.root,r.requestId,db);
 assert.equal(observed.drillId,f.args.drillId);
 assert.match(observed.requestDigest,/^[a-f0-9]{64}$/);
 await assert.rejects(readCloudMaintenanceRequest(f.root,r.requestId,{...db,databaseOid:'1235'}),/changed/);
 const recoveryId=randomUUID();
 await claimCloudMaintenanceRequest(f.root,observed,recoveryId,async()=>{});
 await assert.rejects(claimCloudMaintenanceRequest(f.root,observed,randomUUID(),async()=>{}),/EEXIST/);
 const claim=JSON.parse(await readFile(join(f.root,'cloud-recovery-handoffs',r.requestId+'.claimed.json'),'utf8'));
 assert.equal(claim.recoveryId,recoveryId);assert.equal(claim.operationalRecoveryAuthorized,false);
});
test('changed receipt, expired request and changed owner fail closed',async t=>{
 const f=await fixture(t),r=await retainCloudMaintenanceRequest(f.args),db=recoveryHandoffIdentity(identity);
 const requestPath=join(f.root,'cloud-recovery-handoffs',r.requestId+'.json');
 await writeFile(requestPath,JSON.stringify({...r,createdAt:0,expiresAt:86400000}));
 await assert.rejects(readCloudMaintenanceRequest(f.root,r.requestId,db),/expired/);
 const retained=await retainCloudMaintenanceRequest(f.args);
 const record=JSON.parse(await readFile(f.drillPath,'utf8'));
 await writeFile(f.drillPath,JSON.stringify({...record,counts:{...record.counts,products:'2'}}));
 await assert.rejects(readCloudMaintenanceRequest(f.root,retained.requestId,db),/changed/);
 await assert.rejects(retainCloudMaintenanceRequest({...f.args,assertCurrent:async()=>false}),/Authenticated/);
});
test('native request staging and browser handoff do not expose activation',async()=>{
 const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
 const server=await read('server.ts'),route=server.split("app.post('/api/backup/cloud-recovery-handoff'")[1].split("app.post('/api/backup/cloud-recovery-rollback-candidate'")[0];
 assert.match(route,/bcrypt.compare\(password,account.passwordHash\)/);
 assert.match(route,/retainCloudMaintenanceRequest/);
 assert.match(route,/operationalRecoveryAuthorized:false/);
 assert.doesNotMatch(route,/runWindowsCloudProtectedSelection|ALTER DATABASE|Stop-ArsInstalledLifecycle/);
 const native=await read('scripts/windows-installed-cloud-rollback.mjs');
 assert.match(native,/claimCloudMaintenanceRequest\(backupRoot,request,basename\(destination\),scope.assertActive\)/);
 assert.ok(native.indexOf('await claimCloudMaintenanceRequest')<native.indexOf('const observation=await prepareProtectedCloudRollback'));
});

test('native preflight is read-only, rejects a claimed request and never authorizes activation',async t=>{
 const f=await fixture(t),r=await retainCloudMaintenanceRequest(f.args),db=recoveryHandoffIdentity(identity);
 const reviewed=await inspectUnclaimedCloudMaintenanceRequest(f.root,r.requestId,db);
 assert.equal(reviewed.requestId,r.requestId);
 assert.equal(reviewed.copyId,r.copyId);
 assert.equal(reviewed.drillId,r.drillId);
 assert.equal(reviewed.stem,r.stem);
 assert.equal(reviewed.shutdownAuthorized,false);
 assert.equal(reviewed.startupAllowed,false);
 assert.equal(reviewed.operationalRecoveryAuthorized,false);
 assert.equal(Object.isFrozen(reviewed),true);
 await assert.rejects(inspectUnclaimedCloudMaintenanceRequest(f.root,r.requestId,{...db,databaseOid:'1235'}),/changed/);
 const observed=await readCloudMaintenanceRequest(f.root,r.requestId,db);
 assert.equal(reviewed.requestDigest,observed.requestDigest);
 await claimCloudMaintenanceRequest(f.root,observed,randomUUID(),async()=>{});
 await assert.rejects(inspectUnclaimedCloudMaintenanceRequest(f.root,r.requestId,db),/already claimed/);
});
