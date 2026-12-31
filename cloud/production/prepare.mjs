// Offline only. Outputs two disabled Worker configurations and ordered migration
// directories. Accept public routing information only. No Cloudflare API calls.
import {mkdir,writeFile,copyFile,readdir,readFile} from 'node:fs/promises';
import {resolve,relative,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {configured,serviceName,workersOrigin} from './boundary.mjs';

const roles=['account-recovery','customer-invoices'];
export function firstMigration(role,origin,id,workersSubdomain){
 if(!roles.includes(role)||!configured({SERVICE_ROLE:role,PUBLIC_ORIGIN:origin,SERVICE_ID:id,WORKERS_SUBDOMAIN:workersSubdomain,PRODUCTION_ENABLED:'true',DB:{prepare:true}},role))
  throw Error('Invalid service identity');
 // Refuse a database containing either TEST schema, a previous deployment or
 // another application. D1 maintains its own internal migration tables.
 return `CREATE TABLE ars_production_binding (
  slot INTEGER PRIMARY KEY CHECK(slot=1), service TEXT NOT NULL,
  origin TEXT NOT NULL, service_id TEXT NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1))
 );
 INSERT INTO ars_production_binding
 SELECT CASE WHEN EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table'
  AND name NOT IN ('ars_production_binding','d1_migrations','_cf_KV') AND name NOT GLOB 'sqlite_*')
  THEN 0 ELSE 1 END, '${role}', '${origin}', '${id}', 0;
 `;
}
export async function prepare(input,destination){
 const extended=input.recoveryProfile==='registered-v1';
 if(extended){input={...input};delete input.recoveryProfile;}
 const shared=Object.hasOwn(input,'workersSubdomain');
 const {workersSubdomain}=input;
 if(shared){
  if(Object.hasOwn(input,'accountOrigin')||Object.hasOwn(input,'invoiceOrigin'))throw Error('Choose only one routing mode');
  input={...input,accountOrigin:workersOrigin(roles[0],workersSubdomain),invoiceOrigin:workersOrigin(roles[1],workersSubdomain)};
  delete input.workersSubdomain;
 }
 const {accountOrigin,invoiceOrigin,accountDatabaseId,invoiceDatabaseId,googleWebClientId,namespaceIds}=input;
 const only=['accountOrigin','invoiceOrigin','accountDatabaseId','invoiceDatabaseId','googleWebClientId','namespaceIds'];
 if(Object.keys(input).some(k=>!only.includes(k))||only.slice(0,5).some(k=>typeof input[k]!=='string')||
    accountOrigin===invoiceOrigin||accountDatabaseId===invoiceDatabaseId||
    !/^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(googleWebClientId)||
    !Array.isArray(namespaceIds)||namespaceIds.length!==3||new Set(namespaceIds).size!==3||
    !namespaceIds.every(x=>typeof x==='string'&&/^[1-9][0-9]{0,14}$/.test(x)))throw Error('Distinct service resources and public configuration required');
 const plans=roles.map((role,i)=>{
  const origin=i?invoiceOrigin:accountOrigin,database_id=i?invoiceDatabaseId:accountDatabaseId;
  const check=firstMigration(role,origin,database_id,workersSubdomain);
  if(/\.(example|invalid|test|localhost)$/.test(new URL(origin).hostname))throw Error('Dedicated service origin required');
  const name=serviceName(role);
  const vars={SERVICE_ROLE:role,SERVICE_ID:database_id,PUBLIC_ORIGIN:origin,PRODUCTION_ENABLED:'false',
   ...(shared?{WORKERS_SUBDOMAIN:workersSubdomain}:{}),
   ...(i?{MAIL_RELAY_MODE:'production-invoices',MAIL_OWNER_SIGNUP_ENABLED:'true',
    MAIL_OWNER_PROOF_RENEWAL_ENABLED:'true',MAIL_INVOICE_REVIEW_ENABLED:'true',MAIL_RENEWAL_ENABLED:'true',
    MAIL_CUSTOMER_VERIFICATION_ENABLED:'true',MAIL_INVOICE_MAILBOX_ENABLED:'true',
    MAIL_CUSTOMER_FINANCIAL_ENABLED:'false',MAIL_OWNER_NOTIFICATIONS_ENABLED:'false',MAIL_GLOBAL_DAILY_LIMIT:'20'}:
    {GOOGLE_CLIENT_ID:googleWebClientId,...(extended?{RECOVERY_PHONE_ENABLED:'false',DEVICE_AUTOMATION_ENABLED:'false'}:{})})};
  const limit=(name,index,count)=>({name,namespace_id:namespaceIds[index],simple:{limit:count,period:60}});
  const main=relative(resolve(destination,role),fileURLToPath(new URL(i?'invoices.mjs':'recovery.mjs',import.meta.url))).replaceAll('\\','/');
  const config={name,main,compatibility_date:'2026-12-01',workers_dev:shared,preview_urls:false,observability:{enabled:false},
   vars,d1_databases:[{binding:'DB',database_name:name,database_id,migrations_dir:'migrations'}],
   ratelimits:i?[limit('MAIL_RATE_LIMIT',2,60)]:[limit('REQUEST_LIMIT',0,120),limit('SENSITIVE_LIMIT',1,20)],
   ...(!i?{triggers:{crons:['17 3 * * *']}}:{})};
  return {role,config,check,source:new URL(i?'../mail-relay/migrations/':'../account-broker/migrations/',import.meta.url)};
 });
 await mkdir(destination,{mode:0o700});
 for(const {role,config,check,source} of plans){
  const dir=join(destination,role),sql=join(dir,'migrations');
  await mkdir(sql,{recursive:true,mode:0o700});
  await writeFile(join(sql,'0000_identity_guard.sql'),check,{flag:'wx'});
  // Existing manual deployments keep their schema. Extended recovery is opt-in.
  const migrations=role==='account-recovery'
   ?['0001_identity.sql','0002_device_approval.sql','0003_recovery_envelope.sql',
     ...(extended?['0004_registered_recovery.sql','0005_device_automation_test.sql']:[])]
   :(await readdir(source)).filter(x=>x.endsWith('.sql')).sort();
  for(const file of migrations)
   await copyFile(new URL(file,source),join(sql,file));
  await writeFile(join(dir,'wrangler.json'),JSON.stringify(config,null,2)+'\n',{flag:'wx',mode:0o600});
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.length!==4)throw Error('Expected public settings JSON file and fresh output directory');
 await prepare(JSON.parse(await readFile(process.argv[2],'utf8')),process.argv[3]);
 console.log('Two disabled service configurations prepared locally. Nothing deployed.');
}
