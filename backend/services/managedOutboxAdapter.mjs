// Managed mail adapter for the existing committed POS outbox. Binding must
// originate from a protected enrollment transaction, not a browser request.
// No scheduler, environment activation, credential provisioning or SMTP fallback.
import {dailyDigestSource,managedWelcomeSource,managedWelcomeScope} from './businessEmailOutbox.mjs';
import {validNotificationEmail} from './businessEmail.mjs';
import {renderManagedNotification} from '../../cloud/mail-relay/worker.mjs';
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const identity=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const kinds=new Set(['customer-payment','invoice-refund','partial-sales-return','supplier-payment','purchase-order-created']);
const pick=(value,fields)=>Object.fromEntries(fields.filter(k=>value[k]!==undefined).map(k=>[k,value[k]]));

export function createManagedOutboxAdapter({client,binding}){
 if(!uuid(binding?.credentialId)||!uuid(binding?.ownerRevision)||!identity(binding?.ownerId)||!identity(binding?.installationId)||!validNotificationEmail(binding?.email)||typeof client?.inspectCredential!=='function'||typeof client?.submitNotification!=='function')throw Error('Protected managed email binding required.');
 const b=Object.freeze({...pick(binding,['credentialId','ownerRevision','ownerId','installationId','email'])});
 const check=job=>{
  if(job?.owner_revision!==b.ownerRevision||job.recipient!==b.email)throw Error('Managed email owner binding differs.');
 };
 return Object.freeze({
  async prepare(job,render){
   check(job);
   const {schema,invoice,shopName,event,digest,name}=job.snapshot||{};
   let kind,snapshot;
   if(schema===4&&job.invoice_id===managedWelcomeSource&&job.shop_id===managedWelcomeScope&&job.id==='welcome-owner:'+b.ownerRevision){
    kind='registration-welcome';snapshot={name};
   }else if(schema===1&&invoice?.id===job.invoice_id&&invoice.shopId===job.shop_id){
    kind='invoice';
    const pdf=await render(invoice,shopName);
    if(!Buffer.isBuffer(pdf)||pdf.length>5*1024*1024||pdf.subarray(0,5).toString()!=='%PDF-')throw Error('Managed invoice PDF unavailable.');
    snapshot={shopName,invoice:pick(invoice,['id','invoiceNumber','customerName','date','paymentMethod','total']),attachment:{content:pdf.toString('base64')}};
   }else if(schema===2&&kinds.has(event?.kind)&&event.kind+':'+event.id===job.invoice_id&&event.shopId===job.shop_id){
    kind=event.kind;
    snapshot={shopName,event:pick(event,['id','reference','date','amount',...(['supplier-payment','purchase-order-created'].includes(kind)?['supplierName']:['customerName']),...(kind==='supplier-payment'?['method']:[]),...(kind==='customer-payment'?['method','invoiceNumber','balanceAfter']:kind==='partial-sales-return'?['invoiceNumber','receivableReduction']:[])])};
   }else if(schema===3&&digest&&dailyDigestSource(job.shop_id,digest.salesDay)===job.invoice_id){
    kind='daily-summary';
    const summary=pick(digest,['salesDay','observedDay','invoices','cancelled','grossInvoiceValue','lowStockCount','backupHealth','lastVerifiedAt']);
    snapshot={shopName,shopId:job.shop_id,digest:{...summary,lowStock:digest.lowStock.map(x=>pick(x,['name','sku','quantity','reorderLevel'])),cheques:digest.cheques.map(x=>pick(x,['direction','timing','count','amount']))}};
   }else throw Error('Managed email snapshot identity differs.');
   // Validate against the exact server-side template contract before intent.
   renderManagedNotification(kind,snapshot);
   return {kind,snapshot};
  },
  async verify(job){
   check(job);
   const status=await client.inspectCredential(b.credentialId,b.email);
   if(status?.state!=='authorized'||status.ownerId!==b.ownerId||status.installationId!==b.installationId)throw Error('Managed installation unavailable.');
  },
  async submit(job,prepared){
   check(job);
   const result=await client.submitNotification({credentialId:b.credentialId,expectedEmail:b.email,expectedOwnerId:b.ownerId,expectedInstallationId:b.installationId,kind:prepared.kind,snapshot:prepared.snapshot});
   return result?.state==='accepted';
  }
 });
}
