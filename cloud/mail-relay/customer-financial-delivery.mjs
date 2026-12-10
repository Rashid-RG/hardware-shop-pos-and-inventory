// Customer financial delivery, separate from the owner notification API.
// Only a verified installation and exact hosted recipient grant may submit.
// The trusted POS is responsible for source reconciliation and document provenance.
import {authorizeMailInstallation,settleMailDelivery} from './delivery-ledger.mjs';
import {prepareManagedProviderRequest,submitManagedProviderMail} from './brevo-provider.mjs';
import {invoiceEmail,customerPaymentReceiptEmail,customerRegistrationConfirmationEmail,customerQuotationEmail,customerChequeStatusEmail,customerOutstandingReminderEmail,customerMonthlyStatementEmail,customerSettledAccountEmail,customerSalesReturnEmail,customerFifoReceiptEmail,customerRefundPaymentEmail,validNotificationEmail} from '../../backend/services/businessEmail.mjs';
import {validCustomerVerificationInput} from './customer-verification.mjs';
import {customerConsentKey} from './customer-revocation.mjs';
const reminders=new Set(['customer-upcoming-reminder','customer-due-reminder','customer-overdue-reminder']);
const kinds=new Set(['customer-invoice','customer-payment-receipt','customer-registration','customer-quotation','customer-cheque-status','customer-monthly-statement','customer-settled-account','customer-invoice-cancellation','customer-partial-return','customer-fifo-receipt','customer-refund-payment',...reminders]);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const short=(v,n=160)=>typeof v==='string'&&v.trim().length>0&&v.length<=n&&!/[\u0000-\u001f\u007f]/.test(v);
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const money=v=>typeof v==='number'&&Number.isSafeInteger(Math.round(v*100))&&Math.abs(v*100-Math.round(v*100))<0.00001&&v>=0&&v<=9999999999.99;
const only=(v,keys,required=keys)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k))&&required.every(k=>Object.hasOwn(v,k));
const sha=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(v)))),b=>b.toString(16).padStart(2,'0')).join('');
const nowSeconds=()=>Math.floor(Date.now()/1000);
const colomboDay=ms=>new Date(ms+19800000).toISOString().slice(0,10);
const statementPeriod=ms=>{const to=new Date(Date.parse(colomboDay(ms).slice(0,7)+'-01')-86400000).toISOString().slice(0,10);return {from:to.slice(0,7)+'-01',to,month:to.slice(0,7)};};
const reminderKey=(owner,b,source)=>sha(['ARS customer daily reminder v1',owner,b.shopId,b.customerId,source]);
const invalid=()=>{throw Error('Invalid customer notification.');};
export function renderCustomerFinancialNotification(kind,body){
 if(!kinds.has(kind)||!only(body,['binding','sourceId','shopName','snapshot'])||!id(body.sourceId)||!short(body.shopName)||!validCustomerVerificationInput(body.binding)||typeof body.binding.addressProof!=='string')invalid();
 const s=body.snapshot;
 if(kind==='customer-refund-payment'){
  const fields=['eventId','customerName','invoiceNumber','date','invoiceTotal','refundAmount','debtCancelled','cashAmount','bankTransferAmount','clearedChequeAmount'];
  if(!only(s,fields)||s.eventId!==body.sourceId||!short(s.customerName)||!short(s.invoiceNumber,100)||!day(s.date)||s.date>colomboDay(Date.now())||![s.invoiceTotal,s.refundAmount,s.debtCancelled,s.cashAmount,s.bankTransferAmount,s.clearedChequeAmount].every(money)||s.refundAmount<=0||Math.round(s.refundAmount*100)+Math.round(s.debtCancelled*100)!==Math.round(s.invoiceTotal*100)||[s.cashAmount,s.bankTransferAmount,s.clearedChequeAmount].reduce((n,v)=>n+Math.round(v*100),0)!==Math.round(s.refundAmount*100))invalid();
  return customerRefundPaymentEmail(s,body.shopName);
 }
 if(kind==='customer-fifo-receipt'){
  if(!only(s,['reference','customerName','date','amount','method','balanceAfter','billCount','saleAmount','historicalAmount'])||s.reference!==body.sourceId||!short(s.customerName)||!day(s.date)||s.date>colomboDay(Date.now())||!['Cash','Bank Transfer'].includes(s.method)||![s.amount,s.balanceAfter,s.saleAmount,s.historicalAmount].every(money)||s.amount<=0||Math.round(s.saleAmount*100)+Math.round(s.historicalAmount*100)!==Math.round(s.amount*100)||!Number.isSafeInteger(s.billCount)||s.billCount<1||s.billCount>500)invalid();
  return customerFifoReceiptEmail(s,body.shopName);
 }
 if(['customer-invoice-cancellation','customer-partial-return'].includes(kind)){
  const partial=kind==='customer-partial-return',fields=['eventId','kind','customerName','invoiceNumber','date','amount',...(partial?['receivableReduction']:[])];
  if(!only(s,fields)||s.eventId!==body.sourceId||s.kind!==kind.slice(9)||!short(s.customerName)||!short(s.invoiceNumber,100)||!day(s.date)||s.date>colomboDay(Date.now())||!money(s.amount)||s.amount<=0||(partial&&(!money(s.receivableReduction)||Math.round(s.receivableReduction*100)!==Math.round(s.amount*100))))invalid();
  return customerSalesReturnEmail(s,body.shopName);
 }
 if(kind==='customer-settled-account'){
  if(!only(s,['eventId','customerName','day','collectedAmount'])||s.eventId!==body.sourceId||!/^[a-f0-9]{64}$/.test(s.eventId)||!short(s.customerName)||!day(s.day)||s.day!==colomboDay(Date.now())||!money(s.collectedAmount)||s.collectedAmount<=0)invalid();
  return customerSettledAccountEmail(s,body.shopName);
 }
 if(kind==='customer-monthly-statement'){
  const m=s?.statement,period=statementPeriod(Date.now());
  if(!only(s,['statement','attachment'])||!only(m,['customerName','from','to','opening','debit','credit','closing'])||!short(m.customerName)||body.sourceId!==period.month||m.from!==period.from||m.to!==period.to||![m.opening,m.debit,m.credit,m.closing].every(money)||Math.round(m.opening*100)+Math.round(m.debit*100)-Math.round(m.credit*100)!==Math.round(m.closing*100)||!(m.opening||m.debit||m.credit||m.closing)||!only(s.attachment,['content'])||typeof s.attachment.content!=='string')invalid();
  return {...customerMonthlyStatementEmail({...m,attached:true},body.shopName),attachment:{name:'Statement-'+period.month+'.pdf',content:s.attachment.content}};
 }
 if(reminders.has(kind)){
  if(!only(s,['customerName','kind','day','accountBalance','reminderAmount','billCount'])||s.kind!==kind.slice(9)||!short(s.customerName)||!day(s.day)||s.day!==body.sourceId||s.day!==colomboDay(Date.now())||!money(s.accountBalance)||!money(s.reminderAmount)||s.reminderAmount<=0||s.accountBalance<s.reminderAmount||!Number.isSafeInteger(s.billCount)||s.billCount<1||s.billCount>1000000)invalid();
  return customerOutstandingReminderEmail(s,body.shopName);
 }
 if(kind==='customer-cheque-status'){
  if(!only(s,['eventId','customerName','status','date','amount','reference'])||s.eventId!==body.sourceId||!short(s.customerName)||!id(s.reference)||!day(s.date)||s.date>new Date(Date.now()+19800000).toISOString().slice(0,10)||!money(s.amount)||s.amount<=0||!['Received','Deposited','Cleared','Bounced','Returned','Cancelled'].includes(s.status))invalid();
  return customerChequeStatusEmail(s,body.shopName);
 }
 if(kind==='customer-quotation'){
  const q=s?.quotation, today=new Date(Date.now()+19800000).toISOString().slice(0,10);
  if(!only(s,['quotation','attachment'])||!only(q,['id','customerName','quoteNumber','day','validUntil','total'])||q.id!==body.sourceId||!short(q.customerName)||!short(q.quoteNumber,90)||!day(q.day)||q.day>today||(q.validUntil!==null&&(!day(q.validUntil)||q.validUntil<q.day||q.validUntil<today))||!money(q.total)||!only(s.attachment,['content'])||typeof s.attachment.content!=='string')invalid();
  return {...customerQuotationEmail({...q,attached:true},body.shopName),attachment:{name:'Quotation-'+q.quoteNumber.replace(/[^A-Za-z0-9_-]/g,'_')+'.pdf',content:s.attachment.content}};
 }
 if(kind==='customer-registration'){
  if(body.sourceId!==body.binding.customerId||!only(s,['customerName'])||!short(s.customerName))invalid();
  return customerRegistrationConfirmationEmail(s,body.shopName);
 }
 if(kind==='customer-invoice'){
  if(!only(s,['invoice','attachment'])||!only(s.invoice,['id','invoiceNumber','customerName','date','paymentMethod','total'])||s.invoice.id!==body.sourceId||!short(s.invoice.invoiceNumber,90)||!short(s.invoice.customerName)||!short(s.invoice.date,35)||!/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(s.invoice.date)||!Number.isFinite(Date.parse(s.invoice.date))||!['Cash','Credit Account','Bank Transfer','Credit Card','Debit Card','QR Code','Mobile Wallet'].includes(s.invoice.paymentMethod)||!money(s.invoice.total)||!only(s.attachment,['content'])||typeof s.attachment.content!=='string')invalid();
  const rendered=invoiceEmail({invoice:s.invoice,shopName:body.shopName,copyType:'Duplicate Copy'});
  return {...rendered,attachment:{name:'Invoice-'+s.invoice.invoiceNumber.replace(/[^A-Za-z0-9_-]/g,'_')+'.pdf',content:s.attachment.content}};
 }
 const fields=['reference','customerName','date','amount','method','balanceAfter','balanceScope','invoiceNumber'];
 if(!only(s,fields,fields.slice(0,-1))||s.reference!==body.sourceId||!short(s.customerName)||!day(s.date)||!money(s.amount)||s.amount<=0||!money(s.balanceAfter)||!['Cash','Bank Transfer','Cheque'].includes(s.method)||!['invoice','account'].includes(s.balanceScope)||(s.balanceScope==='invoice'?!short(s.invoiceNumber,100):Object.hasOwn(s,'invoiceNumber')))invalid();
 return customerPaymentReceiptEmail(s,body.shopName);
}
async function lookup(db,auth,b,kind){
 const a=await db.prepare("SELECT a.email FROM mail_customer_approvals a JOIN mail_customer_financial_grants g ON g.owner_id=a.owner_id AND g.shop_id=a.shop_id AND g.customer_id=a.customer_id AND g.owner_revision=a.owner_revision AND g.preference_revision=a.preference_revision WHERE a.owner_id=? AND a.owner_revision=? AND a.shop_id=? AND a.customer_id=? AND a.preference_revision=? AND a.enabled=1 AND a.verified_at IS NOT NULL AND a.challenge_installation_id=? AND g.kind=? AND g.enabled=1 AND NOT EXISTS(SELECT 1 FROM mail_customer_revocations r WHERE r.owner_id=a.owner_id AND r.consent_key=?)").bind(auth.ownerId,auth.revision,b.shopId,b.customerId,b.preferenceRevision,auth.installationId,kind,await customerConsentKey(b)).first();
 return a&&validNotificationEmail(a.email)&&await sha(['ARS customer address v1',a.email])===b.addressProof?a.email:null;
}
async function reserve(db,auth,b,kind,source,recipient,globalLimit,settlementDay){
 if(!Number.isSafeInteger(globalLimit)||globalLimit<1||globalLimit>100000)return null;
 const now=nowSeconds(),day=Math.floor(now/86400),attemptId=crypto.randomUUID();
 // Do not include mutable customer/address/revision in invoice/payment identity.
 const isReminder=reminders.has(kind);
 if(isReminder&&source!==colomboDay(now*1000))return null;
 if(kind==='customer-settled-account'&&settlementDay!==colomboDay(now*1000))return null;
 if(kind==='customer-monthly-statement'&&source!==statementPeriod(now*1000).month)return null;
 const eventKey=kind==='customer-monthly-statement'?await sha(['ARS customer monthly statement v1',auth.ownerId,b.shopId,b.customerId,source]):isReminder?await reminderKey(auth.ownerId,b,source):await sha(['ARS customer financial event v1',auth.ownerId,b.shopId,kind,source]);
 // Check every prior day in the largest supported interval. The hosted policy
 // is independent of POS backups; reserved/uncertain attempts count too.
 const prior=kind==='customer-overdue-reminder'?await Promise.all(Array.from({length:29},(_,i)=>reminderKey(auth.ownerId,b,new Date(Date.parse(source)-(i+1)*86400000).toISOString().slice(0,10)))):[];
 const cooldown=kind==='customer-overdue-reminder'?" AND NOT EXISTS(SELECT 1 FROM mail_delivery_ledger h JOIN json_each(?) d ON h.event_key=d.value WHERE h.owner_id=o.owner_id AND h.kind='customer-overdue-reminder' AND CAST(d.key AS INTEGER)<COALESCE((SELECT p.overdue_days-1 FROM mail_customer_reminder_policy p WHERE p.owner_id=o.owner_id AND p.shop_id=a.shop_id AND p.customer_id=a.customer_id AND p.preference_revision=a.preference_revision),29))":"";
 const row=await db.prepare("INSERT INTO mail_delivery_ledger(owner_id,event_key,installation_id,owner_revision,kind,attempt_id,quota_day,reserved_at,state) SELECT o.owner_id,?,i.installation_id,o.revision,?,?,?,?,'reserved' FROM mail_installations i JOIN mail_owners o ON o.owner_id=i.owner_id AND o.revision=i.owner_revision JOIN mail_customer_approvals a ON a.owner_id=o.owner_id AND a.owner_revision=o.revision JOIN mail_customer_financial_grants g ON g.owner_id=a.owner_id AND g.shop_id=a.shop_id AND g.customer_id=a.customer_id AND g.owner_revision=a.owner_revision AND g.preference_revision=a.preference_revision WHERE i.installation_id=? AND i.owner_id=? AND i.owner_revision=? AND i.credential_hash=? AND i.revoked=0 AND i.expires_at>? AND i.scope='notifications' AND o.enabled=1 AND o.verified=1 AND a.shop_id=? AND a.customer_id=? AND a.preference_revision=? AND a.email=? AND a.enabled=1 AND a.verified_at IS NOT NULL AND a.challenge_installation_id=i.installation_id AND g.kind=? AND g.enabled=1 AND NOT EXISTS(SELECT 1 FROM mail_customer_revocations r WHERE r.owner_id=o.owner_id AND r.consent_key=?) AND (SELECT count(*) FROM mail_delivery_ledger WHERE owner_id=o.owner_id AND quota_day=?)<o.daily_limit AND (SELECT count(*) FROM mail_delivery_ledger WHERE quota_day=?)<?"+cooldown+" ON CONFLICT(owner_id,event_key) DO NOTHING RETURNING attempt_id").bind(eventKey,kind,attemptId,day,now,auth.installationId,auth.ownerId,auth.revision,auth.credentialHash,now,b.shopId,b.customerId,b.preferenceRevision,recipient,kind,await customerConsentKey(b),day,day,globalLimit,...(prior.length?[JSON.stringify(prior)]:[])).first();
 return row?.attempt_id===attemptId?{ownerId:auth.ownerId,eventKey,attemptId}:null;
}
export async function inspectCustomerFinancialGrant({db,token,kind,binding}){
 if(!kinds.has(kind)||!validCustomerVerificationInput(binding)||typeof binding.addressProof!=='string')return {state:'held-for-review'};
 const auth=await authorizeMailInstallation(db,token,'invoice');
 if(!auth)return {state:'unauthorized'};
 try{return {state:await lookup(db,auth,binding,kind)?'authorized':'held-for-review'};}catch{return {state:'held-for-review'};}
}
export async function submitCustomerFinancialNotification({db,token,kind,body,apiKey,sender,globalDailyLimit,fetchImpl}){
 let rendered;
 try{rendered=renderCustomerFinancialNotification(kind,body);}catch{return {state:'not-submitted'};}
 const auth=await authorizeMailInstallation(db,token,'invoice');
 if(!auth)return {state:'unauthorized'};
 try{
  const recipient=await lookup(db,auth,body.binding,kind);
  if(!recipient)return {state:'held-for-review'};
  try{prepareManagedProviderRequest({authorizedRecipient:recipient,sender,kind,rendered});}catch{return {state:'not-submitted'};}
  let reservation=null;
  const result=await submitManagedProviderMail({apiKey,sender,authorizedRecipient:recipient,kind,rendered,fetchImpl,reserve:async()=>{
   reservation=await reserve(db,auth,body.binding,kind,body.sourceId,recipient,globalDailyLimit,kind==='customer-settled-account'?body.snapshot.day:undefined);return !!reservation;
  }});
  if(!reservation)return {state:'held-for-review'};
  const accepted=result.state==='accepted';
  const settled=await settleMailDelivery(db,reservation,accepted?'accepted':'uncertain');
  return {state:accepted&&settled?'accepted':'uncertain'};
 }catch{return {state:'held-for-review'};}
}
