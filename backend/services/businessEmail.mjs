// Shared, transport-independent transactional email formatting.
// Never include credentials, bearer tokens, backup keys or payment account numbers.
const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cleanHeader=value=>String(value??'').replace(/[\r\n\u0000-\u001f\u007f]/g,' ').trim().slice(0,180);
export function validNotificationEmail(value){
 return typeof value==='string'&&value.length<=254&&!/[\u0000-\u001f\u007f]/.test(value)&&/^[^\s@<>,;:"\\]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(value);
}
// Fixed public brand artwork only. Pin to the reviewed asset commit; never
// derive a URL from a recipient, invoice, shop, environment or user input.
// Visible wordmarks remain when a mail client blocks external images.
export const businessEmailLogos=Object.freeze({
 ars:'https://raw.githubusercontent.com/Rashid-RG/hardware-shop-pos-and-inventory/3a27f6441898f6203452b7ed1f7978aeec230b2d/public/email/ars-distributors.png',
 rsNextward:'https://raw.githubusercontent.com/Rashid-RG/hardware-shop-pos-and-inventory/3a27f6441898f6203452b7ed1f7978aeec230b2d/public/email/rs-nextward.png'
});
const automatedNotice='This is an automatically generated email. Please do not reply to this message.';
const supportNotice='For assistance, please contact our authorized support team.';
function compose({title,subject,intro,rows=[],message='',footer='This is an automated notification from your business workspace.',brand='ARS Distributors'}){
 const safeBrand=escapeHtml(brand);
 const table=rows.map(([label,value])=>{
  const prominent=label==='Verification code'||label==='Total'||label==='Amount received';
  return '<tr><td style="padding:12px 10px;color:#475569;vertical-align:top;border-bottom:1px solid #e2e8f0;word-break:break-word">'+escapeHtml(label)+'</td><td align="right" style="padding:12px 10px;color:#10243e;font-size:'+(prominent?'20':'14')+'px;font-weight:700;vertical-align:top;word-break:break-word;border-bottom:1px solid #e2e8f0">'+escapeHtml(value)+'</td></tr>';
 }).join('');
 const header='<tr><td bgcolor="#10253e" style="padding:22px;background:#10253e;color:#ffffff"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td width="60" valign="middle"><img src="'+businessEmailLogos.ars+'" width="52" height="52" alt="ARS logo" style="display:block;background:#ffffff;border:0;border-radius:8px"></td><td valign="middle" style="padding-left:8px;color:#ffffff;font-size:21px;line-height:1.3;font-weight:700;word-break:break-word">'+safeBrand+'<div style="font-size:11px;line-height:1.5;font-weight:400;color:#dbeafe;margin-top:4px">Business notifications</div></td></tr></table></td></tr>';
 const end='<tr><td bgcolor="#f8fafc" style="background:#f8fafc;padding:22px 16px;text-align:center;color:#475569;font-size:12px;line-height:1.6;border-top:1px solid #e2e8f0">'+escapeHtml(footer)+'<p style="margin:14px 0 4px;font-weight:bold">'+escapeHtml(automatedNotice)+'</p><p style="margin:0 0 8px">'+escapeHtml(supportNotice)+'</p><p style="margin:16px 0 6px;font-weight:bold">Powered by RS Nextward</p><img src="'+businessEmailLogos.rsNextward+'" width="140" height="29" alt="RS Nextward" style="display:block;margin:0 auto;border:0;background:#ffffff;max-width:100%;height:auto"></td></tr>';
 return {subject:cleanHeader(subject),text:[brand,title,intro,...rows.map(([k,v])=>k+': '+v),message,footer,automatedNotice,supportNotice,'Powered by RS Nextward'].filter(Boolean).join('\n\n'),
 html:'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+escapeHtml(title)+'</title></head><body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,sans-serif;color:#172b42"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f1f5f9"><tr><td align="center" style="padding:20px 10px"><!--[if mso]><table role="presentation" width="600" cellspacing="0" cellpadding="0"><tr><td><![endif]--><table role="presentation" width="100%" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #dce4ed;border-radius:12px;overflow:hidden" cellspacing="0" cellpadding="0">'+header+'<tr><td style="padding:22px;font-size:14px;line-height:1.6"><h1 style="font-size:22px;line-height:1.3;margin:0 0 16px;color:#10253e">'+escapeHtml(title)+'</h1><p style="margin:0 0 16px;line-height:1.6">'+escapeHtml(intro)+'</p>'+(rows.length?'<table width="100%" cellspacing="0" cellpadding="0" style="margin:18px 0;background:#f8fafc;table-layout:fixed">'+table+'</table>':'')+(message?'<p style="white-space:pre-wrap;line-height:1.6;word-break:break-word">'+escapeHtml(message)+'</p>':'')+'</td></tr>'+end+'</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>'};
}
export function invoiceEmail({invoice,shopName='ARS Distributors',copyType='Duplicate Copy',message='',subject=''}){
 const total=Number(invoice.total);
 if(!Number.isFinite(total)||total<0||!invoice.invoiceNumber)throw Error('Invalid invoice notification.');
 const date=new Date(invoice.date);
 if(!Number.isFinite(date.getTime()))throw Error('Invalid invoice date.');
 return compose({brand:shopName,title:'Sales invoice',subject:subject||'ARS Distributors | Invoice '+invoice.invoiceNumber+' — '+copyType,
 intro:'Please find the invoice PDF attached for your records.',
 rows:[['Invoice number',invoice.invoiceNumber],['Copy type',copyType],['Customer',invoice.customerName||'Customer'],['Date',new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Colombo'}).format(date)],['Payment method',invoice.paymentMethod||'Not specified'],['Total','LKR '+total.toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2})]],message,
 footer:'Keep this invoice for your business records. Thank you for choosing ARS Distributors.'});
}
// Operational alerts intentionally use fixed wording and no sensitive diagnostics.
export function systemNotificationEmail(event){
 const entries={
  'local-backup-verified':['Local backup verified','Today’s local database and uploads backup passed checksum verification. A separate recovery test is still required.'],
  'local-backup-failed':['Local backup needs attention','The scheduled local backup did not complete. Open Backup & Recovery to review the retained archives and storage.'],
  'cloud-backup-verified':['Encrypted cloud backup verified','The application recorded a verified encrypted cloud backup today. This is not proof of a successful restore.'],
  'cloud-backup-review':['Cloud backup needs attention','The scheduled cloud backup has a failed, overdue or unconfirmed status. Open Backup & Recovery to inspect the latest evidence.'],
  'password-recovery-completed':['Password recovery completed','A password recovery for your registered administrator account was recorded today. If you did not perform it, contact authorized support and review your account security.'],
  'update-available':['Software update available','The trusted update checker reported a newer release. Open Software Update to review it. No installation or activation is implied.'],
  'update-download-failed':['Software update download failed','The update download did not complete. Review Software Update before retrying.'],
  'update-stage-failed':['Software update preparation failed','The update source preparation did not complete. Review Software Update before retrying.'],
  'update-build-failed':['Software update build failed','The update build did not complete. Review Software Update before retrying.'],
  'update-backup-failed':['Software update backup failed','The protected pre-update backup was not confirmed. Do not activate the update until maintenance review.']
 };
 if(!event||!Object.hasOwn(entries,event.kind)||typeof event.day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(event.day))throw Error('Invalid system notification.');
 const [title,intro]=entries[event.kind];
 return compose({title,subject:'RS Nextward | '+title,intro,rows:[['Observed date (Sri Lanka)',event.day],...(event.version?[['Release version',event.version]]:[])],footer:'Review the current status inside ARS Distributors. No password, recovery key or download link is requested by this email.'});
}
// Customer-facing wording is deliberately distinct from internal owner notices.
export function customerPaymentReceiptEmail({reference,customerName,date,amount,method,balanceAfter,balanceScope,invoiceNumber},shopName='ARS Distributors'){
 const money=n=>'LKR '+n.toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
 const validMoney=n=>typeof n==='number'&&Number.isSafeInteger(Math.round(n*100))&&Math.abs(n*100-Math.round(n*100))<0.0001&&n>=0;
 if(typeof reference!=='string'||!reference.trim()||typeof customerName!=='string'||!customerName.trim()||typeof date!=='string'||!Number.isFinite(Date.parse(date))||!validMoney(amount)||amount<=0||!['Cash','Bank Transfer','Cheque'].includes(method)||!validMoney(balanceAfter)||!['invoice','account'].includes(balanceScope)||(balanceScope==='invoice'&&(typeof invoiceNumber!=='string'||!invoiceNumber.trim())))throw Error('Invalid customer payment receipt.');
 return compose({brand:shopName,title:'Payment confirmation',subject:'ARS Distributors | Payment receipt '+reference,intro:'Dear '+customerName+', thank you for your payment. The following payment has been recorded.',rows:[['Receipt reference',reference],['Date',date],...(invoiceNumber?[['Invoice',invoiceNumber]]:[]),['Payment method',method==='Cheque'?'Cleared cheque':method],['Amount received',money(amount)],[balanceScope==='invoice'?'Remaining invoice balance at payment':'Remaining account balance at payment',money(balanceAfter)]],footer:'Keep this confirmation for your records. The balance reflects the recorded payment, not subsequent account activity.'});
}
export function customerOutstandingReminderEmail({customerName,kind,day,accountBalance,reminderAmount,billCount},shopName='ARS Distributors'){
 const titles={'upcoming-reminder':'Upcoming payment reminder','due-reminder':'Payment due today','overdue-reminder':'Overdue payment reminder'};
 const money=n=>'LKR '+n.toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
 const valid=n=>typeof n==='number'&&Number.isSafeInteger(Math.round(n*100))&&Math.abs(n*100-Math.round(n*100))<0.0001&&n>0;
 if(!Object.hasOwn(titles,kind)||typeof customerName!=='string'||!customerName.trim()||typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day||!valid(accountBalance)||!valid(reminderAmount)||reminderAmount>accountBalance||!Number.isSafeInteger(billCount)||billCount<1)throw Error('Invalid customer outstanding reminder.');
 const label=kind==='upcoming-reminder'?'Amount due in 3 days':kind==='due-reminder'?'Amount due today':'Overdue amount';
 return compose({brand:shopName,title:titles[kind],subject:'ARS Distributors | '+titles[kind],intro:'Dear '+customerName+', this is a reminder about recorded outstanding bills on your account.',rows:[['Balance as of',day],[label,money(reminderAmount)],['Bills included',billCount],['Total account outstanding',money(accountBalance)]],message:'Please contact our accounts team if you have already paid or believe these details need correction.',footer:'Amounts reflect the reconciled account at the stated date. Subsequent payments may change the balance.'});
}
export function customerChequeStatusEmail({customerName,status,date,amount,reference},shopName='ARS Distributors'){
 const descriptions={Received:'Your cheque has been registered and is awaiting clearance. It is not a confirmed payment.',Deposited:'Your cheque has been deposited and is awaiting clearance. It is not a confirmed payment.',Cleared:'Your cheque clearance and the corresponding payment have been recorded.',Bounced:'Your cheque was recorded as bounced. It has not been credited as a cleared payment.',Returned:'Your cheque was recorded as returned. It has not been credited as a cleared payment.',Cancelled:'Your cheque registration was cancelled before clearance. It has not been credited as a cleared payment.'};
 if(!Object.hasOwn(descriptions,status)||typeof customerName!=='string'||!customerName.trim()||typeof reference!=='string'||!reference.trim()||typeof date!=='string'||!Number.isFinite(Date.parse(date))||typeof amount!=='number'||!Number.isSafeInteger(Math.round(amount*100))||Math.abs(amount*100-Math.round(amount*100))>0.00001||amount<=0)throw Error('Invalid customer cheque notice.');
 return compose({brand:shopName,title:'Cheque status update',subject:'ARS Distributors | Cheque status: '+status,intro:'Dear '+customerName+', '+descriptions[status],rows:[['Reference',reference],['Status',status],['Recorded date',date],['Cheque amount','LKR '+amount.toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2})]],footer:'Contact our accounts team for assistance. This status reflects the recorded event, not any subsequent change.'});
}
export function customerSalesReturnEmail({customerName,kind,invoiceNumber,date,amount,receivableReduction},shopName='ARS Distributors'){
 const valid=n=>typeof n==='number'&&Number.isSafeInteger(Math.round(n*100))&&Math.abs(n*100-Math.round(n*100))<0.00001&&n>=0;
 const money=n=>'LKR '+n.toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
 if(!['invoice-cancellation','partial-return'].includes(kind)||typeof customerName!=='string'||!customerName.trim()||typeof invoiceNumber!=='string'||!invoiceNumber.trim()||typeof date!=='string'||!Number.isFinite(Date.parse(date))||!valid(amount)||(kind==='partial-return'&&(!valid(receivableReduction)||receivableReduction>amount)))throw Error('Invalid customer return notice.');
 const partial=kind==='partial-return',title=partial?'Sales return recorded':'Invoice cancellation recorded';
 return compose({brand:shopName,title,subject:'ARS Distributors | '+title+' '+invoiceNumber,intro:'Dear '+customerName+', the '+(partial?'sales return':'invoice cancellation')+' has been recorded.',rows:[['Invoice',invoiceNumber],['Date',date],[partial?'Return value':'Original invoice value',money(amount)],...(partial?[['Receivable reduction',money(receivableReduction)]]:[])],message:'This notice is not confirmation that cash has been refunded. Contact our accounts team for the recorded settlement details.',footer:'Keep this notification for your records.'});
}
export function customerMonthlyStatementEmail({customerName,from,to,opening,debit,credit,closing,attached=false},shopName='ARS Distributors'){
 const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
 const valid=n=>typeof n==='number'&&Number.isSafeInteger(Math.round(n*100))&&Math.abs(n*100-Math.round(n*100))<0.00001&&n>=0;
 const money=n=>'LKR '+n.toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
 if(typeof customerName!=='string'||!customerName.trim()||!day(from)||!day(to)||from>to||![opening,debit,credit,closing].every(valid)||Math.round(opening*100)+Math.round(debit*100)-Math.round(credit*100)!==Math.round(closing*100))throw Error('Invalid customer monthly statement.');
 return compose({brand:shopName,title:'Monthly customer account statement',subject:'ARS Distributors | Account statement '+from.slice(0,7),intro:'Dear '+customerName+', here is your credit-account summary for the stated period.'+(attached?' Please find your detailed statement PDF attached.':''),rows:[['Statement period',from+' to '+to],['Opening outstanding',money(opening)],['Debit movements',money(debit)],['Credit movements',money(credit)],['Closing outstanding',money(closing)]],message:'This is the closing balance for the statement period, not necessarily the current amount due. Contact our accounts team for any discrepancies.',footer:'Keep this statement for your records.'});
}
export function customerRegistrationConfirmationEmail({customerName},shopName='ARS Distributors'){
 if(typeof customerName!=='string'||!customerName.trim()||customerName.length>200)throw Error('Invalid customer registration.');
 return compose({brand:shopName,title:'Customer registration confirmation',subject:'ARS Distributors | Customer registration confirmation',intro:'Dear '+customerName+', your customer record has been registered with '+shopName+'. Thank you for choosing us.',message:'This is a customer record confirmation, not an application login or credit approval. Contact our accounts team if the registration was unexpected.',footer:'Keep this confirmation for your records.'});
}
export function customerQuotationEmail({customerName,quoteNumber,day,validUntil,total,attached=false},shopName='ARS Distributors'){
 const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
 if(typeof customerName!=='string'||!customerName.trim()||typeof quoteNumber!=='string'||!quoteNumber.trim()||!date(day)||(validUntil!==null&&(!date(validUntil)||validUntil<day))||typeof total!=='number'||!Number.isSafeInteger(Math.round(total*100))||Math.abs(total*100-Math.round(total*100))>0.00001||total<0)throw Error('Invalid customer quotation.');
 return compose({brand:shopName,title:'Quotation summary',subject:'ARS Distributors | Quotation '+quoteNumber,intro:'Dear '+customerName+', your quotation has been prepared. '+(attached?'Please find the detailed quotation PDF attached. Contact our sales team to confirm availability before ordering.':'Please contact our sales team for the detailed quotation and to confirm availability before ordering.'),rows:[['Quotation number',quoteNumber],['Issued date',day],['Valid until',validUntil||'Not specified'],['Quoted total','LKR '+total.toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2})]],message:'This quotation is not a sales invoice, payment receipt or confirmation of stock reservation.',footer:'Thank you for your interest in ARS Distributors.'});
}
export function customerSettledAccountEmail({customerName,day,collectedAmount},shopName='ARS Distributors'){
 if(typeof customerName!=='string'||!customerName.trim()||typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day||typeof collectedAmount!=='number'||!Number.isSafeInteger(Math.round(collectedAmount*100))||Math.abs(collectedAmount*100-Math.round(collectedAmount*100))>0.00001||collectedAmount<=0)throw Error('Invalid customer settlement.');
 return compose({brand:shopName,title:'Account settlement confirmation',subject:'ARS Distributors | Account settlement confirmation',intro:'Dear '+customerName+', thank you for your payment. Your recorded credit account was fully settled at the time of the collection.',rows:[['Settlement date',day],['Final collection','LKR '+collectedAmount.toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2})],['Outstanding at settlement','LKR 0.00']],message:'Subsequent purchases or account adjustments may change your current balance.',footer:'Thank you for choosing ARS Distributors.'});
}
export function recoveryConnectionTestEmail(){
 return compose({title:'Email recovery connection test',subject:'ARS Distributors recovery connection test',intro:'Your administrator has tested the email recovery connection.',footer:'No action is required.'});
}
export function passwordRecoveryEmail(code){
 if(!/^\d{6}$/.test(code))throw Error('Invalid recovery code.');
 return compose({title:'Password recovery',subject:'ARS Distributors password recovery',intro:'Use this verification code to reset your password.',rows:[['Verification code',code],['Expires in','5 minutes']],footer:'If you did not request a password reset, ignore this email. Never share this code.'});
}
export function customerMailboxVerificationEmail(code,invoice=false){
 if(typeof code!=='string'||!/^\d{6}$/.test(code))throw Error('Invalid customer verification code.');
 if(invoice)return compose({title:'Confirm invoice emails',subject:'ARS Distributors | Confirm invoice emails',intro:'Only enter this code with ARS Distributors if you agree to receive invoice PDFs for this customer account at this address.',rows:[['Verification code',code],['Expires in','10 minutes']],footer:'If you did not request invoice emails, ignore this message. Never send this code by email.'});
 return compose({title:'Confirm your customer email address',subject:'ARS Distributors | Customer email verification',intro:'Use this code to confirm your email address with ARS Distributors. No payment or account access is requested.',rows:[['Verification code',code],['Expires in','10 minutes']],footer:'If you did not request this verification, ignore this email. Provide the code only through the authorized verification process; never send it by email.'});
}
export function ownerVerificationEmail(code){
 if(!/^\d{6}$/.test(code))throw Error('Invalid verification code.');
 return compose({title:'Verify your business email',subject:'ARS Distributors | Verify your email',intro:'Enter this code in the ARS application to verify your business notification email.',rows:[['Verification code',code],['Expires in','10 minutes']],footer:'Never share this code. Ignore this email if you did not request verification.'});
}
export function registrationEmail({name,verified=false}){
 return compose({title:verified?'Welcome to ARS Distributors':'Your administrator account was created',subject:verified?'Welcome to ARS Distributors':'ARS Distributors | Account registration',intro:'Hello '+String(name||'Business Owner')+',',message:verified?'Your email address has been verified. Your business workspace is ready.':'Your local administrator account has been created. Email ownership has not yet been verified.',footer:'If you did not register this account, contact RS Nextward support.'});
}

