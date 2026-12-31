import type {Pool,PoolClient} from 'pg';
import {inventoryValuation} from './inventoryValuation';

// Compare today's operational snapshot with journal balances from the same
// repeatable read. Current stock quantities cannot verify past dates.
async function compareControls(client:PoolClient,shop:string,asOf:string,accounts:{code:string;balance:string}[]){
 const inventory=await inventoryValuation(client,shop);
 const {rows}=await client.query(`WITH controls(kind,source,label,amount) AS (
   SELECT 'inventory','control','Sellable inventory',$3::numeric
   UNION ALL SELECT 'receivables','control','Customer balances',COALESCE(sum(credit_balance),0)
     FROM customers WHERE shop_id=$1
   UNION ALL SELECT 'financialAccount',a.id,a.name,COALESCE(sum(m.amount),0)
     FROM ars_financial_accounts a LEFT JOIN ars_financial_movements m
     ON m.shop_id=a.shop_id AND m.account_id=a.id AND m.effective_date<=$2::date
     WHERE a.shop_id=$1 GROUP BY a.id,a.name
 ) SELECT c.label,c.amount::numeric(24,2)::text AS amount,a.code
 FROM controls c LEFT JOIN ars_gl_account_mappings m ON m.shop_id=$1 AND m.mapping_kind=c.kind AND m.source_id=c.source
 LEFT JOIN ars_gl_accounts a ON a.shop_id=$1 AND a.code=m.account_code AND a.kind='Asset' AND a.active
 ORDER BY c.kind,c.label,c.source`,[shop,asOf,inventory.totalValue]);
 const balances=new Map(accounts.map(a=>[a.code,a.balance]));
 return rows.map(({code,label,amount})=>{
   const ledger=balances.get(code)??null;
   return {label,code,ledger,amount,difference:ledger===null||amount===null?null:decimal(cents(ledger)-cents(amount))};
 });
}

