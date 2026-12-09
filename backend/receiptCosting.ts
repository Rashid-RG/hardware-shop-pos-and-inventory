/** Monetary allocation uses integer cents, never a rounded unit rate multiplied by quantity. */
function cents(value:number){
 if(!Number.isFinite(value)||value<0||value>9999999999.99||Math.abs(value*100-Math.round(value*100))>0.001)throw Error('Invalid inventory cost.');
 return BigInt(Math.round(value*100));
}
export const MAX_INVENTORY_QUANTITY=2147483647;
function units(value:number){
 if(!Number.isSafeInteger(value)||value<0||value>MAX_INVENTORY_QUANTITY)throw Error('Invalid inventory quantity.');
 return BigInt(value);
}
export function allocateReceiptCost(input:{landedTotal:number;orderedQuantity:number;previouslyReceived:number;receivingQuantity:number}){
 const total=cents(input.landedTotal),ordered=units(input.orderedQuantity),prior=units(input.previouslyReceived),received=units(input.receivingQuantity);
 if(ordered===0n||received===0n||prior+received>ordered)throw Error('Invalid partial receipt cost quantities.');
 // Cumulative floor allocation ensures every partial delivery reconciles to the approved line total.
 const amount=total*(prior+received)/ordered-total*prior/ordered;
 return Number(amount)/100;
}
export function weightedAverageReceiptCost(input:{existingQuantity:number;existingUnitCost:number;receivedBaseQuantity:number;receivedTotalCost:number}){
 const existing=units(input.existingQuantity),received=units(input.receivedBaseQuantity);
 const oldCost=cents(input.existingUnitCost),receivedCost=cents(input.receivedTotalCost);
 if(received===0n||receivedCost===0n||(existing>0n&&oldCost===0n))throw Error('Verified existing and incoming inventory costs are required.');
 const quantity=existing+received,total=existing*oldCost+receivedCost;
 if(quantity>BigInt(MAX_INVENTORY_QUANTITY))throw Error('Inventory quantity exceeds the supported storage range.');
 const rounded=(total+quantity/2n)/quantity;
 if(rounded===0n)throw Error('Weighted unit cost is below one cent; review inventory cost precision before receiving.');
 const cost=Number(rounded)/100;
 cents(cost);
 return {quantity:Number(quantity),unitCost:cost,receivedTotalCost:input.receivedTotalCost,roundingDifference:Number(quantity*rounded-total)/100};
}

// Below 10^15 cents, the number-valued report interface preserves cent round trips.
export const MAX_REPORT_CENTS=999999999999999n;
export function inventoryLineValue(quantity:number,cost:number|null){
 if(!Number.isSafeInteger(quantity)||quantity<0||quantity>MAX_INVENTORY_QUANTITY)return {issue:'Invalid quantity',value:null,cents:0n};
 if(quantity===0)return {issue:'',value:0,cents:0n};
 if(cost===null||cost===0)return {issue:'Missing or zero cost',value:null,cents:0n};
 if(!Number.isFinite(cost)||cost<0||cost>9999999999.99||Math.round(cost*100)/100!==cost)return {issue:'Invalid cost precision or range',value:null,cents:0n};
 const cents=BigInt(quantity)*BigInt(Math.round(cost*100));
 if(cents>MAX_REPORT_CENTS)return {issue:'Value exceeds report precision range',value:null,cents:0n};
 return {issue:'',value:Number(cents)/100,cents};
}

/** Local receipts use the agreed PO price per purchase unit, not the current
 * product price or a rounded conversion to the base-unit price. */
export function localReceiptCost(purchaseUnitCost:number,purchaseQuantity:number):number{
 const price=cents(purchaseUnitCost),quantity=units(purchaseQuantity);
 const total=price*quantity;
 if(price===0n||quantity===0n||total>999999999999n)throw Error('Verified local purchase cost within supported range required.');
 return Number(total)/100;
}
