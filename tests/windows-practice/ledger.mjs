import assert from 'node:assert/strict';

// Only the offline practice launcher calls this fixture. Never upgrade an
// existing database or import balances from an installed application.
export async function openPracticeLedger(db,product,cash,bank){
 await db.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
 try{
  const scope=(await db.query(`SELECT current_user AS owner,current_database() AS db,
    (now() AT TIME ZONE 'Asia/Colombo')::date::text AS day,
    (SELECT count(*) FROM users WHERE email='test@ars.invalid')=1 AND (SELECT count(*) FROM users)=1
    AND (SELECT count(*) FROM products)=1 AND (SELECT count(*) FROM ars_financial_accounts)=2
    AND EXISTS(SELECT 1 FROM products WHERE id=$1 AND shop_id='shop-main' AND sku='TEST-100' AND quantity=12 AND cost_price=50)
    AND NOT EXISTS(SELECT 1 FROM sales_transactions) AND NOT EXISTS(SELECT 1 FROM ars_gl_cutover)
    AND NOT EXISTS(SELECT 1 FROM ars_gl_journals) AND NOT EXISTS(SELECT 1 FROM ars_financial_movements)
    AND NOT EXISTS(SELECT 1 FROM ars_gl_accounts) AND NOT EXISTS(SELECT 1 FROM customers WHERE credit_balance<>0)
    AND NOT EXISTS(SELECT 1 FROM purchase_orders) AS fresh`,[product])).rows[0];
  assert.equal(scope.owner,'practice'); assert.equal(scope.db,'postgres'); assert.equal(scope.fresh,true);
  const controls={
    Asset:['inventory','receivables','employeeAdvances','supplierAdvances','cheques','fixedAssets'],
    Liability:['customerCredits','tax','salaryPayable','epfPayable','etfPayable','supplierPayables','importPayables','loans'],
    Equity:['capital','retainedEarnings'],Revenue:['sales'],
    Expense:['costOfGoods','inventoryRounding','operatingExpense','salary','employerContributions','purchaseReturnVariance']
  };
  async function map(code,kind,key,source='control',name=key.replace(/[A-Z]/g,s=>' '+s.toLowerCase())){
    await db.query("INSERT INTO ars_gl_accounts(shop_id,code,name,kind) VALUES ('shop-main',$1,$2,$3)",[code,name[0].toUpperCase()+name.slice(1),kind]);
    await db.query(`INSERT INTO ars_gl_account_mappings(shop_id,mapping_kind,source_id,account_code,evidence,recorded_by)
      VALUES('shop-main',$1,$2,$3,'Disposable sample account','Practice')`,[key,source,code]);
  }
  for(const [idx,[kind,keys]] of Object.entries(controls).entries()){
    for(const [n,key] of keys.entries())await map(String((idx+1)*1000+n),kind,key);
  }
  await map('1100','Asset','financialAccount',cash,'TEST Cash');
  await map('1101','Asset','financialAccount',bank,'TEST Bank');
  await db.query(`INSERT INTO ars_gl_cutover(shop_id,cutover_date,evidence,approved_by,posting_enabled)
    VALUES('shop-main',$1,'PRACTICE ONLY - fresh synthetic ledger','Practice',true)`,[scope.day]);
  await db.query(`INSERT INTO ars_gl_journals(shop_id,id,posting_date,source_kind,source_id,description,recorded_by)
    VALUES('shop-main','practice-opening',$1,'Opening','practice-opening','12 TEST Hammers at Rs. 50','Practice')`,[scope.day]);
  await db.query(`INSERT INTO ars_gl_lines(shop_id,journal_id,line_no,account_code,debit,credit) VALUES
    ('shop-main','practice-opening',1,'1000',600,0),('shop-main','practice-opening',2,'3000',0,600)`);
  await db.query('COMMIT');
  return scope.day;
 }catch(error){await db.query('ROLLBACK');throw error}
}
