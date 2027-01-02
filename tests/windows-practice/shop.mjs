import {openPracticeLedger} from './ledger.mjs';
import {randomBytes,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {verifyInstalledRelease} from './verify.mjs';
import {setTimeout as delay} from 'node:timers/promises';
export async function prepare(shopServer,db,port,verifyReturns=false) {
 const base='http://127.0.0.1:'+port;
 let ready;
 for(let i=0;i<120&&!ready;i++){
   if(!shopServer.pid||shopServer.exitCode!=null)throw Error('Practice server stopped.');
   try{ready=await verifyInstalledRelease('1.1.21',shopServer.pid,port,{businessOnly:true});}
   catch(e){if(e.name!=='RetryableReadinessError'&&e.constructor.name!=='RetryableReadinessError')throw e;await delay(1000);}
 }
 assert.ok(ready,'No practice server available');
 const scalar=async(sql,values=[])=>Number((await db.query(sql,values)).rows[0].n);
 for(const table of ['sales_transactions','products','users','customers'])assert.equal(await scalar('SELECT count(*) AS n FROM '+table),0);
 let token;
 async function request(path,body,expected=200){
   const headers={'Content-Type':'application/json'};
   if(token)headers.Authorization='Bearer '+token;
   const r=await fetch(base+'/api/'+path+'?shopId=shop-main',{method:body?'POST':'GET',headers,
     redirect:'error',signal:AbortSignal.timeout(20000),body:body?JSON.stringify(body):undefined});
   if(verifyReturns&&r.status!==expected)console.log('Failed test',path,(await r.clone().json()).error);
   assert.equal(r.status,expected,'Practice setup '+path+' returned '+r.status);
   return r.json();
 }
 const email='test@ars.invalid',password='Try-'+randomBytes(5).toString('hex');
 assert.equal((await request('auth/setup-status')).setupRequired,true);
 await request('auth/setup-admin',{email,password,confirmPassword:password,name:'Practice Manager',
    business:{name:'PRACTICE ONLY',address:'Sample data only',phone:'',invoicePrefix:'TEST'}},201);
 token=(await request('auth/login',{email,password,shopId:'shop-main'})).token;
 assert.ok(token);
 const item=await request('products',{name:'TEST Hammer',sku:'TEST-100',barcode:'TEST-100',category:'Hardware',costPrice:50,sellingPrice:100,wholesalePrice:90,quantity:12,reorderLevel:2,description:'Sample stock'});
 const customer=await request('customers',{name:'TEST Customer',creditLimit:10000});
 const rep=await request('employees',{name:'TEST Sales',role:'Cashier',salary:0},201);
 const cash=await request('financial-accounts',{name:'TEST Cash',kind:'Office Cash'},201);
 const bank=await request('financial-accounts',{name:'TEST Bank',kind:'Bank'},201);
 const day=await openPracticeLedger(db,item.id,cash.id,bank.id);
 const bill={requestId:randomUUID(),cartItems:[{product:{id:item.id,name:item.name},quantity:2,discount:0}],customerId:customer.id,salesRepId:rep.id,paymentMethod:'Credit Account',discountAmount:0};
 const tx=await request('transactions',bill);
 assert.equal(Number(tx.total),200);
 assert.equal((await request('transactions',bill)).id,tx.id);
 await request('transactions',{...bill,requestId:randomUUID(),cartItems:[{...bill.cartItems[0],quantity:99}]},400);
 const collection={requestId:randomUUID(),invoiceId:tx.id,amount:50,paymentMethod:'Cash',destinationAccountId:cash.id};
 for(let i=0;i<2;i++)await request('customers/'+customer.id+'/credit-payment',collection);
 assert.equal(await scalar('SELECT count(*) AS n FROM sales_transactions'),1);
 assert.equal(await scalar('SELECT quantity AS n FROM products WHERE id=$1',[item.id]),10);
 assert.equal(await scalar('SELECT credit_balance AS n FROM customers WHERE id=$1',[customer.id]),150);
 assert.equal(await scalar('SELECT count(*) AS n FROM customer_credit_payments'),1);
 const accounts=await request('financial-accounts');
 assert.equal(Number((accounts.accounts||accounts).find(a=>a.id===cash.id)?.balance),50);
 if(verifyReturns){
  const next=await request('transactions',{...bill,requestId:randomUUID(),cartItems:[{...bill.cartItems[0],quantity:1}]});
  const balances=async()=>{const list=await request('financial-accounts');return [await scalar('SELECT quantity AS n FROM products WHERE id=$1',[item.id]),await scalar('SELECT credit_balance AS n FROM customers WHERE id=$1',[customer.id]),Number((list.accounts||list).find(a=>a.id===cash.id).balance)]};
  assert.deepEqual(await balances(),[9,250,50]);
  const path='transactions/'+next.id+'/refund';
  await request(path,{reason:'Practice return'});
  assert.deepEqual(await balances(),[10,150,50]);await request(path,{reason:'Practice return'},400);
  assert.deepEqual(await balances(),[10,150,50]);
  assert.equal(await scalar("SELECT count(*) AS n FROM stock_logs WHERE reference_id=$1 AND type='Return' AND quantity=1 AND refund_costing_snapshot->>'originalCostCents'='5000'",[next.id]),1);
  const review=await request('transactions/'+tx.id+'/mixed-refund-preview');
  assert.equal(review.refundAmount,50);
  assert.equal(review.debtToCancel,150);
  const mixedPath='transactions/'+tx.id+'/refund';
  await request(mixedPath,{reason:'Sample return',refundFundsConfirmed:true,refundReviewFingerprint:review.reviewFingerprint});
  assert.deepEqual(await balances(),[12,0,0]);
  await request(mixedPath,{reason:'Repeated'},400);
  assert.deepEqual(await balances(),[12,0,0]);
  console.log('PASS full credit and mixed returns, cost, stock, customer debt, cash, duplicate rejected.');
  const counter={requestId:randomUUID(),cartItems:[{product:{id:item.id,name:item.name,sellingPrice:100},unitPrice:100,quantity:1,discount:0}],discountAmount:0,customerId:'cust-walkin',reviewedTotal:100,cashReceived:200,paymentMethod:'Cash',paymentStatus:'PAID',destinationAccountId:cash.id,wholesaleMeta:{billingMode:'retail',receiptFormat:'thermal'}};
  const sale=await request('transactions',counter);
  assert.equal((await request('transactions',counter)).id,sale.id);
  assert.equal(await scalar("SELECT count(*) AS n FROM sales_transactions WHERE id=$1 AND customer_id IS NULL AND total=100 AND cash_received=200 AND change_due=100 AND wholesale_meta->>'billingMode'='retail'",[sale.id]),1);
  assert.deepEqual(await balances(),[11,0,100]);
  await request('transactions/'+sale.id+'/refund',{reason:'Practice cash return',refundFundsConfirmed:true});
  assert.deepEqual(await balances(),[12,0,0]);
  console.log('PASS retail walk-in invoice, cash, change, duplicate and full return.');
  const submit=(invoice,action,body,status=200)=>request('item-returns/'+invoice.id+'/'+action,body,status);
  const returned=(count,damaged=0)=>({id:randomUUID(),reason:'Inspected at counter',items:[{lineIndex:0,baseQuantity:count,damaged}]});
  const confirm=async(invoice,body)=>{
    const quote=await submit(invoice,'review',body);
    return {...body,review:quote.review,confirmed:true};
  };
  const invoice=await request('transactions',{...bill,requestId:randomUUID(),cartItems:[{...bill.cartItems[0],quantity:4}]});
  const log=()=>request('item-returns/'+invoice.id);
  assert.equal((await log()).lines[0].sold,4);
  await submit(invoice,'review',returned(5),409);
  await submit(invoice,'review',returned(1,2),409);
  const combo=await confirm(invoice,returned(2,1));
  await submit(invoice,'record',{...combo,confirmed:false},409);
  const stale=await confirm(invoice,returned(1));
  assert.deepEqual(await balances(),[8,400,0]);
  const simultaneous=await Promise.all([submit(invoice,'record',combo),submit(invoice,'record',combo)]);
  assert.equal(simultaneous.filter(x=>x.replayed).length,1);
  assert.deepEqual(await balances(),[9,200,0]);
  assert.equal((await log()).history[0].damaged,1);
  await submit(invoice,'record',stale,409);
  await submit(invoice,'record',{...combo,items:returned(2).items},409);
  await request('transactions/'+invoice.id+'/refund',{reason:'No double refund'},409);
  await request('customers/'+customer.id+'/credit-payment',{...collection,requestId:randomUUID(),invoiceId:invoice.id,amount:150});
  const rest=await confirm(invoice,returned(2));
  // Fail the last insert after the stock, customer, funds and journal writes.
  await db.query(`CREATE FUNCTION practice_fail_payout() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Practice payout rejection'; END $$;
    CREATE TRIGGER practice_failure BEFORE INSERT ON ars_gl_sales_return_refunds
    FOR EACH ROW EXECUTE FUNCTION practice_fail_payout()`);
  try{
    const before=await balances();
    const count=await scalar('SELECT count(*) AS n FROM ars_gl_journals');
    await submit(invoice,'record',rest,409);
    assert.deepEqual(await balances(),before);
    assert.equal(await scalar('SELECT count(*) AS n FROM ars_gl_journals'),count);
    assert.equal((await log()).history.length,1);
  }finally{await db.query('DROP TRIGGER practice_failure ON ars_gl_sales_return_refunds; DROP FUNCTION practice_fail_payout()')}
  const done=await submit(invoice,'record',rest);
  assert.deepEqual([done.summary.debtReduction,done.summary.payout],['50.00','150.00']);
  assert.deepEqual(await balances(),[11,0,0]);
  await submit(invoice,'review',returned(1),409);
  const history=await request('customer-return-history');
  assert.equal(history.returns.find(r=>r.id===rest.id).refunded,150);
  assert.deepEqual(history.returns.find(r=>r.id===rest.id).allocations.map(a=>a.amount),["150.00"]);
  const walk=await request('transactions',{...counter,requestId:randomUUID(),cartItems:[{...counter.cartItems[0],quantity:2}],reviewedTotal:200});
  const bad=await confirm(walk,returned(1,1));
  assert.equal((await submit(walk,'record',bad)).summary.payout,'100.00');
  assert.deepEqual(await balances(),[9,0,100]);
  const last=await confirm(walk,returned(1));
  await submit(walk,'record',last);
  assert.deepEqual(await balances(),[10,0,0]);
  assert.equal((await request('customer-return-history')).returns.length,2);
  const report=await (await fetch(base+'/api/ledger/statements?shopId=shop-main&asOf='+day,{headers:{Authorization:'Bearer '+token}})).json();
  assert.equal(report.integrity.balanced,true);
  assert.deepEqual(report.controls.map(c=>c.difference),Array(4).fill('0.00'));
  const economics=await (await fetch(base+'/api/financial-profit-report?shopId=shop-main&fromDate='+day+'&toDate='+day,{headers:{Authorization:'Bearer '+token}})).json();
  assert.deepEqual([economics.knownCost,economics.expenses,economics.operatingEstimate],[0,100,-100]);
  assert.equal(report.balanceSheet.difference,'0.00');
  assert.equal(report.balanceSheet.assets,'500.00');
  assert.equal(report.profitAndLoss.netProfit,'-100.00');
  console.log('PASS partial returns, damage, replay, stale review, cash and credit, stock value and double entry.');
  const till=await request('financial-accounts',{name:'TEST Drawer',kind:'Office Cash'},201);
  await request('financial-accounts/'+till.id+'/opening-balance',{amount:200,effectiveDate:day,note:'Sample capital'},201);
  const transfer={requestId:randomUUID(),fromAccountId:till.id,toAccountId:bank.id,amount:50,effectiveDate:day};
  await request('financial-transfers',transfer,201);
  await request('financial-transfers',transfer);
  await request('manual-expenses',{requestId:randomUUID(),sourceAccountId:till.id,paymentMethod:'Cash',amount:10,category:'Office',desc:'Sample stationery'},201);
  await request('shop-register',{id:randomUUID(),kind:'Damage',day,reference:'D1',productId:item.id,quantity:1,expected:10,note:'Broken handle'});
  const fin=await (await fetch(base+'/api/ledger/statements?shopId=shop-main&asOf='+day,{headers:{Authorization:'Bearer '+token}})).json();
  assert.deepEqual(fin.controls.map(c=>c.difference),Array(5).fill('0.00'));
  assert.equal(fin.profitAndLoss.netProfit,'-160.00');
  assert.equal(fin.balanceSheet.assets,'640.00');
  assert.equal(fin.balanceSheet.difference,'0.00');
  assert.equal(fin.accounts.find(a=>a.code==='1000').balance,'450.00');
  assert.equal(fin.accounts.find(a=>a.code==='1001').balance,'0.00');
  assert.equal(fin.accounts.find(a=>a.name==='TEST Drawer').balance,'140.00');
  assert.equal(fin.accounts.find(a=>a.name==='TEST Bank').balance,'50.00');
  console.log('PASS new account mapping, opening, transfer, expense, stock and double entry.');
 }
 await request('auth/logout',{});
 await request('profile',undefined,401);
 console.log('PASS  One sample invoice, 12 to 10 hammers, Rs. 50 collected, Rs. 150 outstanding. Duplicate and oversell checks passed.');
 return {email,password};
}
