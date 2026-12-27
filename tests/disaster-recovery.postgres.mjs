// Encrypted replacement drill on two new, networkless PostgreSQL instances.
// Only fabricated records and a temporary local rclone backend are used.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID,randomBytes} from 'node:crypto';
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
const report='SELECT c.name,p.name,p.pieces,s.total,s.total-s.paid,(SELECT count(*) FROM sales_transactions),nextval(pg_get_serial_sequence(\'sales_transactions\',\'id\')) FROM sales_transactions s JOIN customers c ON c.id=s.customer JOIN products p ON p.id=s.product;';
const snapshot=await temporaryPC(async(run,sql)=>{
 sql("CREATE TABLE customers(id int PRIMARY KEY,name text); INSERT INTO customers VALUES(1,'Synthetic shop');"+
  "CREATE TABLE products(id int PRIMARY KEY,name text,pieces int); INSERT INTO products VALUES(1,'Fixture item',1077);"+
  "CREATE TABLE sales_transactions(id bigserial PRIMARY KEY,customer int REFERENCES customers,product int REFERENCES products,total int,paid int);"+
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
const recovered=await registeredDrill(snapshot.dump,original);
assert.ok(manual.equals(recovered),'Registered and manual replacement gave different archives');
await temporaryPC(async(run,sql)=>{
 assert.equal(sql("SELECT count(*) FROM pg_tables WHERE schemaname='public';"),'0');
 // Restore only bytes returned by the replacement profile.
 run(['pg_restore','-U','postgres','-d','postgres','--single-transaction','--exit-on-error','--no-owner','--no-acl'],recovered);
 assert.equal(sql(report),snapshot.expected);
});
console.log('Encrypted replacement passed for customer, stock, invoice, balance and next invoice number. Both temporary servers removed.');
