import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {servicePackage,reviewPackage} from '../scripts/prepare-desktop-service-review.mjs';
import {desktopRecoveryProfile} from '../scripts/desktop-recovery-profile.mjs';
import {desktopInvoiceProfile} from '../backend/services/desktopInvoiceProfile.mjs';
import {approveRecoverySetup} from '../cloud/production/operator.mjs';
import {registeredFixture} from './registered-recovery-fixture.mjs';
import {productionPhoneEnabled} from '../cloud/account-broker/registered-recovery.mjs';
import {deviceAutomationEnabled} from '../cloud/account-broker/device-automation.mjs';
import {printCalibration} from '../backend/printerTest.mjs';
const load=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');

test('TEST and review packages cannot select production phone or mail from inherited settings',()=>{
 const pkg=JSON.parse(load('package.json')),live=servicePackage(pkg,'fixture');
 const env={ARS_LISTEN_HOST:'127.0.0.1',ARS_ACCOUNT_BROKER_ENABLED:'true',ARS_RECOVERY_PHONE_ENABLED:'true',
  ARS_INVOICE_SETUP_ID:randomUUID(),ARS_INVOICE_OWNER_REVISION:randomUUID(),ARS_INVOICE_ACTIVATED_AT:String(Date.now()-5000),
  ARS_PRODUCTION_INVOICES_ENABLED:'true',ARS_PRODUCTION_OWNER_NOTIFICATIONS_ENABLED:'true',ARS_OWNER_NOTIFICATION_ID:randomUUID()};
 for(const candidate of [pkg,reviewPackage(pkg,'fixture'),{...live,...pkg}]){
  assert.equal(desktopRecoveryProfile(candidate,env),null);
  assert.equal(desktopInvoiceProfile(candidate,env),null);
 }
 const profile=desktopRecoveryProfile(live,env),mail=desktopInvoiceProfile(live,env);
 assert.equal(profile.registeredProductionAllowed(),true);
 assert.equal(profile.registeredTestAllowed(),false);
 assert.equal(mail.notificationId,env.ARS_OWNER_NOTIFICATION_ID);
 env.ARS_REGISTERED_RECOVERY_TEST='true';
 env.ARS_OWNER_NOTIFICATION_ID=randomUUID();
 assert.equal(profile.registeredProductionAllowed(),false);
 assert.equal(mail.allowed(),false);
});
test('first PC binds exactly once to the reviewed Google subject and Google plus phone unlocks recovery only',async t=>{
 const f=await registeredFixture(t,{fresh:true}),env=f.env;
 f.db.exec(load('cloud/account-broker/migrations/0005_device_automation_test.sql'));
 Object.assign(env,{SERVICE_ID:randomUUID(),SERVICE_ROLE:'account-recovery',PRODUCTION_ENABLED:'true',
  RECOVERY_PHONE_ENABLED:'true',DEVICE_AUTOMATION_ENABLED:'true'});
 assert.equal(productionPhoneEnabled(env),false);
 delete env.REGISTERED_RECOVERY_TEST;
 assert.equal(deviceAutomationEnabled(env),true);
 f.db.exec('CREATE TABLE ars_production_binding(slot,service,origin,service_id,enabled)');
 f.db.prepare('INSERT INTO ars_production_binding VALUES(1,?,?,?,0)').run(env.SERVICE_ROLE,env.PUBLIC_ORIGIN,env.SERVICE_ID);
 const first=f.desktop(),expectedEmail=f.expectedEmail,deviceId=randomUUID();
 const requestId=await first.identify({},{setupEmail:expectedEmail});
 const approve=(subject='registered-subject')=>f.db.prepare(approveRecoverySetup).get('fixture-owner',deviceId,requestId,
  expectedEmail,subject,env.PUBLIC_ORIGIN,env.SERVICE_ID);
 assert.equal(approve(),undefined);
 f.db.exec('UPDATE ars_production_binding SET enabled=1');
 assert.equal(approve('wrong'),undefined);
 assert.equal((await first.client.status(requestId)).status,'under-review');
 assert.equal(approve().device_id,deviceId);
 assert.equal(approve(),undefined);
 assert.equal((await first.client.approve({requestId,expectedEmail})).deviceId,deviceId);
 assert.equal(f.db.prepare('SELECT count(*) n FROM test_renewal_permits').get().n,1);
 const keys={password:randomBytes(32).toString('hex'),salt:randomBytes(32).toString('hex'),driveAccountId:'fixture-drive'};
 assert.equal((await first.client.enrollRegistered({deviceId,expectedEmail,seed:f.seed,otp:await f.otp(-1),...keys})).enrolled,true);
 f.db.exec('UPDATE authorized_devices SET revoked_at=authorized_at');
 const replacement=f.desktop(),request=await replacement.identify();
 const args={requestId:request,expectedEmail,otp:await f.otp()};
 const result=await replacement.client.recoverRegistered(args);
 assert.equal(await result.check(),true);
 assert.equal(result.keys.driveAccountId,keys.driveAccountId);
 await assert.rejects(replacement.client.recoverRegistered(args));
 assert.equal(f.db.prepare('SELECT count(*) n FROM authorized_devices WHERE revoked_at IS NULL').get().n,0);
});
test('one calibrated sheet at actual size and no automatic retry on uncertain print',async()=>{
 const queue='a'.repeat(64),confirmation='PRINT ONE TEST PAGE';
 for(const [paper,w,h] of [['ARS-240x270',240,270],['A4',210,297]]){
  const sent=[];
  const result=await printCalibration({paper,queue,confirmation},async(p,q,pdf)=>{
   sent.push(pdf);return {paper:p,queue:q,ok:true,sent:true};
  });
  assert.equal(result.ok,true);
  assert.equal(sent.length,1);
  const pdf=sent[0].toString('latin1');
  assert.equal(pdf.match(/\/Type \/Page\b/g).length,1);
  const box=pdf.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
  assert.ok(Math.abs(Number(box[1])*25.4/72-w)<0.01&&Math.abs(Number(box[2])*25.4/72-h)<0.01);
 }
 let count=0;
 const send=async()=>{count++;throw Error('uncertain');};
 for(const input of [{paper:'A4',confirmation,queue,invoice:{}},{paper:'A4',queue},{paper:'A4',confirmation,queue:'bad'}])
  assert.equal((await printCalibration(input,send)).ok,false);
 assert.equal(count,0);
 assert.equal((await printCalibration({paper:'A4',confirmation,queue},send)).ok,false);
 assert.equal(count,1);
});

