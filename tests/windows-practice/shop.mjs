import {randomBytes,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {verifyInstalledRelease} from './verify.mjs';
import {setTimeout as delay} from 'node:timers/promises';
export async function prepare(shopServer,db,port,verifyReturns=false) {
 const base='http://127.0.0.1:'+port;
 let ready;
 for(let i=0;i<120&&!ready;i++){
   if(!shopServer.pid||shopServer.exitCode!=null)throw Error('Practice server stopped.');
   try{ready=await verifyInstalledRelease('1.1.18',shopServer.pid,port,{businessOnly:true});}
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
   assert.equal(r.status,expected,'Practice setup '+path+' returned '+r.status);
   return r.json();
 }
 const email='test@ars.invalid',password='Try-'+randomBytes(5).toString('hex');
 assert.equal((await request('auth/setup-status')).setupRequired,true);
 await request('auth/setup-admin',{email,password,confirmPassword:password,name:'Practice Manager',
    business:{name:'PRACTICE ONLY',address:'Sample data only',phone:'',invoicePrefix:'TEST'}},201);
 token=(await request('auth/login',{email,password,shopId:'shop-main'})).token;
 assert.ok(token);
 const item=await request('products',{name:'TEST Hammer',sku:'TEST-100',barcode:'TEST-100',category:'Hardware',costPrice:50,sellingPrice:100,quantity:12,reorderLevel:2,description:'Sample stock'});
 const customer=await request('customers',{name:'TEST Customer',creditLimit:10000});
 const rep=await request('employees',{name:'TEST Sales',role:'Cashier',salary:0},201);
 const cash=await request('financial-accounts',{name:'TEST Cash',kind:'Office Cash'},201);
 await request('financial-accounts',{name:'TEST Bank',kind:'Bank'},201);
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
 }
 await request('auth/logout',{});
 await request('profile',undefined,401);
 console.log('PASS  One sample invoice, 12 to 10 hammers, Rs. 50 collected, Rs. 150 outstanding. Duplicate and oversell checks passed.');
 return {email,password};
}