const day=(s:string)=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
function decimal(n:bigint){const sign=n<0n?'-':'';const a=n<0n?-n:n;return sign+(a/100n).toString()+'.'+(a%100n).toString().padStart(2,'0');}
const cents=(s:string)=>BigInt(s.replace('.',''));
/** Balanced movements alone are not proof of operational completeness. */
export function ledgerStatementIntegrity(input:{debit:bigint;credit:bigint;trialDebit:bigint;trialCredit:bigint;assets:bigint;liabilities:bigint;equity:bigint;profit:bigint}){
 const movementDifference=input.debit-input.credit,trialDifference=input.trialDebit-input.trialCredit,balanceSheetDifference=input.assets-input.liabilities-input.equity-input.profit;
 return {balanced:movementDifference===0n&&trialDifference===0n&&balanceSheetDifference===0n,movementDifference,trialDifference,balanceSheetDifference};
}
/** Cumulative statements from cutover, not certified operational reconciliation. */
export async function ledgerStatements(db:Pool,shopId:string,asOf:string){
 if(!shopId?.trim()||!day(asOf))throw Error('Valid shop and reporting date required.');
 const client=await db.connect();
 try{
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const config=(await client.query('SELECT cutover_date::text AS day,posting_enabled,(CURRENT_TIMESTAMP AT TIME ZONE \'Asia/Colombo\')::date::text AS today FROM ars_gl_cutover WHERE shop_id=$1',[shopId])).rows[0];
  const rows=(await client.query(`SELECT a.code,a.name,a.kind,a.active,
   COALESCE(SUM(l.debit) FILTER(WHERE j.id IS NOT NULL),0)::numeric(24,2)::text AS debit,
   COALESCE(SUM(l.credit) FILTER(WHERE j.id IS NOT NULL),0)::numeric(24,2)::text AS credit
   FROM ars_gl_accounts a LEFT JOIN ars_gl_lines l ON l.shop_id=a.shop_id AND l.account_code=a.code
   LEFT JOIN ars_gl_journals j ON j.shop_id=l.shop_id AND j.id=l.journal_id AND j.posting_date<=$2::date
   WHERE a.shop_id=$1 GROUP BY a.code,a.name,a.kind,a.active ORDER BY a.code`,[shopId,asOf])).rows;
  const counts=(await client.query("SELECT count(*)::text AS count,count(*) FILTER(WHERE source_kind='Opening')::text AS openings FROM ars_gl_journals WHERE shop_id=$1 AND posting_date<=$2::date",[shopId,asOf])).rows[0];
  let debit=0n,credit=0n,assets=0n,liabilities=0n,equity=0n,revenue=0n,expenses=0n,trialDebit=0n,trialCredit=0n;
  const accounts=rows.map(r=>{
   const d=cents(r.debit),c=cents(r.credit),net=d-c;debit+=d;credit+=c;
   if(net>0n)trialDebit+=net;else trialCredit-=net;
   if(r.kind==='Asset')assets+=net;else if(r.kind==='Liability')liabilities-=net;else if(r.kind==='Equity')equity-=net;else if(r.kind==='Revenue')revenue-=net;else if(r.kind==='Expense')expenses+=net;
   return {...r,balance:decimal(net),trialDebit:decimal(net>0n?net:0n),trialCredit:decimal(net<0n?-net:0n)};
  });
  const profit=revenue-expenses;
  const integrity=ledgerStatementIntegrity({debit,credit,trialDebit,trialCredit,assets,liabilities,equity,profit});
  const available=!!config?.posting_enabled&&asOf>=config.day&&counts.openings==='1'&&integrity.balanced;
  const controls=available&&config.today===asOf?await compareControls(client,shopId,asOf,accounts):null;
  await client.query('COMMIT');
  return {asOf,controls,cutoverDate:config?.day??null,postingEnabled:!!config?.posting_enabled,journalCount:counts.count,openingCount:counts.openings,accounts,
   trialBalance:{movementDebit:decimal(debit),movementCredit:decimal(credit),debit:decimal(trialDebit),credit:decimal(trialCredit),difference:decimal(integrity.movementDifference)},
   integrity:{balanced:integrity.balanced,trialDifference:decimal(integrity.trialDifference),balanceSheetDifference:decimal(integrity.balanceSheetDifference)},
   profitAndLoss:available?{revenue:decimal(revenue),expenses:decimal(expenses),netProfit:decimal(profit)}:null,
   balanceSheet:available?{assets:decimal(assets),liabilities:decimal(liabilities),recordedEquity:decimal(equity),cumulativeProfit:decimal(profit),totalEquity:decimal(equity+profit),difference:decimal(assets-liabilities-equity-profit)}:null,
   operationallyReconciled:false,complete:false,note:integrity.balanced?'Ledger-only cumulative balances. Not a certified balance sheet; operational completeness, mapping and cutover reconciliation are unverified.':'Ledger integrity check failed. Profit and loss and balance sheet withheld pending reconciliation.'};
 }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
}
export async function ledgerActivity(db:Pool,shopId:string,from:string,to:string,offset:number){
 if(!shopId?.trim()||!day(from)||!day(to)||from>to||!Number.isSafeInteger(offset)||offset<0||offset>100000)throw Error('Valid reporting range and page required.');
 return (await db.query(`WITH selected AS (SELECT * FROM ars_gl_journals WHERE shop_id=$1 AND posting_date BETWEEN $2::date AND $3::date ORDER BY posting_date,id LIMIT 50 OFFSET $4)
 SELECT j.id,j.posting_date::text AS day,j.source_kind,j.source_id,j.description,j.recorded_by,
 (SELECT jsonb_agg(jsonb_build_object('accountCode',l.account_code,'debit',l.debit::text,'credit',l.credit::text) ORDER BY l.line_no) FROM ars_gl_lines l WHERE l.shop_id=j.shop_id AND l.journal_id=j.id) AS lines
 FROM selected j ORDER BY j.posting_date,j.id`,[shopId,from,to,offset])).rows;
}