export function businessEventEmail(event,shopName='ARS Distributors'){
 if(!event||!['customer-payment','invoice-refund','partial-sales-return','supplier-payment','purchase-order-created'].includes(event.kind)||typeof event.reference!=='string'||!event.reference||!Number.isFinite(event.amount)||event.amount<0)throw Error('Invalid business notification.');
 const amount='LKR '+event.amount.toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
 if(['supplier-payment','purchase-order-created'].includes(event.kind)){
  if(typeof event.supplierName!=='string'||!event.supplierName.trim()||(event.kind==='supplier-payment'&&(event.amount<=0||!['Cash','Bank Transfer','Cheque'].includes(event.method))))throw Error('Invalid supplier notification.');
  const rows=[['Reference',event.reference],['Supplier',event.supplierName],['Date',event.date]];
  if(event.kind==='supplier-payment')return compose({brand:shopName,title:'Supplier payment recorded',subject:'ARS Distributors | Supplier payment '+event.reference,intro:'A supplier payment has been recorded against business funds.',rows:[...rows,['Payment method',event.method],['Amount paid',amount]],message:'This is an owner notification, not a remittance advice or confirmation sent to the supplier.'});
  return compose({brand:shopName,title:'Purchase order created',subject:'ARS Distributors | Purchase order '+event.reference,intro:'A new purchase order has been recorded.',rows:[...rows,['Order value',amount],['Status','Pending']],message:'Order value is not proof of payment, receipt of stock or supplier acceptance.'});
 }
 const common=[['Reference',event.reference],['Customer',event.customerName||'Customer'],['Date',event.date]];
 if(event.kind==='customer-payment'){
  return compose({brand:shopName,title:'Customer payment recorded',subject:'ARS Distributors | Payment '+event.reference,intro:'A customer payment has been recorded successfully.',rows:[...common,...(event.invoiceNumber?[['Invoice',event.invoiceNumber]]:[]),['Payment method',event.method],['Amount received',amount],...(Number.isFinite(event.balanceAfter)?[['Remaining balance','LKR '+event.balanceAfter.toFixed(2)]]:[])]});
 }
 if(event.kind==='partial-sales-return'){
  if(!Number.isFinite(event.receivableReduction)||event.receivableReduction<0||event.receivableReduction>event.amount)throw Error('Invalid return allocation.');
  return compose({brand:shopName,title:'Partial sales return recorded',subject:'ARS Distributors | Sales return '+event.reference,intro:'Returned items and the corresponding accounting adjustment have been recorded.',rows:[...common,['Invoice',event.invoiceNumber||'Not specified'],['Return value',amount],['Receivable reduction','LKR '+event.receivableReduction.toFixed(2)]],message:'This is a return adjustment, not confirmation of a cash refund.'});
 }
 return compose({brand:shopName,title:'Invoice cancelled / refunded',subject:'ARS Distributors | Invoice cancellation '+event.reference,intro:'The full invoice cancellation has been recorded. The original invoice value below is not necessarily the amount of cash returned.',rows:[...common,['Original invoice value',amount],['Status','Refunded']],message:'Review the payment and accounting history for actual fund movements.'});
}

