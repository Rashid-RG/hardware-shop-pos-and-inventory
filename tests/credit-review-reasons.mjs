// Diagnostics for a known single sale. Fixed labels only, no row contents.
// The real predicate remains authoritative. This helper grants no permissions.
export function creditDetails(creditSql){
 const end=creditSql.indexOf('\nSELECT\n ');
 const idle=[...creditSql.matchAll(/NOT EXISTS \(SELECT 1 FROM ([a-z_]+)\)/g)].map(x=>x[1]);
 if(end<0||idle.length!==29||new Set(idle).size!==idle.length)throw Error('Unexpected review query');
 const fields=new Map();
 const add=(label,condition)=>fields.set(label,condition);
 const all=(from,condition)=>'NOT EXISTS (SELECT 1 FROM '+from+' WHERE ('+condition+') IS NOT TRUE)';
 const sale=condition=>all('sales_transactions t',condition);
 const line=condition=>all('items i',condition);
 const stock=condition=>all('logs l',condition);
 for(const table of idle)add('Records present - '+table.replace(/^ars_/,'').replaceAll('_',' '),
   'NOT EXISTS (SELECT 1 FROM '+table+')');
 add('Single invoice','(SELECT count(*) FROM sales_transactions)=1');
 add('Item count','(SELECT count(*) FROM lines) BETWEEN 1 AND 1000');
 add('Single due date','(SELECT count(*) FROM ars_invoice_due_dates)=1');
 add('Single checkout request','(SELECT count(*) FROM ars_invoice_requests)=1');
 add('Customer and shop link',sale('EXISTS (SELECT 1 FROM customers c WHERE c.id=t.customer_id AND c.shop_id=t.shop_id)'));
 add('Customer balance vs invoice',sale('EXISTS (SELECT 1 FROM customers c WHERE c.id=t.customer_id AND c.shop_id=t.shop_id AND c.credit_balance=t.total)'));
 add('Request and shop link',sale('EXISTS (SELECT 1 FROM ars_invoice_requests r WHERE r.id=t.id AND r.shop_id=t.shop_id)'));
 add('Checkout fingerprint',all('ars_invoice_requests r',"trim(r.fingerprint)<>''"));
 add('Due date and shop link',sale('EXISTS (SELECT 1 FROM ars_invoice_due_dates d WHERE d.invoice_id=t.id AND d.shop_id=t.shop_id)'));
 add('Due date vs sale day',sale("EXISTS (SELECT 1 FROM ars_invoice_due_dates d WHERE d.invoice_id=t.id AND d.shop_id=t.shop_id AND isfinite(d.due_date::date) AND d.due_date::date >= (t.date AT TIME ZONE 'Asia/Colombo')::date)"));
 add('Invoice identifiers',sale("trim(t.id)<>'' AND trim(t.shop_id)<>'' AND trim(t.invoice_number)<>''"));
 add('Creation time',sale('t.created_at IS NOT NULL'));
 add('Completed credit status',sale("t.status='Completed' AND t.refunded_at IS NULL AND t.payment_status='CREDIT SALE' AND t.payment_method='Credit Account'"));
 add('Cash received must be zero',sale('coalesce(t.cash_received,0)=0'));
 add('Change due must be zero',sale('coalesce(t.change_due,0)=0'));
 add('Invoice range',sale('t.total BETWEEN 0.01 AND 9999999999.99'));
 add('Subtotal vs gross line prices',sale('t.subtotal=(SELECT sum(selling_price::numeric*quantity) FROM lines)'));
 add('Tax must be nonnegative',sale('t.tax>=0'));
 add('Invoice discount outside rule',sale('t.discount_amount=0'));
 add('Total vs subtotal plus tax',sale('t.total=t.subtotal+t.tax'));
 add('Item invoice link',line('i.invoice_ok'));
 add('Item product and shop link',line("trim(i.linked_id)<>''"));
 add('Positive quantity',line('i.quantity>0'));
 add('Nonnegative price',line('i.selling_price>=0'));
 add('Item discount rate outside rule',line('i.discount=0'));
 add('Item discount amount outside rule',line('i.discount_amount=0'));
 add('Item variant outside rule',line('i.variant_id IS NULL'));
 add('Product variants outside rule',line("coalesce(i.variants_json,'[]'::jsonb)='[]'::jsonb"));
 add('Base quantity range',line('i.base_qty BETWEEN 1 AND 2147483647'));
 add('Unit ID saved',line("i.standard OR trim(i.selling_unit_id)<>''"));
 add('Unit label saved',line("i.standard OR trim(i.selling_unit_label)<>''"));
 add('Unit factor saved',line('i.standard OR i.base_units_per_sale_unit>0'));
 add('Unit ID unique on product',line('i.standard OR (i.n=1 AND i.id_ok)'));
 add('Unit label vs product',line('i.standard OR i.label_ok'));
 add('Unit factor vs product',line('i.standard OR i.factor_ok'));
 add('Missing expected deduction','NOT EXISTS (TABLE expected EXCEPT ALL TABLE actual)');
 add('Unexpected checkout deduction','NOT EXISTS (TABLE actual EXCEPT ALL TABLE expected)');
 add('Checkout row count','(SELECT count(*) FROM actual)=(SELECT count(*) FROM expected)');
 add('Checkout invoice references','NOT EXISTS (SELECT reference_id FROM actual EXCEPT ALL SELECT reference_id FROM expected)');
 add('Checkout products and shops','NOT EXISTS (SELECT shop_id,product_id FROM actual EXCEPT ALL SELECT shop_id,product_id FROM expected)');
 add('Stock log product link',stock('l.linked_id IS NOT NULL'));
 add('Other stock movement type',stock("l.type IN ('Stock Out','Stock In')"));
 add('Other stock-out reason',stock("l.type<>'Stock Out' OR l.reason='Invoice Sale Checkout'"));
 add('Other stock-in reason',stock("l.type<>'Stock In' OR l.reason='Initial Product Registration Intake'"));
 add('Stock movement sign',stock("CASE WHEN l.type='Stock Out' THEN l.quantity<0 ELSE l.quantity>0 END"));
 add('Stock-out reference',stock("l.type<>'Stock Out' OR l.reference_id IS NOT NULL"));
 add('Opening stock reference',stock("l.type<>'Stock In' OR l.reference_id IS NULL"));
 add('Opening stock ID',stock("l.type<>'Stock In' OR l.id='initial-stock-'||l.linked_id"));
 add('Product totals vs logs',all('products p LEFT JOIN movements m ON m.product_id=p.id AND m.shop_id=p.shop_id','p.quantity IS NOT DISTINCT FROM coalesce(m.balance,0)'));
 add('Nonnegative stock',all('products p','p.quantity>=0'));
 add('Customer shop scope',sale('NOT EXISTS (SELECT 1 FROM customers x WHERE x.shop_id IS DISTINCT FROM t.shop_id)'));
 add('Other customer balances',sale('NOT EXISTS (SELECT 1 FROM customers x WHERE x.id<>t.customer_id AND x.credit_balance IS DISTINCT FROM 0)'));
 add('Product shop scope',sale('NOT EXISTS (SELECT 1 FROM products x WHERE x.shop_id IS DISTINCT FROM t.shop_id)'));
 add('Account shop scope',sale('NOT EXISTS (SELECT 1 FROM ars_financial_accounts x WHERE x.shop_id IS DISTINCT FROM t.shop_id)'));
 const labels=[...fields.keys()];
 const sql=creditSql.slice(0,end)+`, logs AS (
 SELECT l.*,p.id AS linked_id FROM stock_logs l LEFT JOIN products p ON p.id=l.product_id AND p.shop_id=l.shop_id
), items AS (
 SELECT i.*,p.id AS linked_id,p.variants_json,t.id IS NOT NULL AS invoice_ok,
   (p.shared_stock_units IS NULL AND i.selling_unit_id IS NULL AND i.selling_unit_label IS NULL AND i.base_units_per_sale_unit IS NULL) AS standard,
   unit_checks.*
 FROM lines i LEFT JOIN sales_transactions t ON t.id=i.transaction_id
 LEFT JOIN products p ON p.id=i.product_id AND p.shop_id=t.shop_id
 CROSS JOIN LATERAL (
  SELECT count(*) AS n,bool_and(u->'id'=to_jsonb(i.selling_unit_id)) AS id_ok,
    bool_and(u->'label'=to_jsonb(i.selling_unit_label)) AS label_ok,
    bool_and(u->'baseUnits'=to_jsonb(i.base_units_per_sale_unit)) AS factor_ok
  FROM jsonb_array_elements(p.shared_stock_units->'units') u WHERE u->>'id'=i.selling_unit_id
 ) unit_checks
)
SELECT `+[...fields.values()].map((expr,i)=>'('+expr+') IS TRUE AS f'+i).join(',\n');
 const read=rows=>{
  if(rows.length!==1||Object.keys(rows[0]).length!==labels.length||
     labels.some((_,i)=>typeof rows[0]['f'+i]!=='boolean'))throw Error('Incomplete details');
  return labels.filter((_,i)=>!rows[0]['f'+i]);
 };
 return {sql,read,labels};
}

