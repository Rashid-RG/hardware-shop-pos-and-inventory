import {creditDetails} from './credit-review-reasons.mjs';
import {creditProfile,creditSql,editCreditSql,describeCreditEdit} from '../scripts/writer-loss-credit-review.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFileSync,mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import pg from 'pg';
import {waitForInstalledRelease} from '../scripts/verify-installed-release-readiness.mjs';
import {inspectRecoveryReconciliation} from '../scripts/writer-loss-reconciliation-summary.mjs';
import {setupProfile} from '../scripts/writer-loss-setup-review.mjs';
import {matchesReviewDecision} from '../scripts/writer-loss-review-decision.mjs';
import {summarizeEvidence} from '../scripts/writer-loss-reconciliation-evidence.mjs';
import {acceptableEvidence,describeApprovalBlockers,recoveryReviewCapabilities} from '../scripts/writer-loss-approval-workflow.mjs';
import {matchesProtectedObservation} from '../scripts/writer-loss-authenticated-handoff.mjs';
import {writerLossClosureEnabled,interruptedOperationalReleaseEnabled,interruptedReadinessLaunchEnabled} from '../scripts/writer-loss-closure-policy.mjs';

const url='postgresql://postgres@127.0.0.1:55438/hardware_pos_ci';
async function createSchema(){
 const root=mkdtempSync(join(process.env.RUNNER_TEMP,'setup-ci-'));
 const child=spawn(process.execPath,['dist/server.cjs'],{stdio:'inherit',env:{
  SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,SystemDrive:process.env.SystemDrive,
  PATH:join(process.env.SystemRoot,'System32'),TEMP:root,TMP:root,HOME:root,USERPROFILE:root,
  LOCALAPPDATA:root,APPDATA:root,NODE_ENV:'production',DATABASE_URL:url,PORT:'30123',
  ARS_LISTEN_HOST:'127.0.0.1',JWT_SECRET:randomBytes(32).toString('hex')
 }});
 const exit=once(child,'exit');
 try{
  const {version}=JSON.parse(readFileSync('package.json'));
  await waitForInstalledRelease(version,child.pid,{port:30123,assertActive:()=>assert.equal(child.exitCode,null)});
 }finally{if(child.exitCode===null)child.kill();await exit;}
}

