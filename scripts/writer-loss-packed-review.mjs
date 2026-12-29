// Observation only. Never replace the approval profiles with a stock or credit comparison.
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat, readFile, readdir, realpath} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {verifyBackup} from './verify-backup.mjs';
import {inspectWriterLoss,inspectReviewEntry} from './writer-loss-inspection.mjs';
import {inspectRecoveryDatabase} from './writer-loss-database-inspection.mjs';
import {fingerprintPublicTables} from './uninstall-table-fingerprints.mjs';

// One shop. Each invoice is entirely unpaid, with one checkout and due date.
// Compare stock as a multiset so repeated products cannot reuse an issue. Group credit by customer, never just by shop.
// Require the recorded pack conversion to agree with the current product.
// A changed catalog, opening debt, mixed payments or returns require investigation.
const excluded=[
 'ars_financial_movements','customer_credit_payments','ars_customer_cheques','ars_customer_cheque_events',
 'ars_supplier_cheques','ars_supplier_cheque_events','ars_historical_receivable_activations',
 'ars_historical_receivable_payments','ars_gl_sales_returns','ars_gl_sales_return_lines',
 'ars_gl_sales_return_refunds','ars_gl_customer_advances','ars_invoice_cost_corrections',
 'ars_gl_cutover','ars_gl_account_mappings','ars_gl_journals','ars_gl_lines','ars_editable_invoice_drafts',
 'ars_business_partners','ars_partner_capital_entries','ars_gl_import_obligations',
 'ars_gl_import_receipt_allocations','ars_gl_import_settlements','ars_gl_import_obligation_reviews',
 'ars_gl_payroll_accruals','ars_gl_employee_advance_disbursements','ars_gl_employee_advance_recoveries',
 'ars_gl_salary_payments','ars_gl_statutory_settlements'
];
export const packedCreditSql=`WITH sales AS (
 SELECT * FROM public.sales_transactions
), lines AS (
 SELECT t.id,t.shop_id,i.product_id,i.quantity AS units,i.base_units_per_sale_unit AS factor,
        i.selling_price,i.selling_unit_id,i.variant_id,i.discount,i.discount_amount AS line_discount
 FROM public.sales_transaction_items i LEFT JOIN sales t ON t.id=i.transaction_id
), expected_issues AS (
 SELECT id,shop_id,product_id,-(units::numeric*coalesce(factor,1)) AS quantity FROM lines
), actual_issues AS (
 SELECT reference_id,shop_id,product_id,quantity FROM public.stock_logs
 WHERE type='Stock Out' AND reason='Invoice Sale Checkout'
), history AS (
 SELECT shop_id, customer_id, sum(total) AS outstanding FROM sales GROUP BY shop_id,customer_id
), latest AS (
 SELECT * FROM sales ORDER BY created_at DESC NULLS FIRST LIMIT 1
)
SELECT current_setting('transaction_read_only')='on'
 AND current_setting('transaction_isolation')='repeatable read' AS protected_snapshot,
 ${excluded.map(t=>'NOT EXISTS (SELECT 1 FROM public.'+t+')').join('\n AND ')}
 AND (SELECT count(DISTINCT shop_id)=1 AND count(*)=count(DISTINCT id)
      AND count(*)=count(DISTINCT invoice_number) FROM sales)
 AND (SELECT count(*) FROM sales WHERE created_at=(SELECT created_at FROM latest))=1
 AND EXISTS (SELECT 1 FROM latest t JOIN lines i ON i.id=t.id WHERE i.factor>1)
 AND NOT EXISTS ((TABLE expected_issues EXCEPT ALL TABLE actual_issues)
                 UNION ALL (TABLE actual_issues EXCEPT ALL TABLE expected_issues))
 AND NOT EXISTS (SELECT 1 FROM public.stock_logs l
   WHERE (l.type='Stock Out' OR l.reason='Invoice Sale Checkout' OR EXISTS (SELECT 1 FROM sales WHERE id=l.reference_id))
     AND (l.type='Stock Out' AND l.reason='Invoice Sale Checkout') IS NOT TRUE)
 AND NOT EXISTS (
   SELECT 1 FROM lines t
   LEFT JOIN public.products p ON p.id=t.product_id AND p.shop_id=t.shop_id
   WHERE (t.id IS NOT NULL AND trim(p.id)<>'' AND t.selling_price>0
     AND t.variant_id IS NULL AND t.units>0 AND t.discount=0 AND t.line_discount=0
     AND ((t.selling_unit_id IS NULL AND t.factor IS NULL AND p.shared_stock_units IS NULL)
       OR (trim(t.selling_unit_id)<>'' AND t.factor>0 AND
         (SELECT count(*)=1 AND bool_and((unit->>'baseUnits') IS NOT DISTINCT FROM t.factor::text)
          FROM jsonb_array_elements(p.shared_stock_units->'units') cfg(unit) WHERE unit->>'id'=t.selling_unit_id)))
   ) IS NOT TRUE
 )
 AND NOT EXISTS (
   SELECT 1 FROM sales t
   LEFT JOIN public.customers c ON c.id=t.customer_id AND c.shop_id=t.shop_id
   WHERE (trim(t.id)<>'' AND trim(t.shop_id)<>'' AND trim(t.invoice_number)<>'' AND isfinite(t.created_at)
     AND isfinite(t.date) AND trim(c.id)<>'' AND t.status='Completed' AND t.refunded_at IS NULL
     AND t.payment_method='Credit Account' AND t.payment_status='CREDIT SALE'
     AND coalesce(t.cash_received,0)=0 AND coalesce(t.change_due,0)=0
     AND t.total BETWEEN 0.01 AND 9999999999.99 AND t.subtotal=t.total AND t.tax=0 AND t.discount_amount=0
     AND t.total=(SELECT sum(i.units*i.selling_price) FROM lines i WHERE i.id=t.id)
     AND (SELECT count(*) FROM public.ars_invoice_requests r WHERE r.id=t.id AND r.shop_id=t.shop_id AND trim(r.fingerprint)<>'')=1
     AND (SELECT count(*) FROM public.ars_invoice_due_dates d WHERE d.invoice_id=t.id AND d.shop_id=t.shop_id
          AND isfinite(d.due_date::date) AND d.due_date::date >= (t.date AT TIME ZONE 'Asia/Colombo')::date)=1
   ) IS NOT TRUE
 )
 AND (SELECT count(*) FROM sales)=(SELECT count(*) FROM public.ars_invoice_requests)
 AND (SELECT count(*) FROM sales)=(SELECT count(*) FROM public.ars_invoice_due_dates)
 AND NOT EXISTS (SELECT 1 FROM public.customers c LEFT JOIN history h ON h.customer_id=c.id AND h.shop_id=c.shop_id
     WHERE c.shop_id IS DISTINCT FROM (SELECT shop_id FROM latest) OR c.credit_balance IS DISTINCT FROM coalesce(h.outstanding,0))
 AND NOT EXISTS (SELECT 1 FROM public.products p WHERE p.shop_id IS DISTINCT FROM (SELECT shop_id FROM latest)
     OR (p.quantity>=0) IS NOT TRUE)
 AS linked,
 NOT EXISTS (SELECT 1 FROM public.products p WHERE p.quantity IS DISTINCT FROM
    (SELECT coalesce(sum(l.quantity),0) FROM public.stock_logs l WHERE l.product_id=p.id AND l.shop_id=p.shop_id))
 AND NOT EXISTS (SELECT 1 FROM public.stock_logs l WHERE l.quantity IS NULL OR NOT EXISTS
    (SELECT 1 FROM public.products p WHERE p.id=l.product_id AND p.shop_id=l.shop_id))
 AS quantities`;