export function dailyBusinessDigestEmail(digest,shopName='ARS Distributors'){
 const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v);
 if(!digest||!day(digest.salesDay)||!day(digest.observedDay)||!Number.isSafeInteger(digest.invoices)||digest.invoices<0||!Number.isSafeInteger(digest.cancelled)||digest.cancelled<0||digest.cancelled>digest.invoices||!Number.isFinite(digest.grossInvoiceValue)||digest.grossInvoiceValue<0||!Array.isArray(digest.lowStock)||!Array.isArray(digest.cheques))throw Error('Invalid business digest.');
 const money=n=>'LKR '+Number(n).toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
 const rows=[['Sales date',digest.salesDay],['Invoices issued',digest.invoices],['Gross issued invoice value',money(digest.grossInvoiceValue)],['Of these, currently cancelled',digest.cancelled],['Low-stock products',digest.lowStockCount],['Customer cheques due / overdue',digest.cheques.filter(x=>x.direction==='Incoming').reduce((n,x)=>n+x.count,0)],['Supplier cheques due / overdue',digest.cheques.filter(x=>x.direction==='Outgoing').reduce((n,x)=>n+x.count,0)],['Cloud backup',digest.backupHealth],['Last verified cloud upload',digest.lastVerifiedAt||'Not recorded']];
 const details=[...digest.lowStock.map(x=>String(x.name)+' ('+String(x.sku)+'): stock '+x.quantity+', reorder at '+x.reorderLevel),...digest.cheques.map(x=>x.direction+' '+x.timing+': '+x.count+' cheque(s), '+money(x.amount))];
 return compose({brand:shopName,title:'Daily business summary',subject:'ARS Distributors | Daily summary '+digest.salesDay+' | '+shopName,intro:'Your previous-day invoice summary and current business alerts, observed on '+digest.observedDay+'. Gross invoice value is not net revenue, profit or cash received.',rows,message:details.length?details.join('\n'):'No low-stock items or due cheques in this snapshot.',footer:'Stock and cheque information is a point-in-time observation. Check ARS before acting. Cloud backup status is not proof of a completed disaster recovery test.'});
}

