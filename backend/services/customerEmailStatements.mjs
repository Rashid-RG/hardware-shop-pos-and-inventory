// Monthly statement period and reconciliation gate. No network or PDF renderer.
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const cents=v=>{if(typeof v!=='number'||!Number.isSafeInteger(Math.round(v*100))||Math.abs(v*100-Math.round(v*100))>0.00001||v<0)throw Error('Statement amount requires reconciliation.');return Math.round(v*100);};
export function previousCustomerStatementMonth(asOf){
 if(!day(asOf)||asOf<'1901-01-01')throw Error('Invalid statement business date.');
 const last=new Date(Date.parse(asOf.slice(0,7)+'-01')-86400000).toISOString().slice(0,10);
 return {from:last.slice(0,7)+'-01',to:last,month:last.slice(0,7)};
}
// The supplied ledger must be built from a single trusted database snapshot.
// Reconcile the whole history, not just the month or filtered rows.
export function reconcileCustomerStatement(ledger,asOf,period){
 const expected=previousCustomerStatementMonth(asOf);
 if(period.from!==expected.from||period.to!==expected.to||ledger.hasOpeningDifference!==false||cents(ledger.openingBalance)!==0||!Array.isArray(ledger.entries))throw Error('Statement history requires reconciliation.');
 const seen=new Set();let running=0,opening=0,debit=0,credit=0;const entries=[];
 const categories={'Historical opening':'historicalOpenings','Credit invoice':'creditInvoices','Credit repayment':'payments','Credit refund':'cancellations','Sales return':'returns','Collection refunded':'collectionRefunds'};
 const totals={historicalOpenings:0,creditInvoices:0,payments:0,cancellations:0,returns:0,collectionRefunds:0};
 let prior='';
 for(const row of ledger.entries){
  if(!row.id||seen.has(row.id)||!Object.hasOwn(categories,row.kind)||!day(row.day)||row.day<prior||row.day>asOf||typeof row.reference!=='string'||!row.reference.trim())throw Error('Statement movement requires reconciliation.');
  seen.add(row.id);prior=row.day;
  const d=cents(row.debit),c=cents(row.credit),isDebit=['Historical opening','Credit invoice','Collection refunded'].includes(row.kind);
  if((isDebit?c!==0:d!==0)||d+c<=0)throw Error('Statement movement requires reconciliation.');
  running+=d-c;
  if(!Number.isSafeInteger(running)||running<0||running!==cents(row.balance))throw Error('Statement running balance requires reconciliation.');
  if(row.day<period.from){opening=running;continue;}
  if(row.day>period.to)continue;
  debit+=d;credit+=c;totals[categories[row.kind]]+=d+c;
  entries.push({day:row.day,kind:row.kind,reference:row.reference,debit:d/100,credit:c/100,balance:running/100});
 }
 if(running!==cents(ledger.closingBalance)||!Number.isSafeInteger(debit)||!Number.isSafeInteger(credit)||!Number.isSafeInteger(opening+debit-credit))throw Error('Statement closing balance requires reconciliation.');
 return {...expected,opening:opening/100,debit:debit/100,credit:credit/100,closing:(opening+debit-credit)/100,totals:Object.fromEntries(Object.entries(totals).map(([k,v])=>[k,v/100])),entries};
}
export async function initCustomerEmailStatements(db){
 await db.query(`CREATE TABLE IF NOT EXISTS ars_customer_email_statements(
 shop_id TEXT NOT NULL,customer_id TEXT NOT NULL,customer_created_at TIMESTAMPTZ NOT NULL,preference_revision UUID NOT NULL,recipient TEXT NOT NULL,
 month DATE NOT NULL CHECK(EXTRACT(DAY FROM month)=1),state TEXT NOT NULL DEFAULT 'held' CHECK(state IN ('held','cancelled')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(shop_id,customer_id,month));`);
}
