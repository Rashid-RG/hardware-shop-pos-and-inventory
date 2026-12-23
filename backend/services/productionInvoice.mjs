// Server-only boundaries for a future, explicitly enrolled installation.
// No browser-supplied origins, background timer or activation on import.
import {readProductionInvoiceOwner} from './productionInvoiceOwner.mjs';
import {holdProductionInvoice} from './customerEmailDelivery.mjs';
import {runCustomerEmailWorker,recoverInterruptedCustomerDelivery} from './customerEmailWorker.mjs';
import {createCustomerFinancialAdapter} from './managedCustomerFinancialAdapter.mjs';
import {createCustomerEmailRuntimeStage} from './customerEmailRuntimeStage.mjs';
import {syncCustomerRevocations} from './customerConsentSync.mjs';
import {prepareCustomerInvoiceOrReceipt} from '../customerEmailPreparation.ts';

const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
function admitted(scope){
 return scope?.mode==='production-invoices' && scope.enabled===true && scope.testDeliveryDisabled===true &&
  uuid(scope.setupId) && uuid(scope.originalOwnerRevision) && scope.setupId!==scope.originalOwnerRevision &&
  Number.isSafeInteger(scope.activatedAt) && scope.activatedAt>0 && scope.activatedAt<=Date.now();
}

// Only a checkout callback inside the original sale transaction may use this.
// Local evidence only. No network operation is permitted inside checkout.
export async function queueProductionInvoiceAtSale(client,sale,scope){
 if(!admitted(scope)||!sale?.shopId||!sale.id||!sale.customerId||sale.customerId==='cust-walkin')return false;
 const {setupId,activatedAt}=scope;
 await client.query('SAVEPOINT ars_production_invoice');
 try{
  if(!await readProductionInvoiceOwner(client,scope))return false;
  const row=await client.query(`SELECT 1 FROM sales_transactions t
   JOIN ars_customer_email_verification v ON v.shop_id=t.shop_id AND v.customer_id=t.customer_id
   WHERE t.shop_id=$1 AND t.customer_id=$2 AND t.id=$3 AND t.status='Completed'
   AND t.xmin=pg_current_xact_id()::xid
   AND v.verified_at>=to_timestamp($4::double precision/1000)
   AND t.date>=v.verified_at AND v.verified_at<=transaction_timestamp()`,
    [sale.shopId,sale.customerId,sale.id,activatedAt]);
  if(row.rowCount!==1)return false;
  return await holdProductionInvoice(client,{shopId:sale.shopId,customerId:sale.customerId,invoiceId:sale.id},setupId);
 }catch{
  await client.query('ROLLBACK TO SAVEPOINT ars_production_invoice');
  console.warn('Invoice email unavailable. Review customer delivery history.');
  return false;
 }finally{await client.query('RELEASE SAVEPOINT ars_production_invoice');}
}

// The installed host must pin the separate service and retain production
// consent evidence separately. Recheck owner, local database and shop before
// every hosted inspection or submission. Never use the TEST journal exception.
export function productionInvoiceCycle({scope,db,allowed,openContext,shops,logo,currentShop=shop=>shop}){
 if(!admitted(scope)||typeof allowed!=='function'||typeof logo!=='function'||typeof openContext!=='function')
  throw Error('Separate production enrollment required.');
 const {setupId,originalOwnerRevision,activatedAt}=scope;
 const active=()=>admitted(scope)&&scope.setupId===setupId&&scope.originalOwnerRevision===originalOwnerRevision&&
  scope.activatedAt===activatedAt&&allowed()===true;
 return createCustomerEmailRuntimeStage({
  allowed:active,shops,
  openContext:async()=>{
   const ctx=await openContext();
   if(!active()||ctx?.binding?.ownerId!=='self_'+setupId||ctx.binding.installationId!==setupId||
      ctx.binding.credentialId!==setupId||ctx.ownerRevision!==originalOwnerRevision||
      ctx.guard?.installationRevision!==setupId||!await ctx.current())return null;
   return ctx;
  },
  recover:shopId=>recoverInterruptedCustomerDelivery(db,shopId,setupId),
  syncRevocations:(context,allowed)=>syncCustomerRevocations({...context,allowed,limit:1}),
  run:async({context,shop,guard,allowed})=>{
   const snapshot=JSON.stringify(shop);
   const profileCurrent=()=>allowed()&&JSON.stringify(currentShop(shop))===snapshot;
   const adapter=createCustomerFinancialAdapter({client:context.client,binding:context.binding,shop});
   return runCustomerEmailWorker({db,shop,allowed:profileCurrent,guard,...adapter,invoiceOnly:true,productionSetupId:setupId,
    prepare:job=>prepareCustomerInvoiceOrReceipt(db,job.id,shop,logo(shop),false)});
  }
 });
}