test('starting inventory review on the compiled Windows schema',async t=>{
 assert.equal(process.platform,'win32');
 assert.equal(process.env.GITHUB_ACTIONS,'true');
 assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
 assert.equal(process.env.ARS_WAKE_ISOLATED_PG,'1');
 assert.equal(process.env.DATABASE_URL,url);
 const db=new pg.Client({connectionString:url});
 await db.connect();
 try{
  const [id]=(await db.query(`SELECT current_database() AS database,system_identifier::text AS "systemIdentifier",
   (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS "databaseOid" FROM pg_control_system()`)).rows;
  assert.equal(id.database,'hardware_pos_ci');
  assert.match(id.systemIdentifier,/^\d+$/);
  assert.equal(id.systemIdentifier,process.env.REVIEW_CLUSTER);
  assert.equal((await db.query("SELECT FROM pg_tables WHERE schemaname='public'")).rowCount,0);
  await createSchema();
  await db.query(`
   INSERT INTO customers(id,shop_id,name,credit_balance) VALUES('buyer','shop-main','Fixture buyer',0);
   INSERT INTO products(id,shop_id,name,sku,brand,category,cost_price,selling_price,quantity,warranty,description)
    VALUES('item','shop-main','Item','SKU','Fixture','Category',10,12,9,'None','Fixture');
   INSERT INTO stock_logs(id,shop_id,date,product_id,product_name,type,quantity,reason,user_name)
    VALUES('initial-stock-item','shop-main',now(),'item','Item','Stock In',9,'Initial Product Registration Intake','Fixture');
  `);
  const inspect=()=>inspectRecoveryReconciliation(db,id,true);
  const current=await inspect();
  assert.equal(setupProfile(current.sections),true,JSON.stringify(current));
  assert.equal(current.reviewHints.recentInvoice,'empty');
  assert.deepEqual((await inspectRecoveryReconciliation(db,id)).sections,current.sections);
  assert.equal(current.startupAllowed||current.recoveryAllowed||current.accountingVerified,false);
  const checks={incidentRetained:true,databaseIdentityMatched:true,noDatabaseActivityObserved:true,
   evidenceIntegrityMatched:true,restoreReceiptMatched:true};
  const r={checks,reconciliation:current,startupAllowed:false,recoveryAllowed:false};
  const e={...summarizeEvidence(r),state:'evidence-matched',evidenceDigest:'a'.repeat(64)};
  const review={state:'credential-bound-review-matched',reviewDigest:'b'.repeat(64),recoveryAllowed:false};
  assert.equal(acceptableEvidence(e,r),true);
  assert.equal(matchesProtectedObservation(review,e,current),true);
  assert.equal(describeApprovalBlockers(e,r).startupAllowed,false);
  for(const key of Object.keys(checks))assert.equal(acceptableEvidence(e,{...r,checks:{...checks,[key]:false}}),false);
  assert.equal(acceptableEvidence(e,{...r,unresolvedFindings:['inventory']}),false);
  const a={schema:1,kind:'recovery-review-decision',evidenceDigest:e.evidenceDigest,
   reviewer:'fixture reviewer',reference:'fixture',decision:'Review accepted',recordedAt:new Date().toISOString(),
   attestationOnly:true,startupAllowed:false,recoveryAllowed:false,accountingVerified:false,
   continuousExclusionVerified:false,reviewerIdentityVerified:false,independenceVerified:false};
  assert.equal(matchesReviewDecision(a,e),true);
  for(const k of Object.keys(current.sections)){
   const sections={...current.sections,[k]:'no-coverage'};
   assert.equal(matchesReviewDecision(a,{...e,sections}),false);
   assert.equal(matchesProtectedObservation(review,e,{...current,sections}),false);
   assert.throws(()=>summarizeEvidence({...r,reconciliation:{...current,sections}}));
  }
  for(const gate of [writerLossClosureEnabled,interruptedOperationalReleaseEnabled,interruptedReadinessLaunchEnabled,
   recoveryReviewCapabilities().dualAdminActivationAvailable,recoveryReviewCapabilities().supportActivationAvailable])assert.equal(gate,false);
  assert.equal(setupProfile((await inspectRecoveryReconciliation(db,{...id,databaseOid:'0'})).sections),false);
  const cases=[
   ['balance','UPDATE customers SET credit_balance=1','UPDATE customers SET credit_balance=0'],
   ['past sale','UPDATE customers SET purchase_count=1','UPDATE customers SET purchase_count=0'],
   ['loyalty','UPDATE customers SET loyalty_balance=5','UPDATE customers SET loyalty_balance=0'],
   ['other shop',"UPDATE customers SET shop_id='other'","UPDATE customers SET shop_id='shop-main'"],
   ['invalid cost','UPDATE products SET cost_price=0','UPDATE products SET cost_price=10'],
   ['quantity','UPDATE products SET quantity=8','UPDATE products SET quantity=9'],
   ['stock adjustment',"UPDATE stock_logs SET reason='Adjustment'","UPDATE stock_logs SET reason='Initial Product Registration Intake'"],
   ['linked intake',"UPDATE stock_logs SET reference_id='doc'","UPDATE stock_logs SET reference_id=NULL"],
   ['payment',`INSERT INTO customer_credit_payments(id,shop_id,customer_id,customer_name,amount,date,payment_method)
    VALUES('pay','shop-main','buyer','Fixture',2,current_date,'Cash')`,"DELETE FROM customer_credit_payments WHERE id='pay'"],
   ['sale',`INSERT INTO sales_transactions(id,shop_id,invoice_number,date,customer_name,cashier_name,subtotal,tax,total,payment_method)
    VALUES('sale','shop-main','INV',now(),'Fixture','Clerk',12,0,12,'Cash')`,"DELETE FROM sales_transactions WHERE id='sale'"],
   ['missing relation','ALTER TABLE ars_invoice_counter RENAME TO missing_counter','ALTER TABLE missing_counter RENAME TO ars_invoice_counter']
  ];
  for(const [name,apply,undo] of cases)await t.test(name,async()=>{
   await db.query(apply);
   try{
    const result=await inspect();
    assert.equal(setupProfile(result.sections),false);
    assert.equal(matchesProtectedObservation(review,e,result),false);
    assert.equal(result.recoveryAllowed,false);
    if(name==='missing relation')assert.equal(result.consistentAcrossSections,true);
   }finally{await db.query(undo);}
   assert.equal(setupProfile((await inspect()).sections),true);
  });

  // A separate, synthetic two-product invoice. Prices are per selling unit,
  // whereas both the checkout log and remaining stock are in base units.
  const packs=JSON.stringify({baseUnit:'Piece',units:[
   {id:'ea',label:'Piece',baseUnits:1,sellingPrice:12},
   {id:'box',label:'Box',baseUnits:3,sellingPrice:36}
  ]});
  await db.query("UPDATE products SET shared_stock_units=$1::jsonb,quantity=3 WHERE id='item'",[packs]);
  await db.query(`INSERT INTO products(id,shop_id,name,sku,brand,category,cost_price,selling_price,quantity,warranty,description,shared_stock_units)
   VALUES('other','shop-main','Other','SKU2','Fixture','Category',10,12,6,'None','Fixture',$1::jsonb)`,[packs]);
  await db.query(`
   INSERT INTO stock_logs(id,shop_id,date,product_id,product_name,type,quantity,reason,user_name,reference_id) VALUES
    ('initial-stock-other','shop-main',now(),'other','Other','Stock In',10,'Initial Product Registration Intake','Fixture',null),
    ('out1','shop-main',now(),'item','Item','Stock Out',-6,'Invoice Sale Checkout','Fixture','credit'),
    ('out2','shop-main',now(),'other','Other','Stock Out',-4,'Invoice Sale Checkout','Fixture','credit');
   UPDATE customers SET credit_balance=120,purchase_count=1 WHERE id='buyer';
   INSERT INTO sales_transactions(id,shop_id,invoice_number,date,customer_id,customer_name,cashier_name,subtotal,tax,total,payment_method,payment_status)
    VALUES('credit','shop-main','INV-TEST',now(),'buyer','Fixture buyer','Clerk',120,0,120,'Credit Account','CREDIT SALE');
   INSERT INTO ars_invoice_requests(id,shop_id,actor,fingerprint) VALUES('credit','shop-main','Clerk','fixture');
   INSERT INTO ars_invoice_due_dates(invoice_id,shop_id,due_date,evidence,recorded_by)
    VALUES('credit','shop-main',current_date+7,'fixture','Clerk');
   INSERT INTO sales_transaction_items(transaction_id,product_id,product_name,quantity,selling_price,selling_unit_id,selling_unit_label,base_units_per_sale_unit)
    VALUES('credit','item','Item',2,36,'box','Box',3),('credit','other','Other',4,12,'ea','Piece',1);
  `);
  const details=creditDetails(creditSql);
  const diagnose=async()=>{
   await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   try{
    await db.query('SET LOCAL search_path=pg_catalog,public');
    const reasons=details.read((await db.query(details.sql)).rows);
    const direct=(await db.query(creditSql)).rows[0];
    assert.equal(reasons.length===0,direct.matched,JSON.stringify(reasons));
    return reasons;
   }finally{await db.query('ROLLBACK');}
  };
  assert.deepEqual(await diagnose(),[]);
  const sale=await inspect();
  assert.equal(creditProfile(sale.sections),true,JSON.stringify(sale));
  assert.equal(sale.reviewHints.recentInvoice,'credit-linked');
  assert.equal(sale.recoveryAllowed,false);
  assert.equal(sale.startupAllowed,false);
  assert.equal(sale.accountingVerified,false);
  const saleReport={...r,reconciliation:sale};
  const saved={...e,...summarizeEvidence(saleReport)};
  assert.equal(matchesProtectedObservation(review,e,sale),false);
  assert.equal(matchesProtectedObservation(review,saved,await inspectRecoveryReconciliation(db,id)),true);
  assert.equal(acceptableEvidence(saved,{...saleReport,checks:{...checks,restoreReceiptMatched:false}}),false);
  assert.equal(acceptableEvidence(saved,{...saleReport,unresolvedFindings:['inventory']}),false);
  const labels={
   'wrong factor':'Unit factor vs product',
   'stock totals changed':'Product totals vs logs',
   'wrong reference':'Checkout invoice references',
   'missing stock movement despite balanced stock':'Missing expected deduction',
   'extra checkout row':'Unexpected checkout deduction',
   'swapped deductions despite balanced products':'Missing expected deduction',
   'changed price':'Subtotal vs gross line prices',
   'unmatched unit label':'Unit label vs product',
   'partial snapshot':'Unit label saved',
   'unmatched balance':'Customer balance vs invoice',
   'subsequent payment':'Records present - customer credit payments',
   'different intake':'Other stock-in reason',
   'cash':'Cash received must be zero',
   'invoice discount':'Invoice discount outside rule',
   'line discount':'Item discount amount outside rule'
  };
  const bad=[
   ['different intake',cases.find(c=>c[0]==='stock adjustment')[1]+" WHERE type='Stock In'",cases.find(c=>c[0]==='stock adjustment')[2]+" WHERE type='Stock In'"],
   ['cash','UPDATE sales_transactions SET cash_received=1','UPDATE sales_transactions SET cash_received=NULL'],
   ['invoice discount','UPDATE sales_transactions SET discount_amount=1','UPDATE sales_transactions SET discount_amount=0'],
   ['line discount','UPDATE sales_transaction_items SET discount_amount=1','UPDATE sales_transaction_items SET discount_amount=0'],
   ['wrong factor',"UPDATE sales_transaction_items SET base_units_per_sale_unit=2 WHERE product_id='item'","UPDATE sales_transaction_items SET base_units_per_sale_unit=3 WHERE product_id='item'"],
   ['stock totals changed',"UPDATE products SET quantity=4 WHERE id='item'","UPDATE products SET quantity=3 WHERE id='item'"],
   ['wrong reference',"UPDATE stock_logs SET reference_id='elsewhere' WHERE id='out2'","UPDATE stock_logs SET reference_id='credit' WHERE id='out2'"],
   ['missing stock movement despite balanced stock',"UPDATE products SET quantity=10 WHERE id='other'; DELETE FROM stock_logs WHERE id='out2'",
    "UPDATE products SET quantity=6 WHERE id='other'; INSERT INTO stock_logs(id,shop_id,date,product_id,product_name,type,quantity,reason,user_name,reference_id) VALUES('out2','shop-main',now(),'other','Other','Stock Out',-4,'Invoice Sale Checkout','Fixture','credit')"],
   ['extra checkout row',"INSERT INTO stock_logs(id,shop_id,date,product_id,product_name,type,quantity,reason,user_name,reference_id) VALUES('out3','shop-main',now(),'other','Other','Stock Out',-4,'Invoice Sale Checkout','Fixture','credit'); UPDATE products SET quantity=2 WHERE id='other'",
    "DELETE FROM stock_logs WHERE id='out3'; UPDATE products SET quantity=6 WHERE id='other'"],
   ['swapped deductions despite balanced products',`UPDATE stock_logs SET quantity=CASE WHEN id='out1' THEN -4 ELSE -6 END WHERE id IN ('out1','out2');
    UPDATE products SET quantity=CASE WHEN id='item' THEN 5 ELSE 4 END`,
    `UPDATE stock_logs SET quantity=CASE WHEN id='out1' THEN -6 ELSE -4 END WHERE id IN ('out1','out2');
     UPDATE products SET quantity=CASE WHEN id='item' THEN 3 ELSE 6 END`],
   ['changed price',"UPDATE sales_transaction_items SET selling_price=13 WHERE product_id='other'","UPDATE sales_transaction_items SET selling_price=12 WHERE product_id='other'"],
   ['unmatched unit label',"UPDATE sales_transaction_items SET selling_unit_label='Bundle' WHERE product_id='item'","UPDATE sales_transaction_items SET selling_unit_label='Box' WHERE product_id='item'"],
   ['partial snapshot',"UPDATE sales_transaction_items SET selling_unit_label=NULL WHERE product_id='item'","UPDATE sales_transaction_items SET selling_unit_label='Box' WHERE product_id='item'"],
   ['unmatched balance','UPDATE customers SET credit_balance=121','UPDATE customers SET credit_balance=120'],
   ['subsequent payment',cases.find(c=>c[0]==='payment')[1],cases.find(c=>c[0]==='payment')[2]]
  ];
  for(const [name,apply,undo] of bad)await t.test('credit evidence rejects '+name,async()=>{
   await db.query(apply);
   try{
    const reasons=await diagnose();
    assert.ok(reasons.includes(labels[name]),JSON.stringify(reasons));
    if(['different intake','cash','invoice discount','line discount','subsequent payment'].includes(name))
     assert.deepEqual(reasons,[labels[name]]);
    const changed=await inspect();
    assert.equal(creditProfile(changed.sections),false);
    assert.equal(matchesProtectedObservation(review,saved,changed),false);
    assert.equal(acceptableEvidence(saved,{...r,reconciliation:changed}),false);
    assert.equal(changed.recoveryAllowed,false);
    assert.equal(changed.startupAllowed,false);
   }finally{await db.query(undo);}
   assert.equal(creditProfile((await inspect()).sections),true);
  });

  // One product created empty, increased through the product editor and then sold.
  // The other product had positive stock at registration.
  await db.query(`
   INSERT INTO store_settings(id,tax_rate,store_name,currency,invoice_prefix,shop_profiles)
    VALUES('default',0,'Example','USD','T','[{"id":"shop-main","name":"Fixture Shop"}]')
    ON CONFLICT(id) DO UPDATE SET shop_profiles=excluded.shop_profiles;
   UPDATE products SET created_at=now()-interval '3 days' WHERE id='item';
   UPDATE stock_logs SET date=now()-interval '3 days' WHERE id='initial-stock-other';
   DELETE FROM stock_logs WHERE id='initial-stock-item';
   INSERT INTO activity_logs(id,shop_id,date,user_name,role,action,details,created_at) VALUES
    ('product-created-item','shop-main',now()-interval '3 days','Staff','Store Manager','Added Product',
    'Added Item (SKU: SKU) to Fixture Shop. Shared stock: {"baseUnit":"Piece"}; opening base quantity 0.',now()-interval '3 days'),
    ('edit-item-1700000000001','shop-main',now()-interval '2 days','Staff','Store Manager','Updated Product',
    'Updated Item in Fixture Shop; stock changed by 9.',now()-interval '2 days');
   INSERT INTO stock_logs(id,shop_id,date,product_id,product_name,type,quantity,reason,user_name,created_at) VALUES
    ('adjust-item-1700000000000','shop-main',now()-interval '2 days','item','Item','Stock Adjust',9,
     'Modified catalog specifications','Staff',now()-interval '2 days')
  `);
  const observe=async()=>{
   const report=describeCreditEdit((await db.query(editCreditSql)).rows);
   assert.equal(report.startupAllowed,false);
   assert.equal(report.recoveryAllowed,false);
   assert.equal(report.accountingVerified,false);
   return report;
  };
  assert.equal((await observe()).matched,false,'reject read-write observation');
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try{
   await db.query('SET LOCAL search_path=pg_catalog,public');
   const positive=await observe();
   assert.deepEqual(positive.reasons,[]);
   assert.equal(positive.matched,true);
   assert.equal((await db.query(creditSql)).rows[0].matched,false);
  }finally{await db.query('ROLLBACK');}
  assert.equal(creditProfile((await inspect()).sections),false,'cannot reuse ordinary review');
  // Exercise both the compiled schema and an installation with the optional refund column.
  await db.query('ALTER TABLE stock_logs ADD COLUMN IF NOT EXISTS refund_costing_snapshot jsonb');
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try{assert.equal((await observe()).matched,true);}finally{await db.query('ROLLBACK');}
  const stock=" WHERE type='Stock Adjust'";
  const edit=" WHERE action='Updated Product'";
  const negatives=[
   ['return',"UPDATE stock_logs SET type='Return'"+stock,'Only intake, checkout and product edits'],
   ['inventory return reason',"UPDATE stock_logs SET reason='Return: fixture'"+stock,'Product editor reason'],
   ['bad link',"UPDATE stock_logs SET reference_id='credit'"+stock,'Positive quantity without refund or reference'],
   ['refund snapshot',"UPDATE stock_logs SET refund_costing_snapshot='{}'"+stock,'Positive quantity without refund or reference'],
   ['opening quantity',"UPDATE activity_logs SET details=replace(details,'quantity 0.','quantity 9.') WHERE action='Added Product'",'Zero opening quantity evidence'],
   ['missing creation',"DELETE FROM activity_logs WHERE action='Added Product'",'Product creation record'],
   ['missing edit','DELETE FROM activity_logs'+edit,'One matching update at the same time'],
   ['wrong shop',"UPDATE activity_logs SET shop_id='other'"+edit,'One matching update at the same time'],
   ['wrong editor',"UPDATE activity_logs SET user_name='Different'"+edit,'Product editor and role'],
   ['incorrect quantity',"UPDATE activity_logs SET details=replace(details,'by 9.','by 8.')"+edit,'Shop, product and exact quantity in update'],
   ['wrong product',"UPDATE activity_logs SET id='edit-other-1700000000001'"+edit,'One matching update at the same time'],
   ['wrong role',"UPDATE activity_logs SET role='Cashier'"+edit,'Product editor and role'],
   ['late edit',"UPDATE stock_logs SET date=now()-interval '4 days' WHERE id='out1'",'Stock available before each checkout'],
   ['duplicate audit',`INSERT INTO activity_logs(id,shop_id,date,user_name,role,action,details,created_at)
     SELECT 'edit-item-1700000000002',shop_id,date,user_name,role,action,details,created_at FROM activity_logs`+edit,'One matching update at the same time'],
   ['duplicate adjustment',`INSERT INTO stock_logs(id,shop_id,date,product_id,product_name,type,quantity,reason,user_name,created_at)
     SELECT 'adjust-item-1700000000002',shop_id,date,product_id,product_name,type,quantity,reason,user_name,created_at FROM stock_logs`+stock+
     "; UPDATE products SET quantity=12 WHERE id='item'",'One edit per affected product'],
   ['opening intake plus edit',`INSERT INTO stock_logs(id,shop_id,date,product_id,product_name,type,quantity,reason,user_name)
     VALUES('initial-stock-item','shop-main',now(),'item','Item','Stock In',1,'Initial Product Registration Intake','Staff');
     UPDATE products SET quantity=4 WHERE id='item'`,'No opening intake for edited products'],
   ['unmatched second change',`INSERT INTO activity_logs(id,shop_id,date,user_name,role,action,details,created_at)
     SELECT 'edit-other-1700000000003',shop_id,date,user_name,role,action,details,created_at FROM activity_logs`+edit,'No unpaired stock-changing product updates'],
   ['wrong deduction with balanced stock',"UPDATE stock_logs SET quantity=-5 WHERE id='out1'; UPDATE products SET quantity=4 WHERE id='item'",'Invoice, stock and other records'],
   ['another payment',cases.find(c=>c[0]==='payment')[1],'Invoice, stock and other records']
  ];
  for(const [name,change,expected] of negatives)await t.test('edited opening stock rejects '+name,async()=>{
   await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
   try{
    await db.query(change);
    const rejected=await observe();
    assert.equal(rejected.matched,false);
    assert.ok(rejected.reasons.includes(expected),JSON.stringify(rejected.reasons));
    assert.ok(rejected.reasons.some(x=>x!=='Read-only snapshot'));
   }finally{await db.query('ROLLBACK');}
  });
 }finally{await db.end();}
});
