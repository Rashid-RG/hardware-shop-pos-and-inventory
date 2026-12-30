import {randomBytes,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {verifyInstalledRelease} from './verify.mjs';
import {setTimeout as delay} from 'node:timers/promises';
export async function prepare(shopServer,db,port) {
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
 await request('auth/logout',{});
 await request('profile',undefined,401);
 console.log('PASS  One sample invoice, 12 to 10 hammers, Rs. 50 collected, Rs. 150 outstanding. Duplicate and oversell checks passed.');
 return {email,password};
}
