import type {Pool,PoolClient} from 'pg';

export async function initPayableAging(db:Pool|PoolClient){
  await db.query(`CREATE TABLE IF NOT EXISTS ars_supplier_due_dates (
    shop_id TEXT NOT NULL,purchase_order_id TEXT NOT NULL,due_date DATE NOT NULL,
    evidence TEXT NOT NULL,recorded_by TEXT NOT NULL,recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY(shop_id,purchase_order_id)
  )`);
}

/** Operational estimate from received POs, not a certified supplier invoice ledger. */
export async function supplierPayableAging(db:Pool|PoolClient,shopId:string){
  const result=await db.query(`WITH today AS (
    SELECT (NOW() AT TIME ZONE 'Asia/Colombo')::date AS day
  ), payments AS (
    SELECT supplier_id,purchase_order_id,SUM(amount) AS paid
    FROM supplier_payments p WHERE shop_id=$1 AND NOT EXISTS(SELECT 1 FROM ars_historical_payable_payments hp WHERE hp.shop_id=p.shop_id AND hp.payment_id=p.id) GROUP BY supplier_id,purchase_order_id
  ), return_credits AS (
    SELECT h.purchase_order_id,SUM(l.supplier_credit) AS credit
    FROM ars_gl_purchase_returns h JOIN ars_gl_purchase_return_lines l ON l.shop_id=h.shop_id AND l.return_id=h.id
    WHERE h.shop_id=$1 GROUP BY h.purchase_order_id
  ), return_refunds AS (
    SELECT h.purchase_order_id,SUM(f.amount) AS refunded
    FROM ars_gl_supplier_refunds f JOIN ars_gl_purchase_returns h ON h.shop_id=f.shop_id AND h.id=f.return_id
    WHERE f.shop_id=$1 GROUP BY h.purchase_order_id
  ), return_review AS (
    SELECT h.purchase_order_id FROM ars_gl_purchase_returns h WHERE h.shop_id=$1 AND (
      NOT EXISTS(SELECT 1 FROM ars_gl_purchase_return_lines l WHERE l.shop_id=h.shop_id AND l.return_id=h.id)
      OR NOT EXISTS(SELECT 1 FROM ars_gl_journals j WHERE j.shop_id=h.shop_id AND j.source_kind='PurchaseReturn' AND j.source_id=h.id AND j.posting_date=h.return_date
        AND NOT EXISTS(SELECT 1 FROM ars_gl_journals v WHERE v.shop_id=j.shop_id AND v.source_kind='Reversal' AND v.source_id=j.id)))
    UNION
    SELECT h.purchase_order_id FROM ars_gl_supplier_refunds f JOIN ars_gl_purchase_returns h ON h.shop_id=f.shop_id AND h.id=f.return_id
    WHERE f.shop_id=$1 AND (
      NOT EXISTS(SELECT 1 FROM ars_gl_journals j WHERE j.shop_id=f.shop_id AND j.id=f.journal_id AND j.source_kind='SupplierReturnRefund' AND j.source_id=f.id AND j.posting_date=f.refund_date
        AND NOT EXISTS(SELECT 1 FROM ars_gl_journals v WHERE v.shop_id=j.shop_id AND v.source_kind='Reversal' AND v.source_id=j.id))
      OR (SELECT COUNT(*) FROM ars_financial_movements m WHERE m.shop_id=f.shop_id AND m.source_id=f.id AND m.movement_kind='Supplier Return Refund')<>1
      OR NOT EXISTS(SELECT 1 FROM ars_financial_movements m WHERE m.shop_id=f.shop_id AND m.source_id=f.id AND m.movement_kind='Supplier Return Refund' AND m.account_id=f.account_id AND m.amount=f.amount AND m.effective_date=f.refund_date AND m.recorded_by=f.recorded_by))
  ), orders AS (
    SELECT o.id,o.po_number,o.supplier_id,o.supplier_name,o.status,
      (o.date AT TIME ZONE 'Asia/Colombo')::date AS order_day,
      o.total,COALESCE(p.paid,0) AS paid,d.due_date,
      COALESCE(rc.credit,0) AS return_credit,COALESCE(rf.refunded,0) AS return_refunded,
      EXISTS(SELECT 1 FROM return_review rr WHERE rr.purchase_order_id=o.id) OR COALESCE(rc.credit,0)>o.total OR COALESCE(rf.refunded,0)>COALESCE(rc.credit,0) AS return_requires_review,
      CASE WHEN o.status='Received' THEN o.total-COALESCE(p.paid,0)-COALESCE(rc.credit,0)+COALESCE(rf.refunded,0) ELSE NULL END AS outstanding
    FROM purchase_orders o
    LEFT JOIN payments p ON p.purchase_order_id=o.id AND p.supplier_id=o.supplier_id
    LEFT JOIN ars_supplier_due_dates d ON d.shop_id=o.shop_id AND d.purchase_order_id=o.id
    LEFT JOIN return_credits rc ON rc.purchase_order_id=o.id
    LEFT JOIN return_refunds rf ON rf.purchase_order_id=o.id
    WHERE o.shop_id=$1
  ), lines AS (
    SELECT o.*,CASE
      WHEN o.status<>'Received' THEN 'Review'
      WHEN o.return_requires_review OR o.total<=0 OR o.paid<0 OR o.outstanding<0 OR NOT EXISTS(SELECT 1 FROM suppliers s WHERE s.id=o.supplier_id AND s.shop_id=$1) THEN 'Review'
      WHEN o.due_date IS NULL THEN 'No due date'
      WHEN o.due_date>=today.day THEN 'Not overdue'
      WHEN today.day-o.due_date<=30 THEN '1-30'
      WHEN today.day-o.due_date<=60 THEN '31-60'
      WHEN today.day-o.due_date<=90 THEN '61-90'
      ELSE '90+' END AS bucket
    FROM orders o CROSS JOIN today
    WHERE (o.status='Received' AND (o.outstanding<>0 OR o.total<=0 OR o.paid<0 OR o.return_requires_review))
       OR (o.status<>'Received' AND (o.paid<>0 OR o.status='Partially Received' OR o.return_credit<>0 OR o.return_refunded<>0 OR o.return_requires_review))
  ), unmatched AS (
    SELECT p.supplier_id,p.purchase_order_id,p.paid FROM payments p
    WHERE p.purchase_order_id IS NULL OR NOT EXISTS(
      SELECT 1 FROM orders o WHERE o.id=p.purchase_order_id AND o.supplier_id=p.supplier_id)
  )
  , historical AS (
    SELECT a.id,a.supplier_id,a.opening_amount-COALESCE(p.paid,0) AS opening_amount,d.bill_number,d.bill_date::text,d.due_date::text
    FROM ars_historical_payable_activations a JOIN ars_historical_payable_drafts d ON d.shop_id=a.shop_id AND d.id=a.id LEFT JOIN LATERAL (SELECT SUM(sp.amount) AS paid FROM ars_historical_payable_payments hp JOIN supplier_payments sp ON sp.shop_id=hp.shop_id AND sp.id=hp.payment_id WHERE hp.shop_id=a.shop_id AND hp.bill_id=a.id) p ON TRUE WHERE a.shop_id=$1
  ), supplier_accounts AS (
    SELECT s.id,s.name,
      COALESCE((SELECT SUM(h.opening_amount) FROM historical h WHERE h.supplier_id=s.id),0) AS historical_payable,
      COALESCE((SELECT SUM(o.total) FROM orders o WHERE o.supplier_id=s.id AND o.status='Received'),0) AS received_total,
      COALESCE((SELECT SUM(o.paid) FROM orders o WHERE o.supplier_id=s.id AND o.status='Received'),0) AS received_paid,
      COALESCE((SELECT SUM(l.outstanding) FROM lines l WHERE l.supplier_id=s.id AND l.bucket<>'Review'),0) AS estimated_payable,
      COALESCE((SELECT SUM(u.paid) FROM unmatched u WHERE u.supplier_id=s.id),0) AS unmatched_paid,
      (SELECT COUNT(*)::int FROM lines l WHERE l.supplier_id=s.id AND l.bucket='Review') AS review_orders,
      (SELECT COUNT(*)::int FROM unmatched u WHERE u.supplier_id=s.id) AS unmatched_count
    FROM suppliers s WHERE s.shop_id=$1
  )
  SELECT (SELECT day::text FROM today) AS as_of,
    COALESCE((SELECT jsonb_agg(supplier_accounts ORDER BY name,id) FROM supplier_accounts),'[]'::jsonb) AS supplier_accounts,
    COALESCE((SELECT jsonb_agg(historical ORDER BY bill_date,id) FROM historical),'[]'::jsonb) AS historical,
    COALESCE((SELECT jsonb_agg(orders ORDER BY order_day,id) FROM orders),'[]'::jsonb) AS all_orders,
    COALESCE((SELECT jsonb_agg(lines ORDER BY order_day,id) FROM lines),'[]'::jsonb) AS orders,
    COALESCE((SELECT jsonb_agg(unmatched ORDER BY supplier_id,purchase_order_id) FROM unmatched),'[]'::jsonb) AS unmatched_payments`,[shopId]);
  const r=result.rows[0];
  const orders=r.orders.map((o:any)=>({...o,total:Number(o.total),paid:Number(o.paid),return_credit:Number(o.return_credit),return_refunded:Number(o.return_refunded),outstanding:o.outstanding===null?null:Number(o.outstanding)}));
  const unmatchedPayments=r.unmatched_payments.map((p:any)=>({...p,paid:Number(p.paid)}));
  const buckets=['Not overdue','1-30','31-60','61-90','90+','No due date'].map(bucket=>({bucket,amount:Math.round(orders.filter((o:any)=>o.bucket===bucket).reduce((n:number,o:any)=>n+o.outstanding,0)*100)/100}));
  const supplierAccounts=r.supplier_accounts.map((a:any)=>({...a,historical_payable:Number(a.historical_payable),received_total:Number(a.received_total),received_paid:Number(a.received_paid),estimated_payable:Number(a.estimated_payable),unmatched_paid:Number(a.unmatched_paid)}));
  const allOrders=r.all_orders.map((o:any)=>({...o,total:Number(o.total),paid:Number(o.paid),return_credit:Number(o.return_credit),return_refunded:Number(o.return_refunded),outstanding:o.outstanding===null?null:Number(o.outstanding),bucket:orders.find((l:any)=>l.id===o.id)?.bucket||(o.status==='Received'&&Number(o.outstanding)===0?'Settled':'Not included')}));
  const historical=r.historical.map((h:any)=>({...h,opening_amount:Number(h.opening_amount)}));
  const historicalPayable=Math.round(historical.reduce((n:number,h:any)=>n+h.opening_amount,0)*100)/100;
  return {asOf:r.as_of,orders,allOrders,supplierAccounts,historical,historicalPayable,unmatchedPayments,buckets,estimatedPayable:Math.round(buckets.reduce((n,b)=>n+b.amount,0)*100)/100,needsReview:orders.filter((o:any)=>o.bucket==='Review').length+unmatchedPayments.length};
}

