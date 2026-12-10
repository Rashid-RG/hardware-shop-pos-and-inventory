// Strict validation of saved financial documents. Unlike billing input
// normalization, invalid or unreconciled historical fields must be rejected.
const cents=value=>{
 if(typeof value!=='number'||!Number.isSafeInteger(Math.round(value*100))||value<0||value>9999999999.99||Math.abs(value*100-Math.round(value*100))>0.00001)throw Error('Invalid saved document amount.');
 return BigInt(Math.round(value*100));
};
export function savedCustomerLineCents(line){
 if(!line||!Number.isSafeInteger(line.quantity)||line.quantity<=0)throw Error('Invalid saved document quantity.');
 const rate=cents(line.discount),fixed=cents(line.discountAmount??0),gross=cents(line.sellingPrice)*BigInt(line.quantity);
 if(rate>10000n)throw Error('Invalid saved document percentage.');
 const adjusted=(gross*(10000n-rate)+5000n)/10000n;
 if(fixed>adjusted||adjusted-fixed>999999999999n)throw Error('Invalid saved document discount or amount.');
 return adjusted-fixed;
}
export function reconcileCustomerDocumentTotals(document,kind){
 if(!document||!['invoice','quotation'].includes(kind)||!Array.isArray(document.items)||!document.items.length)throw Error('Saved document lines required.');
 if(kind==='invoice'&&document.wholesaleMeta?.lineMathVersion!==1)throw Error('Legacy invoice requires reconciliation.');
 let sum=0n;
 for(const line of document.items){
  if(kind==='quotation'&&line?.lineMathVersion!==1)throw Error('Legacy quotation requires reconciliation.');
  if(kind==='invoice'&&typeof line?.discountAmount!=='number')throw Error('Invoice discount snapshot required.');
  sum+=savedCustomerLineCents(line);
 }
 const subtotal=cents(document.subtotal),discount=cents(document.discountAmount),tax=cents(document.tax),total=cents(document.total);
 if(sum!==subtotal||discount>subtotal||subtotal-discount+tax!==total)throw Error('Saved document totals require reconciliation.');
 return {subtotal:Number(subtotal)/100,discountAmount:Number(discount)/100,tax:Number(tax)/100,total:Number(total)/100};
}
