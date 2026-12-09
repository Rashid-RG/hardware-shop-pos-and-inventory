import type {Product} from '../types';
import {validStoredMoney} from './invoiceTotals';

type StockProduct=Pick<Product,'quantity'|'costPrice'|'sellingPrice'|'variants'|'sharedStockUnits'>;
const MAX=999999999999999n;
const qty=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=2147483647;
const cents=(n:number)=>BigInt(Math.round(n*100));
/** Display-only estimate. Never multiply a Box rate by base-piece stock or
 * value independently stocked variants at the parent catalogue rate. */
export function dashboardStockMetrics(products:readonly StockProduct[]){
 let inventory=0n,potential=0n,valuationIssues=0,pricingIssues=0;
 for(const p of products){
  const variants=p.variants??[];
  if(!qty(p.quantity)||(variants.length>0&&(!!p.sharedStockUnits||variants.some(v=>!qty(v.quantity))||variants.reduce((n,v)=>n+v.quantity,0)!==p.quantity))){
   valuationIssues++;pricingIssues++;continue;
  }
  const baseRates=p.sharedStockUnits?.units.filter(u=>u.baseUnits===1);
  const rows=variants.length?variants:[{quantity:p.quantity,costPrice:p.costPrice,sellingPrice:p.sharedStockUnits?(baseRates?.length===1?baseRates[0].sellingPrice:NaN):p.sellingPrice}];
  for(const r of rows){
   if(r.quantity===0)continue;
   if(!validStoredMoney(r.costPrice)||r.costPrice<=0){valuationIssues++;pricingIssues++;continue;}
   const value=BigInt(r.quantity)*cents(r.costPrice);inventory+=value;
   if(!validStoredMoney(r.sellingPrice)||r.sellingPrice<=0){pricingIssues++;continue;}
   potential+=BigInt(r.quantity)*cents(r.sellingPrice)-value;
  }
 }
 return {inventoryValue:valuationIssues||inventory>MAX?null:Number(inventory)/100,potentialProfit:valuationIssues||pricingIssues||potential>MAX||potential< -MAX?null:Number(potential)/100,valuationIssues,pricingIssues};
}
