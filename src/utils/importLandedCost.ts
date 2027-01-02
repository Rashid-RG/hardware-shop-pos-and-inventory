import {decimalRatio,roundedRatio,moneyTimesQuantity,sumMoney} from './invoiceTotals.ts';
/**
 * Pure import cost estimator. No inventory or accounting writes occur here.
 * Currency and exchange rate are explicit so historical rates are preserved
 * in any estimates a user exports or records separately.
 */
export type ImportLine = {
  sku: string;
  description: string;
  quantity: number;
  unitForeign: number;
};
export type ImportEstimateInput = {
  currency: 'CNY' | 'USD' | 'LKR';
  exchangeRateLkr: number;
  freightLkr: number;
  dutiesLkr: number;
  clearanceLkr: number;
  otherLkr: number;
  lines: ImportLine[];
};
// A currency preference and empty item rows do not constitute an estimate.
// Only recognize the known default shape, so unfamiliar saved fields stay visible.
export function isEmptyImportEstimate(fields: Record<string, unknown>) {
  const {currency, exchangeRateLkr, freightLkr, dutiesLkr, clearanceLkr, otherLkr, lines} = fields;
  return Object.keys(fields).length === 7 &&
    (currency === 'CNY' || currency === 'USD' || currency === 'LKR') &&
    exchangeRateLkr === 1 && freightLkr === 0 && dutiesLkr === 0 && clearanceLkr === 0 && otherLkr === 0 &&
    Array.isArray(lines) && lines.length > 0 && lines.every(line =>
      line && Object.keys(line).length === 4 && typeof line.sku === 'string' && !line.sku.trim() &&
      typeof line.description === 'string' && !line.description.trim() && line.quantity === 1 && line.unitForeign === 0);
}

// Keep fractional foreign costs and exchange rates until the line is in LKR.
function convertedCost(unit:number, quantity:number, rate:number){
  const a=decimalRatio(unit), b=decimalRatio(rate);
  return Number(roundedRatio(a.numerator*BigInt(quantity)*b.numerator*100n,a.denominator*b.denominator))/100;
}
function totalCharges(charges:number[]){
  const parts=charges.map(decimalRatio);
  const scale=parts.reduce((d,v)=>d>v.denominator?d:v.denominator,1n);
  const total=parts.reduce((n,v)=>n+v.numerator*(scale/v.denominator),0n);
  return Number(roundedRatio(total*100n,scale))/100;
}
const valid = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1_000_000_000;

export function estimateImportLandedCost(input: ImportEstimateInput) {
  if (!['CNY', 'USD', 'LKR'].includes(input.currency)) throw new Error('Choose CNY, USD or LKR.');
  if (!Number.isFinite(input.exchangeRateLkr) || input.exchangeRateLkr <= 0 || input.exchangeRateLkr > 100000) throw new Error('Enter a valid LKR exchange rate.');
  if (!Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 100) throw new Error('Enter 1 to 100 import items.');
  const charges = [input.freightLkr, input.dutiesLkr, input.clearanceLkr, input.otherLkr];
  if (!charges.every(valid)) throw new Error('Enter nonnegative LKR costs.');
  const rows = input.lines.map((line) => {
    const quantity = Number(line.quantity);
    if (!String(line.sku).trim() || !Number.isSafeInteger(quantity) || quantity <= 0 || quantity > 1_000_000 || !valid(line.unitForeign)) {
      throw new Error('Enter a valid SKU, quantity and foreign unit cost.');
    }
    const lineForeign = line.unitForeign * quantity;
    const baseLkr = convertedCost(line.unitForeign,quantity,input.exchangeRateLkr);
    if (!valid(lineForeign) || !valid(baseLkr)) throw new Error('Import line exceeds maximum value.');
    return { sku: String(line.sku).trim(), description: String(line.description || '').trim(), quantity, lineForeign: moneyTimesQuantity(line.unitForeign,quantity), baseLkr };
  });
  const goodsTotalLkr = sumMoney(rows.map(row=>row.baseLkr));
  if (goodsTotalLkr <= 0) throw new Error('Goods value must be greater than zero.');
  const chargesTotalLkr = totalCharges(charges);
  if (!valid(chargesTotalLkr) || !valid(sumMoney([goodsTotalLkr,chargesTotalLkr]))) throw new Error('Import total is too large.');
  // Allocate in integer cents by largest remainder. BigInt keeps exact
  // proportional shares even for large supported invoice totals.
  const totalCents=BigInt(Math.round(chargesTotalLkr*100));
  const goodsCents=BigInt(Math.round(goodsTotalLkr*100));
  const allocations=rows.map((row,index)=>{
    const numerator=totalCents*BigInt(Math.round(row.baseLkr*100));
    return {index,cents:numerator/goodsCents,remainder:numerator%goodsCents};
  });
  let remaining=totalCents-allocations.reduce((sum,row)=>sum+row.cents,0n);
  const ranked=[...allocations].sort((a,b)=>a.remainder===b.remainder?a.index-b.index:a.remainder>b.remainder?-1:1);
  for(const row of ranked){if(remaining===0n)break;row.cents++;remaining--;}
  const detail=rows.map((row,index)=>{
    const allocatedChargesLkr=Number(allocations[index].cents)/100;
    const landedTotalLkr=sumMoney([row.baseLkr,allocatedChargesLkr]);
    return {...row,allocatedChargesLkr,landedTotalLkr,landedUnitCostLkr:Number(roundedRatio(BigInt(Math.round(landedTotalLkr*100)),BigInt(row.quantity)))/100};
  });
  return { currency: input.currency, exchangeRateLkr: input.exchangeRateLkr,
    goodsTotalLkr, chargesTotalLkr, grandTotalLkr: sumMoney([goodsTotalLkr,chargesTotalLkr]), detail };
}
