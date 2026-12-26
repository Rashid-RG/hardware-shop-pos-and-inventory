import {reviewSetup} from './writer-loss-setup-review.mjs';
import {reviewCredit} from './writer-loss-credit-review.mjs';
import {inspectRecoveryBusinessRecords} from './writer-loss-business-reconciliation.mjs';
import {inspectRecoveryFinancialControls} from './writer-loss-financial-reconciliation.mjs';
import {inspectRecoveryStockPayables} from './writer-loss-stock-payables.mjs';
import {inspectRecoveryPartnerPayroll} from './writer-loss-partner-payroll.mjs';
import {inspectRecoveryPartnerControls} from './writer-loss-partner-controls.mjs';
import {inspectRecoveryImportControls} from './writer-loss-import-controls.mjs';

const checks=[
 ['business','structural-checks-matched',inspectRecoveryBusinessRecords],
 ['financial','selected-controls-matched',inspectRecoveryFinancialControls],
 ['stockPayables','estimates-review-required',inspectRecoveryStockPayables],
 ['partnerPayroll','selected-links-matched',inspectRecoveryPartnerPayroll],
 ['partner','selected-partner-balances-matched',inspectRecoveryPartnerControls],
 ['imports','selected-import-balances-matched',inspectRecoveryImportControls]
];
export function classifyReconciliation(state,matched){
 if(state==='no-coverage')return 'no-coverage';
 if(state===matched)return state==='estimates-review-required'?'estimate-review':'selected-checks-match';
 if(typeof state==='string'&&(state.endsWith('unavailable')||state.endsWith('failed')))return 'unavailable';
 return 'review-required';
}
// Fixed categories only. No raw rows, identifiers, monetary values or
// exception text leave the snapshot. These never feed the approval decision.
export function reviewHintsFor(key,result){
 if(result?.startupAllowed!==false||result.recoveryAllowed!==false||
    !result.state?.endsWith('-review-required'))return [];
 const hints=[];
 const add=(count,code)=>{if(Number.isSafeInteger(count)&&count>0)hints.push(code);};
 const counts=result.counts;
 if(key==='financial'){
  add(counts?.mismatch,'balance-difference');
  add(counts?.['posting-disabled'],'posting-off');
  add(counts?.unmapped,'mapping-missing');
  add(counts?.['mapping-review'],'mapping-invalid');
 }else if(key==='inventory'){
  add(result.invalidProducts,'product-data');
  add(result.shopsWithDifferences,'valuation-difference');
  add(result.shopsWithoutValidMapping,'inventory-setup');
 }else if(key==='partner'||key==='imports'){
  add(counts?.['balance-difference'],'balance-difference');
  add(counts?.['posting-disabled'],'posting-off');
  add(counts?.unmapped,'mapping-missing');
  add(counts?.['mapping-review'],'mapping-invalid');
  add(counts?.['unknown-partner'],'partner-link');
  add(counts?.['entry-review'],'journal-entry');
  add(counts?.['evidence-review'],'import-documents');
 }else if(key==='payroll'){
  for(const field of ['salary','advances','epf','etf'])add(result.shopsWithExceptions?.[field],field);
 }
 return hints;
}
// Diagnostic only. A recorded invoice cannot identify an unrecorded attempt.
// Keep IDs, amounts and request contents inside the read-only snapshot.
export const recentInvoiceSql = `
WITH latest AS (
 SELECT id,shop_id,total,status,payment_status,payment_method,refunded_at,created_at
 FROM sales_transactions ORDER BY created_at DESC NULLS FIRST LIMIT 2
), candidate AS (
 SELECT * FROM latest ORDER BY created_at DESC NULLS FIRST LIMIT 1
), payments AS (
 SELECT m.* FROM ars_financial_movements m JOIN candidate c
 ON m.id='invoice-in-' || c.id OR (m.source_id=c.id AND m.movement_kind='Invoice Payment')
)
SELECT CASE
 WHEN NOT EXISTS (SELECT 1 FROM candidate) THEN 'empty'
 WHEN c.created_at IS NULL OR (SELECT count(*) FROM latest WHERE created_at=c.created_at)>1
   OR EXISTS (SELECT 1 FROM sales_transactions WHERE shop_id IS NULL OR shop_id<>c.shop_id)
   THEN 'ambiguous'
 WHEN (trim(c.shop_id)<>'' AND trim(c.id)<>'' AND c.status='Completed' AND c.refunded_at IS NULL
   AND c.payment_status='PAID' AND c.payment_method IN ('Cash','Bank Transfer')
   AND c.total>0 AND c.total<=9999999999.99) IS NOT TRUE THEN 'manual'
 WHEN NOT EXISTS (SELECT 1 FROM ars_invoice_requests r WHERE r.id=c.id AND r.shop_id=c.shop_id
   AND trim(r.fingerprint)<>'') THEN 'request-missing'
 WHEN NOT EXISTS (SELECT 1 FROM payments) THEN 'payment-missing'
 WHEN (SELECT count(*) FROM payments)=1 AND EXISTS (
   SELECT 1 FROM payments p JOIN ars_financial_accounts a ON a.id=p.account_id AND a.shop_id=p.shop_id
   WHERE p.shop_id=c.shop_id AND p.source_id=c.id AND p.id='invoice-in-' || c.id
     AND p.movement_kind='Invoice Payment' AND p.amount=c.total
     AND a.kind=CASE WHEN c.payment_method='Cash' THEN 'Office Cash' ELSE 'Bank' END
 ) THEN 'linked'
 ELSE 'payment-review' END AS hint
FROM (SELECT 1 AS anchor) seed LEFT JOIN candidate c ON TRUE`;