export function controlDetails(s,f,v){
 const failed=[];
 const check=(label,ok)=>{if(!ok)failed.push(label);};
 const states={business:'selected-checks-match',stockPayables:'estimate-review',partnerPayroll:'selected-checks-match',
  financial:'review-required',inventory:'review-required',partner:'no-coverage',imports:'no-coverage',payroll:'no-coverage'};
 for(const [k,state] of Object.entries(states))check('Review category - '+k,s[k]===state);
 check('Financial review status',f?.state==='control-review-required');
 check('Financial control count',Number.isSafeInteger(f?.compared)&&f.compared>=2);
 check('Posting status',f?.counts?.['posting-disabled']===f?.compared);
 for(const k of ['matched','mismatch','unmapped','mapping-review'])check('Financial controls - '+k,f?.counts?.[k]===0);
 check('Inventory review status',v?.state==='inventory-review-required');
 check('Inspected products',Number.isSafeInteger(v?.productsInspected)&&v.productsInspected>=1);
 check('Product validation',v?.invalidProducts===0);
 check('Inventory valuation differences',v?.shopsWithDifferences===0);
 check('Inventory account mapping',v?.shopsWithoutValidMapping===1);
 check('Inventory estimate coverage',v?.shopsWithMatchingEstimate===0);
 return failed;
}
