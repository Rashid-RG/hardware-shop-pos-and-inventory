const cents=n=>typeof n==='number'&&Number.isSafeInteger(Math.round(n*100))&&Math.abs(n*100-Math.round(n*100))<0.00001&&n>=0?Math.round(n*100):null;
export function settledTransition({previousBalance,collectedAmount,afterBalance}){
 const before=cents(previousBalance),paid=cents(collectedAmount),after=cents(afterBalance);
 return before!==null&&before>0&&paid===before&&after===0;
}
export function cleanSettledAging(aging,customerId){
 return typeof aging?.asOf==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(aging.asOf)&&Array.isArray(aging.customers)&&Array.isArray(aging.invoices)&&!aging.customers.some(c=>c.id===customerId)&&!aging.invoices.some(i=>i.customer_id===customerId);
}
