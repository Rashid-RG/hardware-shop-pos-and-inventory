import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {prepare,firstMigration} from '../cloud/production/prepare.mjs';

test('generate two isolated, disabled services without storing credentials or replacing files',async t=>{
 const root=await mkdtemp(join(tmpdir(),'ars-prep-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const input={accountOrigin:'https://account.example.org',invoiceOrigin:'https://mail.example.org',
  accountDatabaseId:randomUUID(),invoiceDatabaseId:randomUUID(),googleWebClientId:'fixture.apps.googleusercontent.com',namespaceIds:['123','124','125']};
 const dest=join(root,'offline');
 for(const fields of [{invoiceOrigin:input.accountOrigin},{invoiceDatabaseId:input.accountDatabaseId},
  {namespaceIds:['1','2','2']},{secret:'invalid'},{accountOrigin:'http://plain.example.org'},{googleWebClientId:'bad'}])
  await assert.rejects(prepare({...input,...fields},dest));
 await prepare(input,dest);
 await assert.rejects(prepare(input,dest));
 for(const [service,entry,table] of [['account-recovery','recovery','business_owners'],['customer-invoices','invoices','mail_owners']]){
  const folder=join(dest,service);
  const config=JSON.parse(await readFile(join(folder,'wrangler.json'),'utf8'));
  assert.equal(config.vars.PRODUCTION_ENABLED,'false');
  assert.equal(config.vars.SERVICE_ROLE,service);
  assert.equal(config.workers_dev,false);
  assert.equal(config.d1_databases[0].database_id,config.vars.SERVICE_ID);
  assert.equal(resolve(folder,config.main),resolve('cloud/production/'+entry+'.mjs'));
  if(entry==='invoices')assert.equal(config.vars.MAIL_CUSTOMER_FINANCIAL_ENABLED,'false');
  const db=new DatabaseSync(':memory:');
  try{
   const sql=join(folder,'migrations');
   for(const file of (await readdir(sql)).sort())db.exec(await readFile(join(sql,file),'utf8'));
   assert.equal(db.prepare('SELECT enabled FROM ars_production_binding').get().enabled,0);
   assert.equal(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name LIKE 'registered_recovery%'").get().n,0);
   assert.equal(Object.hasOwn(config.vars,'REGISTERED_RECOVERY_TEST'),false);
   assert.equal(db.prepare('SELECT COUNT(*) n FROM '+table).get().n,0);
  }finally{db.close();}
 }
});
test('refuse existing databases before adding a service identity',()=>{
 for(const table of ['business_owners','mail_owners','customers']){
  const db=new DatabaseSync(':memory:');
  try{
   db.exec('CREATE TABLE '+table+'(id INTEGER)');
   assert.throws(()=>db.exec(firstMigration('customer-invoices','https://mail.example.org',randomUUID())),/CHECK/);
   assert.equal(db.prepare('SELECT count(*) n FROM ars_production_binding').get().n,0);
  }finally{db.close();}
 }
});

test('free routing derives exactly two role-specific hosts and refuses staging and preview URLs',async t=>{
 const {configured,bound}=await import('../cloud/production/boundary.mjs');
 const root=await mkdtemp(join(tmpdir(),'ars-routing-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const dest=join(root,'offline');
 const input={workersSubdomain:'fixture',accountDatabaseId:randomUUID(),invoiceDatabaseId:randomUUID(),
  googleWebClientId:'fixture.apps.googleusercontent.com',namespaceIds:['123','124','125']};
 for(const workersSubdomain of ['',null,1,'owner.workers.dev','-bad','bad-','a'.repeat(64),'user/path','x\'--','https://fixture'])
  await assert.rejects(prepare({...input,workersSubdomain},dest));
 await assert.rejects(prepare({...input,invoiceOrigin:'https://mail.example.org'},dest));
 await prepare(input,dest);
 for(const role of ['account-recovery','customer-invoices']){
  const dir=join(dest,role);
  const config=JSON.parse(await readFile(join(dir,'wrangler.json'),'utf8'));
  assert.equal(config.name,'ars-'+role+'-production');
  assert.equal(config.workers_dev,true);
  assert.equal(config.preview_urls,false);
  assert.equal(config.vars.PUBLIC_ORIGIN,'https://'+config.name+'.fixture.workers.dev');
  assert.equal(config.vars.PRODUCTION_ENABLED,'false');
  if(role==='customer-invoices')assert.equal(config.vars.MAIL_CUSTOMER_FINANCIAL_ENABLED,'false');
  const db=new DatabaseSync(':memory:');
  try{
   db.exec(await readFile(join(dir,'migrations','0000_identity_guard.sql'),'utf8'));
   const env={...config.vars,DB:{prepare:q=>({bind:(...args)=>({first:()=>db.prepare(q).get(...args)})})}};
   assert.equal(configured(env,role),false);
   env.PRODUCTION_ENABLED='true';
   assert.equal(await bound(env,role),false);
   db.exec('UPDATE ars_production_binding SET enabled=1');
   assert.equal(await bound(env,role),true);
   for(const host of ['workers.dev','ars-mail-relay-staging.fixture.workers.dev','preview-'+config.name+'.fixture.workers.dev',
    config.name+'.other.workers.dev',config.name+'.fixture.workers.dev.example.org','example.org']){
    assert.equal(configured({...env,PUBLIC_ORIGIN:'https://'+host},role),false);
   }
   assert.equal(configured({...env,WORKERS_SUBDOMAIN:undefined},role),false);
   assert.equal(await bound({...env,WORKERS_SUBDOMAIN:'other',PUBLIC_ORIGIN:'https://'+config.name+'.other.workers.dev'},role),false);
  }finally{db.close();}
 }
});
