import type {PoolClient} from 'pg';
import type {ProductVariant} from '../src/types';
import {moneyCents} from './generalLedger';
import {validStoredMoney} from '../src/utils/invoiceTotals';
import {weightedSalesReturnCost} from './salesReturnCosting';

const MAX=2147483647;
export function restoredQuantity(existing:number,returned:number){
 if(!Number.isSafeInteger(existing)||existing<0||!Number.isSafeInteger(returned)||returned<=0||existing+returned>MAX)throw Error('Invalid or excessive returned stock quantity.');
 return existing+returned;
}

/** The existing quantity-only restock must increase the carrying value by
 * exactly the historical cost being debited to inventory in the return journal.
 * Otherwise weighted revaluation and any rounding variance need separate approval. */
export function assertReturnCarryingValue(quantity:number,unitCost:number,originalCost:bigint){
 if(!Number.isSafeInteger(quantity)||quantity<=0||quantity>MAX||!validStoredMoney(unitCost)||unitCost<=0||originalCost<=0n)throw Error('Verified sales return carrying cost required.');
 if(moneyCents(unitCost.toFixed(2))*BigInt(quantity)!==originalCost)throw Error('Sales return carrying value differs from original cost; inventory reconciliation required.');
}

/** Production posting entry: hold the product lock through both the valuation
 * check and the stock mutation. Never guess the cost of a missing variant. */
export async function restoreReconciledPartialSaleStock(c:PoolClient,input:Parameters<typeof restorePartialSaleStock>[1],originalCost:bigint){
 const p=(await c.query('SELECT cost_price,variants_json FROM products WHERE shop_id=$1 AND id=$2 FOR UPDATE',[input.shopId,input.productId])).rows[0];
 if(!p)throw Error('Return stock product requires reconciliation.');
 const variants:ProductVariant[]=Array.isArray(p.variants_json)?p.variants_json:[];
 const matches=input.variantId?variants.filter(v=>v.id===input.variantId):[];
 if(input.variantId&&matches.length!==1)throw Error('Return variant cost requires reconciliation.');
 const unitCost=Number(input.variantId?matches[0].costPrice:p.cost_price);
 assertReturnCarryingValue(input.returnedBaseQuantity,unitCost,originalCost);
 return restorePartialSaleStock(c,input);
}

/** Revalue inspected returned goods using immutable historical incoming cost.
 * Caller owns the transaction, posts the matching rounding journal, and saves
 * this snapshot. Product lock is retained through quantity and rate writes. */
export async function restoreWeightedPartialSaleStock(c:PoolClient,input:Parameters<typeof restorePartialSaleStock>[1],originalCost:bigint){
 const p=(await c.query('SELECT quantity,cost_price,variants_json FROM products WHERE shop_id=$1 AND id=$2 FOR UPDATE',[input.shopId,input.productId])).rows[0];
 if(!p)throw Error('Return stock product requires reconciliation.');
 const variants:ProductVariant[]=Array.isArray(p.variants_json)?p.variants_json:[];
 const matches=input.variantId?variants.filter(v=>v.id===input.variantId):[];
 if(input.variantId&&matches.length!==1)throw Error('Return variant cost requires reconciliation.');
 const v=matches[0];
 const costing=weightedSalesReturnCost({existingQuantity:Number(v?v.quantity:p.quantity),existingUnitCost:Number(v?v.costPrice:p.cost_price),returnedBaseQuantity:input.returnedBaseQuantity,originalCost});
 const restored=await restorePartialSaleStock(c,input);
 if(input.variantId){
  const after=(await c.query('SELECT variants_json FROM products WHERE shop_id=$1 AND id=$2 FOR UPDATE',[input.shopId,input.productId])).rows[0];
  const current:ProductVariant[]=after?.variants_json;
  if(!Array.isArray(current)||current.filter(x=>x.id===input.variantId).length!==1)throw Error('Returned variant requires reconciliation.');
  const variant=current.find(x=>x.id===input.variantId)!;
  if(Number(variant.quantity)!==costing.newQuantity)throw Error('Returned variant quantity requires reconciliation.');
  variant.costPrice=costing.newUnitCost;
  await c.query('UPDATE products SET variants_json=$1::jsonb,cost_price=$2,updated_at=NOW() WHERE shop_id=$3 AND id=$4',[JSON.stringify(current),current[0].costPrice,input.shopId,input.productId]);
 }else{
  if(restored.stockAfter!==costing.newQuantity)throw Error('Returned stock quantity requires reconciliation.');
  await c.query('UPDATE products SET cost_price=$1,updated_at=NOW() WHERE shop_id=$2 AND id=$3',[costing.newUnitCost,input.shopId,input.productId]);
 }
 return costing;
}

