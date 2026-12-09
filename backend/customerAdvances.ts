import type {Pool,PoolClient} from 'pg';
import {moneyCents} from './generalLedger';
import {decimal} from './supplierAdvance';
import {postJournal} from './ledgerPosting';

// Internal development capability only. No operational HTTP route.
export async function initCustomerAdvances(db:Pool|PoolClient){
 await db.query(`
 CREATE TABLE IF NOT EXISTS ars_gl_customer_advances(
 shop_id TEXT NOT NULL,id TEXT NOT NULL,customer_id TEXT NOT NULL,account_id TEXT NOT NULL,
 amount NUMERIC(12,2) NOT NULL CHECK(amount>0),posting_date DATE NOT NULL,reference TEXT NOT NULL,
 evidence TEXT NOT NULL,recorded_by TEXT NOT NULL,journal_id TEXT NOT NULL,
 PRIMARY KEY(shop_id,id),UNIQUE(shop_id,account_id,reference),UNIQUE(shop_id,journal_id),
 FOREIGN KEY(shop_id,journal_id) REFERENCES ars_gl_journals(shop_id,id));
 CREATE TABLE IF NOT EXISTS ars_gl_customer_advance_allocations(
 shop_id TEXT NOT NULL,id TEXT NOT NULL,advance_id TEXT NOT NULL,invoice_id TEXT NOT NULL,
 amount NUMERIC(12,2) NOT NULL CHECK(amount>0),posting_date DATE NOT NULL,evidence TEXT NOT NULL,
 expected_available NUMERIC(12,2) NOT NULL CHECK(expected_available>=amount),expected_outstanding NUMERIC(12,2) NOT NULL CHECK(expected_outstanding>=amount),
 recorded_by TEXT NOT NULL,journal_id TEXT NOT NULL,payment_id TEXT NOT NULL UNIQUE,
 PRIMARY KEY(shop_id,id),UNIQUE(shop_id,journal_id),
 FOREIGN KEY(shop_id,advance_id) REFERENCES ars_gl_customer_advances(shop_id,id),
 FOREIGN KEY(shop_id,journal_id) REFERENCES ars_gl_journals(shop_id,id));
 DROP TRIGGER IF EXISTS ars_customer_advance_immutable ON ars_gl_customer_advances;
 CREATE TRIGGER ars_customer_advance_immutable BEFORE UPDATE OR DELETE ON ars_gl_customer_advances FOR EACH ROW EXECUTE FUNCTION ars_gl_reject_mutation();
 DROP TRIGGER IF EXISTS ars_customer_advance_allocation_immutable ON ars_gl_customer_advance_allocations;
 CREATE TRIGGER ars_customer_advance_allocation_immutable BEFORE UPDATE OR DELETE ON ars_gl_customer_advance_allocations FOR EACH ROW EXECUTE FUNCTION ars_gl_reject_mutation();
 `);
}
const text=(v:unknown,max=200):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&v===v.trim();
const day=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&v>='1900-01-01'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const value=(v:string)=>{const n=moneyCents(v);if(n<=0n||n>999999999999n)throw Error('Positive customer advance amount within payment range required.');return n;};
export function planAdvanceAllocation(amount:bigint,available:bigint,outstanding:bigint){
 if(amount<=0n||available<0n||outstanding<0n||amount>available||amount>outstanding)throw Error('Allocation exceeds verified advance or invoice balance.');
 return {advanceRemaining:available-amount,invoiceRemaining:outstanding-amount};
}
async function active(c:PoolClient,shop:string,postingDate:string,current:string){
 if(postingDate!==current)throw Error('New customer advance events must use the current business date.');
 const cut=(await c.query('SELECT posting_enabled,cutover_date::text AS day FROM ars_gl_cutover WHERE shop_id=$1 FOR SHARE',[shop])).rows[0];
 if(!cut?.posting_enabled||postingDate<cut.day)throw Error('Verified active accounting required for customer advances.');
}
async function mapping(c:PoolClient,shop:string,kind:string,source:string,classification:string){
 const r=(await c.query('SELECT a.code FROM ars_gl_account_mappings m JOIN ars_gl_accounts a ON a.shop_id=m.shop_id AND a.code=m.account_code WHERE m.shop_id=$1 AND m.mapping_kind=$2 AND m.source_id=$3 AND a.kind=$4 AND a.active FOR SHARE OF a',[shop,kind,source,classification])).rows[0];
 if(!r)throw Error('Missing active customer advance accounting mapping: '+kind);return r.code as string;
}
type Common={id:string;amount:string;postingDate:string;currentBusinessDate:string;evidence:string};
function check(shop:string,actor:string,i:Common){
 if(!i||![shop,actor,i.id].every(v=>text(v))||!text(i.evidence,500)||!day(i.postingDate)||!day(i.currentBusinessDate))throw Error('Valid customer advance details and evidence required.');
 return value(i.amount);
}
export async function receiveCustomerAdvance(db:Pool,shop:string,actor:string,i:Common&{customerId:string;accountId:string;reference:string}){
 const n=check(shop,actor,i),amount=decimal(n);
 if(![i.customerId,i.accountId,i.reference].every(v=>text(v)))throw Error('Customer, receiving account and payment reference required.');
 const c=await db.connect();
 try{
 await c.query('BEGIN');
 await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['customer-advance:'+shop]);
 const prior=(await c.query('SELECT *,posting_date::text AS day,amount::text AS value FROM ars_gl_customer_advances WHERE shop_id=$1 AND id=$2',[shop,i.id])).rows[0];
 if(prior){
 if(prior.customer_id!==i.customerId||prior.account_id!==i.accountId||moneyCents(prior.value)!==n||prior.day!==i.postingDate||prior.reference!==i.reference||prior.evidence!==i.evidence||prior.recorded_by!==actor)throw Error('Advance request identifier already used.');
 await c.query('COMMIT');return {id:i.id,replayed:true};
 }
 await active(c,shop,i.postingDate,i.currentBusinessDate);
 if(i.customerId==='cust-walkin'||!(await c.query('SELECT 1 FROM customers WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shop,i.customerId])).rowCount)throw Error('Registered customer required.');
 if(!(await c.query("SELECT 1 FROM ars_financial_accounts WHERE shop_id=$1 AND id=$2 AND active AND kind IN ('Office Cash','Bank') FOR UPDATE",[shop,i.accountId])).rowCount)throw Error('Active receiving account required.');
 const cash=await mapping(c,shop,'financialAccount',i.accountId,'Asset'),liability=await mapping(c,shop,'customerCredits','control','Liability');
 if(cash===liability)throw Error('Distinct advance control required.');
 const journal='customer-advance:'+i.id;
 await c.query("INSERT INTO ars_financial_movements(id,shop_id,account_id,amount,movement_kind,source_id,recorded_by,effective_date,note) VALUES($1,$2,$3,$4,'Customer Advance',$5,$6,$7,$8)",[shop+':'+journal,shop,i.accountId,amount,i.id,actor,i.postingDate,i.reference]);
 await postJournal(c,{id:journal,shopId:shop,postingDate:i.postingDate,sourceKind:'CustomerAdvanceReceipt',sourceId:i.id,description:'Customer advance '+i.reference,actor,lines:[{accountCode:cash,debit:amount,credit:'0.00'},{accountCode:liability,debit:'0.00',credit:amount}]});
 await c.query('INSERT INTO ars_gl_customer_advances(shop_id,id,customer_id,account_id,amount,posting_date,reference,evidence,recorded_by,journal_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[shop,i.id,i.customerId,i.accountId,amount,i.postingDate,i.reference,i.evidence,actor,journal]);
 // The advance is a liability, never a negative trade receivable.
 await c.query('COMMIT');return {id:i.id,replayed:false};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
/** A receipt and every previous allocation must still have their original
 * source journal, correct control-account amount and no reversal. */
export async function assertCustomerAdvanceEvidence(c:PoolClient,shop:string,advanceId:string,liability:string,receivables:string){
 const result=await c.query(`SELECT 1 FROM ars_gl_customer_advances a WHERE a.shop_id=$1 AND a.id=$2 AND (
 NOT EXISTS(SELECT 1 FROM ars_gl_journals j WHERE j.shop_id=a.shop_id AND j.id=a.journal_id AND j.source_kind='CustomerAdvanceReceipt' AND j.source_id=a.id AND j.posting_date=a.posting_date
 AND NOT EXISTS(SELECT 1 FROM ars_gl_journals v WHERE v.shop_id=j.shop_id AND v.source_kind='Reversal' AND v.source_id=j.id)
 AND (SELECT COALESCE(SUM(l.credit-l.debit),0) FROM ars_gl_lines l WHERE l.shop_id=j.shop_id AND l.journal_id=j.id AND l.account_code=$3)=a.amount)
 OR (SELECT COUNT(*) FROM ars_financial_movements m WHERE m.shop_id=a.shop_id AND m.source_id=a.id AND m.movement_kind='Customer Advance')<>1
 OR NOT EXISTS(SELECT 1 FROM ars_financial_movements m WHERE m.shop_id=a.shop_id AND m.source_id=a.id AND m.movement_kind='Customer Advance' AND m.account_id=a.account_id AND m.amount=a.amount AND m.effective_date=a.posting_date AND m.recorded_by=a.recorded_by)
 OR EXISTS(SELECT 1 FROM ars_gl_customer_advance_allocations x WHERE x.shop_id=a.shop_id AND x.advance_id=a.id AND (
 NOT EXISTS(SELECT 1 FROM ars_gl_journals j WHERE j.shop_id=x.shop_id AND j.id=x.journal_id AND j.source_kind='CustomerAdvanceAllocation' AND j.source_id=x.id AND j.posting_date=x.posting_date
 AND NOT EXISTS(SELECT 1 FROM ars_gl_journals v WHERE v.shop_id=j.shop_id AND v.source_kind='Reversal' AND v.source_id=j.id)
 AND (SELECT COALESCE(SUM(l.debit-l.credit),0) FROM ars_gl_lines l WHERE l.shop_id=j.shop_id AND l.journal_id=j.id AND l.account_code=$3)=x.amount
 AND (SELECT COALESCE(SUM(l.credit-l.debit),0) FROM ars_gl_lines l WHERE l.shop_id=j.shop_id AND l.journal_id=j.id AND l.account_code=$4)=x.amount)
 OR NOT EXISTS(SELECT 1 FROM customer_credit_payments p WHERE p.shop_id=x.shop_id AND p.id=x.payment_id AND p.customer_id=a.customer_id AND p.invoice_id=x.invoice_id AND p.amount=x.amount AND p.date=x.posting_date AND p.payment_method='Advance Allocation')))) LIMIT 1`,[shop,advanceId,liability,receivables]);
 if(result.rowCount)throw Error('Customer advance journal or payment evidence requires reconciliation.');
}

export async function applyCustomerAdvance(db:Pool,shop:string,actor:string,i:Common&{advanceId:string;invoiceId:string;expectedAvailable:string;expectedOutstanding:string}){
 const n=check(shop,actor,i),amount=decimal(n);
 if(!text(i.advanceId)||!text(i.invoiceId))throw Error('Advance and invoice required.');
 const expectedAvailable=moneyCents(i.expectedAvailable),expectedOutstanding=moneyCents(i.expectedOutstanding);
 const c=await db.connect();
 try{
 await c.query('BEGIN');
 await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['customer-advance:'+shop]);
 const prior=(await c.query('SELECT *,posting_date::text AS day,amount::text AS value FROM ars_gl_customer_advance_allocations WHERE shop_id=$1 AND id=$2',[shop,i.id])).rows[0];
 if(prior){
 if(prior.advance_id!==i.advanceId||prior.invoice_id!==i.invoiceId||moneyCents(prior.value)!==n||moneyCents(String(prior.expected_available))!==expectedAvailable||moneyCents(String(prior.expected_outstanding))!==expectedOutstanding||prior.day!==i.postingDate||prior.evidence!==i.evidence||prior.recorded_by!==actor)throw Error('Advance allocation identifier already used.');
 await c.query('COMMIT');return {id:i.id,replayed:true};
 }
 await active(c,shop,i.postingDate,i.currentBusinessDate);
 const advance=(await c.query('SELECT *,posting_date::text AS day,amount::text AS value FROM ars_gl_customer_advances WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shop,i.advanceId])).rows[0];
 if(!advance||advance.day>i.postingDate)throw Error('Matching posted customer advance required.');
 const invoice=(await c.query("SELECT customer_id,total::text,invoice_number,(date AT TIME ZONE 'Asia/Colombo')::date::text AS day FROM sales_transactions WHERE shop_id=$1 AND id=$2 AND payment_method='Credit Account' AND status='Completed' FOR UPDATE",[shop,i.invoiceId])).rows[0];
 if(!invoice||invoice.customer_id!==advance.customer_id||invoice.day>i.postingDate)throw Error('Matching completed customer credit invoice required.');
 const customer=(await c.query('SELECT name,credit_balance::text AS balance FROM customers WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shop,advance.customer_id])).rows[0];
 if(!customer||customer.balance.startsWith('-'))throw Error('Customer balance requires reconciliation.');
 if((await c.query("SELECT 1 FROM ars_customer_cheques WHERE shop_id=$1 AND customer_id=$2 AND status IN ('Received','Deposited') LIMIT 1",[shop,advance.customer_id])).rowCount)throw Error('Resolve pending customer cheques before advance allocation.');
 if((await c.query('SELECT 1 FROM ars_historical_receivable_activations WHERE shop_id=$1 AND customer_id=$2 LIMIT 1',[shop,advance.customer_id])).rowCount||(await c.query('SELECT 1 FROM customer_credit_payments WHERE shop_id=$1 AND customer_id=$2 AND invoice_id IS NULL LIMIT 1',[shop,advance.customer_id])).rowCount)throw Error('Historical or unallocated customer payments require reconciliation.');
 if((await c.query('SELECT 1 FROM ars_gl_sales_returns WHERE shop_id=$1 AND customer_id=$2 LIMIT 1',[shop,advance.customer_id])).rowCount)throw Error('Customer return credits require reconciliation before advance allocation.');
 const receivables=await mapping(c,shop,'receivables','control','Asset'),liability=await mapping(c,shop,'customerCredits','control','Liability');
 await assertCustomerAdvanceEvidence(c,shop,i.advanceId,liability,receivables);
 const posted=(await c.query("SELECT COALESCE(SUM(l.debit-l.credit),0)::text AS net FROM ars_gl_journals j JOIN ars_gl_lines l ON l.shop_id=j.shop_id AND l.journal_id=j.id WHERE j.shop_id=$1 AND j.source_kind='Sale' AND j.source_id=$2 AND NOT EXISTS(SELECT 1 FROM ars_gl_journals v WHERE v.shop_id=j.shop_id AND v.source_kind='Reversal' AND v.source_id=j.id) AND l.account_code=$3",[shop,i.invoiceId,receivables])).rows[0];
 if(moneyCents(posted.net)!==moneyCents(invoice.total))throw Error('Full original receivable journal required.');
 const priorPaid=(await c.query('SELECT COALESCE(SUM(amount),0)::text AS paid FROM customer_credit_payments WHERE shop_id=$1 AND customer_id=$2 AND invoice_id=$3',[shop,advance.customer_id,i.invoiceId])).rows[0];
 const priorUsed=(await c.query('SELECT COALESCE(SUM(amount),0)::text AS used FROM ars_gl_customer_advance_allocations WHERE shop_id=$1 AND advance_id=$2',[shop,i.advanceId])).rows[0];
 const available=moneyCents(advance.value)-moneyCents(priorUsed.used),outstanding=moneyCents(invoice.total)-moneyCents(priorPaid.paid);
 const reconciled=(await c.query("SELECT COALESCE(SUM(t.total-COALESCE(p.paid,0)),0)::text AS remaining,COALESCE(BOOL_OR(t.total<COALESCE(p.paid,0)),false) AS invalid FROM sales_transactions t LEFT JOIN LATERAL(SELECT SUM(amount) AS paid FROM customer_credit_payments WHERE shop_id=t.shop_id AND customer_id=t.customer_id AND invoice_id=t.id)p ON TRUE WHERE t.shop_id=$1 AND t.customer_id=$2 AND t.payment_method='Credit Account' AND t.status='Completed'",[shop,advance.customer_id])).rows[0];
 if(reconciled.invalid||moneyCents(reconciled.remaining)!==moneyCents(customer.balance)||moneyCents(customer.balance)<n)throw Error('Customer balance requires reconciliation.');
 if(available!==expectedAvailable||outstanding!==expectedOutstanding)throw Error('Advance or invoice balance changed. Review again.');
 const plan=planAdvanceAllocation(n,available,outstanding);
 const journal='customer-advance-allocation:'+i.id,payment='advance-allocation:'+shop+':'+i.id;
 await postJournal(c,{id:journal,shopId:shop,postingDate:i.postingDate,sourceKind:'CustomerAdvanceAllocation',sourceId:i.id,description:'Customer advance applied to '+invoice.invoice_number,actor,lines:[{accountCode:liability,debit:amount,credit:'0.00'},{accountCode:receivables,debit:'0.00',credit:amount}]});
 const receipt={invoiceNumber:invoice.invoice_number,invoiceTotal:Number(invoice.total),previousPayments:Number(priorPaid.paid),balanceAfter:Number(decimal(plan.invoiceRemaining))};
 await c.query("INSERT INTO customer_credit_payments(id,shop_id,customer_id,customer_name,amount,date,payment_method,note,created_by,invoice_id,receipt_snapshot) VALUES($1,$2,$3,$4,$5,$6,'Advance Allocation',$7,$8,$9,$10::jsonb)",[payment,shop,advance.customer_id,customer.name,amount,i.postingDate,i.evidence,actor,i.invoiceId,JSON.stringify(receipt)]);
 await c.query('UPDATE customers SET credit_balance=credit_balance-$1,updated_at=NOW() WHERE shop_id=$2 AND id=$3',[amount,shop,advance.customer_id]);
 await c.query('UPDATE sales_transactions SET payment_status=$1 WHERE shop_id=$2 AND id=$3',[plan.invoiceRemaining===0n?'PAID':'PARTIALLY PAID',shop,i.invoiceId]);
 await c.query('INSERT INTO ars_gl_customer_advance_allocations(shop_id,id,advance_id,invoice_id,amount,posting_date,evidence,recorded_by,journal_id,payment_id,expected_available,expected_outstanding) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',[shop,i.id,i.advanceId,i.invoiceId,amount,i.postingDate,i.evidence,actor,journal,payment,decimal(expectedAvailable),decimal(expectedOutstanding)]);
 // No second financial movement: the funds were recorded when received.
 await c.query('COMMIT');return {id:i.id,replayed:false};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
