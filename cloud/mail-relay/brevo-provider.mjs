// Server-side provider adapter only. No public route, desktop credential or
// enrollment mechanism is provided here. The future relay must authenticate
// the installation, derive authorizedRecipient from a trusted owner binding,
// render approved templates, enforce quotas, and durably reserve the job.
const endpoint='https://api.brevo.com/v3/smtp/email';
const kinds=new Set(['owner-verification','customer-mailbox-verification','customer-invoice','customer-payment-receipt','customer-registration','customer-quotation','customer-cheque-status','customer-upcoming-reminder','customer-due-reminder','customer-overdue-reminder','customer-monthly-statement','customer-settled-account','customer-invoice-cancellation','customer-partial-return','customer-fifo-receipt','customer-refund-payment','registration-welcome','password-recovery','invoice','customer-payment','invoice-refund','partial-sales-return','supplier-payment','purchase-order-created','daily-summary']);
const email=value=>typeof value==='string'&&value.length<=254&&/^[^\s@<>,;:"\\\u0000-\u001f\u007f]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(value);
// Only the trusted relay environment supplies these identities. A partial
// pair is an invalid deployment, not permission to fall back to another sender.
const systemKinds=new Set(['owner-verification','registration-welcome','password-recovery','daily-summary']);
export function managedSenderConfiguration(env){
 const system=env?.MAIL_SYSTEM_SENDER,business=env?.MAIL_BUSINESS_SENDER;
 if(system===undefined&&business===undefined){
  if(!email(env?.MAIL_SENDER))throw Error('Invalid legacy relay sender.');
  return env.MAIL_SENDER;
 }
 if(!email(system)||!email(business)||system.toLowerCase()===business.toLowerCase())throw Error('Two distinct verified relay sender addresses required.');
 return Object.freeze({system,business});
}
function selectManagedSender(sender,kind){
 if(!kinds.has(kind))throw Error('Invalid managed email kind.');
 if(email(sender))return {email:sender,name:'ARS Distributors'};
 if(!sender||typeof sender!=='object'||Array.isArray(sender)||Object.keys(sender).length!==2||!email(sender.system)||!email(sender.business)||sender.system.toLowerCase()===sender.business.toLowerCase())throw Error('Invalid managed sender pair.');
 return systemKinds.has(kind)?{email:sender.system,name:'RS Nextward'}:{email:sender.business,name:'ARS Distributors'};
}
const text=(value,max)=>typeof value==='string'&&value.length>0&&value.length<=max;
const maxPdfBytes=5*1024*1024;
const maxBase64Length=4*Math.ceil(maxPdfBytes/3);

function pdfAttachment(value){
 if(!value||typeof value!=='object'||Object.keys(value).some(k=>!['name','content'].includes(k)))return null;
 if(typeof value.name!=='string'||! /^[A-Za-z0-9_-]{1,100}\.pdf$/.test(value.name))return null;
 const content=value.content;
 if(typeof content!=='string'||content.length>maxBase64Length||!content.startsWith('JVBERi0')||content.length%4!==0||! /^[A-Za-z0-9+/]+={0,2}$/.test(content))return null;
 const bytes=content.length/4*3-(content.endsWith('==')?2:content.endsWith('=')?1:0);
 return bytes<=maxPdfBytes?{name:value.name,content}:null;
}

export function prepareManagedProviderRequest({authorizedRecipient,sender,kind,rendered}={}){
 if(!email(authorizedRecipient)||!kinds.has(kind)||!rendered||typeof rendered!=='object')throw Error('Invalid managed email input.');
 // Do not accept caller overrides for recipient, sender, BCC, links to
 // remote attachments, provider headers, scheduled delivery or templates.
 if(Object.keys(rendered).some(k=>!['subject','html','text','attachment'].includes(k)))throw Error('Unsupported managed email fields.');
 if(!text(rendered.subject,180)||/[\u0000-\u001f\u007f]/.test(rendered.subject)||!text(rendered.html,100000)||!text(rendered.text,30000))throw Error('Invalid managed email content.');
 let attachment;
 if(kind==='invoice'||kind==='customer-invoice'||kind==='customer-quotation'||kind==='customer-monthly-statement'){
  attachment=pdfAttachment(rendered.attachment);
  if(!attachment)throw Error('Valid bounded document PDF required.');
  if(!atob(attachment.content.slice(-1368)).trimEnd().endsWith('%%EOF'))throw Error('Incomplete document PDF.');
 }else if(rendered.attachment!==undefined)throw Error('Attachments are permitted only for approved invoice, quotation or statement notifications.');
 return {sender:selectManagedSender(sender,kind),to:[{email:authorizedRecipient}],subject:rendered.subject,htmlContent:rendered.html,textContent:rendered.text,...(attachment?{attachment:[attachment]}:{})};
}

// reserve is a required server-side durable, atomic first-attempt reservation
// under the authenticated owner/job identity. A false/unknown reservation
// is NOT permission to retry. Provider responses are never returned raw.
export async function submitManagedProviderMail({apiKey,sender,authorizedRecipient,kind,rendered,reserve,fetchImpl=globalThis.fetch}={}){
 let payload;
 if(typeof apiKey!=='string'||!apiKey.trim()||typeof reserve!=='function'||typeof fetchImpl!=='function')return {state:'not-submitted'};
 try{payload=prepareManagedProviderRequest({authorizedRecipient,sender,kind,rendered});}catch{return {state:'not-submitted'};}
 try{if(await reserve()!==true)return {state:'uncertain'};}catch{return {state:'uncertain'};}
 try{
  // Older Workers reject 'error' before dispatch. Never follow a redirect with the API key.
  const response=await fetchImpl(endpoint,{method:'POST',redirect:'manual',headers:{'api-key':apiKey,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(20000)});
  if(response.status!==201)return {state:'uncertain'};
  const data=await response.json();
  if(typeof data?.messageId!=='string'||!data.messageId.trim()||data.messageId.length>512)return {state:'uncertain'};
  return {state:'accepted'};
 }catch{return {state:'uncertain'};}
}
