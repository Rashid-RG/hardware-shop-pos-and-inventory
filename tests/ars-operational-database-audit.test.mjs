import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {tsImport} from 'tsx/esm/api';
const {initOperationalDatabaseIndexes,auditOperationalRelationships,auditOperationalSchema}=await tsImport('../backend/operationalDatabaseAudit.ts',import.meta.url);
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('operational indexes are additive, nonunique, and idempotent in the initializer',async()=>{
 const calls=[];const db={query:async(sql)=>{calls.push(sql);return {rows:[]};}};
 await initOperationalDatabaseIndexes(db);await initOperationalDatabaseIndexes(db);
 assert.equal(calls[0],calls[1]);
 assert.equal((calls[0].match(/CREATE INDEX IF NOT EXISTS/g)||[]).length,10);
 assert.doesNotMatch(calls[0],/\b(DELETE|UPDATE|DROP|TRUNCATE|ALTER|UNIQUE)\b/i);
 assert.match(calls[0],/customer_credit_payments\(shop_id,customer_id,invoice_id,date,id\)/);
 assert.match(calls[0],/sales_transaction_items\(transaction_id,id\)/);
});
test('audit counts are scoped, parameterized and never repair records',async()=>{
 const calls=[];let rows=[{check_name:'customer_payment_invoice',count:'0'}];
 const db={query:async(sql,params)=>{calls.push({sql,params});return {rows};}};
 assert.equal((await auditOperationalRelationships(db,'shop-a')).requiresReview,false);
 assert.deepEqual(calls[0].params,['shop-a']);
 assert.equal((calls[0].sql.match(/shop_id=\$1/g)||[]).length,10);
 assert.match(calls[0].sql,/t.customer_id IS DISTINCT FROM p.customer_id/);
 assert.match(calls[0].sql,/o.supplier_id IS DISTINCT FROM p.supplier_id/);
 assert.doesNotMatch(calls[0].sql,/\b(INSERT|UPDATE|DELETE|ALTER|DROP|TRUNCATE)\b/i);
 rows=[{check_name:'customer_payment_invoice',count:'1'}];
 assert.deepEqual(await auditOperationalRelationships(db,'shop-a'),{shopId:'shop-a',checks:[{check:'customer_payment_invoice',count:'1'}],requiresReview:true,complete:false});
 await assert.rejects(auditOperationalRelationships(db,''),/Shop is required/);
});
test('normal and recovery schema initialization keep indexes inside existing stages',()=>{
 const db=read('backend/db.ts'),server=read('server.ts'),financial=read('backend/financialAccounts.ts'),cli=read('scripts/audit-operational-db.mjs');
 assert.match(db,/await initOperationalDatabaseIndexes\(client\);\s*await initReceivableAging\(client\)/);
 assert.match(server,/await initOperationalDatabaseIndexes\(database\)/);
 assert.match(server,/await runRecoverySchemaStage\(database=>initPostgres\(database\)\)/);
 assert.match(financial,/ars_customer_pending_bill.*WHERE status IN \('Received','Deposited'\)/);
 assert.match(financial,/ars_supplier_issued_bank.*WHERE status='Issued'/);
 assert.match(cli,/BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY/);
 assert.match(cli,/SET LOCAL statement_timeout='30s'/);
 assert.match(cli,/!process.env.DATABASE_URL/);
 assert.match(cli,/await client.query\('ROLLBACK'\)/);
});

test('catalog inventory detects missing primary keys, nullable scope and invalid indexes without changing schema',async()=>{
 const calls=[];
 const fixture=[
  [{table:'products',column:'id',nullable:false},{table:'products',column:'shop_id',nullable:true}],
  [{table:'products',name:'products_pkey',kind:'p',validated:true},{table:'products',name:'legacy_fk',kind:'f',validated:false}],
  [{table:'products',name:'broken_index',valid:false,ready:true}]
 ];
 const db={query:async(sql,params)=>{calls.push({sql,params});return {rows:fixture[calls.length-1]};}};
 const r=await auditOperationalSchema(db);
 assert.equal(calls.length,3);
 assert.equal(r.tables.length,11);
 assert.equal(r.missingTables.length,10);
 assert.equal(r.missingPrimaryKeys.length,10);
 assert.deepEqual(r.nullableShopColumns,['products']);
 assert.deepEqual(r.unvalidatedConstraints,[{table:'products',name:'legacy_fk'}]);
 assert.deepEqual(r.invalidIndexes,[{table:'products',name:'broken_index'}]);
 assert.equal(r.complete,false);
 for(const c of calls){
  assert.match(c.sql,/current_schema\(\)/);
  assert.doesNotMatch(c.sql,/\b(INSERT|UPDATE|DELETE|ALTER|DROP|TRUNCATE)\b/i);
  assert.deepEqual(c.params,[r.tables]);
 }
});
