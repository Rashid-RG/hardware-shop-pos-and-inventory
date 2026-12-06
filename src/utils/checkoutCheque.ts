export type CheckoutCheque={chequeNumber:string;issuingBank:string;drawerName:string;dueDate:string;note?:string};
const validDay=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value&&value>='1900-01-01';
export function normalizeCheckoutCheque(input:unknown,receivedDate:string):CheckoutCheque{
 if(!input||typeof input!=='object'||Array.isArray(input)||!validDay(receivedDate))throw Error('Enter valid checkout cheque details.');
 const row=input as Record<string,unknown>;
 const keys=['chequeNumber','issuingBank','drawerName','dueDate','note'];
 if(Object.keys(row).some(key=>!keys.includes(key)))throw Error('Enter valid checkout cheque details.');
 const field=(key:string,max:number)=>{const v=row[key];if(typeof v!=='string'||!v.trim()||v.trim().length>max)throw Error('Enter valid checkout cheque details.');return v.trim();};
 if(!validDay(row.dueDate)||row.dueDate<receivedDate)throw Error('Cheque date must be on or after the receipt date.');
 if(row.note!==undefined&&(typeof row.note!=='string'||row.note.trim().length>500))throw Error('Enter valid checkout cheque details.');
 return {chequeNumber:field('chequeNumber',80),issuingBank:field('issuingBank',120),drawerName:field('drawerName',160),dueDate:row.dueDate,note:typeof row.note==='string'?row.note.trim()||undefined:undefined};
}

export type CheckoutChequeAllocation=CheckoutCheque&{amount:number};
export function chequeAmountCents(amount:unknown):number{
 if(typeof amount!=='number'||!Number.isFinite(amount)||amount<=0||amount>9999999999.99||Math.abs(amount*100-Math.round(amount*100))>0.001)throw Error('Enter positive cheque amounts with at most two decimal places.');
 return Math.round(amount*100);
}
export function normalizeCheckoutCheques(input:unknown,receivedDate:string):CheckoutChequeAllocation[]{
 if(!Array.isArray(input)||input.length<1||input.length>20)throw Error('Enter between one and twenty cheques.');
 const seen=new Set<string>();
 return input.map(raw=>{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Enter valid checkout cheque details.');
  const {amount,...details}=raw;
  chequeAmountCents(amount);
  const row=normalizeCheckoutCheque(details,receivedDate);
  const identity=JSON.stringify([row.issuingBank.toLowerCase(),row.chequeNumber.toLowerCase()]);
  if(seen.has(identity))throw Error('Duplicate cheque in this invoice.');
  seen.add(identity);
  return {...row,amount};
 });
}
export function planChequeAllocation(total:number,cheques:CheckoutChequeAllocation[]){
 const totalCents=chequeAmountCents(total),pendingCents=cheques.reduce((sum,row)=>sum+chequeAmountCents(row.amount),0);
 if(pendingCents>totalCents)throw Error('Cheque amounts exceed the invoice total.');
 return {pendingCents,otherCreditCents:totalCents-pendingCents,outstandingCents:totalCents};
}

/** Validate the billing form with the same rules used by the checkout API. */
export function checkoutChequeDraftError(input:unknown,receivedDate:string,outstanding:number,multipleAmounts:boolean):string{
 try{
  const rows=normalizeCheckoutCheques(input,receivedDate);
  if(!multipleAmounts&&rows.length!==1)throw Error('Enter one cheque for full-invoice payment.');
  const allocation=planChequeAllocation(outstanding,rows);
  if(!multipleAmounts&&allocation.otherCreditCents!==0)throw Error('Full-invoice cheque must cover the outstanding amount.');
  return '';
 }catch(error){return error instanceof Error?error.message:'Enter valid checkout cheque details.';}
}
