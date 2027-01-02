interface Rates {
  sellingPrice:number;
  wholesalePrice?:number;
  dealerPrice?:number;
  label?:string;
  name?:string;
}
type ProductRates=Rates & {variants?:Rates[]; sharedStockUnits?:{units:Rates[]}};

export function validPrice(value:unknown):value is number {
  return typeof value==='number' && value>0 && value<=1_000_000_000 && Math.round(value*100)/100===value;
}

function sellingRows(product:ProductRates) {
  return product.sharedStockUnits?.units ?? (product.variants?.length ? product.variants : [product]);
}

// Only registration requires both prices. Never derive a missing rate from another tier.
export function newProductPriceIssue(product:ProductRates):string|null {
  const rows=sellingRows(product);
  if(!Array.isArray(rows)||!rows.length)return 'Choose at least one selling unit.';
  for(const row of rows){
    if(!row||typeof row!=='object')return 'Check each selling unit and its prices.';
    const label=row.label||row.name||'This unit';
    if(!validPrice(row.wholesalePrice))return label+' needs a positive wholesale price with up to two decimals.';
    if(!validPrice(row.sellingPrice))return label+' needs a positive retail price with up to two decimals.';
    if(row.dealerPrice!=null&&row.dealerPrice!==0&&!validPrice(row.dealerPrice))
      return label+' needs a valid dealer price or a blank field.';
  }
  return null;
}

// Validate the original values before a missing variant price can inherit the parent price.
export function registrationPriceIssue(body:unknown,sharedStockUnits?:ProductRates['sharedStockUnits']) {
  if(!body||typeof body!=='object')return 'Enter product details.';
  const {sellingPrice,wholesalePrice,dealerPrice,variants}=body as ProductRates;
  if(variants!=null&&!Array.isArray(variants))return 'Check the product variants.';
  if(variants?.length&&sharedStockUnits)return 'Choose either separate variants or shared stock.';
  return newProductPriceIssue({sellingPrice,wholesalePrice,dealerPrice,variants,sharedStockUnits});
}

export function missingWholesale(product:ProductRates) {
  return sellingRows(product).some(row=>!validPrice(row.wholesalePrice));
}

export function priceWarnings(cost:number|null,prices:readonly (string|number)[]) {
  const [retail,wholesale]=prices.map(Number);
  const warnings:string[]=[];
  if(cost!==null) {
    const below=['Retail','Wholesale','Dealer'].filter((_,i)=>validPrice(Number(prices[i]))&&Number(prices[i])<cost);
    if(below.length)warnings.push(below.join(' and ')+' below cost');
  }
  if(validPrice(wholesale)&&validPrice(retail)&&wholesale>retail)warnings.push('Wholesale is higher than retail');
  return warnings;
}
