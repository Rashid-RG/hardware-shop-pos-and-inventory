/** Inventory always stores integral base units. A measure can only be assigned at creation. */
export const measures={
  m:{base:'cm',scale:100},kg:{base:'g',scale:1000},ft:{base:'0.01 ft',scale:100},L:{base:'ml',scale:1000}
} as const;
export type Measure=keyof typeof measures;
export type SaleRules={measure?:Measure; minimum?:number; bulkFrom?:number; bulkPercent?:number};
export function parseRules(value:unknown):SaleRules|undefined {
  if(value==null)return;
  if(typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['measure','minimum','bulkFrom','bulkPercent'].includes(k)))throw Error('Invalid product pricing options.');
  const {measure,minimum,bulkFrom,bulkPercent}=value as SaleRules;
  if(measure!==undefined&&!Object.hasOwn(measures,measure))throw Error('Unknown measurement unit.');
  for(const n of [minimum,bulkPercent])if(n!==undefined&&(!Number.isFinite(n)||n<=0||n>1e9||Math.round(n*100)/100!==n))throw Error('Enter a positive amount with up to two decimals.');
  if((bulkFrom!==undefined||bulkPercent!==undefined)&&(!Number.isSafeInteger(bulkFrom)||!(bulkFrom!>0)||bulkFrom!>2147483647||!bulkPercent||bulkPercent>=100))throw Error('Enter both a whole stock threshold and a discount below 100%.');
  if(!measure&&!minimum&&!bulkFrom)return;
  return {measure,minimum,bulkFrom,bulkPercent};
}
export function measuredUnits(input:string,measure:Measure){
  const n=measures[measure].scale;
  const [integer,fraction='']=input.trim().split('.');
  if(!/^\d+(?:\.\d+)?$/.test(input.trim())||fraction.length>String(n).length-1)throw Error('Use increments of '+1/n+' '+measure+'.');
  const q=Number(integer)*n+Number(fraction.padEnd(String(n).length-1,'0'));
  if(!Number.isSafeInteger(q)||q<1||q>2147483647)throw Error('Invalid measurement.');
  return q;
}
export function measuredLabel(measure:Measure,quantity:number){
  return (quantity/measures[measure].scale)+' '+measure;
}
export function lineDiscount(rules:SaleRules|undefined,baseCount:number,manual:number){
  return rules?.bulkFrom&&baseCount>=rules.bulkFrom?Math.max(manual,rules.bulkPercent!):manual;
}
// Test each line after allocating the invoice discount in proportion to its pre-tax value.
// Integer cross-products avoid rounding a below-minimum price up to the limit.
export function underMinimum(rules:SaleRules|undefined,baseCount:number,lineTotal:number,subtotal:number,discount:number){
  if(!rules?.minimum)return false;
  const cents=(v:number)=>BigInt(Math.round(v*100));
  const full=cents(subtotal);
  return full<=0n||cents(lineTotal)*(full-cents(discount))<cents(rules.minimum)*BigInt(baseCount)*full;
}
export function paperEntry(reference:unknown,date:unknown,today:string){
  if(!reference&&!date)return;
  if(typeof reference!=='string'||!reference.trim()||reference.length>64||/[\x00-\x1f]/.test(reference))throw Error('Enter the original paper bill reference.');
  if(typeof date!=='string'||!/^\d{4}-\d\d-\d\d$/.test(date)||date>today||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)throw Error('Enter a valid paper bill date up to today.');
  return {paperReference:reference.trim(),paperDate:date};
}
