import type {Product,QuotationItem} from '../types';
import type {BillingMode} from './billingMode.ts';
import {quoteRate,quoteLine,quotationIssue} from './quotationRates.ts';
import {decimalRatio,roundedRatio,invoiceLinePricing,invoiceTotals,moneyPercent,moneyTimesQuantity,validStoredMoney} from './invoiceTotals.ts';
import {validateSharedStock} from './unitConversion.ts';

export function businessEstimate(amount:number,discount:number,tax:number,kind:'invoice'|'item'){
  if(!validStoredMoney(amount)||![discount,tax].every(n=>validStoredMoney(n)&&n<=100))return null;
  const line=invoiceLinePricing(amount,1,kind==='item'?discount:0);
  const reduction=kind==='invoice'?moneyPercent(line.lineTotal,discount):0;
  const totals=invoiceTotals(line.lineTotal,tax,reduction);
  if(!validStoredMoney(totals.total))return null;
  return {...totals,discount:reduction+line.lineDiscountTotal};
}

export function sellingEstimate(cost:number,percent:number,kind:'margin'|'markup'){
  if(!validStoredMoney(cost)||!validStoredMoney(percent)||(kind==='margin'&&percent>=100))return null;
  const cents=BigInt(Math.round(cost*100)),bp=BigInt(Math.round(percent*100));
  const value=kind==='margin'?roundedRatio(cents*10000n,10000n-bp):roundedRatio(cents*(10000n+bp),10000n);
  const price=Number(value)/100;
  return validStoredMoney(price)?price:null;
}

// A tiny binary residue at a room boundary must not add a whole box.
export function tileCount(length:number,width:number,deduction:number,tileL:number,tileW:number,waste:number){
  const values=[length,width,deduction,tileL,tileW,waste];
  if(!values.every(x=>Number.isFinite(x)&&x>=0&&x<=1e9)||!tileL||!tileW)return 0;
  const [l,w,d,x,y,p]=values.map(decimalRatio);
  const area=l.numerator*w.numerator*d.denominator-d.numerator*l.denominator*w.denominator;
  if(area<=0n)return 0;
  const top=area*x.denominator*y.denominator*(100n*p.denominator+p.numerator);
  const bottom=l.denominator*w.denominator*d.denominator*x.numerator*y.numerator*100n*p.denominator;
  const count=Number((top+bottom-1n)/bottom);
  return Number.isSafeInteger(count)?count:0;
}

export function tileOrder(product:Product,tiles:number,mode:BillingMode,manager:boolean,unitId:string,
  legacyUnit:''|'box'|'tile',manualSize:number,taxRate=0){
  if(product.saleRules?.measure)throw Error('Choose a tile product stocked by piece or box.');
  const config=product.sharedStockUnits;
  if(config){
    validateSharedStock(config);
    if(!/^(pieces?|pcs?\.?|tiles?)$/i.test(config.baseUnit.trim()))
      throw Error('Choose a tile product stocked by piece.');
  }else if(!legacyUnit)throw Error('Choose how this product is counted in stock.');
  const unit=config?.units.find(u=>u.id===unitId);
  const rate=quoteRate(product,mode,manager,unitId||undefined);
  const size=unit?.baseUnits??manualSize;
  if(!Number.isSafeInteger(size)||size<1||!Number.isSafeInteger(tiles)||tiles<1)throw Error('Check the room, tile dimensions and pack size.');
  const packs=Math.ceil(tiles/size);
  const quantity=!config&&legacyUnit==='tile'?packs*size:packs;
  const stock=quantity*(unit?.baseUnits??1);
  const gross=moneyTimesQuantity(rate.sellingPrice,quantity);
  if(quantity>1e9||!Number.isSafeInteger(stock)||stock>2147483647||!validStoredMoney(gross))throw Error('Reduce the quantity or check the price.');
  const item:QuotationItem={productId:product.id,productName:product.name,quantity,discount:0,...rate,
    sellingUnitId:unit?.id,sellingUnitLabel:unit?.label,baseUnitsPerSaleUnit:unit?.baseUnits};
  const rated=quoteLine(item,product);
  const total=invoiceLinePricing(rate.sellingPrice,quantity,rated.discount).lineTotal;
  const issue=quotationIssue([rated],total,0,invoiceTotals(total,taxRate).total,()=>product.saleRules);
  if(issue)throw Error(issue);
  return {item,stock,total,bulkDiscount:rated.discount,packPrice:moneyTimesQuantity(rate.sellingPrice,quantity/packs)};
}

const ceilRatio=(n:bigint,d:bigint)=>Number((n+d-1n)/d);
export function paintEstimate(perimeter:number,height:number,doors:number,windows:number,coats:number,coverage:number){
  if(![perimeter,height,coats,coverage].every(x=>Number.isFinite(x)&&x>0&&x<=1e9)||
     ![doors,windows,coats].every(x=>Number.isSafeInteger(x)&&x>=0&&x<=1e9))return null;
  const [p,h,c]=[perimeter,height,coverage].map(decimalRatio);
  const scale=p.denominator*h.denominator;
  const net=p.numerator*h.numerator-BigInt(doors*21+windows*15)*scale;
  if(net<0n)return null;
  const n=net*BigInt(coats)*c.denominator,d=scale*c.numerator;
  // Round the same unrounded volume independently for either container size.
  const gallons=ceilRatio(n,d), liters=ceilRatio(n*3785411784n,d*1000000000n);
  return Number.isSafeInteger(liters)?{gallons,liters}:null;
}

export function timberEstimate(lengthFt:number,widthIn:number,heightIn:number,quantity:number,price:number){
  if(![lengthFt,widthIn,heightIn].every(x=>Number.isFinite(x)&&x>0&&x<=1e9)||
     !Number.isSafeInteger(quantity)||quantity<1||!validStoredMoney(price))return null;
  const [l,w,h]=[lengthFt,widthIn,heightIn].map(decimalRatio);
  const n=l.numerator*w.numerator*h.numerator,d=144n*l.denominator*w.denominator*h.denominator;
  const cost=Number(roundedRatio(n*BigInt(quantity)*BigInt(Math.round(price*100)),d))/100;
  return validStoredMoney(cost)?cost:null;
}

export function orderEstimate(demand:number,ordering:number,holding:number,days:number){
  if(![demand,days].every(x=>Number.isSafeInteger(x)&&x>=0&&x<=2147483647)||
     !validStoredMoney(ordering)||!validStoredMoney(holding)||!holding)return null;
  const annual=BigInt(demand);
  const n=2n*annual*BigInt(Math.round(ordering*100)),d=BigInt(Math.round(holding*100));
  // First whole quantity whose square reaches the exact EOQ ratio.
  let low=0n,high=1n;
  while(high*high*d<n)high*=2n;
  while(low<high){
    const mid=(low+high)/2n;
    if(mid*mid*d>=n)high=mid;
    else low=mid+1n;
  }
  const safety=ceilRatio(annual*3n,365n);
  const point=ceilRatio(annual*BigInt(days),365n)+safety;
  return high<=2147483647n&&point<=2147483647?{eoq:Number(high),point,safety}:null;
}