export async function inspectRecoveryReconciliation(client,expected,includeReviewHints=false){
 const reviewHints={},results={};
 const names=[...checks.map(x=>x[0]),'payroll','inventory'];
 const sections=Object.fromEntries(names.map(key=>[key,'unavailable']));
 const blocked={accountingVerified:false,startupAllowed:false,recoveryAllowed:false};
 let begun=false;
 try{
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;
  await client.query("SET LOCAL statement_timeout='10000ms'");
  await client.query("SET LOCAL lock_timeout='2000ms'");
  const identity=await client.query("SELECT current_database() AS database,system_identifier::text AS system_identifier,(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS database_oid,current_setting('transaction_read_only')='on' AS read_only,current_setting('transaction_isolation')='repeatable read' AS snapshot FROM pg_control_system()");
  const a=identity.rows[0];
  if(identity.rows.length!==1||a.database!==expected?.database||a.system_identifier!==expected?.systemIdentifier||a.database_oid!==expected?.databaseOid||a.read_only!==true||a.snapshot!==true)throw Error('Identity mismatch.');
  let advanced;
  try{advanced=await import('../dist/recovery-advanced-controls.mjs');}catch{}
  const all=[...checks,['payroll','payroll-controls-matched',advanced?.inspectRecoveryPayrollControls],['inventory','recorded-inventory-estimates-match',advanced?.inspectRecoveryInventory]];
  for(const [key,matched,inspect] of all){
   if(typeof inspect!=='function')continue;
   await client.query('SAVEPOINT recovery_section');
   try{
    const r=await inspect(client,expected,true);
    if(r.startupAllowed===false&&r.recoveryAllowed===false){
     results[key]=r;
     sections[key]=classifyReconciliation(r.state,matched);
     if(includeReviewHints===true&&sections[key]==='review-required'){
      reviewHints[key]=reviewHintsFor(key,r);
     }
     if(key==='inventory'&&sections[key]==='selected-checks-match')sections[key]='estimate-review';
    }
   }catch{
    sections[key]='unavailable';
    await client.query('ROLLBACK TO SAVEPOINT recovery_section');
   }
   await client.query('RELEASE SAVEPOINT recovery_section');
  }
  if(includeReviewHints===true){
   reviewHints.recentInvoice='unavailable';
   await client.query('SAVEPOINT recovery_recent_invoice');
   try{
    const {rows}=await client.query(recentInvoiceSql);
    if(rows.length===1&&['empty','ambiguous','manual','request-missing','payment-missing','payment-review','linked'].includes(rows[0].hint)){
     reviewHints.recentInvoice=rows[0].hint;
    }
   }catch{
    await client.query('ROLLBACK TO SAVEPOINT recovery_recent_invoice');
   }
   await client.query('RELEASE SAVEPOINT recovery_recent_invoice');
  }
  const credit=await reviewCredit(client,sections,results.financial,results.inventory);
  if(credit){
   Object.assign(sections,credit);
   if(includeReviewHints===true)reviewHints.recentInvoice='credit-linked';
  }else if(includeReviewHints!==true||reviewHints.recentInvoice==='empty'){
   const setup=await reviewSetup(client,sections,results.financial,results.inventory,results.stockPayables);
   if(setup)Object.assign(sections,setup);
  }
  await client.query('ROLLBACK');begun=false;
  return {sections,...(includeReviewHints===true?{reviewHints}:{}),consistentAcrossSections:true,allSectionsAvailable:Object.values(sections).every(s=>s!=='unavailable'),...blocked};
 }catch{return {sections:Object.fromEntries(names.map(key=>[key,'unavailable'])),consistentAcrossSections:false,allSectionsAvailable:false,...blocked};}
 finally{if(begun)await client.query('ROLLBACK').catch(()=>{});}
}