test('optional registered profile prepares isolated schemas with all delivery switches off',async t=>{
 const {prepare}=await import('../cloud/production/prepare.mjs');
 const {mkdtemp,readFile,readdir,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const {DatabaseSync}=await import('node:sqlite');
 const root=await mkdtemp(join(tmpdir(),'ars-private-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const dir=join(root,'candidate');
 await prepare({workersSubdomain:'fixture',recoveryProfile:'registered-v1',googleWebClientId:'fixture.apps.googleusercontent.com',
  namespaceIds:['121','122','123'],accountDatabaseId:randomUUID(),invoiceDatabaseId:randomUUID()},dir);
 for(const role of ['account-recovery','customer-invoices']){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const folder=join(dir,role),sql=join(folder,'migrations');
  const {vars}=JSON.parse(await readFile(join(folder,'wrangler.json'),'utf8'));
  for(const file of (await readdir(sql)).sort())db.exec(await readFile(join(sql,file),'utf8'));
  assert.equal(db.prepare('SELECT enabled FROM ars_production_binding').get().enabled,0);
  assert.equal(vars.PRODUCTION_ENABLED,'false');
  if(role==='account-recovery'){
   assert.equal(vars.RECOVERY_PHONE_ENABLED,'false');
   assert.equal(vars.DEVICE_AUTOMATION_ENABLED,'false');
   assert.equal(db.prepare('SELECT count(*) n FROM reviewed_first_devices').get().n,0);
   assert.equal(db.prepare('SELECT count(*) n FROM registered_recovery').get().n,0);
  }else{
   assert.equal(vars.MAIL_OWNER_NOTIFICATIONS_ENABLED,'false');
   assert.equal(vars.MAIL_CUSTOMER_FINANCIAL_ENABLED,'false');
  }
 }
});
