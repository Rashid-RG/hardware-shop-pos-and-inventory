import {dailyDigestSource,enqueueDailyBusinessDigest} from './businessEmailOutbox.mjs';
// No financial posting: all numbers describe persisted invoices or current
// operational conditions. Do not use today's incomplete sales as a daily total.
export async function queueDailyBusinessDigests(db,shops,backup,allowed){
 for(const shop of shops){
  if(!allowed())return;
  if(!shop?.id||!shop.name)continue;
  const c=await db.connect();
  try{
   await c.query('BEGIN');
   const day=(await c.query("SELECT (NOW() AT TIME ZONE 'Asia/Colombo')::date::text AS today,((NOW() AT TIME ZONE 'Asia/Colombo')::date-1)::text AS yesterday")).rows[0];
   // Do not scan business data until an active owner exists and the daily
   // source has not already been queued for that owner.
   const pending=await c.query("SELECT o.revision FROM ars_business_email_owner o JOIN users u ON u.id=o.user_id AND u.created_at=o.user_created_at AND u.email=o.email AND u.role='Super Admin' WHERE o.id='owner' AND o.enabled AND NOT EXISTS(SELECT 1 FROM ars_business_email_outbox j WHERE j.invoice_id=$1 AND j.owner_revision=o.revision)",[dailyDigestSource(shop.id,day.yesterday)]);
   if(!pending.rowCount){await c.query('COMMIT');continue;}
   const sales=(await c.query("SELECT count(*)::integer AS invoices,count(*) FILTER(WHERE status='Refunded')::integer AS cancelled,COALESCE(SUM(total),0)::text AS gross FROM sales_transactions WHERE shop_id=$1 AND date>=($2::date::timestamp AT TIME ZONE 'Asia/Colombo') AND date<($3::date::timestamp AT TIME ZONE 'Asia/Colombo')",[shop.id,day.yesterday,day.today])).rows[0];
   const stock=(await c.query("SELECT name,sku,quantity,reorder_level,count(*) OVER()::integer AS total_count FROM products WHERE shop_id=$1 AND status IS DISTINCT FROM 'Inactive' AND quantity<=reorder_level ORDER BY quantity,name,id LIMIT 20",[shop.id])).rows;
   const cheques=(await c.query("SELECT direction,timing,count(*)::integer AS count,SUM(amount)::text AS amount FROM (SELECT 'Incoming' AS direction,CASE WHEN due_date<$2::date THEN 'Overdue' ELSE 'Due today' END AS timing,amount FROM ars_customer_cheques WHERE shop_id=$1 AND status IN ('Received','Deposited') AND due_date<=$2::date UNION ALL SELECT 'Outgoing',CASE WHEN due_date<$2::date THEN 'Overdue' ELSE 'Due today' END,amount FROM ars_supplier_cheques WHERE shop_id=$1 AND status='Issued' AND due_date<=$2::date) c GROUP BY direction,timing ORDER BY direction,timing",[shop.id,day.today])).rows;
   const digest={salesDay:day.yesterday,observedDay:day.today,invoices:sales.invoices,cancelled:sales.cancelled,grossInvoiceValue:Number(sales.gross),lowStockCount:stock[0]?.total_count||0,lowStock:stock.map(x=>({name:x.name,sku:x.sku,quantity:x.quantity,reorderLevel:x.reorder_level})),cheques:cheques.map(x=>({direction:x.direction,timing:x.timing,count:x.count,amount:Number(x.amount)})),backupHealth:backup.health,lastVerifiedAt:backup.lastVerifiedAt||null};
   if(!allowed()){await c.query('ROLLBACK');return;}
   await enqueueDailyBusinessDigest(c,shop.id,shop.name,digest);
   await c.query('COMMIT');
  }catch(error){await c.query('ROLLBACK').catch(()=>{});throw error;}finally{c.release();}
 }
}
