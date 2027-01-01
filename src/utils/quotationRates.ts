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