const digest=data=>createHash('sha256').update(data).digest('hex');
const check=ok=>{if(!ok)throw Error('Packed credit comparison incomplete.');};
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
async function plain(path,directory=false){
 const st=await lstat(path);
 check(same(await realpath(path),path) && (directory?st.isDirectory():st.isFile()&&st.nlink===1));
 return st;
}
async function record(path){
 check((await plain(path)).size<=8192);
 const data=await readFile(path);
 check(data.length<=8192);
 return JSON.parse(data);
}
export async function retainedPackedReceipt(root,incident){
 return readReceipt(root,incident,false);
}
// Only absence permits backup creation. A corrupt or duplicate receipt
// is never replaced or silently ignored.
export async function needsOwnerBackup(root,incident){
 return (await readReceipt(root,incident,true))===null;
}
async function readReceipt(root,incident,allowMissing){
 await plain(root,true);
 const marker=await inspectWriterLoss(root);
 check(marker.state==='reconciliation-required' && marker.incidentDigest===incident.incidentDigest &&
       (await inspectReviewEntry(root,marker))==='new');
 const m=await record(join(root,'.ars-writer-loss.json'));
 check(m.reason==='writer-lease-lost' && m.pid===marker.pid);
 const d=await record(join(root,'.ars-writer-drain.json'));
 check(d.schema===1 && d.kind==='incident-session-drained' && d.incidentDigest===marker.incidentDigest &&
       d.pid===marker.pid && d.poolDrained===true && d.writerSessionClosed===true && d.ordinaryShutdownVerified===false &&
       d.startupAllowed===false && d.recoveryAllowed===false);
 const dir=join(root,'recovery-backup-tests');
 if(allowMissing){
  try{await lstat(dir);}catch(error){if(error.code==='ENOENT')return null;throw error;}
 }
 await plain(dir,true);
 const entries=await readdir(dir);
 check(entries.length<=512);
 const matches=[];
 for(const name of entries){
  if(!/^[a-f0-9-]{36}\.json$/.test(name))continue;
  const r=await record(join(dir,name));
  if(r.incidentDigest===marker.incidentDigest && r.state==='fresh-incident-backup-verified')matches.push(r);
 }
 if(allowMissing&&matches.length===0&&entries.length<512)return null;
 check(matches.length===1);
 const r=matches[0];
 check(r.schema===1 && r.observationOnly===true && r.liveRestorePerformed===false && r.accountingVerified===false &&
       r.startupAllowed===false && r.recoveryAllowed===false && Number.isSafeInteger(r.tableCount) && r.tableCount>0 &&
       Date.parse(r.recordedAt)>=Date.parse(marker.recordedAt) && Date.parse(r.recordedAt)<=Date.now() &&
       /^[a-f0-9]{64}$/.test(r.tableSetDigest) && /^[a-f0-9]{64}$/.test(r.archiveSha256) &&
       typeof r.archive==='string' && /^ars-[A-Za-z0-9_-]+-with-uploads\.dump$/.test(r.archive));
 const folder=join(root,'backups');
 await plain(folder,true);
 const archive=join(folder,r.archive);
 await plain(archive);
 await verifyBackup(archive);
 const hash=createHash('sha256');
 for await(const chunk of createReadStream(archive))hash.update(chunk);
 check(hash.digest('hex')===r.archiveSha256);
 return r;
}

