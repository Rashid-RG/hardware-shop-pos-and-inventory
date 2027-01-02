import {validPrice} from './productPricing.ts';
import {openingSharedQuantity, validateSharedStock, type SharedStockUnits} from './unitConversion.ts';

export const stockUnits = ['Piece','Pair','Box','Dozen','Carton'] as const;
export type StockUnit = typeof stockUnits[number];
export type PackDraft = {
  label:StockUnit;
  factor:string;
  count:number;
  retail:string;
  wholesale:string;
  dealer:string;
};

export const unitPlurals:Record<StockUnit,string>={
  Piece:'pieces',Pair:'pairs',Box:'boxes',Dozen:'dozen',Carton:'cartons'
};

export function unitCount(count:number,unit:string) {
  const label = count!==1 && Object.hasOwn(unitPlurals,unit) ? unitPlurals[unit as StockUnit] : unit;
  return count+' '+label;
}

export function stockCount(count:number,unit?:string){
  if(!unit)return count+(count===1?' individual unit':' individual units');
  const text=unitCount(count,unit);
  return text.replace(/^(\d+ )([a-z])/,(_,n,c)=>n+c.toUpperCase());
}

export function packDescription(label:string,factor:number,base?:string){
  return '1 '+label+' = '+stockCount(factor,base);
}

export function packChoices(base:StockUnit):StockUnit[] {
  if(base==='Piece')return ['Pair','Box','Dozen','Carton'];
  if(base==='Pair')return ['Box','Dozen','Carton'];
  if(base==='Dozen')return ['Box','Carton'];
  return base==='Box'?['Carton']:[];
}

export function fixedFactor(unit:StockUnit) {
  return unit==='Pair'?'2':unit==='Dozen'?'12':'';
}

const unitNames = new Map<string,StockUnit>([
  ['piece','Piece'],['pieces','Piece'],['pc','Piece'],['pcs','Piece'],
  ['pair','Pair'],['pairs','Pair'],['pr','Pair'],
  ['box','Box'],['boxes','Box'],
  ['dozen','Dozen'],['dozens','Dozen'],['doz','Dozen'],['dz','Dozen'],
  ['carton','Carton'],['cartons','Carton'],['ctn','Carton']
]);

function unitKey(label:string) {
  const key=label.normalize('NFKC').trim().toLowerCase().replace(/\.$/,'');
  return unitNames.get(key) ?? key;
}

// The base count is the entire shared balance. A box is another way to sell it.
export function boxBreakdown(pieces:number,size:number):string {
  if(!Number.isSafeInteger(pieces)||pieces<0||!Number.isSafeInteger(size)||size<2)return '';
  const boxes=Math.floor(pieces/size);
  const loose=pieces%size;
  if(!boxes)return pieces===1?'1 piece':unitCount(pieces,'Piece');
  return (boxes===1?'1 box':unitCount(boxes,'Box'))+(loose===1?' + 1 piece':loose?' + '+unitCount(loose,'Piece'):'');
}

export function availableStockLabel(config:SharedStockUnits,total:number):string {
  const base=unitCount(total,config.baseUnit);
  if(unitKey(config.baseUnit)!=='Piece')return base;
  if(total===1)return '1 piece';
  const box=config.units.find(u=>unitKey(u.label)==='Box'&&u.baseUnits>1);
  if(!box||total<box.baseUnits)return base;
  const split=boxBreakdown(total,box.baseUnits);
  return split?split+' ('+base+')':base;
}

