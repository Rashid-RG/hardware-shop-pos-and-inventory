import {moneyCents} from './generalLedger';
import {validStoredMoney} from '../src/utils/invoiceTotals';
import {MAX_INVENTORY_QUANTITY,MAX_REPORT_CENTS} from './receiptCosting';

/** Original sale cost is the incoming value, not today's catalogue price.
 * Keep the two-decimal carrying rate and expose its exact rounding variance. */
export function weightedSalesReturnCost(input:{existingQuantity:number;existingUnitCost:number;returnedBaseQuantity:number;originalCost:bigint}){
 const {existingQuantity,existingUnitCost,returnedBaseQuantity,originalCost}=input;
 const quantity=existingQuantity+returnedBaseQuantity;
 if(!Number.isSafeInteger(existingQuantity)||existingQuantity<0||!Number.isSafeInteger(returnedBaseQuantity)||returnedBaseQuantity<=0||quantity>MAX_INVENTORY_QUANTITY||!validStoredMoney(existingUnitCost)||(existingQuantity>0&&existingUnitCost===0)||originalCost<=0n||originalCost>MAX_REPORT_CENTS)throw Error('Verified sales return costs and quantities required.');
 const oldRate=moneyCents(existingUnitCost.toFixed(2)),before=BigInt(existingQuantity)*oldRate;
 const n=BigInt(quantity),rate=(before+originalCost+n/2n)/n;
 const newUnitCost=Number(rate)/100;
 if(rate<=0n||!validStoredMoney(newUnitCost))throw Error('Sales return carrying rate outside supported precision.');
 const after=n*rate,inventoryIncrease=after-before;
 if(inventoryIncrease<=0n||after>MAX_REPORT_CENTS||before>MAX_REPORT_CENTS)throw Error('Sales return inventory value outside supported precision; reconciliation required.');
 return {previousQuantity:existingQuantity,previousUnitCost:existingUnitCost,returnedBaseQuantity,originalCost,newQuantity:quantity,newUnitCost,inventoryIncrease,rounding:inventoryIncrease-originalCost};
}
