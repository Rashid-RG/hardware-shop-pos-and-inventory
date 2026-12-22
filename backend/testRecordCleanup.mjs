// Only the authenticated TEST controller may supply scope and transaction.
// No browser-supplied lists of IDs, table names or SQL predicates.
import {createHash,randomUUID} from 'node:crypto';
import {discardInvoiceDraft} from './invoiceDraftStore.mjs';

const marked = name => typeof name==='string' && /^(?:\[TEST\]|TEST)(?:[ _-]|$)/i.test(name.trim());
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const actions = {customer:'REMOVE',product:'REMOVE',draft:'DISCARD',invoice:'REFUND'};
const plainId = /^(cust|prod)-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export async function reviewTestRecords(c,scope) {
  const {shopId,ownerId,ownerCreatedAt}=scope;
  const prefix='sample-v1-'+createHash('sha256').update(shopId).digest('hex').slice(0,12)+'-';
  const candidates=[];
  function add(kind,id,label,summary,blocked,state) {
    const confirmation=actions[kind]+' '+id;
    candidates.push({kind,id,label,summary,blocked,confirmation,
      revision:digest([scope,kind,id,label,summary,blocked,state])});
  }
  const rows=async(sql,params=[shopId])=>(await c.query(sql,params)).rows;
  const customers=await rows("SELECT *, created_at::text AS stamp FROM customers WHERE shop_id=$1 AND id<>'cust-walkin' AND btrim(name) ~* '^(TEST|\\[TEST\\])([ _-]|$)' ORDER BY id");
  const products=await rows("SELECT *, created_at::text AS stamp FROM products WHERE shop_id=$1 AND btrim(name) ~* '^(TEST|\\[TEST\\])([ _-]|$)' ORDER BY id");
  const named=new Map(customers.filter(x=>marked(x.name)&&
    ((plainId.test(x.id)&&x.id.startsWith('cust-'))||['north','central'].some(k=>x.id===prefix+k))).map(x=>[x.id,x]));
  const stock=new Map(products.filter(x=>marked(x.name)&&
    ((plainId.test(x.id)&&x.id.startsWith('prod-'))||['TILE','BOLT','HINGE','DISC'].some(k=>x.id===prefix+k))).map(x=>[x.id,x]));
  if(!named.size&&!stock.size)return [];
  const drafts=await rows('SELECT * FROM ars_editable_invoice_drafts WHERE shop_id=$1');
  const quotes=await rows('SELECT customer_id,items FROM quotations WHERE shop_id=$1');
  // Protect operational references including newer accounting, cheque, return
  // and inventory modules. Keep independent email consent/verification history.
  const dependencies=await rows(`SELECT cols.table_name,cols.column_name FROM information_schema.columns cols
    JOIN information_schema.tables t USING(table_schema,table_name)
    WHERE cols.table_schema=current_schema() AND t.table_type='BASE TABLE'
    AND cols.column_name IN ('customer_id','product_id')`,[]);
  const used=new Set();
  for(const {table_name:table,column_name:column} of dependencies){
    if(table==='stock_logs'||['ars_customer_email_preferences','ars_customer_email_preference_events',
      'ars_customer_email_verification','ars_customer_email_preflight'].includes(table))continue;
    const ids=column==='customer_id'?[...named.keys()]:[...stock.keys()];
    if(!ids.length)continue;
    const quoted='"'+table.replaceAll('"','""')+'"';
    for(const row of await rows(`SELECT DISTINCT "${column}" AS id FROM ${quoted} WHERE "${column}"::text=ANY($1::text[])`,[ids]))used.add(row.id);
  }
  for(const {payload} of drafts){
    used.add(payload.customerId);
    for(const line of payload.lines)used.add(line.productId);
  }
  for(const q of quotes){
    used.add(q.customer_id);
    for(const id of stock.keys())if(JSON.stringify(q.items).includes(id))used.add(id);
  }
  const linked='Linked history or draft. Keep this record.';
  for(const x of named.values()){
    const [pref]=await rows('SELECT enabled,revision FROM ars_customer_email_preferences WHERE shop_id=$1 AND customer_id=$2',[shopId,x.id]);
    const blocked=used.has(x.id)?linked:[x.purchase_count,x.loyalty_balance,x.credit_balance].some(n=>n==null||Number(n)!==0)?
      'Purchases, points or a balance remain.':'';
    add('customer',x.id,x.name,'Remove contact and disable invoice permission. Consent audit retained.',blocked,[x,pref]);
  }
  for(const x of stock.values()){
    const logs=await rows('SELECT * FROM stock_logs WHERE product_id=$1 ORDER BY id',[x.id]);
    const initial=logs.length===1&&logs[0].shop_id===shopId&&logs[0].id==='initial-stock-'+x.id&&
      logs[0].type==='Stock In'&&logs[0].reason==='Initial Product Registration Intake'&&
      !logs[0].reference_id&&logs[0].quantity===x.quantity&&x.quantity>0;
    const blocked=used.has(x.id)?linked:x.shared_stock_units||x.variants_json?.length?
      'Variant or shared stock requires review.':(initial||(!logs.length&&x.quantity===0))?'':'Stock movement or quantity requires review.';
    add('product',x.id,x.name,x.sku+' · Remove '+x.quantity+' opening units. Intake retained in audit.',blocked,[x,logs]);
  }
  for(const d of drafts){
    if(d.owner_id!==ownerId||d.owner_created_at!==ownerCreatedAt)continue;
    const p=d.payload, customer=named.get(p.customerId);
    if(!customer&&!p.lines.some(l=>stock.has(l.productId)))continue;
    const safe=(!p.customerId||customer)&&(!p.customerName||marked(p.customerName))&&p.lines.every(l=>stock.has(l.productId));
    add('draft',d.revision,customer?.name||'Test product draft','Discard your saved invoice draft · '+p.lines.length+' lines',
      safe?'':'Includes non-test data.',d);
  }
  const bills=await rows(`SELECT t.*,jsonb_agg(to_jsonb(i) ORDER BY i.id) AS lines FROM sales_transactions t
    JOIN sales_transaction_items i ON i.transaction_id=t.id
    WHERE t.shop_id=$1 AND (t.customer_id=ANY($2::text[]) OR EXISTS
      (SELECT 1 FROM sales_transaction_items a WHERE a.transaction_id=t.id AND a.product_id=ANY($3::text[])))
    GROUP BY t.id ORDER BY t.date DESC`,[shopId,[...named.keys()],[...stock.keys()]]);
  for(const t of bills){
    const safe=named.has(t.customer_id)&&marked(t.customer_name)&&
      t.lines.every(l=>stock.has(l.product_id)&&marked(l.product_name));
    const blocked=t.status!=='Completed'?'History retained · '+t.status:!safe?'Requires a test customer and only test products.':
      t.payment_method!=='Cash'?'Use the normal payment review and refund workflow.':'';
    add('invoice',t.id,t.invoice_number+' · '+t.customer_name,
      'Rs. '+t.total+' · '+t.payment_method+' · Reverse recorded sale and restock. Keep invoice and journals.',blocked,t);
  }
  return candidates;
}

