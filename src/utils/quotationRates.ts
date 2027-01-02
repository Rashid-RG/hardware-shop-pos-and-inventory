import {invoiceLinePricing,validStoredMoney} from './invoiceTotals.ts';
import {lineDiscount,underMinimum} from './hardwareSales.ts';

import {catalogRate,type BillingMode} from './billingMode.ts';
import type {Product,QuotationItem} from '../types';

export function quoteRate(product:Product,mode:BillingMode,manager:boolean,unitId?:string){
  if(product.status==='Inactive'||product.variants?.length)throw Error('Use Billing for individual variants or review the product status.');
  if(mode!=='retail'&&!manager)throw Error('Ask a manager for trade pricing.');
  const unit=product.sharedStockUnits?.units.find(u=>u.id===unitId);
  if((unitId||product.sharedStockUnits)&&!unit)throw Error('Choose a current selling unit.');
  try{
    return {priceTier:mode==='retail'?undefined:mode,sellingPrice:catalogRate(unit??product,mode)};
  }catch{
    throw Error([product.name,unit?.label,mode+' price missing'].filter(Boolean).join(' · '));
  }
}

// Preserve saved amounts. A new catalog quote is a separate decision.
export function reviewRates(lines:QuotationItem[],products:Product[],shop:string){
  return lines.map(line=>{
    const product=products.find(p=>p.id===line.productId&&p.shopId===shop);
    if(!shop||!product)return 'Product unavailable';
    try{
      const unit=product.sharedStockUnits?.units.find(u=>u.id===line.sellingUnitId);
      if(unit&&(unit.label!==line.sellingUnitLabel||unit.baseUnits!==line.baseUnitsPerSaleUnit))return 'Packaging changed';
      const current=quoteRate(product,line.priceTier||'retail',true,line.sellingUnitId).sellingPrice;
      return current===line.sellingPrice?'':'Current rate Rs. '+current.toFixed(2);
    }catch(error){return (error as Error).message;}
  });
}

// Keep the typed discount separate so reducing the quantity removes an automatic discount.
export function quoteLine(line:QuotationItem,product?:Product){
  if(!validStoredMoney(line.discount)||line.discount>100)return line;
  const count=line.quantity*(line.baseUnitsPerSaleUnit??1);
  return {...line,discount:lineDiscount(product?.saleRules,count,line.discount)};
}

export function quotationIssue(lines:QuotationItem[],subtotal:number,discount:number,total:number,rulesFor?:(id:string)=>Product["saleRules"]){
  const counts=new Map<string,number>();
  for(const [index,line] of lines.entries()){
    const prefix='Line '+(index+1)+' · ';
    const factor=line.baseUnitsPerSaleUnit??1;
    const count=(counts.get(line.productId)??0)+line.quantity*factor;
    if(!Number.isSafeInteger(line.quantity)||line.quantity<1||line.quantity>1e9)
      return prefix+'Enter a whole quantity from 1 to 1,000,000,000.';
    if(!Number.isSafeInteger(factor)||factor<1||!Number.isSafeInteger(count)||count>2147483647)
      return prefix+'Check the pack size and total quantity for this product.';
    counts.set(line.productId,count);
    if(!validStoredMoney(line.discount)||line.discount>100)
      return prefix+'Use a discount from 0 to 100% with up to two decimals.';
    const price=invoiceLinePricing(line.sellingPrice,line.quantity,line.discount,line.discountAmount);
    if(!validStoredMoney(line.sellingPrice)||line.sellingPrice>1e9||!validStoredMoney(price.gross)||price.rupeeDiscount!==(line.discountAmount??0))
      return prefix+'Check the price, quantity and discount.';
  }
  if(!validStoredMoney(discount)||discount>subtotal||discount>1e9)
    return 'Enter an invoice discount up to the subtotal, with at most two decimals (maximum Rs. 1 billion).';
  if(!validStoredMoney(subtotal)||subtotal>9e9||!validStoredMoney(total))
    return 'The quotation exceeds the amount limit. Reduce the quantity.';
  for(const [index,line] of lines.entries()){
    const price=invoiceLinePricing(line.sellingPrice,line.quantity,line.discount,line.discountAmount);
    if(underMinimum(rulesFor?.(line.productId),line.quantity*(line.baseUnitsPerSaleUnit??1),price.lineTotal,subtotal,discount))
      return 'Line '+(index+1)+' is below the minimum price. Check the rate and discounts.';
  }
  return '';
}
