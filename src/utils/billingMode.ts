import type {CartItem, Product} from '../types';
export const billingModes = ['retail','wholesale','dealer'] as const;
export type BillingMode = typeof billingModes[number];
export function isBillingMode(x:unknown):x is BillingMode {
  return billingModes.some(mode=>mode===x);
}
type Rates = {sellingPrice:number;wholesalePrice?:number;dealerPrice?:number};
export function catalogRate(source:Rates,mode:BillingMode):number {
  const value=mode==='retail'?source.sellingPrice:mode==='wholesale'?source.wholesalePrice:source.dealerPrice;
  if(!isBillingMode(mode)||typeof value!=='number'||!Number.isFinite(value)||value<=0||value>1e9||Math.round(value*100)/100!==value)
    throw Error('Set a valid '+mode+' price first.');
  return value;
}
export function priceSource(p:Product,variantId?:string,unitId?:string):Rates {
  if(p.sharedStockUnits || unitId){
    const unit=p.sharedStockUnits?.units.find(u=>u.id===unitId);
    if(!unit || variantId || p.variants?.length)throw Error('Choose an available selling unit.');
    return unit;
  }
  if(p.variants?.length||variantId){
    const variant=p.variants?.find(v=>v.id===variantId);
    if(!variant)throw Error('Choose an available variant.');
    return variant;
  }
  return p;
}
// Compute the whole replacement before the caller commits any UI state.
export function repriceInvoice(lines:CartItem[],mode:BillingMode,manager:boolean,products:Product[]):CartItem[] {
  if(!isBillingMode(mode)||(!manager&&mode!=='retail'))throw Error('Manager access is required for trade pricing.');
  return lines.map(line=>{
    const product=products.find(p=>p.id===line.product.id&&p.shopId===line.product.shopId);
    if(!product||product.status==='Inactive')throw Error(line.product.name+' is unavailable.');
    try{
      const source=priceSource(product,line.variantId,line.sellingUnitId);
      const rate=catalogRate(source,mode);
      const tier=mode==='retail'?undefined:mode;
      return {...line,product,unitPrice:source.sellingPrice,priceTier:tier,
        customUnitPrice:tier?rate:undefined,priceOverrideReason:undefined};
    }catch(e){throw Error([product.name,line.variantName,line.variantUnit].filter(Boolean).join(' · ')+': '+(e as Error).message);}
  });
}
export function checkBillRate(source:Rates,mode:BillingMode,line:Pick<CartItem,'priceTier'|'unitPrice'|'customUnitPrice'|'priceOverrideReason'>){
  const rate=catalogRate(source,mode);
  if(line.unitPrice!==source.sellingPrice)throw Error('Retail price changed. Select the billing mode again.');
  if(line.customUnitPrice!==undefined && !line.priceTier && line.priceOverrideReason?.trim())return; // manager check at checkout
  if(line.priceTier!==(mode==='retail'?undefined:mode)||(line.customUnitPrice??line.unitPrice)!==rate)
    throw Error('Price changed. Select the billing mode again.');
}
export function cashTender(text:string,total:number) {
  const paid=text.trim()===''?total:Number(text);
  if((text.trim()!==''&&!/^\d+(\.\d{1,2})?$/.test(text.trim()))||!Number.isFinite(paid)||paid>9999999999.99||paid<total||paid<0)
    throw Error('Enter cash covering the bill with up to two decimal places.');
  return {paid,change:(Math.round(paid*100)-Math.round(total*100))/100};
}
export function checkSaleMode(mode:unknown,customerId:unknown,method:unknown,status:unknown,protectedRequest:boolean,manager:boolean){
  if(mode===undefined)return false; // Existing clients keep the registered wholesale flow.
  if(!isBillingMode(mode)||!protectedRequest)throw Error('Choose a valid protected billing mode.');
  if(mode!=='retail'&&!manager)throw Error('Manager access is required for trade pricing.');
  if(customerId!=='cust-walkin')return false;
  if(mode!=='retail'||status!=='PAID'||!['Cash','Bank Transfer','Credit Card','Debit Card','Mobile Wallet','QR Code'].includes(String(method)))
    throw Error('Walk-in sales require full retail payment.');
  return true;
}
