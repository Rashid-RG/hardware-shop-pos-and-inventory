/** Shared-stock packaging model. Legacy independently stocked variants are not converted implicitly. */
export interface SellingUnit {
  id: string;
  label: string;
  baseUnits: number;
  sellingPrice: number;
  wholesalePrice?: number;
  dealerPrice?: number;
}
export type SellingPriceTier = 'standard'|'wholesale'|'dealer';
export interface SharedStockUnits {
  baseUnit: string;
  units: SellingUnit[];
}
export function validateSharedStock(config: SharedStockUnits): void {
  if (!config.baseUnit.trim() || !config.units.length) throw new Error('A base unit and selling units are required.');
  const ids = new Set<string>();
  for (const unit of config.units) {
    if (!unit.id.trim() || !unit.label.trim() || ids.has(unit.id)) throw new Error('Selling units must have unique IDs and labels.');
    ids.add(unit.id);
    if (!Number.isSafeInteger(unit.baseUnits) || unit.baseUnits <= 0) throw new Error('Conversion must be a positive whole number.');
    if (!Number.isFinite(unit.sellingPrice) || unit.sellingPrice < 0) throw new Error('Invalid selling price.');
    for(const price of [unit.wholesalePrice,unit.dealerPrice])if(price!==undefined&&(!Number.isFinite(price)||price<=0||price>1_000_000_000||Math.abs(price*100-Math.round(price*100))>0.00001))throw Error('Optional tier prices must be positive and have at most two decimals.');
  }
  if (!config.units.some(unit => unit.baseUnits === 1)) throw new Error('A base selling unit is required.');
}
export function baseQuantity(quantity: number, factor: number): number {
  if (!Number.isSafeInteger(quantity) || quantity < 0 || !Number.isSafeInteger(factor) || factor < 1)
    throw new Error('Invalid unit quantity or conversion.');
  const total = quantity * factor;
  if (!Number.isSafeInteger(total)) throw new Error('Stock quantity exceeds supported range.');
  return total;
}
export function availableSellingUnits(stock: number, factor: number): number {
  baseQuantity(stock, 1);
  baseQuantity(1, factor);
  return Math.floor(stock / factor);
}
export function deductSharedStock(stock: number, lines: readonly {quantity:number; baseUnits:number}[]): number {
  baseQuantity(stock,1);
  let remaining = stock;
  for (const line of lines) {
    const required = baseQuantity(line.quantity,line.baseUnits);
    if (required > remaining) throw new Error('Insufficient shared stock.');
    remaining -= required;
  }
  return remaining;
}
export function restoreSharedStock(stock: number, quantity: number, savedFactor: number): number {
  baseQuantity(stock,1);
  return baseQuantity(stock + baseQuantity(quantity,savedFactor),1);
}

/** Plan one atomic draft addition across configured selling units.
 * Prices are invoice-only. Existing draft demand is included before any line is changed.
 */
export function planSharedUnitAddition(config: SharedStockUnits, stock: number,
  existing: readonly {unitId:string;quantity:number}[],
  selected: readonly {unitId:string;quantity:string;rate:string;tier?:SellingPriceTier}[],
  canOverride: boolean) {
  validateSharedStock(config);
  const ids=new Set<string>();
  const find=(id:string)=>{const unit=config.units.find(u=>u.id===id);if(!unit)throw Error('Selling unit is no longer available.');return unit;};
  const current=existing.map(line=>{if(!Number.isSafeInteger(line.quantity)||line.quantity<1)throw Error('Invalid draft quantity.');return {quantity:line.quantity,baseUnits:find(line.unitId).baseUnits};});
  const available=deductSharedStock(stock,current);
  const lines=selected.flatMap(entry=>{
    const unit=find(entry.unitId);
    if(ids.has(entry.unitId))throw Error('Duplicate selling unit.');
    ids.add(entry.unitId);
    const quantity=entry.quantity.trim()===''?0:Number(entry.quantity);
    if(!Number.isSafeInteger(quantity)||quantity<0)throw Error('Enter whole non-negative quantities.');
    if(quantity===0)return [];
    const tier=entry.tier??'standard';
    if(tier!=='standard'&&(!canOverride||entry.rate.trim()!==''))throw Error('Select an authorized tier or a custom rate, not both.');
    const custom=entry.rate.trim()!=='';
    const rate=custom?Number(entry.rate):sellingTierRate(unit,tier);
    if(custom&&(!canOverride||!Number.isFinite(rate)||rate<=0||rate>1_000_000_000||Math.round(rate*100)/100!==rate))throw Error('Enter an authorized valid invoice rate.');
    const amount=Math.round(rate*quantity*100)/100;
    if(!Number.isSafeInteger(Math.round(amount*100)))throw Error('Invoice amount exceeds supported range.');
    return [{unit,quantity,rate,custom,tier,amount}];
  });
  if(!lines.length)throw Error('Enter at least one quantity.');
  const remaining=deductSharedStock(available,lines.map(line=>({quantity:line.quantity,baseUnits:line.unit.baseUnits})));
  const total=Math.round(lines.reduce((sum,line)=>sum+line.amount,0)*100)/100;
  if(!Number.isSafeInteger(Math.round(total*100)))throw Error('Invoice amount exceeds supported range.');
  return {lines,available,remaining,required:available-remaining,total};
}

