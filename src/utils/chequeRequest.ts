export type SavedCheque={path:string;body:Record<string,unknown>;label:string};
export type ChequeEvent={id:string;status:string;day:string;actor:string;own:boolean;note:string|null};
export type ChequeRecord={
 id:string;shopId:string;customerId:string;invoiceId:string|null;historicalBillId:string|null;
 chequeNumber:string;issuingBank:string;drawerName:string;receivedDate:string;dueDate:string;amount:number;
 depositAccountId:string|null;bankName:string|null;status:string;paymentId:string|null;
 verifiedClearance:boolean;events:ChequeEvent[];
};

export function savedChequeId(saved:SavedCheque){
 const id=saved?.body?.requestId;
 if(typeof id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))return null;
 if(saved.path==='/api/customer-cheques')return 'cheque-'+id;
 const parts=/^\/api\/customer-cheques\/([^/?#]+)\/(status|clear)$/.exec(saved.path);
 if(!parts)return null;
 try{
  const key=decodeURIComponent(parts[1]);
  if(key==='.'||key==='..'||encodeURIComponent(key)!==parts[1])return null;
  if(parts[2]==='status'&&!['Cancelled','Returned','Deposited','Bounced'].includes(String(saved.body.nextStatus)))return null;
  return key;
 }catch{return null;}
}

// Check the immutable event, even if another operator has since advanced the cheque.
export function matchesChequeRequest(saved:SavedCheque,row:ChequeRecord,shop:string){
 const id=savedChequeId(saved);
 if(!id||row?.id!==id||row.shopId!==shop||!Array.isArray(row.events))return false;
 const b=saved.body,registration=saved.path==='/api/customer-cheques',clear=saved.path.endsWith('/clear');
 const eventId=registration?id+'-received':'cheque-event-'+b.requestId;
 const hits=row.events.filter(e=>e.id===eventId);
 const e=hits[0];
 if(hits.length!==1||!e.own||e.day!==(registration?b.receivedDate:b.effectiveDate))return false;
 if(clear)return e.status==='Cleared'&&row.status==='Cleared'&&row.paymentId==='cpay-cheque-'+id&&row.verifiedClearance===true;
 if((e.note||'')!==String(b.note||'').trim())return false;
 if(!registration)return e.status===b.nextStatus&&(e.status!=='Deposited'||(!!b.depositAccountId&&row.depositAccountId===b.depositAccountId));
 return e.status==='Received'&&row.receivedDate===b.receivedDate&&row.dueDate===b.dueDate&&row.customerId===b.customerId&&
   (row.invoiceId||null)===(b.invoiceId||null)&&(row.historicalBillId||null)===(b.historicalBillId||null)&&
   row.chequeNumber===b.chequeNumber&&row.drawerName===b.drawerName&&row.issuingBank===b.issuingBank&&row.amount===b.amount;
}