export function customerFifoReceiptEmail({reference,customerName,date,amount,method,balanceAfter,billCount,saleAmount,historicalAmount},shopName='ARS Distributors'){
 const money=n=>'LKR '+n.toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
 const valid=n=>typeof n==='number'&&Number.isSafeInteger(Math.round(n*100))&&Math.abs(n*100-Math.round(n*100))<0.00001&&n>=0;
 if(typeof reference!=='string'||!reference.trim()||typeof customerName!=='string'||!customerName.trim()||typeof date!=='string'||!Number.isFinite(Date.parse(date))||!['Cash','Bank Transfer'].includes(method)||![amount,balanceAfter,saleAmount,historicalAmount].every(valid)||amount<=0||Math.round(saleAmount*100)+Math.round(historicalAmount*100)!==Math.round(amount*100)||!Number.isSafeInteger(billCount)||billCount<1||billCount>500)throw Error('Invalid FIFO receipt.');
 return compose({brand:shopName,title:'Combined payment confirmation',subject:'ARS Distributors | Combined payment receipt '+reference,intro:'Dear '+customerName+', thank you for your payment. Your collection has been allocated to recorded outstanding bills.',rows:[['Receipt reference',reference],['Date',date],['Payment method',method],['Bills included',billCount],['Credit invoices',money(saleAmount)],['Historical credit bills',money(historicalAmount)],['Amount received',money(amount)],['Remaining account balance at payment',money(balanceAfter)]],footer:'Keep this confirmation for your records. The balance reflects the recorded collection, not subsequent account activity.'});
}

