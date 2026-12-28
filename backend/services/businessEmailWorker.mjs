// One job per tick; no network call in the checkout transaction.
// Provider acceptance is not proof of inbox delivery.
import {claimInvoiceEmail,beginInvoiceEmailSend,settleInvoiceEmail,recoverInterruptedEmailJobs,dailyDigestSource,managedWelcomeSource,managedWelcomeScope} from './businessEmailOutbox.mjs';
import {systemEventSource,systemScope} from './systemNotificationEvents.mjs';
import {validNotificationEmail,invoiceEmail,businessEventEmail,dailyBusinessDigestEmail,systemNotificationEmail} from './businessEmail.mjs';
export async function runInvoiceEmailWorker({db,allowed,transport,from,systemFrom=from,render,reserveDelivery=null,managed=null,noticeEpoch=null}){
 if(!transport&&!managed)return 'paused';
 try{
  // A managed send must use retained local intent evidence. Never select a
  // second transport automatically, including on failed or uncertain sends.
  if(managed&&(transport||typeof reserveDelivery!=='function'))return 'paused';
  if(!allowed())return 'paused';
  // The caller serializes worker invocations and owns the database writer.
  // Previous send intent is ambiguous; never resend it automatically.
  await recoverInterruptedEmailJobs(db);
  if(!allowed())return 'paused';
  const job=await claimInvoiceEmail(db,noticeEpoch);
  if(!job)return 'idle';
  if(!allowed())return 'paused';
  const {invoice,shopName,schema,event,digest,name}=job.snapshot||{};
  const validInvoice=schema===1&&invoice&&invoice.id===job.invoice_id&&invoice.shopId===job.shop_id;
  const validEvent=schema===2&&event&&['customer-payment','invoice-refund','partial-sales-return','supplier-payment','purchase-order-created'].includes(event.kind)&&event.kind+':'+event.id===job.invoice_id&&event.shopId===job.shop_id;
  const validDigest=schema===3&&digest&&typeof digest.salesDay==='string'&&dailyDigestSource(job.shop_id,digest.salesDay)===job.invoice_id;
  const validWelcome=!!managed&&schema===4&&job.invoice_id===managedWelcomeSource&&job.shop_id===managedWelcomeScope&&job.id==='welcome-owner:'+job.owner_revision&&typeof name==='string'&&name.length>0&&name.length<=160;
  let validSystem=false;
  try{validSystem=!managed&&schema===5&&job.shop_id===systemScope&&job.invoice_id===systemEventSource(event)&&job.id==='system-owner:'+job.invoice_id;}catch{/* invalid snapshot stays blocked */}
  if((!validInvoice&&!validEvent&&!validDigest&&!validWelcome&&!validSystem)||!validNotificationEmail(job.recipient)){
   await settleInvoiceEmail(db,job,'blocked');return 'blocked';
  }
  let message,prepared;
  try{
   if(managed){prepared=await managed.prepare(job,render);}
   else if(validSystem){message={from:systemFrom,to:job.recipient,...systemNotificationEmail(event)};}else if(validDigest){message={from:systemFrom,to:job.recipient,...dailyBusinessDigestEmail(digest,shopName)};}else if(validEvent){message={from,to:job.recipient,...businessEventEmail(event,shopName)};}else{
   const pdf=await render(invoice,shopName);
   if(!Buffer.isBuffer(pdf)||!pdf.length||pdf.length>15*1024*1024)throw Error('Invalid PDF attachment.');
   const filename=String(invoice.invoiceNumber).replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,100)+'.pdf';
   message={from,to:job.recipient,...invoiceEmail({invoice,shopName,copyType:'Duplicate Copy'}),attachments:[{filename,content:pdf,contentType:'application/pdf'}]};
   }
   // Preflight is safe to repeat; nothing has been submitted yet.
   if(!allowed())return 'paused';
   if(managed)await managed.verify(job);else await transport.verify();
  }catch{
   if(allowed())await settleInvoiceEmail(db,job,'retry');
   return 'retry';
  }
  if(!allowed())return 'paused';
  if(!await beginInvoiceEmailSend(db,job,noticeEpoch)){
   if(allowed())await settleInvoiceEmail(db,job,'blocked');
   return 'blocked';
  }
  if(!allowed())return 'paused';
  // Retain the intent outside the PostgreSQL backup before submitting mail.
  // Missing or ambiguous evidence must never lead to a resend.
  if(reserveDelivery){
   let reserved=false;
   try{reserved=await reserveDelivery(job);}catch{/* fail closed */}
   if(!reserved){if(allowed())await settleInvoiceEmail(db,job,'uncertain');return 'uncertain';}
  }
  if(!allowed())return 'paused';
  let accepted=false;
  try{
   if(managed)accepted=await managed.submit(job,prepared)===true;
   else{
    const response=await transport.sendMail(message);
    accepted=Array.isArray(response?.accepted)&&response.accepted.some(value=>String(value).toLowerCase()===job.recipient.toLowerCase());
   }
  }catch{/* SMTP may have accepted the message before disconnecting. */}
  if(allowed())await settleInvoiceEmail(db,job,accepted?'accepted':'uncertain');
  return accepted?'accepted':'uncertain';
 }finally{transport?.close();}
}