/** Internal helper: caller must reconcile invoice quantities, lock invoice and
 * customer, and post the return journal in the same database transaction.
 * Only inspected sellable goods may use this path. */
export async function restorePartialSaleStock(c:PoolClient,input:{shopId:string;returnId:string;invoiceLineIndex:number;productId:string;variantId?:string|null;sellingUnitId?:string|null;unitsPerSaleUnit:number;returnedBaseQuantity:number;actor:string}){
 const {shopId,returnId,invoiceLineIndex,productId,variantId,sellingUnitId,unitsPerSaleUnit,returnedBaseQuantity,actor}=input;
 if(!shopId||!returnId||!productId||!actor||!Number.isSafeInteger(invoiceLineIndex)||invoiceLineIndex<0||!Number.isSafeInteger(unitsPerSaleUnit)||unitsPerSaleUnit<=0||!Number.isSafeInteger(returnedBaseQuantity)||returnedBaseQuantity<=0)throw Error('Valid original stock snapshot required.');
 const p=(await c.query('SELECT name,status,quantity,variants_json,shared_stock_units FROM products WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,productId])).rows[0];
 if(!p||p.status==='Inactive')throw Error('Return stock product requires reconciliation.');
 const variants:ProductVariant[]=Array.isArray(p.variants_json)?p.variants_json:[];
 let next:number;
 if(sellingUnitId){
 if(!p.shared_stock_units||variants.length||variantId)throw Error('Original shared stock is incompatible with current product.');
 next=restoredQuantity(Number(p.quantity),returnedBaseQuantity);
 await c.query('UPDATE products SET quantity=$1,updated_at=NOW() WHERE shop_id=$2 AND id=$3',[next,shopId,productId]);
 }else if(variantId){
 if(p.shared_stock_units||unitsPerSaleUnit!==1)throw Error('Original variant stock is incompatible with current product.');
 const matches=variants.filter(v=>v.id===variantId);
 if(matches.length!==1||variants.some(v=>!Number.isSafeInteger(Number(v.quantity))||Number(v.quantity)<0)||variants.reduce((n,v)=>n+Number(v.quantity),0)!==Number(p.quantity))throw Error('Variant stock requires reconciliation.');
 matches[0].quantity=restoredQuantity(Number(matches[0].quantity),returnedBaseQuantity);
 next=restoredQuantity(Number(p.quantity),returnedBaseQuantity);
 await c.query('UPDATE products SET quantity=$1,variants_json=$2::jsonb,updated_at=NOW() WHERE shop_id=$3 AND id=$4',[next,JSON.stringify(variants),shopId,productId]);
 }else{
 if(p.shared_stock_units||variants.length||unitsPerSaleUnit!==1)throw Error('Original stock structure requires reconciliation.');
 next=restoredQuantity(Number(p.quantity),returnedBaseQuantity);
 await c.query('UPDATE products SET quantity=$1,updated_at=NOW() WHERE shop_id=$2 AND id=$3',[next,shopId,productId]);
 }
 await c.query("INSERT INTO stock_logs(id,shop_id,date,product_id,product_name,type,quantity,reason,user_name,reference_id) VALUES($1,$2,NOW(),$3,$4,'Stock In',$5,'Partial Sales Return',$6,$7)",[JSON.stringify(['sales-return',shopId,returnId,invoiceLineIndex]),shopId,productId,p.name,returnedBaseQuantity,actor,returnId]);
 return {restoredBaseQuantity:returnedBaseQuantity,stockAfter:next};
}
