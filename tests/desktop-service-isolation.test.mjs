import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {mkdtemp,readdir,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {desktopRecoveryProfile} from '../scripts/desktop-recovery-profile.mjs';
import {desktopInvoiceProfile} from '../backend/services/desktopInvoiceProfile.mjs';
import {invoiceSetupStep,enrollProductionInvoices,openProductionInvoices,retainProductionWithdrawal} from '../backend/services/productionInvoiceEnrollment.mjs';
import {createCustomerDeliveryBinding,openCustomerDeliveryGuard} from '../backend/services/customerEmailReplayGuard.mjs';

test('production recovery pins its own build origin and stops on configuration changes',async()=>{
 const shipped=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
 const env={ARS_ACCOUNT_BROKER_ENABLED:'true',ARS_LISTEN_HOST:'127.0.0.1'};
 const build={arsWindowsRecoveryProtocol:'production-recovery-v1',arsProductionWorkersSubdomain:'fixture'};
 const p=desktopRecoveryProfile(build,env);
 assert.equal(p.origin,'https://ars-account-recovery-production.fixture.workers.dev');
 assert.equal(p.allowed(),true);
 for(const patch of [{ARS_ACCOUNT_BROKER_ENABLED:'false'},{ARS_LISTEN_HOST:'0.0.0.0'},
  {ARS_MANAGED_MAIL_STAGING:'true'},{ARS_MANAGED_MAIL_ORIGIN:p.origin},
  {ARS_ACCOUNT_BROKER_ORIGIN:'https://test.example'},{ARS_ACCOUNT_BROKER_ORIGIN:p.origin+'/path'}])
  assert.equal(desktopRecoveryProfile(build,{...env,...patch}),null);
 assert.equal(desktopRecoveryProfile({...build,...shipped},env),null);
 for(const origin of [p.origin,p.origin.replace('account-recovery','customer-invoices'),'https://test.example/path'])
  assert.equal(desktopRecoveryProfile(shipped,{...env,ARS_ACCOUNT_BROKER_ORIGIN:origin}),null);
 env.ARS_ACCOUNT_BROKER_ORIGIN='https://test.example';
 assert.equal(p.allowed(),false);
 assert.equal(desktopRecoveryProfile(shipped,env).origin,env.ARS_ACCOUNT_BROKER_ORIGIN);
});

for(const transport of ['managed','smtp'])test('only an explicitly reviewed installation can create and reopen separate invoice evidence for '+transport,async t=>{
 const root=await mkdtemp(join(tmpdir(),'ars-enrollment-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const id=randomUUID(),revision=randomUUID(),testId=randomUUID(),database={database:'hardware_pos_ars',database_oid:'11',system_identifier:'22'};
 const env={ARS_INVOICE_OWNER_TRANSPORT:transport,ARS_LISTEN_HOST:'127.0.0.1',ARS_PRODUCTION_INVOICES_ENABLED:'true',ARS_INVOICE_SETUP_ID:id,
  ARS_INVOICE_OWNER_REVISION:revision,ARS_INVOICE_ACTIVATED_AT:String(Date.now()-10000)};
 const build={arsWindowsInvoiceProtocol:'production-invoices-v1',arsProductionWorkersSubdomain:'fixture'};
 const profile=desktopInvoiceProfile(build,env);
 const owner={userId:'local',userCreatedAt:new Date().toISOString(),role:'Super Admin',email:'owner@example.com',revision,enabled:true,verified:true};
 const base={id,schema:1,email:owner.email,origin:profile.origin,ownerId:'self_'+id,installationId:id};
 const records=new Map([
  ['mailbootstrap-'+id,{...base,kind:'mailbootstrap',token:randomBytes(32).toString('base64url')}],
  ['mailstage-'+id,{...base,kind:'mailstage',userId:owner.userId,userCreatedAt:owner.userCreatedAt,
   database:database.database,databaseOid:database.database_oid,systemIdentifier:database.system_identifier}],
  ['mailnext-'+id,{...base,kind:'mailnext',challengeId:randomUUID(),token:randomBytes(32).toString('base64url')}]
 ]);
 const unexpected=()=>assert.fail('No enrollment email or credential rewrite expected');
 const store={read:async k=>records.get(k),write:unexpected,listMailNext:async()=>[records.get('mailnext-'+id)]};
 let approved=false;
 const client={requestVerification:unexpected,confirmVerification:unexpected,
  inspectCredential:async()=>({state:'authorized',ownerId:base.ownerId,installationId:id}),
  invoiceReview:async(_,request)=>{assert.ok(!request);return {state:approved?'approved':'pending'};}};
 const options={root,profile,database,owner,store,client,confirmation:'ENROLL INVOICES '+id,stillCurrent:async()=>true};
 await createCustomerDeliveryBinding(root,testId,database);
 const old=await openCustomerDeliveryGuard(root,testId,database);
 assert.equal(await openProductionInvoices(options),null);
 await assert.rejects(enrollProductionInvoices(options));
 approved=true;
 await assert.rejects(enrollProductionInvoices({...options,confirmation:''}));
 assert.deepEqual(await readdir(root),['customer-email-delivery-evidence']);
 const step=(action,extra={})=>invoiceSetupStep(options,{action,setupId:id,consent:true,...extra});
 await assert.rejects(step('review',{consent:false}));
 await assert.rejects(step('enable',{confirmation:'ENROLL INVOICES '+testId}));
 assert.deepEqual(await step('check'),{state:'approved'});
 assert.deepEqual(await step('enable',{confirmation:options.confirmation}),{state:'active'});
 assert.deepEqual(await step('status'),{state:'active'});
 let inspections=0;
 const background={...options,workDue:async()=>false,client:{...client,inspectCredential:async(...args)=>{
  inspections++;return client.inspectCredential(...args);
 }}};
 assert.equal(await openProductionInvoices(background),null);
 assert.equal(inspections,0,'idle ticks must stay local');
 assert.ok(await openProductionInvoices({...background,workDue:async()=>true}));
 assert.equal(inspections,1);
 assert.equal(await openProductionInvoices({...background,workDue:async()=>{throw Error('offline');}}),null);
 assert.equal(inspections,1);
 const installed=await openProductionInvoices(options);
 assert.equal(installed.binding.ownerRevision,revision);
 await assert.rejects(enrollProductionInvoices(options));
 for(const patch of [{profile:desktopInvoiceProfile(build,{...env,ARS_INVOICE_OWNER_TRANSPORT:transport==='managed'?'smtp':'managed'})},{owner:{...owner,userId:'other'}},{database:{...database,database_oid:'12'}},
  {profile:desktopInvoiceProfile(build,{...env,ARS_INVOICE_ACTIVATED_AT:String(Date.now()-5000)})},
  {stillCurrent:async()=>false}])assert.equal(await openProductionInvoices({...options,...patch}),null);
 assert.equal(await retainProductionWithdrawal(root,{shopId:'shop',customerId:'buyer',preferenceRevision:randomUUID()}),true);
 assert.equal((await installed.guard.pendingRevocations(base.ownerId)).length,1);
 assert.ok(await openProductionInvoices(background),'withdrawals must sync even without a due invoice');
 assert.equal(inspections,2);
 assert.deepEqual(await step('enable',{confirmation:options.confirmation}),{state:'active'});
 const reopened=await openProductionInvoices(options);
 assert.deepEqual(await reopened.guard.pendingRevocations(base.ownerId),await installed.guard.pendingRevocations(base.ownerId));
 assert.equal((await reopened.guard.pendingRevocations(base.ownerId)).length,1);
 await assert.rejects(invoiceSetupStep({...options,database:{...database,database_oid:'12'}},
  {action:'enable',consent:true,setupId:id,confirmation:options.confirmation}));
 assert.deepEqual(await old.pendingRevocations(base.ownerId),[]);
 approved=false;
 assert.equal(await openProductionInvoices(options),null);
 approved=true;
 await rm(join(root,'production-invoice-evidence','customer-email-delivery-evidence','binding.json'));
 await assert.rejects(step('enable',{confirmation:options.confirmation}));
 assert.equal(await openProductionInvoices(options),null);
 await assert.rejects(enrollProductionInvoices(options));
});

test('a recovery response received after disabling the profile cannot persist a pending device',async()=>{
 const {createAccountBrokerClient}=await import('../scripts/account-broker-client.mjs');
 let active=true,writes=0;
 const origin='https://recovery.example';
 const client=createAccountBrokerClient({origin,allowed:()=>active,
  store:{read:async()=>null,write:async()=>{writes++;}},
  fetcher:async()=>{active=false;return Response.json({recoveryAuthorized:false});}});
 await assert.rejects(client.start(),/service changed/);
 assert.equal(writes,0);
});