/** New products start with one canonical base-unit balance. No existing stock is converted. */
export function openingSharedQuantity(boxes:number,pieces:number,baseUnitsPerBox:number):number {
  if(!Number.isSafeInteger(baseUnitsPerBox)||baseUnitsPerBox<2)throw Error('Enter at least two whole pieces per box.');
  const total=baseQuantity(boxes,baseUnitsPerBox)+baseQuantity(pieces,1);
  if(!Number.isSafeInteger(total)||total>2147483647)throw Error('Opening stock exceeds the supported range.');
  return total;
}

/** Never silently substitute another price tier when the requested tier is unavailable. */
export function sellingTierRate(unit: SellingUnit,tier: unknown):number {
  if(tier==='standard'||tier===undefined)return unit.sellingPrice;
  if(tier!=='wholesale'&&tier!=='dealer')throw Error('Unknown price tier.');
  const price=tier==='wholesale'?unit.wholesalePrice:unit.dealerPrice;
  if(typeof price!=='number'||!Number.isFinite(price)||price<=0||price>1_000_000_000||Math.abs(price*100-Math.round(price*100))>0.00001)throw Error('Selected price tier is not configured.');
  return price;
}
/** Legacy rates belong to the explicitly verified legacy unit, not an inferred piece price. */
export function legacyTierIssues(config:SharedStockUnits,legacyUnitId:string,wholesale:number,dealer:number):string[]{
  const unit=config.units.find(u=>u.id===legacyUnitId);
  const issues:string[]=[];
  if(wholesale!==0&&(!unit||unit.wholesalePrice!==wholesale))issues.push('Preserve the existing wholesale price on the selected current stock unit ('+wholesale+').');
  if(dealer!==0&&(!unit||unit.dealerPrice!==dealer))issues.push('Preserve the existing dealer price on the selected current stock unit ('+dealer+').');
  return issues;
}

/** The per-unit limit includes the existing cart and all other selections in this dialog. */
export function sharedUnitSelectionLimit(config:SharedStockUnits,stock:number,
 existing:readonly {unitId:string;quantity:number}[],selected:Readonly<Record<string,string>>,unitId:string):number{
 try{
  validateSharedStock(config);
  const find=(id:string)=>{const unit=config.units.find(u=>u.id===id);if(!unit)throw Error('Unknown selling unit.');return unit;};
  const target=find(unitId);
  const demands=existing.map(line=>({quantity:line.quantity,baseUnits:find(line.unitId).baseUnits}));
  for(const unit of config.units){
   if(unit.id===unitId)continue;
   const raw=selected[unit.id]??'';
   demands.push({quantity:raw.trim()===''?0:Number(raw),baseUnits:unit.baseUnits});
  }
  return availableSellingUnits(deductSharedStock(stock,demands),target.baseUnits);
 }catch{return 0;}
}
/** Multiple units require an explicit quantity: a box-only sale must never include a default piece. */
export function initialSellingUnitQuantities(config:SharedStockUnits,availableUnitId:string):Record<string,string>{
 return config.units.length===1&&config.units[0].id===availableUnitId?{[availableUnitId]:'1'}:{};
}
