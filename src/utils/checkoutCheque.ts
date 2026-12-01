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
