// Use only temporary session tables. No application data or incident files.
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {inspectRecoveryReconciliation} from '../scripts/writer-loss-reconciliation-summary.mjs';

test('guided reconciliation distinguishes unavailable, disabled, unmapped and different cash controls',async t=>{
 if(process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_REF!=='refs/heads/codex/windows-erp-resume-test'||
    process.env.DATABASE_URL!=='postgresql://postgres:ci-test-only-password@127.0.0.1:5432/hardware_pos_ci')
  throw Error('TEST CI only');
 const client=new pg.Client({connectionString:process.env.DATABASE_URL,options:'-c search_path=pg_temp'});
 await client.connect();
 t.after(()=>client.end());
 const expected=(await client.query(`SELECT current_database() AS database,system_identifier::text AS "systemIdentifier",
   (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS "databaseOid" FROM pg_control_system()`)).rows[0];
 const check=async(state,hints)=>{
  const ordinary=await inspectRecoveryReconciliation(client,expected);
  const {reviewHints,...guided}=await inspectRecoveryReconciliation(client,expected,true);
  assert.deepEqual(guided,ordinary);
  assert.equal(guided.consistentAcrossSections,true);
  assert.equal(guided.sections.financial,state);
  assert.deepEqual(reviewHints.financial,hints);
  assert.equal(guided.accountingVerified,false);
  assert.equal(guided.startupAllowed,false);
  assert.equal(guided.recoveryAllowed,false);
 };
 await check('unavailable',undefined);
 await client.query(`
 CREATE TEMP TABLE customers(shop_id text,credit_balance numeric);
 CREATE TEMP TABLE ars_financial_accounts(shop_id text,id text,kind text);
 CREATE TEMP TABLE ars_financial_movements(shop_id text,account_id text,amount numeric);
 CREATE TEMP TABLE ars_gl_accounts(shop_id text,code text,kind text,active boolean);
 CREATE TEMP TABLE ars_gl_lines(shop_id text,account_code text,debit numeric,credit numeric);
 CREATE TEMP TABLE ars_gl_account_mappings(shop_id text,mapping_kind text,source_id text,account_code text);
 CREATE TEMP TABLE ars_gl_cutover(shop_id text,posting_enabled boolean)`);
 await check('no-coverage',undefined);
 await client.query("INSERT INTO customers VALUES('fixture',3000); INSERT INTO ars_gl_cutover VALUES('fixture',false)");
 await check('review-required',['posting-off']);
 await client.query("UPDATE ars_gl_cutover SET posting_enabled=true");
 await check('review-required',['mapping-missing']);
 await client.query(`
 INSERT INTO ars_gl_accounts VALUES ('fixture','100','Asset',false),('fixture','200','Liability',true);
 INSERT INTO ars_gl_account_mappings VALUES ('fixture','receivables','control','100'),('fixture','customerCredits','control','200')`);
 await check('review-required',['mapping-invalid']);
 await client.query("UPDATE ars_gl_accounts SET active=true");
 await check('review-required',['balance-difference']);
 await client.query("INSERT INTO ars_gl_lines VALUES('fixture','100',3000,0)");
 await check('selected-checks-match',undefined);
 assert.deepEqual((await client.query('SELECT * FROM customers')).rows,[{shop_id:'fixture',credit_balance:'3000'}]);
});
