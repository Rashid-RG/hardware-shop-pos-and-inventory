export const workflows={
  'Stock count':['Recorded'],
  Damage:['Recorded'],
  Warranty:['Registered','Claim open','Repair','Replaced','Closed'],
  Delivery:['Scheduled','Dispatched','Partial','Delivered','Cancelled'],
  Note:['Open','Done']
} as const;
export type Kind=keyof typeof workflows;
export function nextStates(kind:Kind,status:string):string[]{
  if(kind==='Delivery'){
    if(status==='Scheduled')return ['Dispatched','Cancelled'];
    if(status==='Dispatched'||status==='Partial')return ['Partial','Delivered','Cancelled'];
  }
  if(kind==='Warranty'){
    if(status==='Registered')return ['Claim open'];
    if(status==='Claim open')return ['Repair','Replaced','Closed'];
    if(status==='Repair')return ['Replaced','Closed'];
  }
  return kind==='Note'&&status==='Open'?['Done']:[];
}
export function countedBalance(old:number,expected:number,value:number,kind:Kind){
  if(![old,expected,value].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=2147483647)||old!==expected)
    throw Error('Stock changed or quantity is invalid. Refresh and recount.');
  if(kind==='Stock count')return value;
  if(kind!=='Damage'||value<1||value>old)throw Error('Damage quantity must be within available stock.');
  return old-value;
}
export type RegisterItem={
 journal?:{journalId:string;postingDate:string;unitCost:string;value:string};
 id:string;kind:Kind;status:string;reference:string;day:string;due:string;note:string;actor:string;version:number;
 invoice:string;product:string;serial:string;driver:string;vehicle:string;quantity?:number;before?:number;after?:number;
 history:{at:string;actor:string;status:string;note:string}[]
};
