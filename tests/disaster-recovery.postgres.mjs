// Encrypted replacement drill on two new, networkless PostgreSQL instances.
// Only fabricated records and a temporary local rclone backend are used.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {continueReplacement} from '../scripts/replacement-continuity.mjs';
import {backupCapacity} from '../scripts/installed-backup-storage.mjs';
import {createHash,randomUUID,randomBytes} from 'node:crypto';
import {registeredDrill} from './registered-recovery-fixture.mjs';
import {encryptedReplacement} from './encrypted-replacement-fixture.mjs';
import {generateRecoveryCode,openRecoveryKeys,sealRecoveryKeys} from '../cloud/account-broker/recovery-envelope.mjs';
import {checkSavedRecoveryKit} from '../scripts/drive-setup.mjs';
import {cloudSelectionEnabled} from '../scripts/windows-cloud-selection-entry.mjs';

assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(process.env.RUNNER_OS,'Linux');
assert.equal(process.env.ARS_REPLACEMENT_DRILL,'disposable-only');
assert.equal(cloudSelectionEnabled,false);
const docker=(args,input)=>execFileSync('docker',args,{input,timeout:120000,maxBuffer:16*1024*1024,stdio:'pipe'});
async function temporaryPC(work){
 const id=docker(['run','--rm','--detach','--network','none','--name','ars-replacement-'+randomUUID(),
  '--tmpfs','/var/lib/postgresql/data:rw,size=512m','-e','POSTGRES_HOST_AUTH_METHOD=trust','postgres:16-alpine']).toString().trim();
 assert.match(id,/^[0-9a-f]{64}$/);
 try{
  assert.equal(docker(['inspect','--format','{{.HostConfig.NetworkMode}}',id]).toString().trim(),'none');
  const run=(cmd,input)=>docker(['exec','-i',id,...cmd],input);
  // Wait for the final server, not the transient initdb Unix socket.
  for(let i=0;;i++){
   try{run(['pg_isready','-h','127.0.0.1','-U','postgres']);break;}
   catch(e){if(i>=90)throw e;await new Promise(resolve=>setTimeout(resolve,500));}
  }
  const sql=statement=>run(['psql','-X','-U','postgres','-d','postgres','-qAt','-v','ON_ERROR_STOP=1'],statement).toString().trim();
  return await work(run,sql);
 }finally{docker(['rm','-f',id]);}
}
const report='SELECT c.name,p.name,p.pieces,s.total,s.total-s.paid,(SELECT count(*) FROM sales_transactions),(SELECT last_value+1 FROM sales_transactions_id_seq) FROM sales_transactions s JOIN customers c ON c.id=s.customer JOIN products p ON p.id=s.product WHERE s.id=1;';
const snapshot=await temporaryPC(async(run,sql)=>{
 sql("CREATE TABLE customers(id int PRIMARY KEY,name text); INSERT INTO customers VALUES(1,'Synthetic shop');"+
  "CREATE TABLE products(id int PRIMARY KEY,name text,pieces int); INSERT INTO products VALUES(1,'Fixture item',1077);"+
  "CREATE TABLE sales_transactions(id bigserial PRIMARY KEY,customer int REFERENCES customers,product int REFERENCES products,total int,paid int);"+
  "CREATE TABLE ars_installed_cloud_schedule(id text PRIMARY KEY,enabled boolean);"+
  "INSERT INTO ars_installed_cloud_schedule VALUES('local',true);"+
  "INSERT INTO sales_transactions(customer,product,total,paid) VALUES(1,1,3300,1000);");
 const dump=run(['pg_dump','-U','postgres','-d','postgres','-Fc']);
 const expected=sql(report);
 assert.equal(expected,'Synthetic shop|Fixture item|1077|3300|2300|1|2');
 return {dump,expected};
});
const ownerId=randomUUID(),recoveryCode=generateRecoveryCode();
const original={password:randomBytes(32).toString('hex'),salt:randomBytes(32).toString('hex'),driveAccountId:'fixture-drive'};
const envelope=await sealRecoveryKeys({ownerId,recoveryCode,...original});
const loadRecord=()=>openRecoveryKeys(envelope,{ownerId,recoveryCode});
await checkSavedRecoveryKit({mode:'code',loadRecord,verifyOriginal:check=>check(original)});
const manual=await encryptedReplacement(snapshot.dump,original,loadRecord);
// Test host only. Simulate native admission and restart, but perform actual
// SQL, loss of both original and replacement servers, encryption and readback.
let latest;
const afterSale='Synthetic shop|Fixture item|1065|3300|2300|2|3';
const totals='SELECT count(*),sum(total-paid),max(id) FROM sales_transactions;';
const recover=async(bytes,upload)=>temporaryPC(async(run,sql)=>{
 assert.ok(bytes.equals(manual));
 assert.equal(sql("SELECT count(*) FROM pg_tables WHERE schemaname='public';"),'0');
 sql('CREATE DATABASE hardware_pos_ars');
 const onCandidate=statement=>sql('\\connect hardware_pos_ars\n'+statement);
 const identity=()=>JSON.parse(onCandidate('SELECT json_build_object(\'database\',current_database(),\'database_oid\',oid::text,\'system_identifier\',(SELECT system_identifier::text FROM pg_control_system())) FROM pg_database WHERE datname=current_database();'));
 const review={recoveryId:randomUUID(),ownerRevision:ownerId,sourceHash:createHash('sha256').update(bytes).digest('hex'),
   database:identity(),selectionApproved:true,driveAccountId:original.driveAccountId,dailyEnabled:true,backupApproved:true};
 const context=()=>({...review,database:identity(),processId:process.pid});
 const schedule=()=>onCandidate("SELECT enabled FROM ars_installed_cloud_schedule WHERE id='local';")==='t';
 sql('CREATE TABLE fixture_claims(id uuid PRIMARY KEY)');
 const host={
  reviewedCandidate:async()=>review,
  claimOnce:async()=>sql("INSERT INTO fixture_claims VALUES('"+review.recoveryId+"') ON CONFLICT DO NOTHING RETURNING 1;")==='1',
  async selectAndRestart(){
   run(['pg_restore','-U','postgres','-d','hardware_pos_ars','--single-transaction','--exit-on-error','--no-owner','--no-acl'],bytes);
   assert.equal(onCandidate(report),snapshot.expected);
   return {...context(),status:'operational',selection:'candidate',operationalReady:true,protectedReadinessVerified:true};
  },
  async observeOperational(){
   return {...context(),writerHealthy:onCandidate('SHOW transaction_read_only;')==='off',billingReady:onCandidate(report)===(latest?afterSale:snapshot.expected),
    rollbackRetained:bytes.equals(manual),recoveryOnly:false,uploadAuthorized:true,dailyEnabled:schedule(),
    capacityAllowed:backupCapacity({availableBytes:20*2**30,totalBytes:100*2**30,largestSetBytes:bytes.length}).allowed};
  },
  async freshArchive(){
   // Synthetic transaction only. The Windows ERP UI is tested separately.
   assert.equal(onCandidate("BEGIN; UPDATE products SET pieces=pieces-12 WHERE id=1 AND pieces>=12; INSERT INTO sales_transactions(customer,product,total,paid) VALUES(1,1,3300,2000) RETURNING id; COMMIT;"),'2');
   assert.equal(onCandidate(report),afterSale);
   assert.equal(onCandidate(totals),'2|3600|2');
   const stamp=new Date().toISOString().replace(/[-:]/g,'').replace(/[T.]/g,'-').slice(0,-1);
   const archive='ars-hardware_pos_ars-'+stamp+'-'+randomBytes(16).toString('hex')+'-v2-database-only.dump';
   const next=run(['pg_dump','-U','postgres','-d','hardware_pos_ars','-Fc']);
   const {copy,...evidence}=upload(archive,next);
   latest=copy;
   return {...context(),...evidence,archive,phase:'verified',verifiedAt:new Date().toISOString()};
  },
  async confirmScheduled(_,receipt,next){return schedule()&&Date.parse(next)>Date.parse(receipt.verifiedAt);}
 };
 assert.equal((await continueReplacement(host,new AbortController().signal)).backup,'verified');
 await assert.rejects(continueReplacement(host,new AbortController().signal));
 assert.equal(onCandidate(totals),'2|3600|2');
});
const recovered=await registeredDrill(snapshot.dump,original,recover);
assert.ok(manual.equals(recovered),'Registered and manual replacement gave different archives');
await temporaryPC(async(run,sql)=>{
 assert.equal(sql("SELECT count(*) FROM pg_tables WHERE schemaname='public';"),'0');
 run(['pg_restore','-U','postgres','-d','postgres','--single-transaction','--exit-on-error','--no-owner','--no-acl'],latest);
 assert.equal(sql(report),afterSale);
 assert.equal(sql(totals),'2|3600|2');
});
console.log('Registered replacement, synthetic next sale, second encrypted archive and independent clean restore passed. Three disposable servers removed.');