async function quiet(client,expected){
 const state=await inspectRecoveryDatabase(client,expected);
 check(state.state==='no-activity-observed' && state.identityMatched===true);
}

// Run on a dedicated diagnostics connection, outside other transactions. Every
// result is only a hint. No exception here may promote a review or authorize POS.
export async function comparePackedCredit(client,runtime,incident,expected){
 const root=resolve(runtime);
 let inTransaction=false;
 try{
  const before=await retainedPackedReceipt(root,incident);
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  inTransaction=true;
  await client.query("SET LOCAL statement_timeout='10s'");
  await client.query("SET LOCAL lock_timeout='2s'");
  await client.query("SET LOCAL search_path=pg_catalog");
  await quiet(client,expected);
  const {rows}=await client.query(packedCreditSql);
  check(rows.length===1 && rows[0].protected_snapshot===true && rows[0].linked===true && rows[0].quantities===true);
  const tables=Object.entries(await fingerprintPublicTables(client)).sort(([a],[b])=>a<b?-1:a>b?1:0);
  check(before.tableCount===tables.length && before.tableSetDigest===digest(JSON.stringify(tables)));
  await client.query('ROLLBACK');
  inTransaction=false;
  check(JSON.stringify(before)===JSON.stringify(await retainedPackedReceipt(root,incident)));
  await client.query('BEGIN READ ONLY');
  inTransaction=true;
  await quiet(client,expected);
  return 'packed-credit-compared';
 }catch{return 'unconfirmed';}
 finally{if(inTransaction)await client.query('ROLLBACK');}
}

export function packedCandidate(r){
 const required={
  business:'selected-checks-match', financial:'review-required', inventory:'review-required',
  stockPayables:'estimate-review',partnerPayroll:'selected-checks-match',
  partner:'no-coverage',imports:'no-coverage',payroll:'no-coverage'
 };
 const h=r?.reviewHints;
 return r?.allSectionsAvailable===true && r.consistentAcrossSections===true &&
    r.accountingVerified===false && r.startupAllowed===false && r.recoveryAllowed===false &&
    h?.recentInvoice==='manual' && h.financial?.length===1 && h.financial[0]==='posting-off' &&
    h.inventory?.length===1 && h.inventory[0]==='inventory-setup' &&
    Object.keys(r.sections??{}).length===8 && Object.entries(required).every(([k,v])=>r.sections[k]===v);
}