export async function applyTestRecord(c,scope,input,actor,retain,refund){
  const {shopId}=scope;
  const selected=(await reviewTestRecords(c,scope)).find(x=>x.kind===input.kind&&x.id===input.id);
  if(!selected||selected.blocked||selected.revision!==input.revision||
      input.confirmation!==selected.confirmation||input.reviewed!==true)throw Error('Review required');
  const {kind,id}=selected;
  const args=[shopId,id];
  let intake=null;
  if(kind==='draft'){
    if((await discardInvoiceDraft(c,scope,id)).state!=='discarded')throw Error('Draft changed');
  }else if(kind==='invoice'){
    await refund(c,id,shopId,actor);
  }else if(kind==='customer'){
    const pref=(await c.query('SELECT revision,enabled FROM ars_customer_email_preferences WHERE shop_id=$1 AND customer_id=$2 FOR UPDATE',args)).rows[0];
    if(pref){
      if(pref.enabled)await retain({shopId,customerId:id,preferenceRevision:pref.revision});
      await c.query(`INSERT INTO ars_customer_email_preference_events
        (revision,shop_id,customer_id,customer_created_at,email,enabled,kinds,overdue_days,evidence,actor)
        SELECT $3,shop_id,customer_id,customer_created_at,email,FALSE,'[]',overdue_days,'Test customer removed', $4
        FROM ars_customer_email_preferences WHERE shop_id=$1 AND customer_id=$2`,[...args,randomUUID(),actor]);
      await c.query('DELETE FROM ars_customer_email_preferences WHERE shop_id=$1 AND customer_id=$2',args);
    }
    if((await c.query('DELETE FROM customers WHERE shop_id=$1 AND id=$2',args)).rowCount!==1)throw Error('Customer changed');
  }else if(kind==='product'){
    intake=(await c.query("DELETE FROM stock_logs WHERE shop_id=$1 AND product_id=$2 AND id='initial-stock-'||$2 RETURNING *",args)).rows[0];
    if((await c.query('DELETE FROM products WHERE shop_id=$1 AND id=$2',args)).rowCount!==1)throw Error('Product changed');
  }else throw Error('Unsupported record');
  await c.query(`INSERT INTO activity_logs(id,shop_id,date,user_name,role,action,details)
    VALUES($1,$2,NOW(),$3,'Super Admin','TEST cleanup',$4)`,
    [randomUUID(),shopId,actor,JSON.stringify({kind,id,action:actions[kind],revision:selected.revision,intake})]);
}
