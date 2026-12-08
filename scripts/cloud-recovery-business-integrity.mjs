// Fixed, read-only observations on a disposable database. These do not
// establish accounting completeness, stock valuation or production readiness.
const digits=v=>typeof v==='string'&&/^\d+$/.test(v);
const zero=v=>digits(v)&&BigInt(v)===0n;
export async function inspectCloudRecoveryBusinessIntegrity(query,validatePackaging){
 if(typeof query!=='function'||typeof validatePackaging!=='function')throw Error('Recovery validation unavailable.');
 const one=async sql=>{const rows=await query(sql);if(!Array.isArray(rows)||rows.length!==1)throw Error('Invalid isolated observation.');return rows[0];};
 const schema=await one("SELECT to_regclass('public.ars_packaging_drafts') IS NOT NULL AS drafts, EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='products' AND column_name='shared_stock_units') AS products, (SELECT count(*)=3 FROM information_schema.columns WHERE table_schema='public' AND table_name='sales_transaction_items' AND column_name IN ('selling_unit_id','selling_unit_label','base_units_per_sale_unit')) AS sales, (SELECT count(*)=3 FROM information_schema.columns WHERE table_schema='public' AND table_name='purchase_order_items' AND column_name IN ('selling_unit_id','selling_unit_label','base_units_per_purchase_unit')) AS purchases, to_regclass('public.ars_gl_journals') IS NOT NULL AND to_regclass('public.ars_gl_lines') IS NOT NULL AS ledger");
 if(['drafts','products','sales','purchases','ledger'].some(k=>typeof schema[k]!=='boolean'))throw Error('Invalid isolated schema observation.');
 let packaging={status:'schema-incomplete'},accounting={status:'schema-incomplete'};
 if(schema.drafts&&schema.products&&schema.sales&&schema.purchases){
  const metrics=await one("SELECT (SELECT count(*)::text FROM public.products WHERE quantity<0) AS \"negativeStock\", (SELECT count(*)::text FROM public.sales_transaction_items WHERE (selling_unit_id IS NOT NULL OR selling_unit_label IS NOT NULL OR base_units_per_sale_unit IS NOT NULL) AND (selling_unit_id IS NULL OR selling_unit_label IS NULL OR base_units_per_sale_unit IS NULL OR base_units_per_sale_unit<=0)) AS \"invalidSaleSnapshots\", (SELECT count(*)::text FROM public.purchase_order_items WHERE (selling_unit_id IS NOT NULL OR selling_unit_label IS NOT NULL OR base_units_per_purchase_unit IS NOT NULL) AND (selling_unit_id IS NULL OR selling_unit_label IS NULL OR base_units_per_purchase_unit IS NULL OR base_units_per_purchase_unit<=0)) AS \"invalidPurchaseSnapshots\", (SELECT count(*)::text FROM public.products WHERE shared_stock_units IS NOT NULL AND variants_json IS NOT NULL AND variants_json<>'[]'::jsonb) AS \"mixedStockModes\"");
  if(!['negativeStock','invalidSaleSnapshots','invalidPurchaseSnapshots','mixedStockModes'].every(k=>digits(metrics[k])))throw Error('Invalid stock observation.');
  let invalidConfigurations=0,checked=0;
  // Bounded pages; no customer details or product records leave this worker.
  // A very large or malformed archive may require an offline support review.
  for(let offset=0;;offset+=100){
   if(offset>=100000)throw Error('Packaging review limit reached.');
   const rows=await query("SELECT configuration FROM (SELECT 'active' AS kind,id AS key,shared_stock_units AS configuration FROM public.products WHERE shared_stock_units IS NOT NULL UNION ALL SELECT 'draft' AS kind,product_id AS key,configuration FROM public.ars_packaging_drafts) c ORDER BY kind,key COLLATE \"C\" LIMIT 100 OFFSET "+offset);
   if(!Array.isArray(rows)||rows.length>100)throw Error('Invalid packaging observation.');
   for(const row of rows){checked++;try{validatePackaging(row.configuration);}catch{invalidConfigurations++;}}
   if(rows.length<100)break;
  }
  packaging={status:invalidConfigurations===0&&Object.values(metrics).every(zero)?'structural-check-passed':'invalid',...metrics,invalidConfigurations,checkedConfigurations:checked};
 }
 if(schema.ledger){
  const metrics=await one("SELECT (SELECT count(*)::text FROM public.ars_gl_journals) AS journals, (SELECT count(*)::text FROM (SELECT j.shop_id,j.id FROM public.ars_gl_journals j LEFT JOIN public.ars_gl_lines l ON l.shop_id=j.shop_id AND l.journal_id=j.id GROUP BY j.shop_id,j.id HAVING count(l.journal_id)<2 OR COALESCE(sum(l.debit),0)<>COALESCE(sum(l.credit),0)) bad) AS \"unbalancedJournals\", (SELECT count(*)::text FROM public.ars_gl_lines l WHERE NOT EXISTS(SELECT 1 FROM public.ars_gl_journals j WHERE j.shop_id=l.shop_id AND j.id=l.journal_id)) AS \"orphanLines\"");
  if(!['journals','unbalancedJournals','orphanLines'].every(k=>digits(metrics[k])))throw Error('Invalid journal observation.');
  accounting={status:zero(metrics.unbalancedJournals)&&zero(metrics.orphanLines)?'structural-check-passed':'invalid',...metrics};
 }
 return {packaging,accounting};
}
export function validRecoveryIntegrity(integrity){
 if(!integrity||!['schema-incomplete','structural-check-passed','invalid'].includes(integrity.packaging?.status)||!['schema-incomplete','structural-check-passed','invalid'].includes(integrity.accounting?.status))return false;
 const p=integrity.packaging,a=integrity.accounting;
 if(p.status!=='schema-incomplete'){
  if(!['negativeStock','invalidSaleSnapshots','invalidPurchaseSnapshots','mixedStockModes'].every(k=>digits(p[k]))||!Number.isSafeInteger(p.checkedConfigurations)||p.checkedConfigurations<0||!Number.isSafeInteger(p.invalidConfigurations)||p.invalidConfigurations<0||p.invalidConfigurations>p.checkedConfigurations)return false;
  const clean=p.invalidConfigurations===0&&['negativeStock','invalidSaleSnapshots','invalidPurchaseSnapshots','mixedStockModes'].every(k=>zero(p[k]));
  if(clean!==(p.status==='structural-check-passed'))return false;
 }
 if(a.status!=='schema-incomplete'){
  if(!['journals','unbalancedJournals','orphanLines'].every(k=>digits(a[k])))return false;
  if((zero(a.unbalancedJournals)&&zero(a.orphanLines))!==(a.status==='structural-check-passed'))return false;
 }
 return true;
}
