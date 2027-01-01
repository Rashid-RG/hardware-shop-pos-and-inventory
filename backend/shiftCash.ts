import type {Pool, PoolClient} from 'pg';

// The current shift is shop-wide. Include only movements that change physical
// office cash during the shift. A representative collection enters the office
// on handover. Account opening entries are already covered by the opening count.
export async function shiftCash(db:Pool|PoolClient,shop:string,opened:Date,opening:number){
  const result=await db.query(`WITH office AS (
    SELECT m.amount FROM ars_financial_movements m JOIN ars_financial_accounts a
      ON a.shop_id=m.shop_id AND a.id=m.account_id
    WHERE m.shop_id=$1 AND a.kind='Office Cash' AND m.movement_kind<>'Opening Balance'
      AND m.recorded_at >= $2 AND m.recorded_at <= NOW()
  ), legacy AS (
    SELECT s.total AS amount FROM sales_transactions s
    WHERE s.shop_id=$1 AND s.payment_method='Cash' AND COALESCE(s.status,'Completed')<>'Refunded'
      AND s.date >= $2 AND s.date <= NOW() AND NOT EXISTS(
        SELECT 1 FROM ars_financial_movements m WHERE m.shop_id=$1
          AND m.source_id=s.id AND m.movement_kind='Invoice Payment')
  )
  SELECT COALESCE(SUM(amount) FILTER(WHERE amount>0),0) AS incoming,
    COALESCE(-SUM(amount) FILTER(WHERE amount<0),0) AS outgoing
  FROM (SELECT amount FROM office UNION ALL SELECT amount FROM legacy) cash`,[shop,opened]);
  const incoming=Number(result.rows[0].incoming),outgoing=Number(result.rows[0].outgoing);
  const cents=[opening,incoming,outgoing].map(n=>Math.round(100*n));
  if(!cents.every(Number.isSafeInteger))throw Error('Invalid shift amounts');
  return {incoming,outgoing,expected:(cents[0]+cents[1]-cents[2])/100};
}