export function customerRefundPaymentEmail({eventId,customerName,invoiceNumber,date,invoiceTotal,refundAmount,debtCancelled,cashAmount,bankTransferAmount,clearedChequeAmount},shopName='ARS Distributors'){
 const valid=n=>typeof n==='number'&&Number.isSafeInteger(Math.round(n*100))&&Math.abs(n*100-Math.round(n*100))<0.00001&&n>=0&&n<=9999999999.99;
 const cents=n=>Math.round(n*100);
 const money=n=>'LKR '+n.toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
 if(typeof eventId!=='string'||!eventId.trim()||typeof customerName!=='string'||!customerName.trim()||typeof invoiceNumber!=='string'||!invoiceNumber.trim()||typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||![invoiceTotal,refundAmount,debtCancelled,cashAmount,bankTransferAmount,clearedChequeAmount].every(valid)||refundAmount<=0||cents(refundAmount)+cents(debtCancelled)!==cents(invoiceTotal)||cents(cashAmount)+cents(bankTransferAmount)+cents(clearedChequeAmount)!==cents(refundAmount))throw Error('Invalid recorded refund notification.');
 return compose({brand:shopName,title:'Refund payment recorded',subject:'ARS Distributors | Refund payment recorded '+invoiceNumber,intro:'Dear '+customerName+', a refund payment has been recorded against your cancelled invoice.',rows:[['Invoice number',invoiceNumber],['Refund date',date],['Original invoice value',money(invoiceTotal)],...(cashAmount?[['Cash refund',money(cashAmount)]]:[]),...(bankTransferAmount?[['Bank transfer refund',money(bankTransferAmount)]]:[]),...(clearedChequeAmount?[['Refund of cleared cheque collection (bank)',money(clearedChequeAmount)]]:[]),['Total recorded refund',money(refundAmount)],['Outstanding debt cancelled',money(debtCancelled)]],message:'This notice records the refund in our accounts and does not independently confirm bank settlement. Bank processing times may vary. Cancelled debt is not an additional refund payment.',footer:'Keep this confirmation for your records. Thank you for choosing ARS Distributors.'});
}