type PriceRowInput={label:string;baseUnits?:number;prices:readonly (string|number)[]};
export function boxWarnings(rows:readonly PriceRowInput[],row:PriceRowInput,currency:string):string[] {
  const size=row.baseUnits;
  if(unitKey(row.label)!=='Box'||!size||!Number.isSafeInteger(size)||size<2)return [];
  const piece=rows.find(r=>r.baseUnits===1&&unitKey(r.label)==='Piece');
  if(!piece)return [];
  const messages:string[]=[];
  for(const [slot,tier] of [[1,'Wholesale'],[0,'Retail'],[2,'Dealer']] as const){
    const each=Number(piece.prices[slot]),box=Number(row.prices[slot]);
    if(!validPrice(each)||!validPrice(box))continue;
    // Compare whole cents within a single tier. No automatic price changes.
    const extra=Math.round(box*100)-Math.round(each*100)*size;
    if(extra>0)messages.push(tier+' box costs '+currency.trim()+' '+(extra/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+' more than '+size+' pieces');
  }
  return messages;
}

export function prescribedSize(base:string,label:string):number | undefined {
  const key=unitKey(label);
  if(!key)return undefined;
  if(key===unitKey(base))return 1;
  if(key==='Pair'||key==='Dozen')return Number(fixedFactor(key));
  return undefined;
}

// Validate only newly defined pack structures. Historical sales keep their recorded conversion.
export function validatePackagingSetup(config:SharedStockUnits) {
  validateSharedStock(config);
  const base=unitKey(config.baseUnit);
  const labels=new Set<string>();
  const allowed=stockUnits.find(u=>u===base);
  const choices=allowed?packChoices(allowed):undefined;
  for(const unit of config.units){
    const key=unitKey(unit.label);
    if(!key||labels.has(key))throw Error('Enter a unique name for each selling unit.');
    labels.add(key);
    const known=stockUnits.find(u=>u===key);
    if(choices&&known&&key!==base&&!choices.includes(known))
      throw Error('Choose a smaller stock unit to sell by '+key+'.');
    const size=prescribedSize(config.baseUnit,unit.label);
    if(size!==undefined&&unit.baseUnits!==size)
      throw Error(unit.label+' must contain '+unitCount(size,config.baseUnit)+'.');
    if(unit.baseUnits>2147483647||(key!==base&&unit.baseUnits<2))
      throw Error('Enter at least 2 whole stock units per '+unit.label+'.');
    if(unit.sellingPrice<=0||unit.sellingPrice>1_000_000_000||Math.round(unit.sellingPrice*100)/100!==unit.sellingPrice)
      throw Error('Enter a positive retail price with at most two decimals for '+unit.label+'.');
  }
  if(!labels.has(base))throw Error('Add the base stock unit as a selling unit.');
}

export function openingStock(base:StockUnit,quantity:number,packs:PackDraft[]) {
  if(!stockUnits.includes(base)||!Number.isSafeInteger(quantity)||quantity<0||quantity>2147483647)
    throw Error('Check the stock unit and opening quantity.');
  const allowed = new Set(packChoices(base));
  let total = quantity;
  for(const pack of packs){
    const fixed = fixedFactor(pack.label);
    if(!allowed.delete(pack.label)||(fixed && pack.factor!==fixed)||Number(pack.factor)>2147483647)
      throw Error('Check the selected units and pack sizes.');
    total = openingSharedQuantity(pack.count,total,Number(pack.factor));
  }
  return total;
}

export function newStockConfig(base:StockUnit,retail:number,wholesale:string,dealer:string,packs:PackDraft[]):SharedStockUnits {
  openingStock(base,0,packs);
  function unit(label:StockUnit,baseUnits:number,sellingPrice:number,wholesale:string,dealer:string) {
    if(!validPrice(Number(wholesale)))throw Error('Enter the wholesale price for '+label+'.');
    if(!validPrice(sellingPrice))throw Error('Enter the retail price for '+label+'.');
    return {id:crypto.randomUUID(),label,baseUnits,sellingPrice,
      wholesalePrice:Number(wholesale),
      ...(dealer.trim()?{dealerPrice:Number(dealer)}:{})};
  }
  const config = {baseUnit:base,units:[
    unit(base,1,retail,wholesale,dealer),
    ...packs.map(p=>unit(p.label,Number(p.factor),Number(p.retail),p.wholesale,p.dealer))
  ]};
  validatePackagingSetup(config);
  return config;
}