/** Register the first verified supplier agreement without overwriting evidence. */
export async function registerSupplierDueDate(db:Pool,input:{shopId:string;purchaseOrderId:string;dueDate:string;evidence:string;recordedBy:string}){
  const {shopId,purchaseOrderId,dueDate,recordedBy}=input,evidence=input.evidence.trim();
  if(!shopId||!purchaseOrderId||!recordedBy||!evidence||evidence.length>500||!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)||!Number.isFinite(Date.parse(dueDate))||new Date(dueDate).toISOString().slice(0,10)!==dueDate||dueDate<'1900-01-01'||dueDate>'9999-12-31')throw Error('Valid supplier due date and evidence required.');
  const client=await db.connect();
  try{
    await client.query('BEGIN');
    const result=await client.query("SELECT o.status,o.supplier_id,(o.date AT TIME ZONE 'Asia/Colombo')::date::text AS day FROM purchase_orders o JOIN suppliers s ON s.id=o.supplier_id AND s.shop_id=o.shop_id WHERE o.shop_id=$1 AND o.id=$2 FOR UPDATE OF o",[shopId,purchaseOrderId]);
    const order=result.rows[0];
    if(!order)throw Error('Purchase order not found in this shop.');
    const existing=await client.query('SELECT due_date::text AS day,evidence,recorded_by FROM ars_supplier_due_dates WHERE shop_id=$1 AND purchase_order_id=$2',[shopId,purchaseOrderId]);
    if(existing.rowCount){
      const old=existing.rows[0];
      if(old.day!==dueDate||old.evidence!==evidence||old.recorded_by!==recordedBy)throw Error('Supplier due date already registered. An audited amendment is required.');
      await client.query('COMMIT');return {purchaseOrderId,dueDate,replayed:true};
    }
    if(order.status!=='Received')throw Error('Only received purchase orders can receive verified payable terms.');
    if(dueDate<order.day)throw Error('Due date cannot precede the purchase order date.');
    await client.query('INSERT INTO ars_supplier_due_dates(shop_id,purchase_order_id,due_date,evidence,recorded_by) VALUES($1,$2,$3,$4,$5)',[shopId,purchaseOrderId,dueDate,evidence,recordedBy]);
    await client.query('COMMIT');return {purchaseOrderId,dueDate,replayed:false};
  }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}
