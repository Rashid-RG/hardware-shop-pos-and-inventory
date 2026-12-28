import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {fixture,hash} from './packed-credit-fixture.mjs';
import {comparePackedCredit,packedCandidate,packedCreditSql} from '../scripts/writer-loss-packed-review.mjs';
import {creditProfile} from '../scripts/writer-loss-credit-review.mjs';
import {setupProfile} from '../scripts/writer-loss-setup-review.mjs';
import {writerLossClosureEnabled,interruptedOperationalReleaseEnabled} from '../scripts/writer-loss-closure-policy.mjs';

test('packed history is a diagnostic hint only, distinct from acceptance profiles',()=>{
 const r={allSectionsAvailable:true,consistentAcrossSections:true,startupAllowed:false,recoveryAllowed:false,
  accountingVerified:false,reviewHints:{recentInvoice:'manual',financial:['posting-off'],inventory:['inventory-setup']},
  sections:{business:'selected-checks-match',financial:'review-required',inventory:'review-required',
   stockPayables:'estimate-review',partnerPayroll:'selected-checks-match',partner:'no-coverage',imports:'no-coverage',payroll:'no-coverage'}};
 const before=structuredClone(r);
 assert.equal(packedCandidate(r),true);
 assert.deepEqual(r,before);
 for(const name of Object.keys(r.sections))assert.equal(packedCandidate({...r,sections:{...r.sections,[name]:'unavailable'}}),false);
 for(const key of ['financial','inventory'])assert.equal(packedCandidate({...r,
  reviewHints:{...r.reviewHints,[key]:[...r.reviewHints[key],'balance-difference']}}),false);
 assert.equal(creditProfile(r.sections),false);
 assert.equal(setupProfile(r.sections),false);
 assert.equal(writerLossClosureEnabled,false);
 assert.equal(interruptedOperationalReleaseEnabled,false);
});

test('verified incident comparison stays read only, anonymous and bound to the original receipt',async t=>{
 const expected={database:'hardware_pos_ci',systemIdentifier:'234',databaseOid:'42'};
 const tables={a:{rows:0,sha256:hash('')}};
 const {root,report,incident,file,name}=await fixture(t,tables);
 let sessions=0, linked=true, readOnly=true, table='a', active=false;
 const client={async query(sql){
  if(sql.startsWith('BEGIN')){assert.equal(active,false);assert.match(sql,/READ ONLY$/);active=true;}
  else if(sql==='ROLLBACK'){assert.equal(active,true);active=false;}
  else{
   assert.equal(active,true);
   if(sql===packedCreditSql)return {rows:[{linked,quantities:true,protected_snapshot:readOnly}]};
   if(sql.includes('pg_control_system'))return {rows:[{database:expected.database,database_oid:'42',system_identifier:'234',read_only:true,full_visibility:true}]};
   if(sql.includes('pg_stat_activity'))return {rows:[{other_sessions:sessions,prepared_transactions:0,application_locks:0}]};
   if(sql.startsWith('SELECT tablename'))return {rows:[{tablename:table}]};
   if(sql.startsWith('FETCH'))return {rows:[]};
   assert.match(sql,/^(DECLARE |SET LOCAL |CLOSE )/);
  }
 }};
 const run=async ok=>{
  assert.equal(await comparePackedCredit(client,root,incident,expected),ok?'packed-credit-compared':'unconfirmed');
  assert.equal(active,false);
 };
 await run(true);
 sessions=1;await run(false);sessions=0;
 linked=false;await run(false);linked=true;
 readOnly=false;await run(false);readOnly=true;
 table='other';await run(false);table='a';
 for(const change of [{archive:'../test.dump'},{tableCount:2},{archiveSha256:'a'.repeat(64)},{tableSetDigest:'f'.repeat(64)},
     {incidentDigest:'d'.repeat(64)},{observationOnly:false},{accountingVerified:true},{startupAllowed:true},
     {liveRestorePerformed:true},{recordedAt:'invalid'}]){
  await file(name,{...report,...change});
  await run(false);
 }
 await file(name,report);
 await run(true);
 await writeFile(join(root,'backups',report.archive),'wrong');
 await run(false);
 await writeFile(join(root,'backups',report.archive),'fixture');
 await run(true);
 await file(join('recovery-backup-tests',randomUUID()+'.json'),report);
 await run(false);
});
