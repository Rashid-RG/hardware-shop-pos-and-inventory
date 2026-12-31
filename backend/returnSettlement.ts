import type {PoolClient} from 'pg';
import {moneyCents} from './generalLedger';
import {postJournal} from './ledgerPosting';
import {decimal} from './supplierAdvance';
import {assertClearedCustomerChequeEvidence} from './customerChequeEvidence';

type Destination = {accountId:string;name:string;code:string;kind:string;amount:string;parts:{paymentId:string;amount:string}[]};

// Allocate only against actual receipts on this invoice. Reuse the original
// account, in receipt order, and lock the accounts in a consistent order.
export async function planReturnPayout(c:PoolClient,shop:string,invoice:string,day:string,credit:bigint,paid:bigint) {
 const result:Destination[]=[];
 if(!credit)return result;
 const receipts=await c.query(`WITH receipts AS (
 SELECT id AS source, total AS amount, 'Invoice Payment' AS kind, payment_method AS method,
 (date AT TIME ZONE 'Asia/Colombo')::date AS dt, 'Sale' AS journal FROM sales_transactions
 WHERE shop_id=$1 AND id=$2 AND payment_method IN ('Cash','Bank Transfer')
 UNION ALL SELECT id,amount,'Customer Collection',payment_method,date,'CustomerCollection'
 FROM customer_credit_payments WHERE shop_id=$1 AND invoice_id=$2)
 SELECT r.*,m.account_id,a.name,a.kind AS account_kind,g.code,q.id AS cheque_id
 FROM receipts r JOIN ars_financial_movements m ON m.shop_id=$1 AND m.source_id=r.source
 AND m.movement_kind=r.kind AND m.amount=r.amount AND m.effective_date=r.dt
 JOIN ars_financial_accounts a ON a.shop_id=$1 AND a.id=m.account_id AND a.active
 JOIN ars_gl_account_mappings u ON u.shop_id=$1 AND u.mapping_kind='financialAccount' AND u.source_id=a.id
 JOIN ars_gl_accounts g ON g.shop_id=$1 AND g.active AND g.code=u.account_code AND g.kind='Asset'
 JOIN ars_gl_journals j ON j.shop_id=$1 AND j.source_kind=r.journal AND j.source_id=r.source AND j.posting_date=r.dt
 JOIN ars_gl_lines l ON l.shop_id=$1 AND l.journal_id=j.id AND l.account_code=g.code AND l.debit=r.amount
 LEFT JOIN ars_customer_cheques q ON q.shop_id=$1 AND q.invoice_id=$2 AND q.status='Cleared'
 AND 'cpay-cheque-'||q.id=r.source AND q.deposit_account_id=a.id
 WHERE r.dt<=$3 AND NOT EXISTS(SELECT 1 FROM ars_financial_movements f WHERE f.shop_id=$1 AND f.source_id=r.source AND f.movement_kind='Invoice Refund')
 ORDER BY r.dt,r.source`,[shop,invoice,day]);
 if(receipts.rows.reduce((n,r)=>n+moneyCents(r.amount),0n)!==paid ||
    new Set(receipts.rows.map(r=>r.source)).size!==receipts.rowCount)throw Error('Check the original payment and ledger before refunding.');
 const prior=await c.query(`SELECT part->>'paymentId' AS receipt,SUM((part->>'amount')::numeric)::text AS amount
 FROM ars_gl_sales_return_refunds f JOIN ars_gl_sales_returns r ON r.shop_id=f.shop_id AND r.id=f.return_id
 CROSS JOIN LATERAL jsonb_array_elements(f.receipt_parts) part
 WHERE f.shop_id=$1 AND r.invoice_id=$2 GROUP BY 1`,[shop,invoice]);
 const spent=new Map<string,bigint>(prior.rows.map(r=>[r.receipt,moneyCents(r.amount)]));
 let left=credit;
 for(const r of receipts.rows){
   if(!['Bank Transfer','Cash','Cheque'].includes(r.method)||r.account_kind!==(r.method==='Cash'?'Office Cash':'Bank'))throw Error('Check the original payment account.');
   if(r.method==='Cheque'){
     if(!r.cheque_id)throw Error('Original cheque must be cleared.');
     await assertClearedCustomerChequeEvidence(c,shop,r.cheque_id);
   }
   const used=spent.get(r.source)??0n,amount=moneyCents(r.amount);
   if(used>amount)throw Error('Check previous refund allocations.');
   spent.delete(r.source);
   if(used>=amount||!left)continue;
   const take=left<amount-used?left:amount-used;
   const row=result.find(d=>d.accountId===r.account_id);
   const part={paymentId:r.source,amount:decimal(take)};
   if(row){row.amount=decimal(moneyCents(row.amount)+take);row.parts.push(part)}
   else result.push({accountId:r.account_id,code:r.code,kind:r.account_kind,name:r.name,amount:decimal(take),parts:[part]});
   left-=take;
 }
 if(left||[...spent.values()].some(v=>v!==0n))throw Error('Return exceeds the verified payments.');
 for(const d of result.sort((a,b)=>a.accountId.localeCompare(b.accountId))){
   const lock=await c.query('SELECT id FROM ars_financial_accounts WHERE shop_id=$1 AND id=$2 AND kind=$3 AND active FOR UPDATE',[shop,d.accountId,d.kind]);
   const available=await c.query(`SELECT
     (SELECT COALESCE(SUM(amount),0) FROM ars_financial_movements WHERE shop_id=$1 AND account_id=$2 AND effective_date<=$3)
     -(SELECT COALESCE(SUM(amount),0) FROM ars_supplier_cheques WHERE shop_id=$1 AND bank_account_id=$2 AND status='Issued')
     -(SELECT COALESCE(SUM(amount),0) FROM ars_cash_handovers WHERE shop_id=$1 AND from_account_id=$2 AND status='Pending')
      >=$4::numeric AS sufficient`,[shop,d.accountId,day,d.amount]);
   if(!lock.rowCount||!available.rows[0].sufficient)throw Error('Insufficient available funds in '+d.name+'.');
 }
 return result;
}

export async function settleReturn(c:PoolClient,i:{shopId:string;id:string;date:string;actor:string;evidence:string},payable:string,plan:Destination[]){
 for(const [index,d] of plan.entries()){
   const id='sales-return-payout:'+i.id+':'+index;
   const {shopId,date,actor,evidence}=i;
   await c.query(`INSERT INTO ars_financial_movements(id,shop_id,account_id,amount,movement_kind,source_id,recorded_by,effective_date,note)
     VALUES($1,$2,$3,-$4::numeric,'Sales Return Refund',$5,$6,$7,$8)`,[id,shopId,d.accountId,d.amount,i.id,actor,date,evidence]);
   await postJournal(c,{shopId,id,sourceId:id,sourceKind:'SalesReturnRefund',postingDate:date,actor,description:'Goods return payout '+i.id,lines:[
     {accountCode:payable,debit:d.amount,credit:'0.00'},{accountCode:d.code,debit:'0.00',credit:d.amount}
   ]});
   await c.query(`INSERT INTO ars_gl_sales_return_refunds(shop_id,id,return_id,account_id,amount,refund_date,evidence,recorded_by,journal_id,receipt_parts)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$2,$9::jsonb)`,[shopId,id,i.id,d.accountId,d.amount,date,evidence,actor,JSON.stringify(d.parts)]);
 }
}
